-- Production additive Smart Notifications RPC; prerequisite: installed retired-static predicate.
-- No notification data deletion, no cron/trigger generator changes. Run once by reviewed migration.
begin;

create index if not exists student_notifications_recipient_time_beta
 on public.notifications(user_id,created_at desc,id desc);
create index if not exists student_notifications_broadcast_time_beta
 on public.notifications(created_at desc,id desc) where is_broadcast and user_id is null;

-- SECURITY INVOKER deliberately retains existing table RLS. The explicit recipient
-- filter also prevents an administrator's wider policy from mixing other users' feeds.
create or replace function public.student_smart_notification_events_beta()
returns table(
 event_id uuid, group_key text, kind text, actor_id uuid, actor_name text,
 created_at timestamptz, is_read boolean, title text, body text, link text,
 target_type text, target_id text, comment_id text
)
language sql stable security invoker set search_path=public as $$
 with source as (
  select n.*,
   -- Older triggers emit post_comment and comment for the same action.
   case lower(coalesce(nullif(n.kind,''),nullif(n.type,''),'general'))
     when 'post_comment' then 'comment'
     when 'post_comment_reply' then 'comment_reply'
     else lower(coalesce(nullif(n.kind,''),nullif(n.type,''),'general'))
   end k,
   coalesce(n.metadata->>'post_id',case when n.metadata->>'target_type'='post' then n.metadata->>'target_id' end,
     case when n.reference_type='post' then n.reference_id::text end,
     substring(n.link from '(?:^|/)post[s]?[/=:]([0-9a-fA-F-]{36})')) pid,
   coalesce(n.metadata->>'reel_id',case when n.metadata->>'target_type'='reel' then n.metadata->>'target_id' end,
     substring(n.link from '(?:^|/)reel[s]?[/=:]([0-9]+)')) rid,
   coalesce(n.metadata->>'story_id',case when n.metadata->>'target_type'='story' then n.metadata->>'target_id' end,
     case when n.reference_type='story' then n.reference_id::text end,
     substring(n.link from '(?:^|/)story[/=:]([0-9a-fA-F-]{36})')) sid,
   coalesce(n.metadata->>'conversation_id',case when n.metadata->>'target_type' in ('message','conversation','chat') then n.metadata->>'target_id' end,
     case when n.reference_type in ('conversation','chat') then n.reference_id::text end,
     substring(n.link from '(?:^|/)(?:message[s]?|chat|conversation)[/=:]([0-9a-fA-F-]{36})')) conv,
   coalesce(n.metadata->>'comment_id',substring(n.link from '(?:^|/)comment[s]?[/=:]([0-9a-fA-F-]{36})')) cid
  from public.notifications n
  where auth.uid() is not null
    and (n.actor_id is null or n.actor_id<>auth.uid())
    and lower(coalesce(nullif(n.kind,''),n.type,''))<>'app_update_push'
    and not public.student_is_retired_static_notification_beta(coalesce(nullif(n.kind,''),n.type),n.metadata,n.title,n.body,n.link,n.actor_id)
    and (not (lower(coalesce(nullif(n.kind,''),n.type,'')) like 'admin_%'
      or lower(coalesce(nullif(n.kind,''),n.type,'')) in ('verification_request','verified_support','recharge_request','teacher_request','store_order_admin'))
      or public.current_user_is_admin())
    and (n.user_id=auth.uid() or (n.user_id is null and n.is_broadcast and
      (coalesce(n.audience,'all')='all' or (n.audience='admin' and public.current_user_is_admin()))))
 ), targets as (
  select s.*,
    case when s.k='wallet' or s.k like 'diamond_%' or s.k='store_diamond_request' then 'wallet'
         when s.pid is not null then 'post' when s.rid is not null then 'reel'
         when s.sid is not null then 'story' when s.conv is not null then 'message'
         when s.k in ('follow','follow_request','friend_request') then 'profile'
         else coalesce(s.metadata->>'target_type',s.reference_type) end tt,
    case when s.k like 'diamond_%' or s.k in ('wallet','store_diamond_request') then 'wallet'
         when s.pid is not null then s.pid when s.rid is not null then s.rid
         when s.sid is not null then s.sid when s.conv is not null then s.conv
         when s.k in ('follow','follow_request','friend_request') then s.actor_id::text
         else coalesce(s.metadata->>'target_id',s.reference_id::text) end tid
  from source s
 )
 select t.id,
  case when t.k in ('post_like','reel_like','story_like','story_reaction','comment','reel_comment') and t.actor_id is not null
        and t.tt in ('post','reel','story') and t.tid is not null
   then concat('group:',t.k,':',t.tt,':',t.tid,':',to_char(t.created_at at time zone 'Asia/Baghdad','YYYY-MM-DD'))
   else 'event:'||t.id::text end,
  t.k,t.actor_id,t.metadata->>'actor_name',t.created_at,
  coalesce((t.user_id=auth.uid() and t.is_read),false) or exists(
   select 1 from public.notification_reads r where r.notification_id=t.id and r.user_id=auth.uid()),
  t.title,t.body,t.link,t.tt,t.tid,t.cid
 from targets t
$$;
revoke all on function public.student_smart_notification_events_beta() from public,anon;
grant execute on function public.student_smart_notification_events_beta() to authenticated;

-- Page grouped rows, not raw events. The latest event ID is a stable tie-breaker.
-- Exact actor totals are computed before LIMIT; only two actor previews are returned.
create or replace function public.student_smart_notification_page_beta(
 p_limit integer default 15,p_before timestamptz default null,p_before_id uuid default null
) returns jsonb language sql stable security invoker set search_path=public as $$
 with events as materialized (select * from public.student_smart_notification_events_beta()),
 ranked as (select e.*,row_number() over(partition by e.group_key order by e.created_at desc,e.event_id desc) rn from events e),
 summaries as (
  select e.group_key,count(*)::int event_count,count(distinct e.actor_id)::int actor_count,bool_and(e.is_read) is_read,count(*) filter(where not e.is_read)::int unread_count
  from events e group by e.group_key
 ),
 page as (
  select r.*,s.event_count,s.actor_count,s.is_read grouped_read,s.unread_count
  from ranked r join summaries s using(group_key)
  where r.rn=1 and (p_before is null or (r.created_at,r.event_id)<(p_before,coalesce(p_before_id,'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
  order by r.created_at desc,r.event_id desc limit greatest(1,least(coalesce(p_limit,15),15))
 )
 select coalesce(jsonb_agg(jsonb_build_object(
 'id',q.event_id,'group_key',q.group_key,'kind',q.kind,'title',q.title,'body',q.body,
 'created_at',q.created_at,'is_read',q.grouped_read,'unread_count',q.unread_count,'event_count',q.event_count,'actor_count',q.actor_count,
 'actors',coalesce(actor_rows.actors,'[]'::jsonb),'target_type',q.target_type,'target_id',q.target_id,
 'comment_id',case when q.target_type='post' and c.id is not null then c.id::text
                   when q.target_type='reel' and rc.id is not null then rc.id::text else null end,'link',q.link,
 'post_type',p.post_type,
 'target_available',case when q.target_type='post' then p.id is not null when q.target_type='reel' then re.id is not null else null end,
 'thumbnail_url',case when q.target_type='post' and (p.post_type='image' or p.media_mime like 'image/%') then coalesce(nullif(p.media_low_url,''),p.media_url)
                      when q.target_type='reel' then re.thumbnail_url end,
 'excerpt',left(coalesce(c.content,rc.content,''),180)
 ) order by q.created_at desc,q.event_id desc),'[]'::jsonb)
 from page q
 left join public.posts p on q.target_type='post' and p.id=case when q.target_id ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then q.target_id::uuid end and p.deleted_at is null and p.moderation_status='approved'
  and public.student_can_view_owner_content_v27(p.user_id)
 left join public.reels re on q.target_type='reel' and re.id=case when q.target_id ~ '^[0-9]{1,18}$' then q.target_id::bigint end
  and re.moderation_status='approved' and public.student_can_view_owner_content_v27(re.user_id)
  and (re.visibility='public' or re.user_id=auth.uid())
 left join public.comments c on q.target_type='post' and c.id=case when q.comment_id ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then q.comment_id::uuid end and c.post_id=p.id and c.deleted_at is null
 left join public.reel_comments rc on q.target_type='reel' and rc.id=case when q.comment_id ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then q.comment_id::uuid end and rc.reel_id=re.id and rc.deleted_at is null
 left join lateral (
  select jsonb_agg(jsonb_build_object('id',a.actor_id,'name',coalesce(nullif(pr.full_name,''),nullif(pr.username,''),a.actor_name),
        'avatar_url',pr.avatar_url) order by a.latest desc,a.actor_id) actors
  from (
   select e.actor_id,max(e.created_at) latest,max(e.actor_name) actor_name
   from events e where e.group_key=q.group_key and e.actor_id is not null
   group by e.actor_id order by latest desc,e.actor_id limit 2
  ) a left join public.profiles pr on pr.id=a.actor_id
 ) actor_rows on true
$$;
revoke all on function public.student_smart_notification_page_beta(integer,timestamptz,uuid) from public,anon;
grant execute on function public.student_smart_notification_page_beta(integer,timestamptz,uuid) to authenticated;

-- Receipts are per-user. Never PATCH shared broadcasts or other users' rows.
create or replace function public.student_smart_notification_mark_beta(p_group_key text default null,p_before timestamptz default now(),p_all boolean default false)
returns integer language plpgsql security invoker set search_path=public as $$
declare total integer;
begin
 if auth.uid() is null then raise exception 'unauthorized' using errcode='42501'; end if;
 if not coalesce(p_all,false) and coalesce(p_group_key,'')='' then raise exception 'group_required'; end if;
 with candidates as materialized (
  select e.event_id from public.student_smart_notification_events_beta() e
  where not e.is_read and e.created_at<=least(coalesce(p_before,now()),now()) and (coalesce(p_all,false) or e.group_key=p_group_key)
 ), receipts as (
  insert into public.notification_reads(notification_id,user_id,read_at)
  select event_id,auth.uid(),now() from candidates
  on conflict(notification_id,user_id) do nothing returning notification_id
 ), legacy_personal as (
  -- Older APKs read notifications.is_read directly; never mutate shared rows.
  update public.notifications n set is_read=true
  from candidates c where n.id=c.event_id and n.user_id=auth.uid()
   and not n.is_broadcast and not n.is_read returning n.id
 )
 select count(*)::integer into total from candidates;
 return total;
end $$;
revoke all on function public.student_smart_notification_mark_beta(text,timestamptz,boolean) from public,anon;
grant execute on function public.student_smart_notification_mark_beta(text,timestamptz,boolean) to authenticated;

create or replace function public.student_smart_notification_unread_beta()
returns integer language sql stable security invoker set search_path=public as $$
 select count(*)::int from public.student_smart_notification_events_beta() where not is_read
$$;
revoke all on function public.student_smart_notification_unread_beta() from public,anon;
grant execute on function public.student_smart_notification_unread_beta() to authenticated;
-- Existing update_v16 permissively permits shared-row mutation with CHECK true.
-- Add restrictive guards without replacing any existing RLS or trigger.
create policy student_smart_notification_personal_update on public.notifications as restrictive
for update to authenticated
using (public.current_user_is_admin() or (user_id=auth.uid() and not coalesce(is_broadcast,false)))
with check (public.current_user_is_admin() or (user_id=auth.uid() and not coalesce(is_broadcast,false)));

-- Legacy clients may PATCH is_read for their own personal row; other columns are
-- immutable to regular callers. Admins and trusted backend roles retain existing maintenance rights.
create function public.student_smart_notification_read_only_guard()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if current_user='authenticated' and not coalesce(public.current_user_is_admin(),false) then
  if old.user_id is distinct from auth.uid() or coalesce(old.is_broadcast,false) or
     (to_jsonb(new)-'is_read') is distinct from (to_jsonb(old)-'is_read') then
   raise exception 'notification_read_only' using errcode='42501';
  end if;
 end if;
 return new;
end $$;
revoke all on function public.student_smart_notification_read_only_guard() from public,anon;
grant execute on function public.student_smart_notification_read_only_guard() to authenticated;
create trigger student_smart_notification_read_only before update on public.notifications
for each row execute function public.student_smart_notification_read_only_guard();

-- Receipts must refer to a notification in the caller's legitimate feed, not
-- just a guessed foreign UUID. Existing SELECT/DELETE behavior remains intact.
create policy student_smart_notification_receipt_insert on public.notification_reads as restrictive
for insert to authenticated with check (
 user_id=auth.uid() and exists(select 1 from public.notifications n where n.id=notification_id
 and (n.user_id=auth.uid() or (n.user_id is null and n.is_broadcast
 and (n.audience='all' or (n.audience='admin' and public.current_user_is_admin())))))
);
create policy student_smart_notification_receipt_update on public.notification_reads as restrictive
for update to authenticated using (user_id=auth.uid()) with check (
 user_id=auth.uid() and exists(select 1 from public.notifications n where n.id=notification_id
 and (n.user_id=auth.uid() or (n.user_id is null and n.is_broadcast
 and (n.audience='all' or (n.audience='admin' and public.current_user_is_admin())))))
);

commit;

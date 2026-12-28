-- Tagged user report creates a temporary review hold on an already-published reel.
-- Never change held media to an upload-state value: monthly accounting and cleanup retain it.
begin;
alter table student_reels_v2_private.reels add column if not exists review_pending boolean not null default false;
alter table student_reels_v2_private.reels add column if not exists review_pending_at timestamptz;
alter table student_reels_v2_private.reports add column if not exists reason_kind text not null default 'general' check(reason_kind in ('general','nudity'));
alter table student_reels_v2_private.reports add column if not exists nudity_reported_at timestamptz;
do $$begin
 if not exists(select 1 from pg_constraint where conrelid='student_reels_v2_private.reels'::regclass and conname='reels_review_hold_consistent') then
  alter table student_reels_v2_private.reels add constraint reels_review_hold_consistent check((not review_pending and review_pending_at is null) or (review_pending and state='ready' and review_pending_at is not null));
 end if;
end$$;
create index if not exists student_reel_v2_moderation_pending_idx on student_reels_v2_private.reels(review_pending_at,id) where review_pending;
create index if not exists student_reel_v2_reporter_day_idx on student_reels_v2_private.reports(reporter_id,created_at desc);
create index if not exists student_reel_v2_reporter_nudity_day_idx on student_reels_v2_private.reports(reporter_id,nudity_reported_at desc) where nudity_reported_at is not null;
insert into public.student_preview_flags_v1(feature_key,name,state,description,message)
values ('educational_reels_nudity_report','الإبلاغ عن العري والمحتوى الجنسي','hidden','بلاغ خاص يوقف عرض الريل مؤقتاً حتى تراجعه الإدارة','قريباً') on conflict(feature_key) do nothing;

create or replace function student_reels_v2_private.nudity_report_enabled() returns boolean language sql stable security definer set search_path='' as $$
select student_reels_v2_private.enabled() and exists(select 1 from public.student_preview_flags_v1 where feature_key='educational_reels_nudity_report' and (state='active' or (state='scheduled' and launch_at<=now())))
$$;
-- A single private row per account/reel remains enforced by the existing unique constraint.
-- Serialize both kinds of reports per actor and acquire reel row lock before report row.
create or replace function public.student_reel_v2_report(p_id uuid,p_reason text) returns boolean language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();body text:=btrim(coalesce(p_reason,''));
begin
 if u is null or char_length(body) not between 2 and 500 then raise exception 'reel_report_invalid';end if;
 perform pg_advisory_xact_lock(hashtextextended('reel-report-'||u::text,0));
 perform 1 from student_reels_v2_private.reels r where r.id=p_id and r.state='ready' and not r.review_pending and r.user_id<>u and student_reels_v2_private.visible(u,r.user_id) for update;
 if not found then raise exception 'reel_report_invalid';end if;
 if exists(select 1 from student_reels_v2_private.reports where reel_id=p_id and reporter_id=u) then return true;end if;
 if (select count(*) from student_reels_v2_private.reports where reporter_id=u and (created_at>now()-interval '24 hours' or nudity_reported_at>now()-interval '24 hours'))>=10 then raise exception 'reel_report_limit';end if;
 insert into student_reels_v2_private.reports(reel_id,reporter_id,reason,reason_kind) values(p_id,u,body,'general') on conflict do nothing;
 return true;
end $$;

create or replace function public.student_reel_v2_report_nudity(p_id uuid,p_reason text default 'محتوى عارٍ أو جنسي صريح') returns boolean language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();r student_reels_v2_private.reels%rowtype;a student_reels_v2_private.reports%rowtype;body text:=btrim(coalesce(p_reason,''));already boolean;
begin
 if u is null or not student_reels_v2_private.nudity_report_enabled() or char_length(body) not between 2 and 500 then raise exception 'reel_report_invalid';end if;
 perform pg_advisory_xact_lock(hashtextextended('reel-report-'||u::text,0));
 select * into r from student_reels_v2_private.reels x where x.id=p_id and x.state='ready' and x.user_id<>u and student_reels_v2_private.visible(u,x.user_id) for update;
 if not found then raise exception 'reel_report_invalid';end if;
 select * into a from student_reels_v2_private.reports where reel_id=p_id and reporter_id=u for update;
 already:=found;
 -- Retry of a committed report is harmless, but no new person can report a held reel.
 if already and a.reason_kind='nudity' and a.status='open' and r.review_pending then return true;end if;
 if r.review_pending then raise exception 'reel_report_invalid';end if;
 if already and (a.status<>'open' or a.reason_kind<>'general') then raise exception 'reel_report_already_reviewed';end if;
 if (not already or a.created_at<=now()-interval '24 hours') and (select count(*) from student_reels_v2_private.reports where reporter_id=u and (created_at>now()-interval '24 hours' or nudity_reported_at>now()-interval '24 hours'))>=10 then raise exception 'reel_report_limit';end if;
 if already then
  -- A previously open general report may be upgraded once, preserving its unique ID.
  update student_reels_v2_private.reports set reason_kind='nudity',reason=body,nudity_reported_at=now() where id=a.id;
 else
  insert into student_reels_v2_private.reports(reel_id,reporter_id,reason,reason_kind,nudity_reported_at) values(p_id,u,body,'nudity',now());
 end if;
 update student_reels_v2_private.reels set review_pending=true,review_pending_at=now() where id=p_id;
 return true;
end $$;

-- This check is equivalent to the current preview owner/moderator/editor ACL.
-- The authenticated actor ID is supplied only by the trusted Edge service;
-- no JWT-sub alteration and no profile-provided role alone can grant owner access.
create or replace function student_reels_v2_private.can_review_media(u uuid) returns boolean language sql stable security definer set search_path='' as $$
select u is not null and exists(select 1 from auth.users a where a.id=u and (a.banned_until is null or a.banned_until<=now()))
 and (
  exists(select 1 from public.profiles p join public.admin_users a on a.user_id=p.id where p.id=u and lower(p.role)='admin' and lower(a.role)='admin')
  or exists(select 1 from student_preview_admin_private.staff s where s.user_id=u and s.role in ('moderator','editor'))
 )
$$;
create or replace function public.student_reel_v2_review_media(p_user_id uuid,p_id uuid) returns jsonb language sql stable security definer set search_path='' as $$
select jsonb_build_object('id',r.id,'final_video_key',r.final_video_key,'final_thumbnail_key',r.final_thumbnail_key)
from student_reels_v2_private.reels r where id=p_id and state='ready' and review_pending and not all_cleaned and student_reels_v2_private.can_review_media(p_user_id)
$$;

-- Explicit admin moderation: a general close never restores; a nudity report
-- requires a restore/remove decision. Only admin removal makes the media cleanup-eligible.
create or replace function public.student_reel_v2_admin_resolve(p_report_id uuid,p_action text) returns boolean language plpgsql security definer set search_path='' as $$
declare a student_reels_v2_private.reports%rowtype;r student_reels_v2_private.reels%rowtype;rid uuid;
begin
 perform student_preview_admin_private.require('reports');
 if p_action is null or p_action not in ('close','remove','restore') then raise exception 'invalid_action';end if;
 select reel_id into rid from student_reels_v2_private.reports where id=p_report_id and status='open';
 if not found then raise exception 'report_not_found';end if;
 select * into r from student_reels_v2_private.reels where id=rid for update;
 if not found then raise exception 'reel_not_found';end if;
 select * into a from student_reels_v2_private.reports where id=p_report_id and status='open' for update;
 if not found then raise exception 'report_not_found';end if;
 if p_action='close' then
  if a.reason_kind='nudity' then raise exception 'nudity_review_decision_required';end if;
  update student_reels_v2_private.reports set status='closed' where id=a.id;
 elsif p_action='restore' then
  if a.reason_kind<>'nudity' or not r.review_pending or r.state<>'ready' then raise exception 'nudity_review_not_pending';end if;
  update student_reels_v2_private.reels set review_pending=false,review_pending_at=null where id=rid;
  update student_reels_v2_private.reports set status='closed' where reel_id=rid and reason_kind='nudity' and status='open';
 else
  update student_reels_v2_private.reels set state='deleted',review_pending=false,review_pending_at=null where id=rid;
  update student_reels_v2_private.reports set status='removed' where reel_id=rid and status='open';
 end if;
 perform student_preview_admin_private.audit('moderate_'||p_action,'educational_reel',rid::text,jsonb_build_object('report_id',a.id,'reason_kind',a.reason_kind,'was_held',r.review_pending));
 return true;
end $$;
create or replace function public.student_reel_v2_admin_remove(p_id uuid) returns boolean language plpgsql security definer set search_path='' as $$
begin
 perform student_preview_admin_private.require('content');
 update student_reels_v2_private.reels set state='deleted',review_pending=false,review_pending_at=null where id=p_id and state<>'deleted';
 if not found then raise exception 'reel_not_found';end if;
 update student_reels_v2_private.reports set status='removed' where reel_id=p_id and status='open';
 perform student_preview_admin_private.audit('moderate_remove','educational_reel',p_id::text);return true;
end $$;

revoke all on function student_reels_v2_private.nudity_report_enabled(),student_reels_v2_private.can_review_media(uuid) from public,anon,authenticated;
revoke all on function public.student_reel_v2_report_nudity(uuid,text),public.student_reel_v2_review_media(uuid,uuid) from public,anon,authenticated;
grant execute on function public.student_reel_v2_report_nudity(uuid,text) to authenticated;
grant execute on function public.student_reel_v2_review_media(uuid,uuid) to service_role;
CREATE OR REPLACE FUNCTION student_reels_v2_private.comment_reel_visible(u uuid, rid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
select student_reels_v2_private.comments_enabled() and exists(select 1 from student_reels_v2_private.reels where id=rid and state='ready' and not review_pending and student_reels_v2_private.visible(u,user_id))
$function$;

CREATE OR REPLACE FUNCTION student_reels_v2_private.notify_interaction(p_kind text, p_actor uuid, p_recipient uuid, p_reel uuid, p_comment uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare reel student_reels_v2_private.reels%rowtype;who text;heading text;message text;
begin
 if p_actor is null or p_recipient is null or p_actor=p_recipient or p_kind not in ('reel_like','reel_comment','reel_comment_reply','reel_comment_like') then return;end if;
 select * into reel from student_reels_v2_private.reels where id=p_reel and state='ready' and not review_pending;
 if not found or not student_reels_v2_private.visible(p_actor,reel.user_id) or not student_reels_v2_private.visible(p_recipient,reel.user_id)
 or not student_reels_v2_private.comment_author_visible(p_recipient,p_actor) then return;end if;
 if p_comment is not null and not exists(select 1 from student_reels_v2_private.comments c where c.id=p_comment and c.reel_id=p_reel and student_reels_v2_private.comment_row_visible(p_recipient,c)) then return;end if;
 if p_kind in ('reel_like','reel_comment_like') then
  insert into student_reels_v2_private.interaction_notices(day,kind,actor_id,recipient_id,target_id)
  values((now() at time zone 'Asia/Baghdad')::date,p_kind,p_actor,p_recipient,coalesce(p_comment,p_reel)) on conflict do nothing;
  if not found then return;end if;
  delete from student_reels_v2_private.interaction_notices where day<(now() at time zone 'Asia/Baghdad')::date-2;
 end if;
 select coalesce(nullif(display_name,''),nullif(full_name,''),nullif(username,''),'مستخدم') into who from public.profiles where id=p_actor;
 heading:=case p_kind when 'reel_like' then 'إعجاب بالريلز' when 'reel_comment' then 'تعليق جديد على الريل' when 'reel_comment_reply' then 'رد على تعليقك في الريلز' else 'إعجاب بتعليقك في الريلز' end;
 message:=left(coalesce(who,'مستخدم')||case p_kind when 'reel_like' then ' أعجب بمقطع الريلز الخاص بك.' when 'reel_comment' then ' علّق على مقطع الريلز الخاص بك.' when 'reel_comment_reply' then ' ردّ على تعليقك.' else ' أعجب بتعليقك.' end,500);
 insert into public.notifications(user_id,actor_id,type,kind,title,body,reference_type,reference_id,link,audience,is_broadcast,is_read,metadata)
 values(p_recipient,p_actor,p_kind,p_kind,heading,message,'reel',p_reel,'reel/'||p_reel::text||case when p_comment is not null then '/comment/'||p_comment::text else '' end,'user',false,false,
 jsonb_strip_nulls(jsonb_build_object('target_type','reel','target_id',p_reel,'reel_id',p_reel,'comment_id',p_comment,'actor_name',who)));
end $function$;

CREATE OR REPLACE FUNCTION public.student_reel_v2_feed(p_before_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 10)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
select coalesce(jsonb_agg(to_jsonb(q) order by q.created_at desc,q.id desc),'[]'::jsonb) from (
 select r.id,r.title,r.description,r.user_id,coalesce(nullif(p.display_name,''),nullif(p.full_name,''),p.username,'Student') display_name,p.avatar_url,r.published_at created_at,r.likes_count,r.duration_seconds,r.width,r.height,exists(select 1 from student_reels_v2_private.likes l where l.reel_id=r.id and l.user_id=auth.uid()) liked
 from student_reels_v2_private.reels r join public.profiles p on p.id=r.user_id
 where r.state='ready' and not r.review_pending and student_reels_v2_private.visible(auth.uid(),r.user_id)
 and (p_before_id is null or (r.published_at,r.id)<(select x.published_at,x.id from student_reels_v2_private.reels x where x.id=p_before_id and x.state='ready'))
 order by r.published_at desc,r.id desc limit greatest(1,least(coalesce(p_limit,10),20))
) q
$function$;

CREATE OR REPLACE FUNCTION public.student_reel_v2_get(p_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
select to_jsonb(q) from (
 select r.id,r.title,r.description,r.user_id,coalesce(nullif(p.display_name,''),nullif(p.full_name,''),p.username,'Student') display_name,p.avatar_url,r.published_at created_at,r.likes_count,r.duration_seconds,r.width,r.height,exists(select 1 from student_reels_v2_private.likes l where l.reel_id=r.id and l.user_id=auth.uid()) liked
 from student_reels_v2_private.reels r join public.profiles p on p.id=r.user_id
 where r.id=p_id and r.state='ready' and not r.review_pending and student_reels_v2_private.visible(auth.uid(),r.user_id)
 ) q
$function$;

CREATE OR REPLACE FUNCTION public.student_reel_v2_like(p_id uuid, p_liked boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r student_reels_v2_private.reels%rowtype;n int;u uuid:=auth.uid();
begin
 select * into r from student_reels_v2_private.reels where id=p_id and state='ready' and not review_pending and student_reels_v2_private.visible(u,user_id) for update;
 if not found or p_liked is null then raise exception 'reel_not_found';end if;
 if p_liked then insert into student_reels_v2_private.likes values(p_id,u,now()) on conflict do nothing; get diagnostics n=row_count; else delete from student_reels_v2_private.likes where reel_id=p_id and user_id=u;get diagnostics n=row_count;n:=-n;end if;
 update student_reels_v2_private.reels set likes_count=likes_count+n where id=p_id returning * into r;
 return jsonb_build_object('liked',p_liked,'likes_count',r.likes_count);
end $function$;

CREATE OR REPLACE FUNCTION public.student_reel_v2_likers_page(p_reel uuid, p_comment uuid DEFAULT NULL::uuid, p_before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_user uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 30)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare u uuid:=auth.uid();lim int:=greatest(1,least(coalesce(p_limit,30),50));page jsonb;more boolean;next_at timestamptz;next_user uuid;
begin
 if u is null or not exists(select 1 from student_reels_v2_private.reels r where r.id=p_reel and r.state='ready' and not r.review_pending and student_reels_v2_private.visible(u,r.user_id)) then raise exception 'reel_likers_unavailable' using errcode='42501';end if;
 if (p_before_at is null)<> (p_before_user is null) then raise exception 'reel_likers_cursor';end if;
 if p_comment is not null and (
  not student_reels_v2_private.comment_reel_visible(u,p_reel) or
  not exists(select 1 from student_reels_v2_private.comments c where c.id=p_comment and c.reel_id=p_reel and student_reels_v2_private.comment_row_visible(u,c))
 ) then raise exception 'reel_likers_unavailable' using errcode='42501';end if;
 -- A private profile is shown only to itself; blocked, banned and unavailable
 -- accounts are not enumerated. Follow the same strict visibility rule as the reel feed.
 with likes as (
  select l.user_id,l.created_at from student_reels_v2_private.likes l where p_comment is null and l.reel_id=p_reel
  union all
  select l.user_id,l.created_at from student_reels_v2_private.comment_likes l where p_comment is not null and l.comment_id=p_comment
 ), eligible as (
  select l.user_id,l.created_at,coalesce(nullif(p.display_name,''),nullif(p.full_name,''),p.username,'Student') display_name,p.avatar_url
  from likes l join public.profiles p on p.id=l.user_id
  where student_reels_v2_private.visible(u,l.user_id)
  and (p_before_at is null or (l.created_at,l.user_id)<(p_before_at,p_before_user))
  order by l.created_at desc,l.user_id desc limit lim+1
 ), rows as (
  select * from eligible order by created_at desc,user_id desc limit lim
 )
 select
  coalesce((select jsonb_agg(jsonb_build_object('user_id',r.user_id,'display_name',r.display_name,'avatar_url',r.avatar_url) order by r.created_at desc,r.user_id desc) from rows r),'[]'::jsonb),
  (select count(*)>lim from eligible),
  (select created_at from rows order by created_at asc,user_id asc limit 1),
  (select user_id from rows order by created_at asc,user_id asc limit 1)
 into page,more,next_at,next_user;
 return jsonb_build_object('rows',page,'has_more',more,'next_at',case when more then next_at end,'next_user',case when more then next_user end);
end $function$;

CREATE OR REPLACE FUNCTION public.student_reel_v2_notice_target(p_reel uuid, p_comment uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare u uuid:=auth.uid();cid uuid;excerpt text;
begin
 if u is null or not exists(select 1 from student_reels_v2_private.reels r where r.id=p_reel and r.state='ready' and not r.review_pending and student_reels_v2_private.visible(u,r.user_id)) then return null;end if;
 if p_comment is not null and student_reels_v2_private.comments_enabled() then
 select c.id,left(c.content,180) into cid,excerpt from student_reels_v2_private.comments c where c.id=p_comment and c.reel_id=p_reel and student_reels_v2_private.comment_row_visible(u,c);
 end if;
 return jsonb_build_object('available',true,'comment_id',cid,'excerpt',excerpt);
end $function$;

CREATE OR REPLACE FUNCTION public.student_reel_v2_read_info(p_user_id uuid, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r student_reels_v2_private.reels%rowtype;d date:=(now() at time zone 'UTC')::date;n integer;
begin
 select * into r from student_reels_v2_private.reels where id=p_id and state='ready' and not review_pending and student_reels_v2_private.visible(p_user_id,user_id) for share;
 if not found then return null;end if;
 perform pg_advisory_xact_lock(117298724);
 if (select coalesce(sum(count),0) from student_reels_v2_private.read_quota where day=d)>=30000 then raise exception 'reel_read_limit';end if;
 insert into student_reels_v2_private.read_quota(day,user_id,count) values(d,p_user_id,1) on conflict(day,user_id) do update set count=read_quota.count+1 where read_quota.count<300 returning count into n;
 if not found then raise exception 'reel_read_limit';end if;
 delete from student_reels_v2_private.read_quota where day<d-2;
 return jsonb_build_object('id',r.id,'final_video_key',r.final_video_key,'final_thumbnail_key',r.final_thumbnail_key);
end $function$;

CREATE OR REPLACE FUNCTION public.student_reel_v2_upload_info(p_user_id uuid, p_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
select student_reels_v2_private.upload_json(r) from student_reels_v2_private.reels r where r.id=p_id and r.user_id=p_user_id and student_reels_v2_private.eligible(p_user_id) and student_reels_v2_private.enabled() and not r.review_pending and (r.state='ready' or (r.state in ('pending','verifying') and r.expires_at>now()))
$function$;

CREATE OR REPLACE FUNCTION public.student_reel_v3_feed(p_seed uuid, p_snapshot timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 10)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare u uuid:=auth.uid();cutoff timestamptz:=least(coalesce(p_snapshot,now()),now());lim int:=greatest(1,least(coalesce(p_limit,10),20));rows jsonb;
begin
 if p_seed is null or not student_reels_v2_private.smart_order_enabled() or not student_reels_v2_private.eligible(u) then raise exception 'reel_unavailable' using errcode='42501';end if;
 -- Snapshot prevents views during this feed session or newly published reels from
 -- changing existing pagination. The next visit starts a new snapshot and seed.
 with ranked as (
  select r.id,r.title,r.description,r.user_id,coalesce(nullif(p.display_name,''),nullif(p.full_name,''),p.username,'Student') display_name,p.avatar_url,
  coalesce(r.published_at,r.created_at) created_at,r.likes_count,r.review_pending,r.duration_seconds,r.width,r.height,
  exists(select 1 from student_reels_v2_private.likes l where l.reel_id=r.id and l.user_id=u) liked,
  row_number() over(order by (v.reel_id is not null) asc,
    case when v.reel_id is null then coalesce(r.published_at,r.created_at) end desc nulls last,
    case when v.reel_id is not null then md5(p_seed::text||r.id::text) end asc nulls last,r.id desc) as feed_rank
  from student_reels_v2_private.reels r join public.profiles p on p.id=r.user_id
  left join student_reels_v2_private.views v on v.reel_id=r.id and v.user_id=u and v.first_seen_at<=cutoff
  where r.state='ready' and coalesce(r.published_at,r.created_at)<=cutoff and student_reels_v2_private.visible(u,r.user_id)
 )
 select coalesce(jsonb_agg(to_jsonb(q)-'feed_rank'-'review_pending' order by q.feed_rank),'[]'::jsonb) into rows
 from (select * from ranked where not review_pending and (p_before_id is null or feed_rank>(select feed_rank from ranked where id=p_before_id)) order by feed_rank limit lim) q;
 return jsonb_build_object('rows',rows,'snapshot',cutoff);
end $function$;

CREATE OR REPLACE FUNCTION public.student_reel_v3_seen(p_reel uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare u uuid:=auth.uid();
begin
 if not student_reels_v2_private.smart_order_enabled() then return false;end if;
 perform 1 from student_reels_v2_private.reels r where r.id=p_reel and r.state='ready' and not r.review_pending and student_reels_v2_private.visible(u,r.user_id) for share;
 if not found then return false;end if;
 insert into student_reels_v2_private.views(user_id,reel_id) values(u,p_reel) on conflict(user_id,reel_id) do nothing;
 return true;
end $function$;

CREATE OR REPLACE FUNCTION public.student_reel_v2_remove(p_user_id uuid, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if not student_reels_v2_private.eligible(p_user_id) then raise exception 'reel_forbidden';end if;
 update student_reels_v2_private.reels set state='deleted' where id=p_id and user_id=p_user_id and not review_pending;
 if not found then raise exception 'reel_not_found';end if;return jsonb_build_object('id',p_id,'deleted',true);
end $function$;

CREATE OR REPLACE FUNCTION public.student_reel_v2_comment_create(p_reel uuid, p_content text, p_request_id uuid, p_parent uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare u uuid:=auth.uid();c student_reels_v2_private.comments%rowtype;p student_reels_v2_private.comments%rowtype;root uuid;body text:=btrim(coalesce(p_content,''));
begin
 if not student_reels_v2_private.comment_reel_visible(u,p_reel) then raise exception 'reel_comment_unavailable' using errcode='42501';end if;
 if char_length(body) not between 1 and 1500 or p_request_id is null then raise exception 'reel_comment_invalid';end if;
 perform pg_advisory_xact_lock(hashtextextended('reel-comment-'||u::text,0));
 -- Lock the ready reel to prevent publishing a comment concurrently with deletion.
 perform 1 from student_reels_v2_private.reels where id=p_reel and state='ready' and not review_pending for share;
 if not found then raise exception 'reel_comment_unavailable';end if;
 select * into c from student_reels_v2_private.comments where user_id=u and request_id=p_request_id;
 if found then
  if c.reel_id<>p_reel or c.content<>body or c.parent_id is distinct from p_parent or not student_reels_v2_private.comment_row_visible(u,c) then raise exception 'reel_comment_request_conflict';end if;
  return student_reels_v2_private.comment_json(u,c);
 end if;
 if (select count(*) from student_reels_v2_private.comments where user_id=u and created_at>now()-interval '24 hours')>=100 then raise exception 'reel_comment_limit';end if;
 if p_parent is not null then
  select * into p from student_reels_v2_private.comments x where x.id=p_parent and x.reel_id=p_reel and student_reels_v2_private.comment_row_visible(u,x) for share;
  if not found then raise exception 'reel_comment_parent_invalid';end if;
  root:=coalesce(p.root_id,p.id);
  perform 1 from student_reels_v2_private.comments x where x.id=root and x.reel_id=p_reel and x.root_id is null and student_reels_v2_private.comment_row_visible(u,x) for share;
  if not found then raise exception 'reel_comment_parent_invalid';end if;
 end if;
 insert into student_reels_v2_private.comments(reel_id,user_id,request_id,parent_id,root_id,content) values(p_reel,u,p_request_id,p_parent,root,body) returning * into c;
 return student_reels_v2_private.comment_json(u,c);
end $function$;

CREATE OR REPLACE FUNCTION public.student_reel_v2_comment_delete(p_reel uuid, p_comment uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare u uuid:=auth.uid();
begin
 if not student_reels_v2_private.comment_reel_visible(u,p_reel) then raise exception 'reel_comment_unavailable';end if;
 perform 1 from student_reels_v2_private.reels where id=p_reel and state='ready' and not review_pending for share;
 if not found then raise exception 'reel_comment_unavailable';end if;
 update student_reels_v2_private.comments set deleted_at=now() where id=p_comment and reel_id=p_reel and user_id=u and deleted_at is null;
 if not found then raise exception 'reel_comment_forbidden' using errcode='42501';end if;
 return true;
end $function$;

CREATE OR REPLACE FUNCTION public.student_reel_v2_comment_like(p_reel uuid, p_comment uuid, p_liked boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare u uuid:=auth.uid();c student_reels_v2_private.comments%rowtype;
begin
 if p_liked is null or not student_reels_v2_private.comment_reel_visible(u,p_reel) then raise exception 'reel_comment_unavailable';end if;
 perform 1 from student_reels_v2_private.reels where id=p_reel and state='ready' and not review_pending for share;
 if not found then raise exception 'reel_comment_unavailable';end if;
 select * into c from student_reels_v2_private.comments x where x.id=p_comment and x.reel_id=p_reel and student_reels_v2_private.comment_row_visible(u,x) for update;
 if not found then raise exception 'reel_comment_unavailable';end if;
 if p_liked then insert into student_reels_v2_private.comment_likes(comment_id,user_id) values(c.id,u) on conflict do nothing;
 else delete from student_reels_v2_private.comment_likes where comment_id=c.id and user_id=u;end if;
 return student_reels_v2_private.comment_json(u,c);
end $function$;

CREATE OR REPLACE FUNCTION public.student_reel_v2_comment_report(p_reel uuid, p_comment uuid, p_reason text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare u uuid:=auth.uid();body text:=btrim(coalesce(p_reason,''));
begin
 if char_length(body) not between 2 and 500 or not student_reels_v2_private.comment_reel_visible(u,p_reel) or not exists(select 1 from student_reels_v2_private.comments c where c.id=p_comment and c.reel_id=p_reel and c.user_id<>u and student_reels_v2_private.comment_row_visible(u,c)) then raise exception 'reel_comment_invalid';end if;
 perform 1 from student_reels_v2_private.reels where id=p_reel and state='ready' and not review_pending for share;
 if not found then raise exception 'reel_comment_unavailable';end if;
 perform pg_advisory_xact_lock(hashtextextended('reel-comment-report-'||u::text,0));
 if (select count(*) from student_reels_v2_private.comment_reports where reporter_id=u and created_at>now()-interval '24 hours')>=10 then raise exception 'reel_comment_limit';end if;
 insert into student_reels_v2_private.comment_reports(comment_id,reporter_id,reason) values(p_comment,u,body) on conflict do nothing;
 return true;
end $function$;

CREATE OR REPLACE FUNCTION public.student_reel_v2_admin_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin perform student_preview_admin_private.require('content');
return coalesce((select jsonb_agg(to_jsonb(q) order by q.created_at desc) from (select r.id,r.title,r.description,r.state,r.review_pending,r.review_pending_at,r.user_id,r.created_at,r.likes_count,r.video_bytes,r.thumbnail_bytes,r.duration_seconds,r.all_cleaned,p.username from student_reels_v2_private.reels r join public.profiles p on p.id=r.user_id order by r.created_at desc limit 100) q),'[]'::jsonb);end $function$;

CREATE OR REPLACE FUNCTION public.student_reel_v2_admin_reports()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin perform student_preview_admin_private.require('reports');
return coalesce((select jsonb_agg(to_jsonb(x) order by x.review_pending desc,x.is_nudity desc,x.created_at desc) from (select a.id,a.reel_id,a.reason,a.created_at,a.status,a.reason_kind,(a.reason_kind='nudity') is_nudity,r.review_pending,r.review_pending_at,r.state,r.title,r.description,r.user_id from student_reels_v2_private.reports a join student_reels_v2_private.reels r on r.id=a.reel_id where a.status='open' order by r.review_pending desc,(a.reason_kind='nudity') desc,a.created_at desc limit 100) x),'[]'::jsonb);
end $function$;


revoke all on function public.student_reel_v2_report(uuid,text),public.student_reel_v2_feed(uuid,int),public.student_reel_v2_get(uuid),public.student_reel_v2_like(uuid,boolean),public.student_reel_v2_likers_page(uuid,uuid,timestamptz,uuid,int),public.student_reel_v2_notice_target(uuid,uuid),public.student_reel_v3_feed(uuid,timestamptz,uuid,int),public.student_reel_v3_seen(uuid),public.student_reel_v2_comment_create(uuid,text,uuid,uuid),public.student_reel_v2_comment_delete(uuid,uuid),public.student_reel_v2_comment_like(uuid,uuid,boolean),public.student_reel_v2_comment_report(uuid,uuid,text),public.student_reel_v2_admin_list(),public.student_reel_v2_admin_reports(),public.student_reel_v2_admin_remove(uuid),public.student_reel_v2_admin_resolve(uuid,text),public.student_reel_v2_read_info(uuid,uuid),public.student_reel_v2_upload_info(uuid,uuid),public.student_reel_v2_remove(uuid,uuid),student_reels_v2_private.comment_reel_visible(uuid,uuid),student_reels_v2_private.notify_interaction(text,uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.student_reel_v2_report(uuid,text),public.student_reel_v2_feed(uuid,int),public.student_reel_v2_get(uuid),public.student_reel_v2_like(uuid,boolean),public.student_reel_v2_likers_page(uuid,uuid,timestamptz,uuid,int),public.student_reel_v2_notice_target(uuid,uuid),public.student_reel_v3_feed(uuid,timestamptz,uuid,int),public.student_reel_v3_seen(uuid),public.student_reel_v2_comment_create(uuid,text,uuid,uuid),public.student_reel_v2_comment_delete(uuid,uuid),public.student_reel_v2_comment_like(uuid,uuid,boolean),public.student_reel_v2_comment_report(uuid,uuid,text),public.student_reel_v2_admin_list(),public.student_reel_v2_admin_reports(),public.student_reel_v2_admin_remove(uuid),public.student_reel_v2_admin_resolve(uuid,text) to authenticated;
grant execute on function public.student_reel_v2_read_info(uuid,uuid),public.student_reel_v2_upload_info(uuid,uuid),public.student_reel_v2_remove(uuid,uuid) to service_role;
commit;

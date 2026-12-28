-- Real mention notifications, server-authoritative. Only new mentions in signed-in
-- comments, with per-comment receipts, cross-account privacy and delivery caps.
begin;
insert into public.student_preview_flags_v1(feature_key,name,description,state)
values ('comment_mentions','المنشن في التعليقات','اقتراح الحسابات وإشعار الحساب المذكور داخل تعليق المنشور','active')
on conflict(feature_key) do nothing;

create schema if not exists student_comment_mentions_private;
revoke all on schema student_comment_mentions_private from public,anon,authenticated,service_role;
create table if not exists student_comment_mentions_private.delivered (
 comment_id uuid not null references public.comments(id) on delete cascade,
 recipient_id uuid not null references public.profiles(id) on delete cascade,
 sender_id uuid not null references public.profiles(id) on delete cascade,
 created_at timestamptz not null default clock_timestamp(),
 primary key(comment_id,recipient_id)
);
alter table student_comment_mentions_private.delivered enable row level security;
revoke all on student_comment_mentions_private.delivered from public,anon,authenticated,service_role;
create index if not exists student_comment_mentions_sender_time_idx on student_comment_mentions_private.delivered(sender_id,created_at);

-- No public RPC to ask whether another person follows or blocks an account.
create or replace function student_comment_mentions_private.can_view(viewer uuid,owner uuid)
returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from public.profiles p join auth.users u on u.id=p.id where p.id=owner and
  (u.banned_until is null or u.banned_until<=now()) and
  (viewer=owner or (
   not exists(select 1 from public.blocks b where (b.blocker_id=viewer and b.blocked_id=owner) or (b.blocked_id=viewer and b.blocker_id=owner))
   and not exists(select 1 from public.chat_blocks b where (b.blocker_id=viewer and b.blocked_id=owner) or (b.blocked_id=viewer and b.blocker_id=owner))
   and (coalesce(lower(p.account_status),'public')<>'private' or exists(
    select 1 from public.follows a join public.follows b on b.follower_id=a.following_id and b.following_id=a.follower_id
    where a.follower_id=viewer and a.following_id=owner
   ))
  )));
$$;
revoke all on function student_comment_mentions_private.can_view(uuid,uuid) from public,anon,authenticated,service_role;

create or replace function student_comment_mentions_private.notify()
returns trigger language plpgsql security definer set search_path='' as $$
declare sender uuid:=auth.uid(); owner_id uuid; recipient uuid; token text; prior text[]:='{}'; used int; sent int; inserted int; actor_name text;
begin
 if sender is null or new.user_id<>sender or new.deleted_at is not null or length(coalesce(new.content,''))>1500 or position('@' in coalesce(new.content,''))=0 then return new;end if;
 if not public.student_preview_community_available_v1() or not exists(select 1 from public.student_preview_flags_v1 where feature_key='comment_mentions' and (state='active' or (state='scheduled' and launch_at<=now()))) then return new;end if;
 if tg_op='UPDATE' then
  if new.content is not distinct from old.content then return new;end if;
  select coalesce(array_agg(lower(r[1])),'{}') into prior from regexp_matches(coalesce(old.content,''),'(?:^|[^[:alnum:]_.@])@([A-Za-z0-9_.]+)','g') r;
 end if;
 select p.user_id into owner_id from public.posts p where p.id=new.post_id and p.deleted_at is null and p.moderation_status='approved';
 if owner_id is null or not student_comment_mentions_private.can_view(sender,owner_id) then return new;end if;
 -- A per-sender transaction lock ensures caps survive concurrent submissions.
 perform pg_advisory_xact_lock(hashtextextended(sender::text,91454));
 select count(*) into used from student_comment_mentions_private.delivered where comment_id=new.id;
 select count(*) into sent from student_comment_mentions_private.delivered where sender_id=sender and created_at>now()-interval '1 hour';
 if used>=5 or sent>=20 then return new;end if;
 actor_name:=coalesce(public.student_actor_name_v16(sender),'مستخدم Student');
 for token in select distinct lower(r[1]) from regexp_matches(new.content,'(?:^|[^[:alnum:]_.@])@([A-Za-z0-9_.]+)','g') r where length(r[1]) between 1 and 64 loop
  exit when used>=5 or sent>=20;
  if token=any(prior) or rtrim(token,'.')=any(prior) then continue;end if;
  -- Prefer exact username; trailing period may be sentence punctuation.
  select p.id into recipient from public.profiles p join auth.users u on u.id=p.id
   where lower(p.username) in(token,rtrim(token,'.')) and nullif(p.username,'') is not null
   and (u.banned_until is null or u.banned_until<=now())
   order by (lower(p.username)=token) desc,p.id limit 1;
  if recipient is null or recipient=sender or not student_comment_mentions_private.can_view(recipient,owner_id)
    or not student_comment_mentions_private.can_view(recipient,sender)
    or public.student_is_blocked_with(recipient) then continue;end if;
  insert into student_comment_mentions_private.delivered(comment_id,recipient_id,sender_id)
  values(new.id,recipient,sender) on conflict do nothing;
  get diagnostics inserted=row_count;
  if inserted=0 then continue;end if;
  used:=used+1;sent:=sent+1;
  -- Reuse the ordinary notice already inserted for the post/reply owner.
  -- Mark it as an ungrouped mention so even its phone push opens this exact
  -- comment; the existing INSERT-only push hooks are not fired a second time.
  if tg_op='INSERT' then
   update public.notifications n set kind='comment_mention',title='تم ذكرك في تعليق',body=actor_name||' ذكرك في تعليق على منشور.',
    reference_type='post',reference_id=new.post_id,link='post/'||new.post_id||'/comment/'||new.id,
    metadata=coalesce(n.metadata,'{}')||jsonb_build_object('target_type','post','target_id',new.post_id,'post_id',new.post_id,'comment_id',new.id,'actor_name',actor_name)
   where n.id=(select x.id from public.notifications x where x.user_id=recipient and x.actor_id=sender and x.metadata->>'comment_id'=new.id::text
     and x.kind in('comment','post_comment','comment_reply','post_comment_reply','comment_mention') order by (x.kind in('comment','comment_reply')) desc,x.id limit 1);
   get diagnostics inserted=row_count;
   if inserted>0 then continue;end if;
  end if;
  insert into public.notifications(user_id,actor_id,type,kind,title,body,reference_type,reference_id,link,audience,is_broadcast,is_read,metadata)
  values(recipient,sender,'general','comment_mention','تم ذكرك في تعليق',actor_name||' ذكرك في تعليق على منشور.','post',new.post_id,
   'post/'||new.post_id||'/comment/'||new.id,'user',false,false,
   jsonb_build_object('target_type','post','target_id',new.post_id,'post_id',new.post_id,'comment_id',new.id,'actor_name',actor_name,'event_id',new.id::text||':'||recipient::text));
 end loop;
 return new;
exception when others then
 -- A notification failure must not prevent the original comment from saving.
 raise warning 'student_comment_mention_failure SQLSTATE=%',SQLSTATE;
 return new;
end $$;
revoke all on function student_comment_mentions_private.notify() from public,anon,authenticated,service_role;

drop trigger if exists zz_student_comment_mentions on public.comments;
create trigger zz_student_comment_mentions after insert or update of content on public.comments for each row execute function student_comment_mentions_private.notify();
commit;

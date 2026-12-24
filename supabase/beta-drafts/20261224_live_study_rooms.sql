-- STUDY ROOMS draft for an isolated Beta database only. Never apply automatically to Stable.
-- Existing public/legacy rooms and diamond billing are retained. Closed room chat/files are retained
-- for a separate approved retention policy; the scheduled job closes rooms, it does not delete history.
begin;
create schema if not exists student_study_private;
revoke all on schema student_study_private from public,anon;
grant usage on schema student_study_private to authenticated;
alter table public.student_voice_rooms add column if not exists study_room_beta boolean not null default false;
alter table public.student_voice_rooms add column if not exists expires_at timestamptz;
alter table public.student_voice_rooms add column if not exists closed_at timestamptz;
alter table public.student_voice_rooms add column if not exists close_reason text;
alter table public.student_voice_room_members add column if not exists last_seen_at timestamptz not null default now();
create index if not exists student_study_presence_idx on public.student_voice_room_members(room_id,last_seen_at);
create index if not exists student_study_expiry_idx on public.student_voice_rooms(expires_at) where study_room_beta and is_active;

-- Never put secrets in the discoverable rooms table. pgcrypto is already installed in extensions.
create table if not exists student_study_private.passwords (
  room_id uuid primary key references public.student_voice_rooms(id) on delete cascade,
  password_hash text not null
);
create table if not exists student_study_private.join_attempts (
  room_id uuid not null references public.student_voice_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  window_start timestamptz not null,
  failed_count integer not null default 0,
  primary key(room_id,user_id)
);
alter table student_study_private.passwords enable row level security;
alter table student_study_private.join_attempts enable row level security;
revoke all on all tables in schema student_study_private from public,anon,authenticated;

create or replace function student_study_private.active_member(rid uuid, uid uuid)
returns boolean language sql stable security definer set search_path=pg_catalog as $$
 select uid is not null and uid=auth.uid() and exists(
   select 1 from public.student_voice_rooms r join public.student_voice_room_members m on m.room_id=r.id
   where r.id=rid and m.user_id=uid and r.is_active
     and (not r.study_room_beta or (r.expires_at>now() and m.last_seen_at>now()-interval '90 seconds'))
 );
$$;
revoke all on function student_study_private.active_member(uuid,uuid) from public,anon;
grant execute on function student_study_private.active_member(uuid,uuid) to authenticated;

-- Members/feed were globally SELECT-able in old schema. Protect all new study rooms,
-- including public ones, and close the legacy security-definer read bypass.
create or replace function student_study_private.read_room(rid uuid,uid uuid)
returns boolean language sql stable security definer set search_path=pg_catalog as $$
 select uid is not null and uid=auth.uid() and exists(select 1 from public.student_voice_rooms r
   where r.id=rid and (not r.study_room_beta or student_study_private.active_member(rid,uid)));
$$;
revoke all on function student_study_private.read_room(uuid,uuid) from public,anon;
grant execute on function student_study_private.read_room(uuid,uuid) to authenticated;
drop policy if exists voice_room_members_read_v24 on public.student_voice_room_members;
create policy voice_room_members_read_v24 on public.student_voice_room_members for select to authenticated
 using(student_study_private.read_room(room_id,auth.uid()));
drop policy if exists voice_room_feed_read_v25 on public.student_voice_room_feed;
create policy voice_room_feed_read_v25 on public.student_voice_room_feed for select to authenticated
 using(student_study_private.read_room(room_id,auth.uid()));

CREATE OR REPLACE FUNCTION public.student_voice_room_feed_v25(p_room_id uuid, p_limit integer DEFAULT 100)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at),'[]'::jsonb) from (
   select f.id,f.kind,f.user_id,coalesce(p.full_name,'مستخدم') user_name,f.target_user_id,coalesce(tp.full_name,'') target_name,
          f.message,f.gift_emoji,f.created_at
   from public.student_voice_room_feed f
   left join public.profiles p on p.id=f.user_id
   left join public.profiles tp on tp.id=f.target_user_id
   where f.room_id=p_room_id and student_study_private.read_room(p_room_id,auth.uid()) order by f.created_at desc limit greatest(1,least(coalesce(p_limit,100),200))
 ) x
$function$
;

CREATE OR REPLACE FUNCTION public.student_voice_room_members_v24(p_room_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) from (
   select m.user_id,coalesce(p.full_name,'مستخدم') full_name,coalesce(p.username,'') username,p.avatar_url,coalesce(p.role,'student') role,m.room_role,m.mic_state,m.joined_at
   from public.student_voice_room_members m left join public.profiles p on p.id=m.user_id where m.room_id=p_room_id and student_study_private.read_room(p_room_id,auth.uid())
   order by case m.room_role when 'owner' then 0 when 'moderator' then 1 else 2 end, case m.mic_state when 'speaker' then 0 else 1 end,m.joined_at
 ) x
$function$
;

CREATE OR REPLACE FUNCTION public.student_voice_room_feed_v26(p_room_id uuid, p_limit integer DEFAULT 80)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at),'[]'::jsonb) from (
   select f.id,f.kind,f.user_id,coalesce(p.full_name,'مستخدم') user_name,f.target_user_id,coalesce(tp.full_name,'') target_name,
          f.message,f.gift_emoji,f.created_at,f.reply_to_id,
          coalesce(rp.full_name,'') reply_to_name,coalesce(rf.message,'') reply_to_message,
          coalesce((select jsonb_object_agg(z.reaction,z.cnt) from (select reaction,count(*)::int cnt from public.student_voice_room_reactions rr where rr.feed_id=f.id group by reaction) z),'{}'::jsonb) reactions,
          (select rr.reaction from public.student_voice_room_reactions rr where rr.feed_id=f.id and rr.user_id=auth.uid()) my_reaction
   from public.student_voice_room_feed f
   left join public.profiles p on p.id=f.user_id
   left join public.profiles tp on tp.id=f.target_user_id
   left join public.student_voice_room_feed rf on rf.id=f.reply_to_id
   left join public.profiles rp on rp.id=rf.user_id
   where f.room_id=p_room_id and student_study_private.read_room(p_room_id,auth.uid())
     and exists(select 1 from public.student_voice_room_members mm where mm.room_id=p_room_id and mm.user_id=auth.uid())
   order by f.created_at desc limit greatest(1,least(coalesce(p_limit,80),120))
 ) x
$function$
;

CREATE OR REPLACE FUNCTION public.student_voice_room_members_v25(p_room_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) from (
   select m.user_id,coalesce(p.full_name,'مستخدم') full_name,coalesce(p.username,'') username,p.avatar_url,coalesce(p.role,'student') role,
          m.room_role,m.mic_state,m.joined_at,m.mic_slot,
          exists(select 1 from public.follows f where f.follower_id=auth.uid() and f.following_id=m.user_id) is_following
   from public.student_voice_room_members m left join public.profiles p on p.id=m.user_id where m.room_id=p_room_id and student_study_private.read_room(p_room_id,auth.uid())
   order by coalesce(m.mic_slot,99),case m.room_role when 'owner' then 0 when 'moderator' then 1 else 2 end,m.joined_at
 ) x
$function$
;

-- Reconcile under a room row lock. An absent host is replaced by a live member; empty/expired
-- rooms close and lose all active memberships. Message/transaction/file history is not removed.
create or replace function student_study_private.reconcile(rid uuid)
returns void language plpgsql security definer set search_path=pg_catalog as $$
declare rr public.student_voice_rooms%rowtype; next_host uuid; vacant_slot int; removed int;
begin
 select * into rr from public.student_voice_rooms where id=rid for update;
 if not found or not rr.study_room_beta or not rr.is_active then return; end if;
 delete from public.student_voice_room_members where room_id=rid and last_seen_at<=now()-interval '90 seconds';
 get diagnostics removed=row_count;
 if rr.expires_at<=now() or not exists(select 1 from public.student_voice_room_members where room_id=rid) then
   update public.student_voice_rooms set is_active=false,closed_at=now(),
      close_reason=case when rr.expires_at<=now() then 'expired' else 'empty' end,updated_at=now() where id=rid;
   delete from public.student_voice_room_members where room_id=rid;
   return;
 end if;
 if not exists(select 1 from public.student_voice_room_members where room_id=rid and user_id=rr.owner_id) then
   select user_id into next_host from public.student_voice_room_members where room_id=rid
     order by case when room_role='moderator' then 0 when mic_state='speaker' then 1 else 2 end,joined_at,user_id limit 1;
   select mic_slot into vacant_slot from public.student_voice_room_members where room_id=rid and user_id=next_host;
   if vacant_slot is null then
     select slot into vacant_slot from generate_series(1,rr.unlocked_mics) slot
       where not exists(select 1 from public.student_voice_room_members m where m.room_id=rid and m.mic_slot=slot) limit 1;
   end if;
   update public.student_voice_room_members set room_role='owner',mic_state='speaker',mic_slot=vacant_slot
     where room_id=rid and user_id=next_host;
   update public.student_voice_rooms set owner_id=next_host,updated_at=now() where id=rid;
 elsif removed>0 then update public.student_voice_rooms set updated_at=now() where id=rid;
 end if;
end $$;
revoke all on function student_study_private.reconcile(uuid) from public,anon,authenticated;

create or replace function public.student_study_room_create_beta(p_title text,p_topic text,p_password text,p_expected_price int)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare rid uuid; uid uuid:=auth.uid(); quoted_price int;
begin
 if uid is null then raise exception 'auth_required'; end if;
 if length(trim(coalesce(p_title,''))) not between 3 and 60 or length(trim(coalesce(p_topic,''))) not between 1 and 240 then
   raise exception 'invalid_room_title_topic'; end if;
 if p_password is not null and (length(p_password)<8 or octet_length(p_password)>64) then raise exception 'invalid_room_password'; end if;
 select creation_price_diamonds into quoted_price from public.student_voice_room_settings where id=1 for share;
 if public.student_voice_is_teacher_or_admin_v24(uid) then quoted_price:=0; end if;
 if quoted_price is distinct from p_expected_price then raise exception 'room_price_changed'; end if;
 -- Retain existing teacher/admin exemption and student diamond transaction.
 rid:=public.student_voice_room_create_v24(trim(p_title),trim(p_topic));
 update public.student_voice_rooms set study_room_beta=true,is_locked=p_password is not null,
   expires_at=created_at+interval '4 hours', updated_at=now() where id=rid;
 update public.student_voice_room_members set last_seen_at=now() where room_id=rid and user_id=uid;
 if p_password is not null then
   insert into student_study_private.passwords(room_id,password_hash) values(rid,extensions.crypt(p_password,extensions.gen_salt('bf',10)));
 end if;
 return rid;
end $$;

-- Versioned join; never fall back to the old join after a wrong password.
-- Wrong-password result is returned, not raised, so attempt counters commit.
create or replace function public.student_study_room_join_beta(p_room_id uuid,p_password text default null)
returns text language plpgsql security definer set search_path=pg_catalog as $$
declare uid uuid:=auth.uid(); rr public.student_voice_rooms%rowtype; stored text; attempts int; existing boolean;
begin
 if uid is null then raise exception 'auth_required'; end if;
 select * into rr from public.student_voice_rooms where id=p_room_id for update;
 if not found or not rr.is_active then return 'room_not_found'; end if;
 if not rr.study_room_beta then perform public.student_voice_room_join_v24(p_room_id); return 'ok'; end if;
 if rr.expires_at<=now() then perform student_study_private.reconcile(p_room_id); return 'room_not_found'; end if;
 if exists(select 1 from public.student_voice_room_bans where room_id=p_room_id and user_id=uid) then return 'room_banned'; end if;
 existing:=student_study_private.active_member(p_room_id,uid);
 if rr.is_locked and not existing then
   insert into student_study_private.join_attempts(room_id,user_id,window_start,failed_count)
     values(p_room_id,uid,now(),0) on conflict(room_id,user_id) do update
       set window_start=case when student_study_private.join_attempts.window_start<now()-interval '5 minutes' then now() else student_study_private.join_attempts.window_start end,
           failed_count=case when student_study_private.join_attempts.window_start<now()-interval '5 minutes' then 0 else student_study_private.join_attempts.failed_count end;
   select failed_count into attempts from student_study_private.join_attempts where room_id=p_room_id and user_id=uid;
   if attempts>=5 then return 'room_password_rate_limit'; end if;
   select password_hash into stored from student_study_private.passwords where room_id=p_room_id;
   if stored is null or p_password is null or octet_length(p_password)>64 or extensions.crypt(p_password,stored) is distinct from stored then
     update student_study_private.join_attempts set failed_count=failed_count+1 where room_id=p_room_id and user_id=uid;
     return 'room_password_invalid';
   end if;
   delete from student_study_private.join_attempts where room_id=p_room_id and user_id=uid;
 end if;
 perform student_study_private.reconcile(p_room_id);
 select * into rr from public.student_voice_rooms where id=p_room_id;
 if not rr.is_active then return 'room_not_found'; end if;
 if not existing and (select count(*) from public.student_voice_room_members where room_id=p_room_id)>=rr.capacity then return 'room_full'; end if;
 insert into public.student_voice_room_members(room_id,user_id,last_seen_at)
   values(p_room_id,uid,now()) on conflict(room_id,user_id) do update set last_seen_at=now();
 update public.student_voice_rooms set updated_at=now() where id=p_room_id;
 return 'ok';
end $$;

create or replace function public.student_study_room_status_beta(p_room_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare uid uuid:=auth.uid(); rr public.student_voice_rooms%rowtype; m public.student_voice_room_members%rowtype;
begin
 if uid is null then raise exception 'auth_required'; end if;
 select * into rr from public.student_voice_rooms where id=p_room_id for update;
 if not found or not rr.is_active then return jsonb_build_object('active',false,'reason','closed'); end if;
 if rr.study_room_beta then
   perform student_study_private.reconcile(p_room_id);
   select * into rr from public.student_voice_rooms where id=p_room_id;
   if not rr.is_active then return jsonb_build_object('active',false,'reason',rr.close_reason); end if;
   update public.student_voice_room_members set last_seen_at=now() where room_id=p_room_id and user_id=uid;
 end if;
 select * into m from public.student_voice_room_members where room_id=p_room_id and user_id=uid;
 if not found then return jsonb_build_object('active',false,'reason','not_room_member'); end if;
 return jsonb_build_object('active',true,'owner_id',rr.owner_id,'room_role',m.room_role,'mic_state',m.mic_state,
   'member_count',(select count(*) from public.student_voice_room_members where room_id=p_room_id),
   'expires_at',rr.expires_at,'study_room_beta',rr.study_room_beta);
end $$;

create or replace function public.student_study_room_leave_beta(p_room_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog as $$
declare uid uuid:=auth.uid(); rr public.student_voice_rooms%rowtype;
begin
 if uid is null then raise exception 'auth_required'; end if;
 select * into rr from public.student_voice_rooms where id=p_room_id for update;
 if not found then return; end if;
 if not rr.study_room_beta then perform public.student_voice_room_leave_v27(p_room_id); return; end if;
 delete from public.student_voice_room_members where room_id=p_room_id and user_id=uid;
 update public.student_voice_rooms set updated_at=now() where id=p_room_id;
 perform student_study_private.reconcile(p_room_id);
end $$;

-- Returns only the LiveKit room name after owner authorization and atomic database closure.
-- Edge endpoint subsequently deletes the LiveKit room; closure cannot be reversed by a client.
create or replace function public.student_study_room_end_beta(p_room_id uuid)
returns text language plpgsql security definer set search_path=pg_catalog as $$
declare uid uuid:=auth.uid(); rr public.student_voice_rooms%rowtype;
begin
 if uid is null then raise exception 'auth_required'; end if;
 select * into rr from public.student_voice_rooms where id=p_room_id for update;
 if not found or not rr.study_room_beta then raise exception 'study_room_required'; end if;
 if rr.owner_id<>uid then raise exception 'owner_required'; end if;
 if rr.is_active then
   update public.student_voice_rooms set is_active=false,closed_at=now(),close_reason='host_ended',updated_at=now() where id=p_room_id;
   delete from public.student_voice_room_members where room_id=p_room_id;
 end if;
 return rr.livekit_room_name;
end $$;

create or replace function public.student_study_rooms_list_beta(p_query text default '',p_limit int default 80)
returns jsonb language sql stable security definer set search_path=pg_catalog as $$
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc),'[]'::jsonb) from (
 select r.id,r.title,r.description,r.owner_id,coalesce(p.full_name,'مستخدم') owner_name,p.avatar_url owner_avatar_url,
    (select count(*)::int from public.student_voice_room_members m where m.room_id=r.id
      and (not r.study_room_beta or m.last_seen_at>now()-interval '90 seconds')) member_count,
    r.capacity,r.is_locked,r.is_active,r.created_at,r.unlocked_mics,r.study_room_beta,r.expires_at,
    coalesce(nullif(r.custom_background_url,''),b.image_url) background_url,
    exists(select 1 from public.student_voice_room_saved s where s.room_id=r.id and s.user_id=auth.uid()) is_saved
 from public.student_voice_rooms r left join public.profiles p on p.id=r.owner_id
 left join public.student_voice_room_backgrounds b on b.id=r.background_id
 where auth.uid() is not null and r.is_active and (not r.study_room_beta or r.expires_at>now())
    and (coalesce(p_query,'')='' or r.title ilike '%'||left(p_query,80)||'%' or r.description ilike '%'||left(p_query,80)||'%')
 order by r.created_at desc limit greatest(1,least(coalesce(p_limit,80),200))
 ) x;
$$;

-- Legacy direct join cannot bypass the password/presence path of study rooms.
CREATE OR REPLACE FUNCTION public.student_voice_room_join_v24(p_room_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare uid uuid:=auth.uid(); cap integer; cnt integer; locked boolean;
begin
 if uid is null then raise exception 'auth_required'; end if;
 if exists(select 1 from public.student_voice_rooms where id=p_room_id and study_room_beta) then raise exception 'study_room_upgrade_required'; end if;
 if exists(select 1 from public.student_voice_room_bans where room_id=p_room_id and user_id=uid) then raise exception 'room_banned'; end if;
 select capacity,is_locked into cap,locked from public.student_voice_rooms where id=p_room_id and is_active=true for update;
 if cap is null then raise exception 'room_not_found'; end if;
 if locked and not public.student_voice_room_can_manage_v24(p_room_id,uid) then raise exception 'room_locked'; end if;
 select count(*) into cnt from public.student_voice_room_members where room_id=p_room_id;
 if cnt>=cap and not exists(select 1 from public.student_voice_room_members where room_id=p_room_id and user_id=uid) then raise exception 'room_full'; end if;
 insert into public.student_voice_room_members(room_id,user_id) values(p_room_id,uid) on conflict(room_id,user_id) do update set joined_at=now();
end $function$
;
CREATE OR REPLACE FUNCTION public.student_voice_room_token_context_v24(p_room_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare uid uuid:=auth.uid(); r record; m record;
begin
 if uid is null then raise exception 'auth_required'; end if;
 select id,livekit_room_name,is_active,study_room_beta into r from public.student_voice_rooms where id=p_room_id;
 if r.id is null or not r.is_active then raise exception 'room_not_found'; end if;
 select room_role,mic_state into m from public.student_voice_room_members where room_id=p_room_id and user_id=uid;
 if m.room_role is null or not student_study_private.active_member(p_room_id,uid) then raise exception 'not_room_member'; end if;
 return jsonb_build_object('room_name',r.livekit_room_name,'room_role',m.room_role,'mic_state',m.mic_state,'can_publish',m.mic_state='speaker' or m.room_role in ('owner','moderator'),'study_room_beta',r.study_room_beta);
end $function$
;

CREATE OR REPLACE FUNCTION public.student_voice_room_can_manage_v24(p_room_id uuid, p_uid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 select exists(select 1 from public.student_voice_room_members m join public.student_voice_rooms r on r.id=m.room_id where m.room_id=p_room_id and m.user_id=p_uid and m.room_role in ('owner','moderator') and r.is_active and (not r.study_room_beta or (r.expires_at>now() and m.last_seen_at>now()-interval '90 seconds')))
$function$
;
CREATE OR REPLACE FUNCTION public.student_voice_room_react_v26(p_room_id uuid, p_feed_id uuid, p_reaction text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare existing text;
begin
 if auth.uid() is null then raise exception 'auth_required'; end if;
 if p_reaction not in ('❤️','👍','😂','🔥','👏') then raise exception 'invalid_reaction'; end if;
 if not student_study_private.active_member(p_room_id,auth.uid()) then raise exception 'not_room_member'; end if;
 if not exists(select 1 from public.student_voice_room_feed where id=p_feed_id and room_id=p_room_id and kind='message') then raise exception 'message_not_found'; end if;
 select reaction into existing from public.student_voice_room_reactions where feed_id=p_feed_id and user_id=auth.uid();
 if existing=p_reaction then
   delete from public.student_voice_room_reactions where feed_id=p_feed_id and user_id=auth.uid();
 else
   insert into public.student_voice_room_reactions(feed_id,user_id,reaction) values(p_feed_id,auth.uid(),p_reaction)
   on conflict(feed_id,user_id) do update set reaction=excluded.reaction,created_at=now();
 end if;
end $function$
;
CREATE OR REPLACE FUNCTION public.student_voice_room_message_v26(p_room_id uuid, p_message text, p_reply_to_id uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare msg text:=trim(coalesce(p_message,''));
begin
 if auth.uid() is null then raise exception 'auth_required'; end if;
 if length(msg)<1 or length(msg)>500 then raise exception 'invalid_message'; end if;
 if not student_study_private.active_member(p_room_id,auth.uid()) then raise exception 'not_room_member'; end if;
 if exists(select 1 from public.student_voice_room_feed where room_id=p_room_id and user_id=auth.uid() and kind='message' and created_at>now()-interval '700 milliseconds') then raise exception 'slow_down'; end if;
 if p_reply_to_id is not null and not exists(select 1 from public.student_voice_room_feed where id=p_reply_to_id and room_id=p_room_id and kind='message') then raise exception 'invalid_reply'; end if;
 insert into public.student_voice_room_feed(room_id,user_id,kind,message,reply_to_id) values(p_room_id,auth.uid(),'message',msg,p_reply_to_id);
end $function$
;
CREATE OR REPLACE FUNCTION public.student_voice_room_request_mic_v25(p_room_id uuid, p_slot integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare unlocked integer;
begin
 if auth.uid() is null then raise exception 'auth_required'; end if;
 if not student_study_private.active_member(p_room_id,auth.uid()) then raise exception 'not_room_member'; end if;
 select unlocked_mics into unlocked from public.student_voice_rooms where id=p_room_id and is_active=true for update;
 if unlocked is null then raise exception 'room_not_found'; end if;
 if p_slot<1 or p_slot>unlocked then raise exception 'mic_locked'; end if;
 if exists(select 1 from public.student_voice_room_members where room_id=p_room_id and mic_slot=p_slot and mic_state in ('requested','speaker') and user_id<>auth.uid()) then raise exception 'mic_occupied'; end if;
 update public.student_voice_room_members set mic_state='requested',mic_slot=p_slot where room_id=p_room_id and user_id=auth.uid();
 if not found then raise exception 'not_room_member'; end if;
end $function$
;

revoke all on function public.student_study_room_create_beta(text,text,text,int),public.student_study_room_join_beta(uuid,text),
 public.student_study_room_status_beta(uuid),public.student_study_room_leave_beta(uuid),public.student_study_room_end_beta(uuid),
 public.student_study_rooms_list_beta(text,int) from public,anon;
grant execute on function public.student_study_room_create_beta(text,text,text,int),public.student_study_room_join_beta(uuid,text),
 public.student_study_room_status_beta(uuid),public.student_study_room_leave_beta(uuid),public.student_study_room_end_beta(uuid),
 public.student_study_rooms_list_beta(text,int) to authenticated;

-- Only private study-room objects; no public or permanent URL is stored.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('student-study-files-beta','student-study-files-beta',false,52428800,array[
 'application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document','text/plain'])
 on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
create table if not exists public.student_study_room_files_beta(
 id uuid primary key default gen_random_uuid(), room_id uuid not null references public.student_voice_rooms(id),
 uploader_id uuid not null references public.profiles(id), object_path text not null unique,
 file_name text not null, mime_type text not null, file_size bigint not null check(file_size>0),
 created_at timestamptz not null default now()
);
alter table public.student_study_room_files_beta enable row level security;
revoke all on public.student_study_room_files_beta from public,anon,authenticated;
grant select on public.student_study_room_files_beta to authenticated;
drop policy if exists study_files_member_select on public.student_study_room_files_beta;
create policy study_files_member_select on public.student_study_room_files_beta for select to authenticated
 using(student_study_private.active_member(room_id,auth.uid()));

create or replace function student_study_private.object_allowed(path text,uid uuid,writing boolean)
returns boolean language plpgsql stable security definer set search_path=pg_catalog as $$
declare rid uuid; owner uuid;
begin
 if uid is null then return false; end if;
 if path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}[.](pdf|docx|txt)$' then return false; end if;
 begin rid:=split_part(path,'/',1)::uuid; owner:=split_part(path,'/',2)::uuid; exception when invalid_text_representation then return false; end;
 if not exists(select 1 from public.student_voice_rooms where id=rid and study_room_beta) or
    not student_study_private.active_member(rid,uid) then return false; end if;
 if writing then return owner=uid; end if;
 return owner=uid or exists(select 1 from public.student_study_room_files_beta where room_id=rid and object_path=path);
end $$;
revoke all on function student_study_private.object_allowed(text,uuid,boolean) from public,anon;
grant execute on function student_study_private.object_allowed(text,uuid,boolean) to authenticated;
drop policy if exists study_file_insert_beta on storage.objects;
create policy study_file_insert_beta on storage.objects for insert to authenticated
 with check(bucket_id='student-study-files-beta' and student_study_private.object_allowed(name,auth.uid(),true));
drop policy if exists study_file_select_beta on storage.objects;
create policy study_file_select_beta on storage.objects for select to authenticated
 using(bucket_id='student-study-files-beta' and student_study_private.object_allowed(name,auth.uid(),false));

create or replace function public.student_study_room_publish_file_beta(p_room_id uuid,p_path text,p_name text,p_mime text,p_size bigint)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare uid uuid:=auth.uid(); fid uuid; actual bigint; max_size bigint;
begin
 if uid is null or not student_study_private.object_allowed(p_path,uid,true) or split_part(p_path,'/',1)<>p_room_id::text then
   raise exception 'not_room_member'; end if;
 max_size:=case p_mime when 'application/pdf' then 52428800
  when 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' then 20971520
  when 'text/plain' then 8388608 else 0 end;
 if p_size<1 or p_size>max_size or length(trim(coalesce(p_name,''))) not between 1 and 160 then raise exception 'invalid_file'; end if;
 if not ((p_mime='application/pdf' and lower(p_name) like '%.pdf' and p_path like '%.pdf')
  or (p_mime='application/vnd.openxmlformats-officedocument.wordprocessingml.document' and lower(p_name) like '%.docx' and p_path like '%.docx')
  or (p_mime='text/plain' and lower(p_name) like '%.txt' and p_path like '%.txt')) then raise exception 'invalid_file'; end if;
 select (metadata->>'size')::bigint into actual from storage.objects
   where bucket_id='student-study-files-beta' and name=p_path and lower(metadata->>'mimetype')=p_mime;
 if actual is distinct from p_size then raise exception 'file_not_uploaded'; end if;
 insert into public.student_study_room_files_beta(room_id,uploader_id,object_path,file_name,mime_type,file_size)
   values(p_room_id,uid,p_path,left(p_name,160),p_mime,p_size)
   on conflict(object_path) do update set object_path=excluded.object_path returning id into fid;
 return fid;
end $$;
revoke all on function public.student_study_room_publish_file_beta(uuid,text,text,text,bigint) from public,anon;
grant execute on function public.student_study_room_publish_file_beta(uuid,text,text,text,bigint) to authenticated;

-- Cleanup runs every minute using the server clock, not client timers. No content deletion.
create or replace function student_study_private.cleanup()
returns void language plpgsql security definer set search_path=pg_catalog as $$
declare rid uuid;
begin
 for rid in select id from public.student_voice_rooms where study_room_beta and is_active loop
   perform student_study_private.reconcile(rid);
 end loop;
 delete from student_study_private.join_attempts where window_start<now()-interval '1 day';
end $$;
revoke all on function student_study_private.cleanup() from public,anon,authenticated;
select cron.schedule('student-study-room-cleanup-beta','* * * * *','select student_study_private.cleanup();');


-- Only real member changes (join/leave/stage/host role), not heartbeat writes, invalidate room cards.
create or replace function student_study_private.member_changed()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
declare rid uuid;
begin
 if tg_op='DELETE' then rid:=old.room_id; else rid:=new.room_id; end if;
 if tg_op='UPDATE' and row(new.room_role,new.mic_state,new.mic_slot) is not distinct from
    row(old.room_role,old.mic_state,old.mic_slot) then return null; end if;
 update public.student_voice_rooms set updated_at=now() where id=rid and study_room_beta;
 return null;
end $$;
revoke all on function student_study_private.member_changed() from public,anon,authenticated;
drop trigger if exists student_study_member_change_beta on public.student_voice_room_members;
create trigger student_study_member_change_beta after insert or delete or update of room_role,mic_state,mic_slot
 on public.student_voice_room_members for each row execute function student_study_private.member_changed();

-- Realtime changes are just invalidations; every client refreshes through authenticated RPCs.
do $$
declare tab text;
begin
 if exists(select 1 from pg_publication where pubname='supabase_realtime') then
   foreach tab in array array['student_voice_rooms','student_voice_room_members','student_voice_room_feed','student_study_room_files_beta'] loop
     if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=tab) then
       execute format('alter publication supabase_realtime add table public.%I',tab);
     end if;
   end loop;
 end if;
end $$;
commit;

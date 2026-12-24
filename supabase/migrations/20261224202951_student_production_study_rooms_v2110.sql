-- Production v2.11.0 activation: compatible versioned client RPC names.
-- Existing public/legacy rooms and diamond billing are retained. Closed room chat/files are retained
-- for a separate approved retention policy; the scheduled job closes rooms, it does not delete history.
begin;
set local lock_timeout='3s';
set local statement_timeout='45s';
create schema if not exists student_study_private;
revoke all on schema student_study_private from public,anon;
grant usage on schema student_study_private to authenticated;
-- Production-only authorization: scheduler sends time-limited HMAC, not credentials.
create table if not exists student_study_private.production_worker_state (
 id boolean primary key default true check(id), signing_key bytea not null,
 last_request_second bigint not null default 0, last_probe_at timestamptz, last_health_at timestamptz
);
alter table student_study_private.production_worker_state enable row level security;
revoke all on student_study_private.production_worker_state from public,anon,authenticated,service_role;
insert into student_study_private.production_worker_state(id,signing_key)
 values(true,extensions.gen_random_bytes(32)) on conflict(id) do nothing;
create or replace function public.student_study_worker_authorize_v1(p_ts bigint,p_mode text,p_signature text)
returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare accepted boolean;
begin
 if p_mode is null or p_mode not in ('probe','reconcile') or p_ts is null or abs(extract(epoch from clock_timestamp())-p_ts)>90
 or p_signature is null or p_signature!~'^[a-f0-9]{64}$' then return false; end if;
 update student_study_private.production_worker_state set last_request_second=p_ts
 where id and p_ts>last_request_second
 and encode(extensions.hmac(convert_to(p_ts::text||':student-study-production:'||p_mode,'UTF8'),signing_key,'sha256'),'hex')=p_signature
 returning true into accepted;
 return coalesce(accepted,false);
end $$;
revoke all on function public.student_study_worker_authorize_v1(bigint,text,text) from public,anon,authenticated;
grant execute on function public.student_study_worker_authorize_v1(bigint,text,text) to service_role;
create or replace function public.student_study_worker_record_v1(p_mode text)
returns void language plpgsql security definer set search_path=pg_catalog as $$
begin
 if p_mode='probe' then update student_study_private.production_worker_state set last_probe_at=clock_timestamp() where id;
 elsif p_mode='reconcile' then update student_study_private.production_worker_state set last_health_at=clock_timestamp() where id;
 else raise exception 'invalid_mode'; end if;
end $$;
revoke all on function public.student_study_worker_record_v1(text) from public,anon,authenticated;
grant execute on function public.student_study_worker_record_v1(text) to service_role;
create or replace function student_study_private.call_production_worker(p_mode text)
returns bigint language plpgsql security definer set search_path=pg_catalog as $$
declare ts bigint:=floor(extract(epoch from clock_timestamp()))::bigint; sig text; request_id bigint;
begin
 if p_mode is null or p_mode not in ('probe','reconcile') then raise exception 'invalid_mode'; end if;
 select encode(extensions.hmac(convert_to(ts::text||':student-study-production:'||p_mode,'UTF8'),signing_key,'sha256'),'hex')
 into sig from student_study_private.production_worker_state where id;
 select net.http_post(url:='https://mlcbixsyizsuxxfjwrym.supabase.co/functions/v1/study-livekit-production-reconcile',
   headers:=jsonb_build_object('Content-Type','application/json','x-study-timestamp',ts::text,'x-study-mode',p_mode,'x-study-signature',sig),
   body:='{}'::jsonb,timeout_milliseconds:=30000) into request_id;
 return request_id;
end $$;
revoke all on function student_study_private.call_production_worker(text) from public,anon,authenticated,service_role;

alter table public.student_voice_rooms add column if not exists study_room_beta boolean not null default false;
alter table public.student_voice_rooms add column if not exists expires_at timestamptz;
alter table public.student_voice_rooms add column if not exists closed_at timestamptz;
alter table public.student_voice_rooms add column if not exists close_reason text;
alter table public.student_voice_room_members add column if not exists last_seen_at timestamptz not null default now();
-- Membership generations distinguish departed/demoted audio sessions from new joins.
alter table public.student_voice_room_members add column if not exists study_audio_session_id uuid;
-- Existing index verified on the current schema; recreate only if absent in the test DB.
create unique index if not exists student_voice_room_mic_slot_uidx on public.student_voice_room_members(room_id,mic_slot)
 where mic_slot is not null and mic_state in ('requested','speaker');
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

-- Internal target-membership check is not callable by app roles.
create or replace function student_study_private.live_member(rid uuid, uid uuid)
returns boolean language sql stable security definer set search_path=pg_catalog as $$
 select uid is not null and exists(
   select 1 from public.student_voice_rooms r join public.student_voice_room_members m on m.room_id=r.id
   where r.id=rid and m.user_id=uid and r.is_active
     and (not r.study_room_beta or (
       r.expires_at>now() and m.last_seen_at>now()-interval '90 seconds'
       and not exists(select 1 from public.student_voice_room_bans b where b.room_id=rid and b.user_id=uid)))
 );
$$;
revoke all on function student_study_private.live_member(uuid,uuid) from public,anon,authenticated;

create or replace function student_study_private.active_member(rid uuid, uid uuid)
returns boolean language sql stable security definer set search_path=pg_catalog as $$
 select uid is not null and uid=auth.uid() and student_study_private.live_member(rid,uid);
$$;
revoke all on function student_study_private.active_member(uuid,uuid) from public,anon;
grant execute on function student_study_private.active_member(uuid,uuid) to authenticated;

-- Beta mutations lock the room before checking presence. Legacy rooms
-- return false without changing their original behavior.
create or replace function student_study_private.lock_beta_member(rid uuid, uid uuid)
returns boolean language plpgsql security definer set search_path=pg_catalog as $$
begin
 perform 1 from public.student_voice_rooms where id=rid and study_room_beta for update;
 if not found then return false; end if;
 if uid is null or uid is distinct from auth.uid() or not student_study_private.live_member(rid,uid) then
   raise exception 'not_room_member';
 end if;
 return true;
end $$;
revoke all on function student_study_private.lock_beta_member(uuid,uuid) from public,anon,authenticated;

create or replace function student_study_private.audio_identity(uid uuid, generation uuid)
returns text language sql immutable strict security invoker set search_path=pg_catalog as $$
 select 'u_'||replace(uid::text,'-','')||'_s_'||replace(generation::text,'-','');
$$;
revoke all on function student_study_private.audio_identity(uuid,uuid) from public,anon,authenticated;

-- Normalize only rows from a previous isolated Beta draft.
drop trigger if exists student_study_stage_guard_beta on public.student_voice_room_members;
update public.student_voice_room_members m
 set mic_state='listener',mic_slot=null
 from public.student_voice_rooms r
 where m.room_id=r.id and r.study_room_beta and (
   (m.mic_state='listener' and m.mic_slot is not null)
   or (m.mic_state in ('speaker','requested') and (m.mic_slot is null or m.mic_slot<1 or m.mic_slot>r.unlocked_mics))
 );
update public.student_voice_room_members m set study_audio_session_id=gen_random_uuid()
 from public.student_voice_rooms r
 where m.room_id=r.id and r.study_room_beta and m.study_audio_session_id is null;

-- Existing partial unique index enforces one requested/speaker per slot.
-- This Beta-only trigger enforces slot eligibility and fresh audio identity
-- on publish permission changes; never alters legacy rows.
create or replace function student_study_private.enforce_stage()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
declare rr public.student_voice_rooms%rowtype;
begin
 select * into rr from public.student_voice_rooms where id=new.room_id and study_room_beta for update;
 if not found then return new; end if;
 if not rr.is_active or rr.expires_at is null or rr.expires_at<=now() then raise exception 'room_not_found'; end if;
 if new.mic_state='listener' then
   if new.mic_slot is not null then raise exception 'listener_slot_invalid'; end if;
 elsif new.mic_state in ('requested','speaker') then
   if new.mic_slot is null or new.mic_slot<1 or new.mic_slot>rr.unlocked_mics then raise exception 'mic_locked'; end if;
 end if;
 if tg_op='INSERT' then new.study_audio_session_id:=gen_random_uuid();
 elsif old.study_audio_session_id is null or ((old.mic_state='speaker') is distinct from (new.mic_state='speaker')) then
   new.study_audio_session_id:=gen_random_uuid();
 else new.study_audio_session_id:=old.study_audio_session_id;
 end if;
 return new;
end $$;
revoke all on function student_study_private.enforce_stage() from public,anon,authenticated;
drop trigger if exists student_study_stage_guard_beta on public.student_voice_room_members;
create trigger student_study_stage_guard_beta before insert or update
 on public.student_voice_room_members for each row execute function student_study_private.enforce_stage();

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
     and (not exists(select 1 from public.student_voice_rooms r where r.id=p_room_id and r.study_room_beta)
          or student_study_private.live_member(p_room_id,m.user_id))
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
     and (not exists(select 1 from public.student_voice_rooms r where r.id=p_room_id and r.study_room_beta)
          or student_study_private.live_member(p_room_id,m.user_id))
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
 delete from public.student_voice_room_members m where room_id=rid and (
   last_seen_at<=now()-interval '90 seconds'
   or exists(select 1 from public.student_voice_room_bans b where b.room_id=rid and b.user_id=m.user_id)
 );
 get diagnostics removed=row_count;
 if rr.expires_at is null or rr.expires_at<=now() or not exists(select 1 from public.student_voice_room_members where room_id=rid) then
   update public.student_voice_rooms set is_active=false,closed_at=now(),
      close_reason=case when rr.expires_at is null or rr.expires_at<=now() then 'expired' else 'empty' end,updated_at=now() where id=rid;
   delete from public.student_voice_room_members where room_id=rid;
   return;
 end if;
 if not exists(select 1 from public.student_voice_room_members where room_id=rid and user_id=rr.owner_id) then
   select user_id into next_host from public.student_voice_room_members where room_id=rid
     order by case when room_role='moderator' then 0 when mic_state='speaker' then 1 else 2 end,joined_at,user_id limit 1;
   select case when mic_state in ('requested','speaker') and mic_slot between 1 and rr.unlocked_mics then mic_slot end
     into vacant_slot from public.student_voice_room_members where room_id=rid and user_id=next_host;
   if vacant_slot is null then
     select slot into vacant_slot from generate_series(1,rr.unlocked_mics) slot
       where not exists(select 1 from public.student_voice_room_members m where m.room_id=rid and m.mic_slot=slot and m.mic_state in ('requested','speaker')) order by slot limit 1;
   end if;
   update public.student_voice_room_members set room_role='owner',
     mic_state=case when vacant_slot is not null then 'speaker' else 'listener' end,mic_slot=vacant_slot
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
 if not exists(select 1 from student_study_private.production_worker_state where id and last_probe_at is not null and last_health_at>clock_timestamp()-interval '4 minutes') then raise exception 'study_audio_not_ready'; end if;
 if not exists(select 1 from public.student_beta_feature_controls_v1 where feature_key='rooms' and availability='ACTIVE') then raise exception 'rooms_disabled'; end if;
 if length(trim(coalesce(p_title,''))) not between 3 and 60 or length(trim(coalesce(p_topic,''))) not between 1 and 240 then
   raise exception 'invalid_room_title_topic'; end if;
 if p_password is not null and (length(p_password)<8 or octet_length(p_password)>64) then raise exception 'invalid_room_password'; end if;
 select creation_price_diamonds into quoted_price from public.student_voice_room_settings where id=1 for share;
 if public.student_voice_is_teacher_or_admin_v24(uid) then quoted_price:=0; end if;
 if quoted_price is distinct from p_expected_price then raise exception 'room_price_changed'; end if;
 -- Retain existing teacher/admin exemption and student diamond transaction.
 rid:=public.student_voice_room_create_v24(trim(p_title),trim(p_topic));
 update public.student_voice_rooms set study_room_beta=true,is_locked=p_password is not null,
   livekit_room_name='student-study-beta-'||replace(gen_random_uuid()::text,'-',''),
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
 if rr.expires_at is null or rr.expires_at<=now() then perform student_study_private.reconcile(p_room_id); return 'room_not_found'; end if;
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
   if not student_study_private.live_member(p_room_id,uid) then return jsonb_build_object('active',false,'reason','not_room_member'); end if;
   update public.student_voice_room_members set last_seen_at=now() where room_id=p_room_id and user_id=uid;
 end if;
 select * into m from public.student_voice_room_members where room_id=p_room_id and user_id=uid;
 if not found then return jsonb_build_object('active',false,'reason','not_room_member'); end if;
 return jsonb_build_object('active',true,'owner_id',rr.owner_id,'room_role',m.room_role,'mic_state',m.mic_state,
   'member_count',(select count(*) from public.student_voice_room_members where room_id=p_room_id),
   'expires_at',rr.expires_at,'study_room_beta',rr.study_room_beta,'unlocked_mics',rr.unlocked_mics,'mic_slot',m.mic_slot);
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
 if rr.is_active and not student_study_private.live_member(p_room_id,uid) then raise exception 'not_room_member'; end if;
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
      and (not r.study_room_beta or student_study_private.live_member(r.id,m.user_id))) member_count,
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
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare uid uuid:=auth.uid(); r public.student_voice_rooms%rowtype; m public.student_voice_room_members%rowtype;
  beta boolean;
begin
 if uid is null then raise exception 'auth_required'; end if;
 beta:=student_study_private.lock_beta_member(p_room_id,uid);
 select * into r from public.student_voice_rooms where id=p_room_id;
 if not found or not r.is_active then raise exception 'room_not_found'; end if;
 select * into m from public.student_voice_room_members where room_id=p_room_id and user_id=uid;
 if not found then raise exception 'not_room_member'; end if;
 if beta then
   if m.study_audio_session_id is null then raise exception 'invalid_audio_session'; end if;
   return jsonb_build_object('room_name',r.livekit_room_name,'room_role',m.room_role,'mic_state',m.mic_state,
     'can_publish',coalesce(m.mic_state='speaker' and m.mic_slot between 1 and r.unlocked_mics,false),
     'study_room_beta',true,'expires_at',r.expires_at,
     'audio_identity',student_study_private.audio_identity(uid,m.study_audio_session_id));
 end if;
 return jsonb_build_object('room_name',r.livekit_room_name,'room_role',m.room_role,'mic_state',m.mic_state,
   'can_publish',m.mic_state='speaker' or m.room_role in ('owner','moderator'),'study_room_beta',false);
end $function$;


CREATE OR REPLACE FUNCTION public.student_voice_room_can_manage_v24(p_room_id uuid,p_uid uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
 select exists(select 1 from public.student_voice_room_members m join public.student_voice_rooms r on r.id=m.room_id
   where m.room_id=p_room_id and m.user_id=p_uid and m.room_role in ('owner','moderator')
     and (not r.study_room_beta or student_study_private.live_member(p_room_id,p_uid)))
$function$;

CREATE OR REPLACE FUNCTION public.student_voice_room_react_v26(p_room_id uuid, p_feed_id uuid, p_reaction text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare existing text;
begin
 if auth.uid() is null then raise exception 'auth_required'; end if;
 perform student_study_private.lock_beta_member(p_room_id,auth.uid());
 if p_reaction not in ('❤️','👍','😂','🔥','👏') then raise exception 'invalid_reaction'; end if;
 if not exists(select 1 from public.student_voice_room_members where room_id=p_room_id and user_id=auth.uid()) then raise exception 'not_room_member'; end if;
 if not exists(select 1 from public.student_voice_room_feed where id=p_feed_id and room_id=p_room_id and kind='message') then raise exception 'message_not_found'; end if;
 select reaction into existing from public.student_voice_room_reactions where feed_id=p_feed_id and user_id=auth.uid();
 if existing=p_reaction then
   delete from public.student_voice_room_reactions where feed_id=p_feed_id and user_id=auth.uid();
 else
   insert into public.student_voice_room_reactions(feed_id,user_id,reaction) values(p_feed_id,auth.uid(),p_reaction)
   on conflict(feed_id,user_id) do update set reaction=excluded.reaction,created_at=now();
 end if;
end $function$;

CREATE OR REPLACE FUNCTION public.student_voice_room_message_v26(p_room_id uuid, p_message text, p_reply_to_id uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare msg text:=trim(coalesce(p_message,''));
begin
 if auth.uid() is null then raise exception 'auth_required'; end if;
 perform student_study_private.lock_beta_member(p_room_id,auth.uid());
 if length(msg)<1 or length(msg)>500 then raise exception 'invalid_message'; end if;
 if not exists(select 1 from public.student_voice_room_members where room_id=p_room_id and user_id=auth.uid()) then raise exception 'not_room_member'; end if;
 if exists(select 1 from public.student_voice_room_feed where room_id=p_room_id and user_id=auth.uid() and kind='message' and created_at>now()-interval '700 milliseconds') then raise exception 'slow_down'; end if;
 if p_reply_to_id is not null and not exists(select 1 from public.student_voice_room_feed where id=p_reply_to_id and room_id=p_room_id and kind='message') then raise exception 'invalid_reply'; end if;
 insert into public.student_voice_room_feed(room_id,user_id,kind,message,reply_to_id) values(p_room_id,auth.uid(),'message',msg,p_reply_to_id);
end $function$;

CREATE OR REPLACE FUNCTION public.student_voice_room_request_mic_v25(p_room_id uuid, p_slot integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare unlocked integer;
begin
 if auth.uid() is null then raise exception 'auth_required'; end if;
 perform student_study_private.lock_beta_member(p_room_id,auth.uid());
 select unlocked_mics into unlocked from public.student_voice_rooms where id=p_room_id and is_active=true;
 if unlocked is null then raise exception 'room_not_found'; end if;
 if p_slot<1 or p_slot>unlocked then raise exception 'mic_locked'; end if;
 if exists(select 1 from public.student_voice_room_members where room_id=p_room_id and mic_slot=p_slot and mic_state in ('requested','speaker') and user_id<>auth.uid()) then raise exception 'mic_occupied'; end if;
 update public.student_voice_room_members set mic_state='requested',mic_slot=p_slot where room_id=p_room_id and user_id=auth.uid();
 if not found then raise exception 'not_room_member'; end if;
end $function$;


-- Guard every older auth-callable Beta mutation; preserve original Stable body.
CREATE OR REPLACE FUNCTION public.student_voice_room_set_mic_v25(p_room_id uuid,p_user_id uuid,p_allow boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare actor uuid:=auth.uid(); beta boolean; rr public.student_voice_rooms%rowtype;
 target public.student_voice_room_members%rowtype;
begin
 if actor is null then raise exception 'auth_required'; end if;
 beta:=student_study_private.lock_beta_member(p_room_id,actor);
 if not public.current_user_is_admin() and not public.student_voice_room_can_manage_v24(p_room_id,actor) then raise exception 'manager_required'; end if;
 if beta then
   select * into rr from public.student_voice_rooms where id=p_room_id;
   if p_allow is null or not student_study_private.live_member(p_room_id,p_user_id) then raise exception 'member_not_found'; end if;
   select * into target from public.student_voice_room_members where room_id=p_room_id and user_id=p_user_id;
   if not found then raise exception 'member_not_found'; end if;
   if p_allow then
     if target.mic_state not in ('requested','speaker') or target.mic_slot is null
       or target.mic_slot<1 or target.mic_slot>rr.unlocked_mics then raise exception 'mic_slot_required'; end if;
     update public.student_voice_room_members set mic_state='speaker' where room_id=p_room_id and user_id=p_user_id;
   else
     update public.student_voice_room_members set mic_state='listener',mic_slot=null where room_id=p_room_id and user_id=p_user_id;
   end if;
   return;
 end if;
 update public.student_voice_room_members set mic_state=case when p_allow then 'speaker' else 'listener' end where room_id=p_room_id and user_id=p_user_id;
 if not found then raise exception 'member_not_found'; end if;
end;$function$;

CREATE OR REPLACE FUNCTION public.student_voice_room_set_mic_v24(p_room_id uuid, p_user_id uuid, p_allow boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare max_sp integer; speakers integer;
begin
 if exists(select 1 from public.student_voice_rooms where id=p_room_id and study_room_beta) then
   perform public.student_voice_room_set_mic_v25(p_room_id,p_user_id,p_allow); return;
 end if;
 if not public.student_voice_room_can_manage_v24(p_room_id,auth.uid()) then raise exception 'manager_required'; end if;
 select max_speakers into max_sp from public.student_voice_room_settings where id=1;
 select count(*) into speakers from public.student_voice_room_members where room_id=p_room_id and mic_state='speaker';
 if p_allow and speakers>=max_sp then raise exception 'speaker_limit'; end if;
 update public.student_voice_room_members set mic_state=case when p_allow then 'speaker' else 'listener' end where room_id=p_room_id and user_id=p_user_id;
end $function$;

CREATE OR REPLACE FUNCTION public.student_voice_room_request_mic_v24(p_room_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
 if exists(select 1 from public.student_voice_rooms where id=p_room_id and study_room_beta) then raise exception 'study_room_upgrade_required'; end if;
 update public.student_voice_room_members set mic_state='requested' where room_id=p_room_id and user_id=auth.uid() and mic_state='listener';
 if not found then raise exception 'not_room_member'; end if;
end $function$;

CREATE OR REPLACE FUNCTION public.student_voice_room_message_v25(p_room_id uuid, p_message text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare msg text:=trim(coalesce(p_message,''));
begin
 if auth.uid() is null then raise exception 'auth_required'; end if;
 perform student_study_private.lock_beta_member(p_room_id,auth.uid());
 if length(msg)<1 or length(msg)>500 then raise exception 'invalid_message'; end if;
 if not exists(select 1 from public.student_voice_room_members where room_id=p_room_id and user_id=auth.uid()) then raise exception 'not_room_member'; end if;
 if exists(select 1 from public.student_voice_room_feed where room_id=p_room_id and user_id=auth.uid() and kind='message' and created_at>now()-interval '1 second') then raise exception 'slow_down'; end if;
 insert into public.student_voice_room_feed(room_id,user_id,kind,message) values(p_room_id,auth.uid(),'message',msg);
end $function$;

CREATE OR REPLACE FUNCTION public.student_voice_room_send_gift_v24(p_room_id uuid, p_pack_id uuid, p_recipient_id uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare uid uuid:=auth.uid(); price integer; bal integer; enabled boolean;
begin
 if exists(select 1 from public.student_voice_rooms where id=p_room_id and study_room_beta) then raise exception 'study_room_upgrade_required'; end if;
 if not exists(select 1 from public.student_voice_room_members where room_id=p_room_id and user_id=uid) then raise exception 'not_room_member'; end if;
 select gifts_enabled into enabled from public.student_voice_room_settings where id=1; if not enabled then raise exception 'gifts_disabled'; end if;
 select diamonds into price from public.student_voice_room_gift_packs where id=p_pack_id and is_active=true; if price is null then raise exception 'gift_not_found'; end if;
 if p_recipient_id is not null and not exists(select 1 from public.student_voice_room_members where room_id=p_room_id and user_id=p_recipient_id) then raise exception 'recipient_not_in_room'; end if;
 insert into public.store_user_diamonds(user_id,balance) values(uid,0) on conflict(user_id) do nothing;
 select balance into bal from public.store_user_diamonds where user_id=uid for update; if bal<price then raise exception 'insufficient_diamonds'; end if;
 update public.store_user_diamonds set balance=balance-price where user_id=uid;
 insert into public.student_voice_room_transactions(user_id,room_id,kind,diamonds,target_user_id,metadata) values(uid,p_room_id,'gift',price,p_recipient_id,jsonb_build_object('pack_id',p_pack_id,'scope',case when p_recipient_id is null then 'all' else 'user' end));
end $function$;

CREATE OR REPLACE FUNCTION public.student_voice_room_send_gift_v25(p_room_id uuid, p_pack_id uuid, p_recipient_id uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare uid uuid:=auth.uid(); price integer; bal integer; enabled boolean; em text; gift_name text;
begin
 if exists(select 1 from public.student_voice_rooms where id=p_room_id and study_room_beta) then raise exception 'study_room_upgrade_required'; end if;
 if not exists(select 1 from public.student_voice_room_members where room_id=p_room_id and user_id=uid) then raise exception 'not_room_member'; end if;
 select gifts_enabled into enabled from public.student_voice_room_settings where id=1; if not enabled then raise exception 'gifts_disabled'; end if;
 select diamonds,icon_key,name into price,em,gift_name from public.student_voice_room_gift_packs where id=p_pack_id and is_active=true; if price is null then raise exception 'gift_not_found'; end if;
 if p_recipient_id is not null and not exists(select 1 from public.student_voice_room_members where room_id=p_room_id and user_id=p_recipient_id) then raise exception 'recipient_not_in_room'; end if;
 insert into public.store_user_diamonds(user_id,balance) values(uid,0) on conflict(user_id) do nothing;
 select balance into bal from public.store_user_diamonds where user_id=uid for update; if bal<price then raise exception 'insufficient_diamonds'; end if;
 update public.store_user_diamonds set balance=balance-price where user_id=uid;
 insert into public.student_voice_room_transactions(user_id,room_id,kind,diamonds,target_user_id,metadata) values(uid,p_room_id,'gift',price,p_recipient_id,jsonb_build_object('pack_id',p_pack_id,'scope',case when p_recipient_id is null then 'all' else 'user' end));
 insert into public.student_voice_room_feed(room_id,user_id,kind,target_user_id,message,gift_emoji) values(p_room_id,uid,'gift',p_recipient_id,gift_name,em);
end $function$;

CREATE OR REPLACE FUNCTION public.student_voice_room_send_gift_v26(p_room_id uuid, p_pack_id uuid, p_recipient_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
 uid uuid:=auth.uid(); price integer; bal integer; enabled boolean; em text; gift_name text; room_owner uuid;
 recipient_share integer; owner_share integer; app_share integer; n integer; each_share integer; remainder integer; txid uuid;
 r record; beta boolean;
begin
 if uid is null then raise exception 'auth_required'; end if;
 beta:=student_study_private.lock_beta_member(p_room_id,uid);
 if beta then perform student_study_private.reconcile(p_room_id); end if;
 if not exists(select 1 from public.student_voice_room_members where room_id=p_room_id and user_id=uid) then raise exception 'not_room_member'; end if;
 select r.owner_id into room_owner from public.student_voice_rooms r where id=p_room_id and is_active=true for update;
 if room_owner is null then raise exception 'room_not_found'; end if;
 select gifts_enabled into enabled from public.student_voice_room_settings where id=1; if not enabled then raise exception 'gifts_disabled'; end if;
 select diamonds,icon_key,name into price,em,gift_name from public.student_voice_room_gift_packs where id=p_pack_id and is_active=true; if price is null then raise exception 'gift_not_found'; end if;
 if p_recipient_id=uid then raise exception 'cannot_gift_self'; end if;
 if p_recipient_id is not null and not exists(select 1 from public.student_voice_room_members where room_id=p_room_id and user_id=p_recipient_id and (not beta or student_study_private.live_member(p_room_id,p_recipient_id))) then raise exception 'recipient_not_in_room'; end if;
 insert into public.store_user_diamonds(user_id,balance) values(uid,0) on conflict(user_id) do nothing;
 select balance into bal from public.store_user_diamonds where user_id=uid for update;
 if bal<price then raise exception 'insufficient_diamonds'; end if;
 update public.store_user_diamonds set balance=balance-price where user_id=uid;
 recipient_share:=price/3; owner_share:=price/3; app_share:=price-recipient_share-owner_share;
 insert into public.student_voice_room_transactions(user_id,room_id,kind,diamonds,target_user_id,metadata)
 values(uid,p_room_id,'gift',price,p_recipient_id,jsonb_build_object('pack_id',p_pack_id,'scope',case when p_recipient_id is null then 'all' else 'user' end,'recipient_share',recipient_share,'owner_share',owner_share,'app_share',app_share)) returning id into txid;

 if owner_share>0 then
   insert into public.store_user_diamonds(user_id,balance) values(room_owner,owner_share)
   on conflict(user_id) do update set balance=public.store_user_diamonds.balance+excluded.balance;
   insert into public.student_voice_room_gift_distributions(transaction_id,room_id,sender_id,beneficiary_type,beneficiary_user_id,diamonds)
   values(txid,p_room_id,uid,'room_owner',room_owner,owner_share);
 end if;

 if p_recipient_id is not null then
   if recipient_share>0 then
     insert into public.store_user_diamonds(user_id,balance) values(p_recipient_id,recipient_share)
     on conflict(user_id) do update set balance=public.store_user_diamonds.balance+excluded.balance;
     insert into public.student_voice_room_gift_distributions(transaction_id,room_id,sender_id,beneficiary_type,beneficiary_user_id,diamonds)
     values(txid,p_room_id,uid,'recipient',p_recipient_id,recipient_share);
   end if;
 else
   select count(*) into n from public.student_voice_room_members where room_id=p_room_id and user_id<>uid and (not beta or student_study_private.live_member(p_room_id,user_id));
   if n<=0 then raise exception 'no_recipients'; end if;
   each_share:=recipient_share/n; remainder:=recipient_share-(each_share*n); app_share:=app_share+remainder;
   if each_share>0 then
     for r in select user_id from public.student_voice_room_members where room_id=p_room_id and user_id<>uid and (not beta or student_study_private.live_member(p_room_id,user_id)) loop
       insert into public.store_user_diamonds(user_id,balance) values(r.user_id,each_share)
       on conflict(user_id) do update set balance=public.store_user_diamonds.balance+excluded.balance;
       insert into public.student_voice_room_gift_distributions(transaction_id,room_id,sender_id,beneficiary_type,beneficiary_user_id,diamonds)
       values(txid,p_room_id,uid,'recipient',r.user_id,each_share);
     end loop;
   end if;
 end if;

 if app_share>0 then
   update public.student_app_diamond_treasury set balance=balance+app_share,updated_at=now() where id=1;
   insert into public.student_voice_room_gift_distributions(transaction_id,room_id,sender_id,beneficiary_type,beneficiary_user_id,diamonds)
   values(txid,p_room_id,uid,'app',null,app_share);
 end if;
 update public.student_voice_room_transactions
 set metadata=metadata||jsonb_build_object('recipient_share',recipient_share,'owner_share',owner_share,'app_share',app_share)
 where id=txid;
 insert into public.student_voice_room_feed(room_id,user_id,kind,target_user_id,message,gift_emoji) values(p_room_id,uid,'gift',p_recipient_id,gift_name,em);
 return jsonb_build_object('price',price,'recipient_share',recipient_share,'owner_share',owner_share,'app_share',app_share);
end $function$;

CREATE OR REPLACE FUNCTION public.student_voice_room_manage_member_v28(p_room_id uuid, p_user_id uuid, p_action text, p_reason text DEFAULT ''::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare actor uuid := auth.uid(); actor_role text; target_role text; act text := lower(trim(coalesce(p_action,''))); is_admin boolean := public.current_user_is_admin(); beta boolean;
begin
 if actor is null then raise exception 'auth_required'; end if;
 beta:=student_study_private.lock_beta_member(p_room_id,actor);
 if beta and not student_study_private.live_member(p_room_id,p_user_id) then raise exception 'member_not_found'; end if;
 if actor=p_user_id then raise exception 'cannot_manage_self'; end if;
 if not is_admin and not public.student_voice_room_can_manage_v24(p_room_id,actor) then raise exception 'manager_required'; end if;
 select room_role into actor_role from public.student_voice_room_members where room_id=p_room_id and user_id=actor;
 select room_role into target_role from public.student_voice_room_members where room_id=p_room_id and user_id=p_user_id;
 if target_role is null then raise exception 'member_not_found'; end if;
 if target_role='owner' then raise exception 'cannot_manage_owner'; end if;
 if not is_admin and actor_role='moderator' and target_role='moderator' then raise exception 'owner_required'; end if;
 if act='remove_mic' then
   update public.student_voice_room_members set mic_state='listener', mic_slot=null where room_id=p_room_id and user_id=p_user_id;
 elsif act='kick' then
   delete from public.student_voice_room_members where room_id=p_room_id and user_id=p_user_id;
 elsif act='ban' then
   if not is_admin and actor_role<>'owner' then raise exception 'owner_required'; end if;
   insert into public.student_voice_room_bans(room_id,user_id,banned_by,reason) values(p_room_id,p_user_id,actor,left(coalesce(p_reason,''),240)) on conflict(room_id,user_id) do update set banned_by=excluded.banned_by, reason=excluded.reason, created_at=now();
   delete from public.student_voice_room_members where room_id=p_room_id and user_id=p_user_id;
 else raise exception 'invalid_room_action'; end if;
end;$function$;

CREATE OR REPLACE FUNCTION public.student_voice_room_leave_v24(p_room_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
 if exists(select 1 from public.student_voice_rooms where id=p_room_id and study_room_beta) then
   perform public.student_study_room_leave_beta(p_room_id); return;
 end if;
 if auth.uid() is null then return; end if;
 if exists(select 1 from public.student_voice_room_members where room_id=p_room_id and user_id=auth.uid() and room_role='owner') then return; end if;
 delete from public.student_voice_room_members where room_id=p_room_id and user_id=auth.uid();
end $function$;

CREATE OR REPLACE FUNCTION public.student_voice_room_leave_v27(p_room_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  uid uuid:=auth.uid();
  owner_row boolean:=false;
begin
 if exists(select 1 from public.student_voice_rooms where id=p_room_id and study_room_beta) then
   perform public.student_study_room_leave_beta(p_room_id); return;
 end if;
  if uid is null then return; end if;

  select exists(
    select 1 from public.student_voice_room_members
    where room_id=p_room_id and user_id=uid and room_role='owner'
  ) into owner_row;

  update public.student_voice_room_members
     set mic_state='listener', mic_slot=null
   where room_id=p_room_id and user_id=uid;

  if not owner_row then
    delete from public.student_voice_room_members
     where room_id=p_room_id and user_id=uid;
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.student_voice_room_unlock_mic_v25(p_room_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare uid uuid:=auth.uid(); unlocked integer; price integer; new_balance bigint; is_admin boolean:=public.current_user_is_admin();
begin
 perform student_study_private.lock_beta_member(p_room_id,auth.uid());
 if uid is null then raise exception 'auth_required'; end if;
 select unlocked_mics into unlocked from public.student_voice_rooms where id=p_room_id and owner_id=uid for update;
 if unlocked is null then raise exception 'owner_required'; end if;
 if unlocked>=10 then raise exception 'all_mics_unlocked'; end if;
 select extra_mic_price_diamonds into price from public.student_voice_room_settings where id=1;
 if price is null then raise exception 'mic_price_not_configured'; end if;
 if is_admin then new_balance := (select coalesce(balance,0) from public.store_user_diamonds where user_id=uid); else new_balance := public.store_wallet_debit(uid,price::bigint,'voice_room_mic_unlock','شراء مايك إضافي للغرفة','voice_room',p_room_id,'mic_unlock:'||p_room_id::text||':'||(unlocked+1)::text); end if;
 update public.student_voice_rooms set unlocked_mics=unlocked_mics+1,updated_at=now() where id=p_room_id returning unlocked_mics into unlocked;
 insert into public.student_voice_room_transactions(user_id,room_id,kind,diamonds,metadata) values(uid,p_room_id,'mic_unlock',case when is_admin then 0 else price end,jsonb_build_object('unlocked_mics',unlocked,'admin_free',is_admin,'balance_after',new_balance));
 return jsonb_build_object('unlocked_mics',unlocked,'diamonds',case when is_admin then 0 else price end,'new_balance',new_balance);
end;$function$;

CREATE OR REPLACE FUNCTION public.student_voice_room_upgrade_v24(p_room_id uuid, p_target_capacity integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare uid uuid:=auth.uid(); current_cap integer; price integer; bal integer;
begin
 perform student_study_private.lock_beta_member(p_room_id,auth.uid());
 select capacity into current_cap from public.student_voice_rooms where id=p_room_id and owner_id=uid for update;
 if current_cap is null then raise exception 'owner_required'; end if;
 if p_target_capacity<=current_cap then raise exception 'invalid_capacity'; end if;
 select diamonds into price from public.student_voice_room_capacity_tiers where capacity=p_target_capacity and is_active=true;
 if price is null then raise exception 'tier_not_available'; end if;
 insert into public.store_user_diamonds(user_id,balance) values(uid,0) on conflict(user_id) do nothing;
 select balance into bal from public.store_user_diamonds where user_id=uid for update;
 if bal<price then raise exception 'insufficient_diamonds'; end if;
 update public.store_user_diamonds set balance=balance-price where user_id=uid;
 update public.student_voice_rooms set capacity=p_target_capacity,updated_at=now() where id=p_room_id;
 insert into public.student_voice_room_transactions(user_id,room_id,kind,diamonds,metadata) values(uid,p_room_id,'capacity_upgrade',price,jsonb_build_object('from',current_cap,'to',p_target_capacity));
end $function$;

CREATE OR REPLACE FUNCTION public.student_voice_room_background_apply_v25(p_room_id uuid, p_background_id uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare uid uuid:=auth.uid(); price integer;
begin
 perform student_study_private.lock_beta_member(p_room_id,auth.uid());
 if not exists(select 1 from public.student_voice_rooms where id=p_room_id and owner_id=uid) then raise exception 'owner_required'; end if;
 if p_background_id is not null then
   select diamonds into price from public.student_voice_room_backgrounds where id=p_background_id and is_active=true;
   if price is null then raise exception 'background_not_found'; end if;
   if price>0 and not exists(select 1 from public.student_voice_room_background_ownership where user_id=uid and background_id=p_background_id) then raise exception 'background_not_owned'; end if;
 end if;
 update public.student_voice_rooms set background_id=p_background_id,custom_background_url=null,updated_at=now() where id=p_room_id;
end $function$;

CREATE OR REPLACE FUNCTION public.student_voice_room_background_custom_v26(p_room_id uuid, p_image_url text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u text:=nullif(trim(coalesce(p_image_url,'')),'');
begin
 perform student_study_private.lock_beta_member(p_room_id,auth.uid());
 if auth.uid() is null then raise exception 'auth_required'; end if;
 if not exists(select 1 from public.student_voice_rooms where id=p_room_id and owner_id=auth.uid()) then raise exception 'owner_required'; end if;
 if u is not null and u !~ '^https://' then raise exception 'invalid_background_url'; end if;
 update public.student_voice_rooms set custom_background_url=u,background_id=case when u is null then background_id else null end,updated_at=now() where id=p_room_id;
end $function$;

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
 perform student_study_private.lock_beta_member(p_room_id,uid);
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

-- Server-only reconciliation snapshot. Only an actual, isolated Beta LiveKit
-- room name can be supplied by the worker. Closed/expired DB rows are persistent
-- tombstones, so even recreated LiveKit sessions are removed on subsequent sweeps.
-- Nothing in this RPC returns password hashes or exposes the provider credentials.
create or replace function public.student_study_audio_snapshot_beta(p_room_names text[])
returns jsonb language sql stable security definer set search_path=pg_catalog as $$
 select coalesce(jsonb_agg(jsonb_build_object(
   'room_name',r.livekit_room_name,
   'active',r.is_active and r.expires_at>now(),
   'members',coalesce((select jsonb_agg(jsonb_build_object(
     'identity',student_study_private.audio_identity(m.user_id,m.study_audio_session_id),
     'can_publish',coalesce(m.mic_state='speaker' and m.mic_slot between 1 and r.unlocked_mics,false)
   )) from public.student_voice_room_members m where m.room_id=r.id and m.study_audio_session_id is not null
      and student_study_private.live_member(r.id,m.user_id)),'[]'::jsonb)
 )),'[]'::jsonb)
 from public.student_voice_rooms r
 where r.study_room_beta and r.livekit_room_name ~ '^student-study-beta-[0-9a-f]{32}$'
   and coalesce(cardinality(p_room_names),0) between 1 and 100 and r.livekit_room_name=any(p_room_names)
$$;
revoke all on function public.student_study_audio_snapshot_beta(text[]) from public,anon,authenticated;
grant execute on function public.student_study_audio_snapshot_beta(text[]) to service_role;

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

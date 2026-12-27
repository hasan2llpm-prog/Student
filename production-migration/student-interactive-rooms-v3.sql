-- Isolated interactive voice rooms. Legacy social and voice rooms untouched.
create schema if not exists student_rooms_v3_private;
revoke all on schema student_rooms_v3_private from public,anon,authenticated;
grant usage on schema student_rooms_v3_private to authenticated,service_role;
create table if not exists public.student_rooms_v3 (
 id uuid primary key default gen_random_uuid(), name text not null check(char_length(name) between 1 and 80),
 created_by uuid not null references auth.users(id) on delete cascade,
 is_private boolean not null default false, created_at timestamptz not null default now(),
 last_opened_at timestamptz not null default now(),
 expires_at timestamptz not null default (now()+interval '7 days'),
 mic_approval_required boolean not null default false,
 member_count integer not null default 0 check(member_count>=0), channel_epoch integer not null default 1
);
create table if not exists public.student_rooms_v3_members (
 room_id uuid not null references public.student_rooms_v3(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 display_name text not null, avatar_url text, muted boolean not null default false,
 seat integer check(seat between 0 and 11), expires_at timestamptz not null default (now()+interval '120 seconds'),
 is_owner boolean not null default false, audio_identity text not null unique,
 primary key(room_id,user_id), unique(room_id,seat)
);
create table if not exists public.student_rooms_v3_mic_requests(
 room_id uuid not null, user_id uuid not null, seat integer not null check(seat between 0 and 11),
 created_at timestamptz not null default now(), primary key(room_id,user_id),
 foreign key(room_id,user_id) references public.student_rooms_v3_members(room_id,user_id) on delete cascade
);
alter table public.student_rooms_v3_mic_requests enable row level security;
revoke all on public.student_rooms_v3_mic_requests from public,anon,authenticated;
grant select on public.student_rooms_v3_mic_requests to authenticated,service_role;
create table if not exists student_rooms_v3_private.passwords(room_id uuid primary key references public.student_rooms_v3(id) on delete cascade, hash text not null);
create table if not exists student_rooms_v3_private.bans(room_id uuid references public.student_rooms_v3(id) on delete cascade,user_id uuid not null,mute_only boolean not null default false,primary key(room_id,user_id));
create table if not exists student_rooms_v3_private.attempts(room_id uuid references public.student_rooms_v3(id) on delete cascade,user_id uuid not null,attempts integer not null default 0,window_start timestamptz not null default now(),primary key(room_id,user_id));
create table if not exists student_rooms_v3_private.chat_rate(room_id uuid references public.student_rooms_v3(id) on delete cascade,user_id uuid not null,last_sent timestamptz not null default now(),primary key(room_id,user_id));
create unique index if not exists student_rooms_v3_one_owner on public.student_rooms_v3(created_by);
create index if not exists student_rooms_v3_expiry on public.student_rooms_v3(expires_at);
create index if not exists student_rooms_v3_members_expiry on public.student_rooms_v3_members(room_id,expires_at);
create index if not exists student_rooms_v3_members_user on public.student_rooms_v3_members(user_id);
alter table public.student_rooms_v3 enable row level security;
alter table public.student_rooms_v3_members enable row level security;
alter table student_rooms_v3_private.passwords enable row level security;
alter table student_rooms_v3_private.bans enable row level security;
alter table student_rooms_v3_private.attempts enable row level security;
alter table student_rooms_v3_private.chat_rate enable row level security;
revoke all on all tables in schema student_rooms_v3_private from public,anon,authenticated;
revoke all on public.student_rooms_v3,public.student_rooms_v3_members from public,anon,authenticated;
grant select on public.student_rooms_v3,public.student_rooms_v3_members to authenticated,service_role;
insert into public.student_preview_flags_v1(feature_key,name,description,state,message)
values('rooms','الغرف الصوتية','غرف صوتية تفاعلية مع LiveKit','hidden','قريباً')
on conflict(feature_key) do nothing;
create or replace function student_rooms_v3_private.enabled() returns boolean language sql stable security definer set search_path='' as $$
select exists(select 1 from public.student_preview_flags_v1 where feature_key='rooms' and (state='active' or (state='scheduled' and launch_at<=now())))
$$;
create or replace function student_rooms_v3_private.eligible(p_user uuid) returns boolean language sql stable security definer set search_path='' as $$
select p_user is not null and exists(select 1 from auth.users u join public.profiles p on p.id=u.id where u.id=p_user and (u.banned_until is null or u.banned_until<=now()) and p.account_status in ('public','private'))
$$;
create or replace function student_rooms_v3_private.active_member(p_room uuid,p_user uuid) returns boolean language sql stable security definer set search_path='' as $$
select student_rooms_v3_private.enabled() and student_rooms_v3_private.eligible(p_user) and exists(select 1 from public.student_rooms_v3_members m join public.student_rooms_v3 r on r.id=m.room_id where m.room_id=p_room and m.user_id=p_user and m.expires_at>now() and r.expires_at>now() and not exists(select 1 from student_rooms_v3_private.bans b where b.room_id=p_room and b.user_id=p_user and not b.mute_only))
$$;
create or replace function student_rooms_v3_private.allowed_topic(p_topic text) returns boolean language sql stable security definer set search_path='' as $$
select exists(select 1 from public.student_rooms_v3 r where p_topic='room_v3_'||r.id::text||'_'||r.channel_epoch::text and student_rooms_v3_private.active_member(r.id,auth.uid()))
$$;
revoke all on all functions in schema student_rooms_v3_private from public,anon,authenticated;
grant execute on function student_rooms_v3_private.enabled(),student_rooms_v3_private.eligible(uuid),student_rooms_v3_private.active_member(uuid,uuid),student_rooms_v3_private.allowed_topic(text) to authenticated;
drop policy if exists student_rooms_v3_list on public.student_rooms_v3;
create policy student_rooms_v3_list on public.student_rooms_v3 for select to authenticated using (expires_at>now() and (select student_rooms_v3_private.enabled()) and student_rooms_v3_private.eligible((select auth.uid())));
drop policy if exists student_rooms_v3_requests on public.student_rooms_v3_mic_requests;
create policy student_rooms_v3_requests on public.student_rooms_v3_mic_requests for select to authenticated using (student_rooms_v3_private.active_member(room_id,(select auth.uid())) and (user_id=(select auth.uid()) or exists(select 1 from public.student_rooms_v3 r where r.id=room_id and r.created_by=(select auth.uid()))));
drop policy if exists student_rooms_v3_roster on public.student_rooms_v3_members;
create policy student_rooms_v3_roster on public.student_rooms_v3_members for select to authenticated using (expires_at>now() and student_rooms_v3_private.active_member(room_id,(select auth.uid())));
-- Client cannot publish chat, only presence; server emits canonical identity.
drop policy if exists student_rooms_v3_rt_read on realtime.messages;
create policy student_rooms_v3_rt_read on realtime.messages for select to authenticated using (extension in ('broadcast','presence') and student_rooms_v3_private.allowed_topic((select realtime.topic())));
drop policy if exists student_rooms_v3_rt_presence on realtime.messages;
create policy student_rooms_v3_rt_presence on realtime.messages for insert to authenticated with check (extension='presence' and student_rooms_v3_private.allowed_topic((select realtime.topic())));
-- Restrictive policies also protect v3 against future generic permissive rules.
drop policy if exists student_rooms_v3_rt_guard_read on realtime.messages;
create policy student_rooms_v3_rt_guard_read on realtime.messages as restrictive for select to authenticated using ((select realtime.topic()) not like 'room_v3_%' or student_rooms_v3_private.allowed_topic((select realtime.topic())));
drop policy if exists student_rooms_v3_rt_guard_write on realtime.messages;
create policy student_rooms_v3_rt_guard_write on realtime.messages as restrictive for insert to authenticated with check ((select realtime.topic()) not like 'room_v3_%' or (extension='presence' and student_rooms_v3_private.allowed_topic((select realtime.topic()))));
do $$ begin
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='student_rooms_v3') then alter publication supabase_realtime add table public.student_rooms_v3;end if;
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='student_rooms_v3_members') then alter publication supabase_realtime add table public.student_rooms_v3_members;end if;
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='student_rooms_v3_mic_requests') then alter publication supabase_realtime add table public.student_rooms_v3_mic_requests;end if;
end $$;
-- Room mutations serialized by row lock; expiry and member_count derived server-side.
create or replace function student_rooms_v3_private.recount(p_room uuid) returns void language sql security definer set search_path='' as $$
update public.student_rooms_v3 r set member_count=(select count(*) from public.student_rooms_v3_members m where m.room_id=r.id and m.expires_at>now()) where r.id=p_room
$$;
create or replace function student_rooms_v3_private.global_available(p_mic boolean) returns boolean language sql stable security definer set search_path='' as $$
select (select count(*) from public.student_rooms_v3_members m join public.student_rooms_v3 r on r.id=m.room_id where m.expires_at>now() and r.expires_at>now() and (not p_mic or m.seat is not null))<99
$$;
create or replace function student_rooms_v3_private.member_insert(p_room uuid,p_user uuid,p_owner boolean) returns jsonb language plpgsql security definer set search_path='' as $$
declare m public.student_rooms_v3_members%rowtype; begin
 insert into public.student_rooms_v3_members(room_id,user_id,display_name,avatar_url,is_owner,seat,audio_identity,muted)
 select p_room,p_user,left(coalesce(nullif(p.display_name,''),nullif(p.full_name,''),nullif(p.username,''),'عضو'),80),p.avatar_url,p_owner,null,p_user::text||':'||gen_random_uuid()::text,exists(select 1 from student_rooms_v3_private.bans b where b.room_id=p_room and b.user_id=p_user and b.mute_only)
 from public.profiles p where p.id=p_user returning * into m;
 perform student_rooms_v3_private.recount(p_room); return to_jsonb(m);
end $$;
create or replace function public.student_rooms_v3_create(p_name text,p_password text default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.student_rooms_v3%rowtype; u uuid:=auth.uid(); begin
 if not student_rooms_v3_private.enabled() or not student_rooms_v3_private.eligible(u) then raise exception 'الغرف غير متاحة';end if;
 if char_length(btrim(coalesce(p_name,''))) not between 1 and 80 or (p_password is not null and octet_length(p_password) not between 4 and 64) then raise exception 'تحقق من الاسم وكلمة المرور';end if;
 perform pg_advisory_xact_lock(99332177);
 perform pg_advisory_xact_lock(hashtextextended(u::text,0));
 delete from public.student_rooms_v3 where created_by=u and expires_at<=now() and not exists(select 1 from public.student_rooms_v3_members m where m.room_id=student_rooms_v3.id and m.expires_at>now());
 if exists(select 1 from public.student_rooms_v3 where created_by=u) then raise exception 'لديك غرفة نشطة بالفعل';end if;
 if exists(select 1 from public.student_rooms_v3_members where user_id=u and expires_at>now()) then raise exception 'غادر الغرفة الحالية أولاً';end if;
 if not student_rooms_v3_private.global_available(false) then raise exception 'وصلت الغرف للحد الأقصى من المتواجدين';end if;
 insert into public.student_rooms_v3(name,created_by,is_private) values(btrim(p_name),u,p_password is not null) returning * into r;
 if p_password is not null then insert into student_rooms_v3_private.passwords values(r.id,extensions.crypt(p_password,extensions.gen_salt('bf',8)));end if;
 perform student_rooms_v3_private.member_insert(r.id,u,true);
 select * into r from public.student_rooms_v3 where id=r.id;return to_jsonb(r);
end $$;
create or replace function public.student_rooms_v3_join(p_room_id uuid,p_password text default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.student_rooms_v3%rowtype;m public.student_rooms_v3_members%rowtype;u uuid:=auth.uid();h text;n integer;begin
 if not student_rooms_v3_private.enabled() or not student_rooms_v3_private.eligible(u) then return jsonb_build_object('error','الغرف غير متاحة');end if;
 perform pg_advisory_xact_lock(99332177);
 perform pg_advisory_xact_lock(hashtextextended(u::text,0));
 select * into r from public.student_rooms_v3 where id=p_room_id and expires_at>now() for update;
 if not found then return jsonb_build_object('error','الغرفة غير متاحة');end if;
 if exists(select 1 from student_rooms_v3_private.bans where room_id=p_room_id and user_id=u and not mute_only) then return jsonb_build_object('error','أُزيلت من الغرفة');end if;
 if exists(select 1 from public.student_rooms_v3_members where user_id=u and room_id<>p_room_id and expires_at>now()) then return jsonb_build_object('error','غادر الغرفة الحالية أولاً');end if;
 select * into m from public.student_rooms_v3_members where room_id=p_room_id and user_id=u and expires_at>now();
 if found then update public.student_rooms_v3 set last_opened_at=now(),expires_at=now()+interval '7 days' where id=p_room_id;return to_jsonb(m);end if;
 if r.is_private and r.created_by<>u then
 insert into student_rooms_v3_private.attempts(room_id,user_id,attempts) values(p_room_id,u,1) on conflict(room_id,user_id) do update set attempts=case when attempts.window_start<now()-interval '5 minutes' then 1 else attempts.attempts+1 end,window_start=case when attempts.window_start<now()-interval '5 minutes' then now() else attempts.window_start end returning attempts into n;
 if n>5 then return jsonb_build_object('error','حاول لاحقاً بعد خمس دقائق');end if;
 select hash into h from student_rooms_v3_private.passwords where room_id=p_room_id;
 if p_password is null or octet_length(p_password)>64 or h is null or extensions.crypt(p_password,h)<>h then return jsonb_build_object('error','كلمة المرور غير صحيحة');end if;
 delete from student_rooms_v3_private.attempts where room_id=p_room_id and user_id=u;
 end if;
 delete from public.student_rooms_v3_members where room_id=p_room_id and expires_at<=now();
 if found then update public.student_rooms_v3 set channel_epoch=channel_epoch+1 where id=p_room_id;perform student_rooms_v3_private.recount(p_room_id);end if;
 if not student_rooms_v3_private.global_available(false) then return jsonb_build_object('error','وصلت الغرف للحد الأقصى من المتواجدين');end if;
 if (select count(*) from public.student_rooms_v3_members where room_id=p_room_id)>=25 then return jsonb_build_object('error','الغرفة ممتلئة');end if;
 update public.student_rooms_v3 set last_opened_at=now(),expires_at=now()+interval '7 days' where id=p_room_id;
 return student_rooms_v3_private.member_insert(p_room_id,u,r.created_by=u);
end $$;
create or replace function public.student_rooms_v3_heartbeat(p_room_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare m public.student_rooms_v3_members%rowtype;begin
 perform 1 from public.student_rooms_v3 where id=p_room_id for update;
 if not student_rooms_v3_private.active_member(p_room_id,auth.uid()) then return null;end if;
 update public.student_rooms_v3_members set expires_at=now()+interval '120 seconds' where room_id=p_room_id and user_id=auth.uid() and expires_at>now() returning * into m;
 -- Keep an actively used room alive, but avoid a room update every heartbeat.
 update public.student_rooms_v3 set last_opened_at=now(),expires_at=now()+interval '7 days' where id=p_room_id and m.user_id is not null and last_opened_at<now()-interval '1 hour';return to_jsonb(m);
end $$;
create or replace function public.student_rooms_v3_leave(p_room_id uuid) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null then return false;end if;
 perform 1 from public.student_rooms_v3 where id=p_room_id for update;
 delete from public.student_rooms_v3_members where room_id=p_room_id and user_id=auth.uid();
 if found then update public.student_rooms_v3 set channel_epoch=channel_epoch+1 where id=p_room_id;end if;
 perform student_rooms_v3_private.recount(p_room_id);
 -- Empty rooms remain available for seven days.
 return true;
end $$;
create or replace function public.student_rooms_v3_update(p_room_id uuid,p_name text,p_password text default null,p_is_private boolean default false) returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.student_rooms_v3%rowtype;begin
 if not student_rooms_v3_private.active_member(p_room_id,auth.uid()) then raise exception 'غير مسموح';end if;
 select * into r from public.student_rooms_v3 where id=p_room_id and created_by=auth.uid() for update;
 if not found then raise exception 'للمالك فقط';end if;
 if char_length(btrim(coalesce(p_name,''))) not between 1 and 80 or (p_password is not null and octet_length(p_password) not between 4 and 64) then raise exception 'تحقق من البيانات';end if;
 if p_is_private then
 if p_password is not null then insert into student_rooms_v3_private.passwords values(p_room_id,extensions.crypt(p_password,extensions.gen_salt('bf',8))) on conflict(room_id) do update set hash=excluded.hash;
 elsif not r.is_private then raise exception 'كلمة المرور مطلوبة';end if;
 else delete from student_rooms_v3_private.passwords where room_id=p_room_id;end if;
 update public.student_rooms_v3 set name=btrim(p_name),is_private=p_is_private where id=p_room_id returning * into r;return to_jsonb(r);
end $$;
create or replace function public.student_rooms_v3_mic_policy(p_room_id uuid,p_required boolean) returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.student_rooms_v3%rowtype;begin
 if p_required is null or not student_rooms_v3_private.active_member(p_room_id,auth.uid()) then raise exception 'غير مسموح';end if;
 update public.student_rooms_v3 set mic_approval_required=p_required where id=p_room_id and created_by=auth.uid() returning * into r;
 if not found then raise exception 'للمالك فقط';end if;
 if not p_required then delete from public.student_rooms_v3_mic_requests where room_id=p_room_id;end if;return to_jsonb(r);
end $$;
create or replace function public.student_rooms_v3_seat(p_room_id uuid,p_seat integer) returns jsonb language plpgsql security definer set search_path='' as $$
declare m public.student_rooms_v3_members%rowtype;r public.student_rooms_v3%rowtype;begin
 perform pg_advisory_xact_lock(99332177);
 select * into r from public.student_rooms_v3 where id=p_room_id for update;
 if not student_rooms_v3_private.active_member(p_room_id,auth.uid()) then raise exception 'غير مسموح';end if;
 select * into m from public.student_rooms_v3_members where room_id=p_room_id and user_id=auth.uid();
 if p_seat is not null and (p_seat not between 0 and 11 or exists(select 1 from public.student_rooms_v3_members where room_id=p_room_id and seat=p_seat and user_id<>auth.uid() and expires_at>now())) then raise exception 'المقعد غير متاح';end if;
 if p_seat is not null and m.muted then raise exception 'تم كتم الميكروفون';end if;
 if p_seat is not null and m.seat is null and not student_rooms_v3_private.global_available(true) then raise exception 'وصل عدد الميكروفونات إلى الحد الأقصى';end if;
 if p_seat is not null and m.seat is null and r.mic_approval_required and not m.is_owner then
 insert into public.student_rooms_v3_mic_requests(room_id,user_id,seat) values(p_room_id,auth.uid(),p_seat) on conflict(room_id,user_id) do update set seat=excluded.seat,created_at=now();
 return jsonb_build_object('pending',true,'room_id',p_room_id,'user_id',auth.uid(),'seat',p_seat);
 end if;
 delete from public.student_rooms_v3_members where room_id=p_room_id and expires_at<=now();
 if found then update public.student_rooms_v3 set channel_epoch=channel_epoch+1 where id=p_room_id;perform student_rooms_v3_private.recount(p_room_id);end if;
 delete from public.student_rooms_v3_mic_requests where room_id=p_room_id and user_id=auth.uid();
 update public.student_rooms_v3_members set seat=p_seat where room_id=p_room_id and user_id=auth.uid() returning * into m;return to_jsonb(m);
end $$;
create or replace function public.student_rooms_v3_send(p_room_id uuid,p_body text) returns jsonb language plpgsql security definer set search_path='' as $$
declare m public.student_rooms_v3_members%rowtype;payload jsonb;topic text;n integer;begin
 if not student_rooms_v3_private.active_member(p_room_id,auth.uid()) then raise exception 'غير مسموح';end if;
 if char_length(btrim(coalesce(p_body,''))) not between 1 and 500 then raise exception 'تحقق من الرسالة';end if;
 insert into student_rooms_v3_private.chat_rate(room_id,user_id) values(p_room_id,auth.uid()) on conflict(room_id,user_id) do update set last_sent=now() where chat_rate.last_sent<=now()-interval '700 milliseconds';
 get diagnostics n=row_count;if n=0 then raise exception 'تمهل قليلاً';end if;
 select * into m from public.student_rooms_v3_members where room_id=p_room_id and user_id=auth.uid();
 select 'room_v3_'||id::text||'_'||channel_epoch::text into topic from public.student_rooms_v3 where id=p_room_id;
 payload=jsonb_build_object('id',gen_random_uuid(),'user_id',m.user_id,'display_name',m.display_name,'body',btrim(p_body),'created_at',now());
 perform realtime.send(payload,'chat',topic,true);return payload;
end $$;
create or replace function public.student_rooms_v3_token_info(p_room_id uuid) returns jsonb language sql stable security definer set search_path='' as $$
select to_jsonb(m)||jsonb_build_object('room_name','student-room-v3-'||m.room_id::text,'livekit_room_name','student-room-v3-'||m.room_id::text,'can_publish',m.seat is not null and not m.muted,'room_role',case when m.is_owner then 'owner' else 'member' end,'expires_at',least(m.expires_at,r.expires_at))
from public.student_rooms_v3_members m join public.student_rooms_v3 r on r.id=m.room_id where m.room_id=p_room_id and m.user_id=auth.uid() and student_rooms_v3_private.active_member(p_room_id,auth.uid())
$$;
create or replace function public.student_rooms_v3_moderate(p_room_id uuid,p_actor_id uuid,p_target_id uuid,p_action text) returns jsonb language plpgsql security definer set search_path='' as $$
declare m public.student_rooms_v3_members%rowtype;pending_seat integer;begin
 perform pg_advisory_xact_lock(99332177);
 if p_actor_id=p_target_id or p_action not in ('kick','mute','unmute','approve_mic','decline_mic') or not student_rooms_v3_private.active_member(p_room_id,p_actor_id) then raise exception 'غير مسموح';end if;
 perform 1 from public.student_rooms_v3 where id=p_room_id and created_by=p_actor_id for update;
 if not found then raise exception 'للمالك فقط';end if;
 select * into m from public.student_rooms_v3_members where room_id=p_room_id and user_id=p_target_id and expires_at>now();
 if not found then raise exception 'العضو غير متاح';end if;
 if p_action='kick' then
 insert into student_rooms_v3_private.bans values(p_room_id,p_target_id,false) on conflict(room_id,user_id) do update set mute_only=false;
 delete from public.student_rooms_v3_members where room_id=p_room_id and user_id=p_target_id;
 update public.student_rooms_v3 set channel_epoch=channel_epoch+1 where id=p_room_id;
 perform student_rooms_v3_private.recount(p_room_id);
 elsif p_action='mute' then
 insert into student_rooms_v3_private.bans values(p_room_id,p_target_id,true) on conflict(room_id,user_id) do update set mute_only=true;
 update public.student_rooms_v3_members set muted=true where room_id=p_room_id and user_id=p_target_id returning * into m;
 elsif p_action='unmute' then
 delete from student_rooms_v3_private.bans where room_id=p_room_id and user_id=p_target_id and mute_only;
 update public.student_rooms_v3_members set muted=false where room_id=p_room_id and user_id=p_target_id returning * into m;
 else
 select seat into pending_seat from public.student_rooms_v3_mic_requests where room_id=p_room_id and user_id=p_target_id;
 if not found then raise exception 'لا يوجد طلب للعضو';end if;
 if p_action='approve_mic' then
 if m.muted or (m.seat is null and not student_rooms_v3_private.global_available(true)) then raise exception 'الميكروفون غير متاح';end if;
 if exists(select 1 from public.student_rooms_v3_members where room_id=p_room_id and seat=pending_seat and user_id<>p_target_id and expires_at>now()) then raise exception 'المقعد غير متاح';end if;
 delete from public.student_rooms_v3_members where room_id=p_room_id and expires_at<=now();
 if found then update public.student_rooms_v3 set channel_epoch=channel_epoch+1 where id=p_room_id;perform student_rooms_v3_private.recount(p_room_id);end if;
 update public.student_rooms_v3_members set seat=pending_seat where room_id=p_room_id and user_id=p_target_id returning * into m;
 end if;
 delete from public.student_rooms_v3_mic_requests where room_id=p_room_id and user_id=p_target_id;
 end if;
 return to_jsonb(m)||jsonb_build_object('room_name','student-room-v3-'||p_room_id::text,'can_publish',p_action<>'kick' and m.seat is not null and not m.muted);
end $$;
create or replace function public.student_rooms_v3_close(p_room_id uuid,p_actor_id uuid) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not student_rooms_v3_private.active_member(p_room_id,p_actor_id) then return false;end if;
 delete from public.student_rooms_v3 where id=p_room_id and created_by=p_actor_id;return found;
end $$;
create or replace function student_rooms_v3_private.cleanup() returns void language plpgsql security definer set search_path='' as $$
declare r record;begin
 for r in select id,expires_at from public.student_rooms_v3 where expires_at<=now() or exists(select 1 from public.student_rooms_v3_members m where m.room_id=student_rooms_v3.id and m.expires_at<=now()) for update skip locked loop
 delete from public.student_rooms_v3_members where room_id=r.id and expires_at<=now();
 if found then update public.student_rooms_v3 set channel_epoch=channel_epoch+1 where id=r.id;end if;
 perform student_rooms_v3_private.recount(r.id);
 delete from public.student_rooms_v3 where id=r.id and expires_at<=now() and member_count=0;
 end loop;
end $$;
create or replace function public.student_rooms_v3_reconcile() returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;begin
 perform student_rooms_v3_private.cleanup();
 select coalesce(jsonb_agg(jsonb_build_object('room_name','student-room-v3-'||r.id::text,'audio_identity',m.audio_identity,'can_publish',m.seat is not null and not m.muted,'expires_at',least(m.expires_at,r.expires_at))),'[]'::jsonb) into result
 from public.student_rooms_v3 r left join public.student_rooms_v3_members m on m.room_id=r.id and student_rooms_v3_private.active_member(r.id,m.user_id) where r.expires_at>now() and student_rooms_v3_private.enabled();
 return result;
end $$;
-- Worker signs requests with a private DB-generated secret; never expose it to clients.
create table if not exists student_rooms_v3_private.worker_secret(id boolean primary key default true check(id),secret bytea not null);
alter table student_rooms_v3_private.worker_secret enable row level security;
revoke all on student_rooms_v3_private.worker_secret from public,anon,authenticated;
insert into student_rooms_v3_private.worker_secret values(true,extensions.gen_random_bytes(32)) on conflict(id) do nothing;
create or replace function public.student_rooms_v3_worker_authorize(p_ts bigint,p_signature text) returns boolean language sql stable security definer set search_path='' as $$
select abs(extract(epoch from now())::bigint-p_ts)<=90 and length(p_signature)=64 and exists(select 1 from student_rooms_v3_private.worker_secret where encode(extensions.hmac(convert_to(p_ts::text,'UTF8'),secret,'sha256'),'hex')=p_signature)
$$;
create or replace function student_rooms_v3_private.schedule_reconcile() returns void language plpgsql security definer set search_path='' as $$
declare ts bigint:=extract(epoch from now())::bigint;sig text;begin
 select encode(extensions.hmac(convert_to(ts::text,'UTF8'),secret,'sha256'),'hex') into sig from student_rooms_v3_private.worker_secret;
 perform net.http_post(url:='https://mlcbixsyizsuxxfjwrym.supabase.co/functions/v1/student-interactive-room-reconcile',headers:=jsonb_build_object('Content-Type','application/json','x-rooms-timestamp',ts::text,'x-rooms-signature',sig),body:='{}'::jsonb,timeout_milliseconds:=5000);
end $$;
-- Default PUBLIC execute is revoked explicitly, only authenticated/service grants.
revoke all on all functions in schema student_rooms_v3_private from public,anon,authenticated;
grant execute on function student_rooms_v3_private.enabled(),student_rooms_v3_private.eligible(uuid),student_rooms_v3_private.active_member(uuid,uuid),student_rooms_v3_private.allowed_topic(text) to authenticated;
do $$ declare f record;begin
 for f in select p.oid::regprocedure as sig,p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'student_rooms_v3_%' loop
 execute format('revoke all on function %s from public,anon,authenticated',f.sig);
 if f.proname in ('student_rooms_v3_moderate','student_rooms_v3_close','student_rooms_v3_reconcile','student_rooms_v3_worker_authorize') then execute format('grant execute on function %s to service_role',f.sig);
 else execute format('grant execute on function %s to authenticated',f.sig);end if;
 end loop;
end $$;
-- Start cron only after deployment and approval; independent of legacy scheduler.
-- select cron.schedule('student-rooms-v3-reconcile','* * * * *','select student_rooms_v3_private.schedule_reconcile()');

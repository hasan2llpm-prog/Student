-- Additive room-management update; preserve all existing rooms, memberships, gifts and settings.
alter table public.student_rooms_v3 add column if not exists cover_path text;
alter table public.student_rooms_v3 add column if not exists seat_count integer not null default 0 check(seat_count between 0 and 12);
alter table public.student_rooms_v3 add column if not exists owner_name text;
alter table public.student_rooms_v3 add column if not exists owner_avatar_url text;
alter table public.student_rooms_v3_members add column if not exists is_moderator boolean not null default false;
create table if not exists public.student_rooms_v3_moderators (
 room_id uuid not null references public.student_rooms_v3(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 granted_by uuid not null references auth.users(id),created_at timestamptz not null default now(),
 primary key(room_id,user_id)
);
alter table public.student_rooms_v3_moderators enable row level security;
revoke all on public.student_rooms_v3_moderators from public,anon,authenticated;
grant select on public.student_rooms_v3_moderators to authenticated,service_role;
create index if not exists student_rooms_v3_mod_user on public.student_rooms_v3_moderators(user_id);
create table if not exists student_rooms_v3_private.management_audit (
 id bigint generated always as identity primary key, room_id uuid not null,actor_id uuid not null,target_id uuid,
 action text not null,created_at timestamptz not null default now()
);
alter table student_rooms_v3_private.management_audit enable row level security;
revoke all on student_rooms_v3_private.management_audit from public,anon,authenticated;
create or replace function student_rooms_v3_private.is_staff(p_room_id uuid,p_user_id uuid) returns boolean language sql stable security definer set search_path='' as $$
select exists(select 1 from public.student_rooms_v3 r where r.id=p_room_id and r.expires_at>now() and r.created_by=p_user_id)
or exists(select 1 from public.student_rooms_v3_moderators m join public.student_rooms_v3 r on r.id=m.room_id where m.room_id=p_room_id and m.user_id=p_user_id and r.expires_at>now())
$$;
revoke all on function student_rooms_v3_private.is_staff(uuid,uuid) from public,anon,authenticated;
grant execute on function student_rooms_v3_private.is_staff(uuid,uuid) to authenticated;
create policy student_rooms_v3_mod_read on public.student_rooms_v3_moderators for select to authenticated
using (student_rooms_v3_private.enabled() and student_rooms_v3_private.eligible((select auth.uid()))
and (user_id=(select auth.uid()) or student_rooms_v3_private.is_staff(room_id,(select auth.uid()))));
-- Mods may see pending mic requests to process them, only current room members.
drop policy if exists student_rooms_v3_requests on public.student_rooms_v3_mic_requests;
create policy student_rooms_v3_requests on public.student_rooms_v3_mic_requests for select to authenticated
using (student_rooms_v3_private.active_member(room_id,(select auth.uid())) and (user_id=(select auth.uid()) or student_rooms_v3_private.is_staff(room_id,(select auth.uid()))));
do $$ begin
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='student_rooms_v3_moderators') then alter publication supabase_realtime add table public.student_rooms_v3_moderators;end if;
end $$;
-- Update owner display metadata on creation and backfill existing rows only.
create or replace function student_rooms_v3_private.room_owner_metadata() returns trigger language plpgsql security definer set search_path='' as $$
begin
 select left(coalesce(nullif(p.display_name,''),nullif(p.full_name,''),nullif(p.username,''),'عضو'),80),p.avatar_url
 into new.owner_name,new.owner_avatar_url from public.profiles p where p.id=new.created_by and p.account_status='public';
 return new;
end $$;
revoke all on function student_rooms_v3_private.room_owner_metadata() from public,anon,authenticated;
create trigger student_rooms_v3_owner_metadata before insert on public.student_rooms_v3 for each row execute function student_rooms_v3_private.room_owner_metadata();
update public.student_rooms_v3 r set owner_name=left(coalesce(nullif(p.display_name,''),nullif(p.full_name,''),nullif(p.username,''),'عضو'),80),owner_avatar_url=p.avatar_url from public.profiles p where p.id=r.created_by and p.account_status='public';
update public.student_rooms_v3 r set owner_name=null,owner_avatar_url=null where not exists(select 1 from public.profiles p where p.id=r.created_by and p.account_status='public');
create or replace function student_rooms_v3_private.refresh_room_owner_metadata() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if (old.account_status,old.display_name,old.full_name,old.username,old.avatar_url) is distinct from (new.account_status,new.display_name,new.full_name,new.username,new.avatar_url) then
 update public.student_rooms_v3 set owner_name=case when new.account_status='public' then left(coalesce(nullif(new.display_name,''),nullif(new.full_name,''),nullif(new.username,''),'عضو'),80) else null end,owner_avatar_url=case when new.account_status='public' then new.avatar_url else null end where created_by=new.id;
 end if;return new;
end $$;
revoke all on function student_rooms_v3_private.refresh_room_owner_metadata() from public,anon,authenticated;
create trigger student_rooms_v3_owner_profile_refresh after update of account_status,display_name,full_name,username,avatar_url on public.profiles for each row execute function student_rooms_v3_private.refresh_room_owner_metadata();
-- Persistent assignments retained when a moderator temporarily leaves/rejoins.
create or replace function student_rooms_v3_private.member_mod_role() returns trigger language plpgsql security definer set search_path='' as $$
begin new.is_moderator:=not new.is_owner and exists(select 1 from public.student_rooms_v3_moderators m where m.room_id=new.room_id and m.user_id=new.user_id);return new;end $$;
revoke all on function student_rooms_v3_private.member_mod_role() from public,anon,authenticated;
create trigger student_rooms_v3_member_mod_role before insert on public.student_rooms_v3_members for each row execute function student_rooms_v3_private.member_mod_role();
-- Counts remain public room metadata, never inferred from arbitrary presence payloads.
create or replace function student_rooms_v3_private.recount_seats() returns trigger language plpgsql security definer set search_path='' as $$
declare rid uuid;begin
 rid:=case when tg_op='DELETE' then old.room_id else new.room_id end;
 if tg_op='UPDATE' and old.seat is not distinct from new.seat then return new;end if;
 update public.student_rooms_v3 r set seat_count=(select count(*) from public.student_rooms_v3_members m where m.room_id=rid and m.expires_at>now() and m.seat is not null) where id=rid;
 if tg_op='DELETE' then return old;end if;return new;
end $$;
revoke all on function student_rooms_v3_private.recount_seats() from public,anon,authenticated;
create trigger student_rooms_v3_seat_count after insert or delete or update of seat on public.student_rooms_v3_members for each row execute function student_rooms_v3_private.recount_seats();
update public.student_rooms_v3 r set seat_count=(select count(*) from public.student_rooms_v3_members m where m.room_id=r.id and m.expires_at>now() and m.seat is not null);
create or replace function public.student_rooms_v3_set_moderator(p_room_id uuid,p_target_id uuid,p_enabled boolean) returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.student_rooms_v3%rowtype;m public.student_rooms_v3_members%rowtype;u uuid:=auth.uid();begin
 if p_enabled is null or p_target_id is null or p_target_id=u or not student_rooms_v3_private.enabled() or not student_rooms_v3_private.eligible(u) then raise exception 'غير مسموح';end if;
 select * into r from public.student_rooms_v3 where id=p_room_id and created_by=u and expires_at>now() for update;
 if not found then raise exception 'للمالك فقط';end if;
 if p_enabled then
 if not student_rooms_v3_private.active_member(p_room_id,p_target_id) then raise exception 'العضو غير موجود في الغرفة';end if;
 if not exists(select 1 from public.student_rooms_v3_moderators where room_id=p_room_id and user_id=p_target_id) and (select count(*) from public.student_rooms_v3_moderators where room_id=p_room_id)>=5 then raise exception 'الحد الأقصى خمسة مشرفين';end if;
 insert into public.student_rooms_v3_moderators(room_id,user_id,granted_by) values(p_room_id,p_target_id,u) on conflict do nothing;
 else delete from public.student_rooms_v3_moderators where room_id=p_room_id and user_id=p_target_id;end if;
 update public.student_rooms_v3_members set is_moderator=p_enabled where room_id=p_room_id and user_id=p_target_id returning * into m;
 insert into student_rooms_v3_private.management_audit(room_id,actor_id,target_id,action) values(p_room_id,u,p_target_id,case when p_enabled then 'grant_moderator' else 'revoke_moderator' end);
 return case when m.user_id is not null then to_jsonb(m) else jsonb_build_object('room_id',p_room_id,'user_id',p_target_id,'is_moderator',p_enabled) end;
end $$;
revoke all on function public.student_rooms_v3_set_moderator(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.student_rooms_v3_set_moderator(uuid,uuid,boolean) to authenticated;
-- Storage layer: unique path per upload, allow only jpg/png/webp, max 512KiB.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('student-room-covers','student-room-covers',true,524288,array['image/jpeg','image/png','image/webp'])
 on conflict(id) do nothing;
create table if not exists student_rooms_v3_private.cover_cleanup (
 object_name text primary key, queued_at timestamptz not null default now(),cleaned_at timestamptz
);
alter table student_rooms_v3_private.cover_cleanup enable row level security;
revoke all on student_rooms_v3_private.cover_cleanup from public,anon,authenticated;
create or replace function student_rooms_v3_private.valid_cover_path(p_name text,p_room uuid,p_owner uuid) returns boolean language sql immutable set search_path='' as $$
select p_name ~ ('^'||p_room::text||'/'||p_owner::text||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|png)$')
$$;
create or replace function student_rooms_v3_private.cover_owner_allowed(p_name text,p_delete boolean default false) returns boolean language plpgsql volatile security definer set search_path='' as $$
declare r public.student_rooms_v3%rowtype;u uuid:=auth.uid();begin
 if u is null or not student_rooms_v3_private.enabled() or not student_rooms_v3_private.eligible(u) then return false;end if;
 if not p_delete then perform pg_advisory_xact_lock(99332178);end if;
 select * into r from public.student_rooms_v3 where created_by=u and expires_at>now() and student_rooms_v3_private.valid_cover_path(p_name,id,u) for update;
 if not found then return false;end if;
 if p_delete then return r.cover_path is distinct from p_name;end if;
 return not exists(select 1 from student_rooms_v3_private.cover_cleanup where object_name=p_name)
 and (select count(*) from storage.objects o where o.bucket_id='student-room-covers')<400 -- maximum 200 MiB at 512 KiB/object
 and (select count(*) from storage.objects o where o.bucket_id='student-room-covers' and o.name like r.id::text||'/'||u::text||'/%')<2
 and not exists(select 1 from storage.objects o where o.bucket_id='student-room-covers' and o.name=p_name);
end $$;
create or replace function student_rooms_v3_private.cover_owner_read(p_name text) returns boolean language sql stable security definer set search_path='' as $$
select student_rooms_v3_private.eligible(auth.uid()) and exists(select 1 from public.student_rooms_v3 r where r.created_by=auth.uid() and student_rooms_v3_private.valid_cover_path(p_name,r.id,r.created_by))
$$;
revoke all on function student_rooms_v3_private.valid_cover_path(text,uuid,uuid),student_rooms_v3_private.cover_owner_allowed(text,boolean),student_rooms_v3_private.cover_owner_read(text) from public,anon,authenticated;
grant execute on function student_rooms_v3_private.cover_owner_allowed(text,boolean),student_rooms_v3_private.cover_owner_read(text) to authenticated;
-- Public URL retrieval is supported by bucket; object list/read only owner.
create policy student_room_covers_insert on storage.objects for insert to authenticated with check (bucket_id='student-room-covers');
create policy student_room_covers_insert_guard on storage.objects as restrictive for insert to authenticated with check (bucket_id<>'student-room-covers' or student_rooms_v3_private.cover_owner_allowed(name,false));
create policy student_room_covers_read on storage.objects for select to authenticated using (bucket_id='student-room-covers' and student_rooms_v3_private.cover_owner_read(name));
create policy student_room_covers_read_guard on storage.objects as restrictive for select to authenticated using (bucket_id<>'student-room-covers' or student_rooms_v3_private.cover_owner_read(name));
create policy student_room_covers_delete on storage.objects for delete to authenticated using (bucket_id='student-room-covers');
create policy student_room_covers_delete_guard on storage.objects as restrictive for delete to authenticated using (bucket_id<>'student-room-covers' or student_rooms_v3_private.cover_owner_allowed(name,true));
create policy student_room_covers_no_overwrite on storage.objects as restrictive for update to authenticated,anon using (bucket_id<>'student-room-covers') with check (bucket_id<>'student-room-covers');
create policy student_room_covers_anon_insert_guard on storage.objects as restrictive for insert to anon with check (bucket_id<>'student-room-covers');
create policy student_room_covers_anon_delete_guard on storage.objects as restrictive for delete to anon using (bucket_id<>'student-room-covers');
-- Queue old cover bytes on replacement/delete; service worker deletes only via Storage API.
create or replace function student_rooms_v3_private.queue_room_cover() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if old.cover_path is not null and (tg_op='DELETE' or old.cover_path is distinct from new.cover_path) then
 insert into student_rooms_v3_private.cover_cleanup(object_name) values(old.cover_path) on conflict do nothing;
 end if;
 if tg_op='DELETE' then
  insert into student_rooms_v3_private.cover_cleanup(object_name)
  select o.name from storage.objects o where o.bucket_id='student-room-covers' and o.name like old.id::text||'/'||old.created_by::text||'/%' on conflict do nothing;
  return old;
 end if;return new;
end $$;
revoke all on function student_rooms_v3_private.queue_room_cover() from public,anon,authenticated;
create trigger student_rooms_v3_queue_cover after update of cover_path or delete on public.student_rooms_v3 for each row execute function student_rooms_v3_private.queue_room_cover();
create or replace function public.student_rooms_v3_set_cover(p_room_id uuid,p_path text) returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.student_rooms_v3%rowtype;u uuid:=auth.uid();begin
 if not student_rooms_v3_private.enabled() or not student_rooms_v3_private.eligible(u) then raise exception 'غير مسموح';end if;
 select * into r from public.student_rooms_v3 where id=p_room_id and created_by=u and expires_at>now() for update;
 if not found then raise exception 'للمالك فقط';end if;
 if p_path is not null then
 if not student_rooms_v3_private.valid_cover_path(p_path,r.id,u) or exists(select 1 from student_rooms_v3_private.cover_cleanup where object_name=p_path) then raise exception 'الصورة غير متاحة';end if;
 if not exists(select 1 from storage.objects o where o.bucket_id='student-room-covers' and o.name=p_path and o.owner_id=u::text and o.metadata->>'mimetype' in ('image/jpeg','image/png','image/webp') and case when (o.metadata->>'size') ~ '^[0-9]{1,9}$' then (o.metadata->>'size')::bigint between 1 and 524288 else false end) then raise exception 'الصورة غير متاحة';end if;
 end if;
 update public.student_rooms_v3 set cover_path=p_path where id=p_room_id returning * into r;
 insert into student_rooms_v3_private.management_audit(room_id,actor_id,action) values(p_room_id,u,'cover_changed');return to_jsonb(r);
end $$;
revoke all on function public.student_rooms_v3_set_cover(uuid,text) from public,anon,authenticated;
grant execute on function public.student_rooms_v3_set_cover(uuid,text) to authenticated;
create or replace function public.student_rooms_v3_cover_cleanup() returns jsonb language plpgsql security definer set search_path='' as $$
declare r record;result jsonb;begin
 -- Queue stale uploads only after serializing with finalize. Invalid/deleted room names are never bindable.
 for r in select rr.id from public.student_rooms_v3 rr where exists(select 1 from storage.objects o where o.bucket_id='student-room-covers' and o.name like rr.id::text||'/'||rr.created_by::text||'/%' and o.created_at<now()-interval '1 hour' and o.name is distinct from rr.cover_path and not exists(select 1 from student_rooms_v3_private.cover_cleanup q where q.object_name=o.name)) order by rr.id limit 30 for update skip locked loop
 insert into student_rooms_v3_private.cover_cleanup(object_name)
 select o.name from storage.objects o join public.student_rooms_v3 rr on rr.id=r.id where o.bucket_id='student-room-covers' and o.name like rr.id::text||'/'||rr.created_by::text||'/%' and o.created_at<now()-interval '1 hour' and o.name is distinct from rr.cover_path on conflict do nothing;
 end loop;
 insert into student_rooms_v3_private.cover_cleanup(object_name)
 select o.name from storage.objects o where o.bucket_id='student-room-covers' and o.created_at<now()-interval '1 hour' and not exists(select 1 from public.student_rooms_v3 rr where o.name like rr.id::text||'/'||rr.created_by::text||'/%') on conflict do nothing;
 select coalesce(jsonb_agg(q.object_name),'[]'::jsonb) into result from (select object_name from student_rooms_v3_private.cover_cleanup q where cleaned_at is null and not exists(select 1 from public.student_rooms_v3 rr where rr.cover_path=q.object_name) order by queued_at limit 30) q;
 return result;
end $$;
create or replace function public.student_rooms_v3_cover_cleaned(p_paths text[]) returns integer language plpgsql security definer set search_path='' as $$
declare n integer;begin
 update student_rooms_v3_private.cover_cleanup q set cleaned_at=now() where q.object_name=any(p_paths) and q.cleaned_at is null and not exists(select 1 from public.student_rooms_v3 rr where rr.cover_path=q.object_name);
 get diagnostics n=row_count;return n;
end $$;
revoke all on function public.student_rooms_v3_cover_cleanup(),public.student_rooms_v3_cover_cleaned(text[]) from public,anon,authenticated;
grant execute on function public.student_rooms_v3_cover_cleanup(),public.student_rooms_v3_cover_cleaned(text[]) to service_role;

create or replace function public.student_rooms_v3_moderate(p_room_id uuid,p_actor_id uuid,p_target_id uuid,p_action text) returns jsonb language plpgsql security definer set search_path='' as $$
declare m public.student_rooms_v3_members%rowtype;pending_seat integer;owner_id uuid;begin
 perform pg_advisory_xact_lock(99332177);
 if p_actor_id=p_target_id or p_action not in ('kick','mute','unmute','approve_mic','decline_mic') or not student_rooms_v3_private.active_member(p_room_id,p_actor_id) then raise exception 'غير مسموح';end if;
 select created_by into owner_id from public.student_rooms_v3 where id=p_room_id for update;
 if not found or not student_rooms_v3_private.active_member(p_room_id,p_actor_id) then raise exception 'غير مسموح';end if;
 if owner_id<>p_actor_id and (not student_rooms_v3_private.is_staff(p_room_id,p_actor_id) or student_rooms_v3_private.is_staff(p_room_id,p_target_id)) then raise exception 'صلاحيات المشرف محدودة';end if;
 select * into m from public.student_rooms_v3_members where room_id=p_room_id and user_id=p_target_id and expires_at>now();
 if not found then raise exception 'العضو غير متاح';end if;
 if p_action='kick' then
 delete from public.student_rooms_v3_moderators where room_id=p_room_id and user_id=p_target_id;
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
 insert into student_rooms_v3_private.management_audit(room_id,actor_id,target_id,action) values(p_room_id,p_actor_id,p_target_id,p_action);
 return to_jsonb(m)||jsonb_build_object('room_name','student-room-v3-'||p_room_id::text,'can_publish',p_action<>'kick' and m.seat is not null and not m.muted);
end $$;

create or replace function public.student_rooms_v3_token_info(p_room_id uuid) returns jsonb language sql stable security definer set search_path='' as $$
select to_jsonb(m)||jsonb_build_object('room_name','student-room-v3-'||m.room_id::text,'livekit_room_name','student-room-v3-'||m.room_id::text,'can_publish',m.seat is not null and not m.muted,'room_role',case when m.is_owner then 'owner' when m.is_moderator then 'moderator' else 'member' end,'expires_at',least(m.expires_at,r.expires_at))
from public.student_rooms_v3_members m join public.student_rooms_v3 r on r.id=m.room_id where m.room_id=p_room_id and m.user_id=auth.uid() and student_rooms_v3_private.active_member(p_room_id,auth.uid())
$$;

create or replace function public.student_rooms_v3_update(p_room_id uuid,p_name text,p_password text default null,p_is_private boolean default false) returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.student_rooms_v3%rowtype;begin
 if not student_rooms_v3_private.enabled() or not student_rooms_v3_private.eligible(auth.uid()) then raise exception 'غير مسموح';end if;
 select * into r from public.student_rooms_v3 where id=p_room_id and created_by=auth.uid() and expires_at>now() for update;
 if not found then raise exception 'للمالك فقط';end if;
 if char_length(btrim(coalesce(p_name,''))) not between 1 and 80 or (p_password is not null and octet_length(p_password) not between 4 and 64) then raise exception 'تحقق من البيانات';end if;
 if p_is_private then
 if p_password is not null then insert into student_rooms_v3_private.passwords values(p_room_id,extensions.crypt(p_password,extensions.gen_salt('bf',8))) on conflict(room_id) do update set hash=excluded.hash;
 elsif not r.is_private then raise exception 'كلمة المرور مطلوبة';end if;
 else delete from student_rooms_v3_private.passwords where room_id=p_room_id;end if;
 update public.student_rooms_v3 set name=btrim(p_name),is_private=p_is_private where id=p_room_id returning * into r;insert into student_rooms_v3_private.management_audit(room_id,actor_id,action) values(p_room_id,auth.uid(),'room_updated');return to_jsonb(r);
end $$;

-- Existing function grants explicitly retained.
revoke all on function public.student_rooms_v3_moderate(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.student_rooms_v3_moderate(uuid,uuid,uuid,text) to service_role;
revoke all on function public.student_rooms_v3_token_info(uuid),public.student_rooms_v3_update(uuid,text,text,boolean) from public,anon,authenticated;
grant execute on function public.student_rooms_v3_token_info(uuid),public.student_rooms_v3_update(uuid,text,text,boolean) to authenticated;

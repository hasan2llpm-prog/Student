-- Production compatibility candidate: PREPARE, test and back up before any deployment.
-- Live Student has no requested_role, gender, or identity-lock columns; existing original APK
-- signs up without V2 onboarding and uploads timestamp .jpg/.png/.webp avatars. Preserve all existing
-- profiles and direct original-client edits until an account voluntarily adopts V2 identity.
-- Gender/lock metadata MUST NOT be public.profiles columns. No production data was changed.
begin;

-- Refuse to layer this replacement over an earlier experimental schema with public gender fields.
-- If those exist in a test DB, review a separate privacy migration before proceeding.
do $$
begin
 if exists(select 1 from information_schema.columns where table_schema='public' and table_name='profiles'
           and column_name in ('gender','identity_locked_until','requires_identity_v2')) then
   raise exception 'previous_identity_draft_requires_private_data_migration';
 end if;
end $$;

alter table public.profiles add column if not exists requested_role text;
do $$
begin
 if not exists(select 1 from pg_constraint where conrelid='public.profiles'::regclass
    and conname='student_requested_role_values_beta') then
   alter table public.profiles add constraint student_requested_role_values_beta
     check(requested_role is null or requested_role in ('student','teacher'));
 end if;
end $$;
-- Actual role remains protected by the pre-existing privilege trigger. Backfill only
-- verified account choices or explicit existing pending teacher requests. Never invent
-- a choice for a field-complete legacy student whose old account_type_selected is false.
update public.profiles p set requested_role=case
 when lower(p.role) in ('teacher','instructor','professor') then 'teacher'
 when exists(select 1 from public.teacher_verification_requests t where t.teacher_id=p.id and lower(t.status)='pending') then 'teacher'
 when lower(p.role)='student' and p.account_type_selected and p.role_selected_at is not null then 'student'
 else null end
where p.requested_role is null and
 (lower(p.role) in ('teacher','instructor','professor')
  or exists(select 1 from public.teacher_verification_requests t where t.teacher_id=p.id and lower(t.status)='pending')
  or (lower(p.role)='student' and p.account_type_selected and p.role_selected_at is not null));
-- No profile_completed_at is backfilled: currently all existing values are NULL.
-- Case-insensitive uniqueness is authoritative; fail instead of rewriting conflicting accounts.
create unique index if not exists student_profile_username_ci_unique_beta
  on public.profiles(lower(username));

create schema if not exists student_identity_private;
revoke all on schema student_identity_private from public,anon;
grant usage on schema student_identity_private to authenticated;
create table if not exists student_identity_private.identity_state (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  gender text check(gender is null or gender in ('male','female')),
  requires_identity_v2 boolean not null default true,
  identity_locked_until timestamptz,
  avatar_object_path text,
  avatar_object_version text
);
create table if not exists student_identity_private.identity_config (
  id boolean primary key default true check(id),
  storage_origin text not null check(storage_origin ~ '^https://[a-z0-9-]+[.]supabase[.]co$')
);
alter table student_identity_private.identity_state enable row level security;
alter table student_identity_private.identity_config enable row level security;
revoke all on all tables in schema student_identity_private from public,anon,authenticated;

-- Trusted production origin is the existing app's public Supabase project URL (not a secret).
-- Synthetic rehearsal may use the same URL string without contacting it.
-- Refuse any prior mismatched configuration instead of silently rewriting avatar origins.
insert into student_identity_private.identity_config(id,storage_origin) values(true,'https://mlcbixsyizsuxxfjwrym.supabase.co')
 on conflict(id) do nothing;
do $$
begin
 if not exists(select 1 from student_identity_private.identity_config where id and storage_origin='https://mlcbixsyizsuxxfjwrym.supabase.co') then
   raise exception 'identity_storage_origin_mismatch';
 end if;
end $$;

-- Existing profiles are legacy; only newly inserted profiles need the V2 gender+lock setup.
insert into student_identity_private.identity_state(user_id,requires_identity_v2)
 select id,false from public.profiles on conflict(user_id) do nothing;

create or replace function student_identity_private.mark_new_profile()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
 insert into student_identity_private.identity_state(user_id,requires_identity_v2)
   values(new.id,true) on conflict(user_id) do nothing;
 return new;
end $$;
revoke all on function student_identity_private.mark_new_profile() from public,anon,authenticated;
drop trigger if exists student_identity_new_profile_beta on public.profiles;
create trigger student_identity_new_profile_beta after insert on public.profiles
for each row execute function student_identity_private.mark_new_profile();


-- Existing original privilege protection is BEFORE UPDATE. Its INSERT RLS lets a user
-- repair a missing own profile; guard that repair path too so a requested teacher type
-- can never grant an actual role or verified badge. Existing admin/service signup flows
-- remain authorized; the original auth trigger inserts default student.
create or replace function student_identity_private.protect_insert_privileges()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
 if auth.uid() is not null and not coalesce(public.current_user_is_admin(),false) then
   if new.id<>auth.uid() or new.role<>'student' or new.is_verified or
      new.verification_color is not null or new.verification_source is not null or new.verified_at is not null then
     raise exception 'profile_insert_privilege_forbidden' using errcode='42501';
   end if;
 end if;
 return new;
end $$;
revoke all on function student_identity_private.protect_insert_privileges() from public,anon,authenticated;
drop trigger if exists zz_student_identity_insert_privileges on public.profiles;
create trigger zz_student_identity_insert_privileges before insert on public.profiles
for each row execute function student_identity_private.protect_insert_privileges();

-- Own-only read; no gender or lock fields leak through ordinary profile SELECT or profileMap.
create or replace function public.student_own_profile_identity_beta()
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare uid uuid:=auth.uid(); st student_identity_private.identity_state%rowtype;
begin
 if uid is null then raise exception 'unauthorized' using errcode='42501'; end if;
 select * into st from student_identity_private.identity_state where user_id=uid;
 return jsonb_build_object('gender',st.gender,'identity_locked_until',st.identity_locked_until,
                           'requires_identity_v2',coalesce(st.requires_identity_v2,false));
end $$;
revoke all on function public.student_own_profile_identity_beta() from public,anon;
grant execute on function public.student_own_profile_identity_beta() to authenticated;

-- A private boolean lookup, including private-account matches, protects global username uniqueness.
create or replace function student_identity_private.username_available(p_username text)
returns boolean language plpgsql stable security definer set search_path=pg_catalog as $$
declare uid uuid:=auth.uid(); uname text:=lower(trim(coalesce(p_username,'')));
begin
 if uid is null then raise exception 'unauthorized' using errcode='42501'; end if;
 if uname !~ '^[a-z0-9_]{3,30}$' or uname='student' then return false; end if;
 if exists(select 1 from public.profiles p where lower(p.username)=uname and p.id<>uid) then return false; end if;
 if length(uname)=3 and not exists(select 1 from public.profiles p where p.id=uid and lower(p.username)=uname)
    and not exists(select 1 from public.student_short_username_entitlements e
      where e.user_id=uid and lower(coalesce(e.reserved_username,''))=uname) then return false; end if;
 return not exists(select 1 from public.student_short_username_entitlements e
    where lower(coalesce(e.reserved_username,''))=uname and e.user_id<>uid);
end $$;
revoke all on function student_identity_private.username_available(text) from public,anon,authenticated;
grant execute on function student_identity_private.username_available(text) to authenticated;
create or replace function public.student_username_available_beta(p_username text)
returns boolean language sql stable security invoker set search_path=pg_catalog as $$
 select student_identity_private.username_available(p_username)
$$;
revoke all on function public.student_username_available_beta(text) from public,anon;
grant execute on function public.student_username_available_beta(text) to authenticated;

create or replace function student_identity_private.valid_governorate(value text)
returns boolean language sql immutable set search_path=pg_catalog as $$
 select coalesce(value,'') in ('بغداد','نينوى','البصرة','صلاح الدين','دهوك','أربيل','السليمانية',
  'ديالى','واسط','ميسان','ذي قار','المثنى','بابل','كربلاء','النجف','الأنبار','الديوانية','كركوك','حلبجة')
$$;
revoke all on function student_identity_private.valid_governorate(text) from public,anon,authenticated;

-- Exact trusted project origin; never accept an attacker-controlled URL with a matching suffix.
-- New app paths are random UUID.jpg or timestamp.jpg. The installed original APK
-- uses timestamp.jpg/png/webp. Support all these image extensions after expiry;
-- unchanged legacy avatars may retain their old owned/versioned object path.
create or replace function student_identity_private.avatar_object(uid uuid,url text,strict_new boolean)
returns table(object_path text,object_version text) language plpgsql security definer set search_path=pg_catalog as $$
declare origin text; prefix text; path text; ver text;
begin
 select storage_origin into origin from student_identity_private.identity_config where id;
 if origin is null then raise exception 'identity_storage_origin_not_configured'; end if;
 prefix:=origin||'/storage/v1/object/public/avatars/';
 if url is null or left(url,length(prefix))<>prefix then
   if strict_new then raise exception 'avatar_wrong_project' using errcode='42501';
   else raise exception 'profile_avatar_refresh_required' using errcode='42501'; end if;
 end if;
 path:=substring(url from length(prefix)+1);
 if left(path,length(uid::text)+1)<>uid::text||'/' or path ~ '[?#%]' or path ~ '(^|/)\.\.(/|$)' then
   raise exception 'avatar_not_owned' using errcode='42501'; end if;
 if strict_new and path !~ ('^'||uid::text||'/([0-9]{10,16}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})[.](jpg|jpeg|png|webp)$') then
   raise exception 'avatar_versioned_path_required'; end if;
 -- Serialize attachment against mutation policies for this object name and validate real storage metadata.
 perform pg_advisory_xact_lock(hashtextextended('student-avatar:'||path,0));
 select o.version into ver from storage.objects o where o.bucket_id='avatars' and o.name=path
   and coalesce(o.owner_id,o.owner::text)=uid::text and coalesce(o.version,'')<>''
   and (not strict_new or (lower(coalesce(o.metadata->>'mimetype','')) in ('image/jpeg','image/png','image/webp')
       and case when coalesce(o.metadata->>'size','')~'^[0-9]+$' then (o.metadata->>'size')::numeric between 1 and 5242880 else false end));
 if ver is null then
   if strict_new then raise exception 'avatar_not_owned_or_version_missing' using errcode='42501';
   else raise exception 'profile_avatar_refresh_required' using errcode='42501'; end if;
 end if;
 return query select path,ver;
end $$;
revoke all on function student_identity_private.avatar_object(uuid,text,boolean) from public,anon,authenticated;

-- Narrow additional restrictive policies retain all existing storage policies/grants.
-- A confirmed avatar object cannot be overwritten, renamed, deleted, or recreated while locked.
-- Service role remains the moderation/retention authority. Validate concurrent mutation behavior in isolated tests.
create or replace function student_identity_private.avatar_mutation_allowed(bucket text,path text)
returns boolean language plpgsql security definer set search_path=pg_catalog as $$
begin
 if bucket is distinct from 'avatars' then return true; end if;
 if auth.uid() is null then return false; end if;
 if path is null then return false; end if;
 perform pg_advisory_xact_lock(hashtextextended('student-avatar:'||path,0));
 return not exists(select 1 from student_identity_private.identity_state s
   where s.avatar_object_path=path and s.identity_locked_until>statement_timestamp());
end $$;
revoke all on function student_identity_private.avatar_mutation_allowed(text,text) from public,anon,authenticated;
grant execute on function student_identity_private.avatar_mutation_allowed(text,text) to authenticated;
drop policy if exists student_identity_locked_avatar_insert_beta on storage.objects;
create policy student_identity_locked_avatar_insert_beta on storage.objects as restrictive for insert to authenticated
 with check(student_identity_private.avatar_mutation_allowed(bucket_id,name));
drop policy if exists student_identity_locked_avatar_update_beta on storage.objects;
create policy student_identity_locked_avatar_update_beta on storage.objects as restrictive for update to authenticated
 using(student_identity_private.avatar_mutation_allowed(bucket_id,name))
 with check(student_identity_private.avatar_mutation_allowed(bucket_id,name));
drop policy if exists student_identity_locked_avatar_delete_beta on storage.objects;
create policy student_identity_locked_avatar_delete_beta on storage.objects as restrictive for delete to authenticated
 using(student_identity_private.avatar_mutation_allowed(bucket_id,name));

-- Consistent locking order: profiles row, identity_state row, avatar advisory lock/storage row.
create or replace function student_identity_private.identity_complete(
 p_name text,p_username text,p_governorate text,p_gender text,p_requested text,p_avatar text
)
returns boolean language sql immutable set search_path=pg_catalog as $$
 select length(trim(coalesce(p_name,''))) between 2 and 100
   and lower(trim(coalesce(p_name,''))) not in ('student','مستخدم','طالب')
   and coalesce(p_username,'') ~ '^[a-z0-9_]{3,30}$' and p_username<>'student'
   and student_identity_private.valid_governorate(p_governorate)
   and coalesce(p_gender,'') in ('male','female') and coalesce(p_requested,'') in ('student','teacher')
   and coalesce(p_avatar,'')<>''
$$;
revoke all on function student_identity_private.identity_complete(text,text,text,text,text,text) from public,anon,authenticated;

create or replace function student_identity_private.lock_identity(uid uuid,url text,strict_new boolean)
returns void language plpgsql security definer set search_path=pg_catalog as $$
declare obj record;
begin
 select * into obj from student_identity_private.avatar_object(uid,url,strict_new);
 update student_identity_private.identity_state set identity_locked_until=statement_timestamp()+interval '720 hours',
   avatar_object_path=obj.object_path,avatar_object_version=obj.object_version where user_id=uid;
 if not found then raise exception 'identity_state_missing'; end if;
end $$;
revoke all on function student_identity_private.lock_identity(uuid,text,boolean) from public,anon,authenticated;

-- Protect legacy direct PATCH endpoints as well as the atomic V2 RPC. Private state is the authority:
-- no public profile column lets the client forge timestamps, completion, or gender.
create or replace function student_identity_private.guard_profile_identity()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
declare st student_identity_private.identity_state%rowtype; changed boolean; avatar_changed boolean; complete boolean;
begin
 changed:=row(new.full_name,new.username,new.governorate,new.requested_role,new.avatar_url)
      is distinct from row(old.full_name,old.username,old.governorate,old.requested_role,old.avatar_url);
 if not changed then return new; end if;
 insert into student_identity_private.identity_state(user_id,requires_identity_v2) values(old.id,false) on conflict(user_id) do nothing;
 select * into st from student_identity_private.identity_state where user_id=old.id for update;
 -- Original APK accounts may still be using the old editor during a staged rollout.
 -- Until gender is explicitly set by the new owner-only V2 RPC, never reject an old
 -- avatar/basic PATCH solely for missing V2 fields, and never synthesize completion.
 if st.gender is null and st.identity_locked_until is null then return new; end if;
 if st.identity_locked_until>statement_timestamp() then raise exception 'profile_identity_locked' using errcode='42501'; end if;
 avatar_changed:=new.avatar_url is distinct from old.avatar_url;
 if avatar_changed and coalesce(new.avatar_url,'')<>'' then
   perform student_identity_private.avatar_object(new.id,new.avatar_url,true);
 end if;
 complete:=student_identity_private.identity_complete(new.full_name,new.username,new.governorate,st.gender,new.requested_role,new.avatar_url);
 if st.identity_locked_until is not null and not complete then raise exception 'profile_identity_incomplete' using errcode='22023'; end if;
 if complete then
   perform student_identity_private.lock_identity(new.id,new.avatar_url,avatar_changed);
   new.profile_completed_at:=coalesce(old.profile_completed_at,statement_timestamp());
   new.account_type_selected:=true;
   new.role_selected_at:=coalesce(old.role_selected_at,statement_timestamp());
 end if;
 return new;
end $$;
revoke all on function student_identity_private.guard_profile_identity() from public,anon,authenticated;
drop trigger if exists zz_student_profile_identity_guard_beta on public.profiles;
-- After existing username/privilege normalization triggers (alphabetical trigger ordering).
create trigger zz_student_profile_identity_guard_beta before update on public.profiles
for each row execute function student_identity_private.guard_profile_identity();

-- Atomic own-profile editor including private gender. Actual role/id/verification are never assigned.
create or replace function public.student_update_profile_identity_v2(
 p_name text,p_username text,p_bio text,p_account_status text,p_governorate text,
 p_school text,p_university text,p_gender text default null,p_requested_role text default null,p_avatar_url text default null
)
returns void language plpgsql security definer set search_path=pg_catalog as $$
declare uid uuid:=auth.uid(); existing public.profiles%rowtype;
 st student_identity_private.identity_state%rowtype; after_row public.profiles%rowtype;
 change_gender boolean; public_changed boolean; complete boolean; selected_role text; avatar text; uname text:=lower(trim(coalesce(p_username,'')));
begin
 if uid is null then raise exception 'unauthorized' using errcode='42501'; end if;
 select * into existing from public.profiles where id=uid for update;
 if not found then raise exception 'profile_not_found'; end if;
 insert into student_identity_private.identity_state(user_id,requires_identity_v2) values(uid,false) on conflict(user_id) do nothing;
 select * into st from student_identity_private.identity_state where user_id=uid for update;
 if p_gender is not null and p_gender not in ('male','female') then raise exception 'gender_invalid'; end if;
 if p_requested_role is not null and p_requested_role not in ('student','teacher') then raise exception 'role_required'; end if;
 if coalesce(p_account_status,'') not in ('public','private') then raise exception 'account_status_invalid'; end if;
 selected_role:=case when existing.role in ('teacher','instructor','professor') then 'teacher' else coalesce(p_requested_role,existing.requested_role) end;
 avatar:=coalesce(p_avatar_url,existing.avatar_url);
 change_gender:=p_gender is not null and p_gender is distinct from st.gender;
 public_changed:=row(trim(p_name),uname,trim(p_governorate),selected_role,avatar)
                is distinct from row(existing.full_name,existing.username,existing.governorate,existing.requested_role,existing.avatar_url);
 if (change_gender or public_changed) and st.identity_locked_until>statement_timestamp() then raise exception 'profile_identity_locked' using errcode='42501'; end if;
 if public_changed and uname is distinct from existing.username and not student_identity_private.username_available(uname) then
   raise exception 'username_already_taken'; end if;
 if change_gender then update student_identity_private.identity_state set gender=p_gender where user_id=uid; end if;
 complete:=student_identity_private.identity_complete(trim(p_name),uname,trim(p_governorate),coalesce(p_gender,st.gender),selected_role,avatar);
 if (change_gender or public_changed) and not complete then raise exception 'profile_identity_incomplete'; end if;
 update public.profiles set full_name=trim(p_name),username=uname,bio=coalesce(p_bio,''),account_status=p_account_status,
  governorate=trim(p_governorate),school_name=nullif(trim(coalesce(p_school,'')),''),university_name=nullif(trim(coalesce(p_university,'')),''),
  requested_role=selected_role,avatar_url=avatar where id=uid returning * into after_row;
 -- A gender-only edit does not fire public field-change logic. Relock it explicitly in the same transaction.
 if complete and change_gender and not public_changed then
   perform student_identity_private.lock_identity(uid,after_row.avatar_url,false);
   update public.profiles set profile_completed_at=coalesce(profile_completed_at,statement_timestamp()),
    account_type_selected=true,role_selected_at=coalesce(role_selected_at,statement_timestamp()) where id=uid;
 end if;
end $$;
revoke all on function public.student_update_profile_identity_v2(text,text,text,text,text,text,text,text,text,text) from public,anon;
grant execute on function public.student_update_profile_identity_v2(text,text,text,text,text,text,text,text,text,text) to authenticated;

-- Onboarding use same atomic editor (preserves optional profile fields; role never escalated).
create or replace function public.student_complete_profile_identity_v2(
 p_name text,p_username text,p_governorate text,p_requested_role text,p_avatar_url text,p_gender text
)
returns void language plpgsql security definer set search_path=pg_catalog as $$
declare uid uuid:=auth.uid(); existing public.profiles%rowtype; st student_identity_private.identity_state%rowtype;
begin
 if uid is null then raise exception 'unauthorized' using errcode='42501'; end if;
 select * into existing from public.profiles where id=uid for update;
 if not found then raise exception 'profile_not_found'; end if;
 if not student_identity_private.identity_complete(trim(p_name),lower(trim(p_username)),trim(p_governorate),p_gender,p_requested_role,p_avatar_url) then
   raise exception 'profile_identity_incomplete'; end if;
 perform public.student_update_profile_identity_v2(p_name,p_username,existing.bio,coalesce(existing.account_status,'public'),p_governorate,
   existing.school_name,existing.university_name,p_gender,p_requested_role,p_avatar_url);
 select * into st from student_identity_private.identity_state where user_id=uid;
 if st.identity_locked_until is null or st.gender is distinct from p_gender then raise exception 'profile_identity_not_saved'; end if;
end $$;
revoke all on function public.student_complete_profile_identity_v2(text,text,text,text,text,text) from public,anon;
grant execute on function public.student_complete_profile_identity_v2(text,text,text,text,text,text) to authenticated;

-- Deployment blockers: back up production and review an isolated clone. Verify old-client
-- profile edits/signups, refresh incompatible legacy avatars only when the owner elects V2,
-- locked-object overwrite/rename/delete races, unrelated bucket access, and actual Android flows.
-- Gender is never exposed outside own RPC. Existing auth/role triggers and RLS remain unchanged.
commit;

-- Beta draft only. Do not apply to the shared Student/Stable database without
-- compatibility, privacy and migration review. Existing profiles are not forced through onboarding.
begin;

alter table public.profiles add column if not exists gender text;
alter table public.profiles add column if not exists identity_locked_until timestamptz;
alter table public.profiles add column if not exists requires_identity_v2 boolean not null default false;
alter table public.profiles alter column requires_identity_v2 set default true;
-- Fail deployment if legacy case-insensitive duplicates exist; never delete or rewrite profiles here.
create unique index if not exists student_profile_username_ci_unique_beta
  on public.profiles (lower(username));

create schema if not exists student_identity_private;
revoke all on schema student_identity_private from public, anon;
grant usage on schema student_identity_private to authenticated;

-- Check availability without disclosing a matching profile (including private accounts).
-- SECURITY DEFINER is limited to this boolean lookup and validates the authenticated user.
create or replace function student_identity_private.username_available(p_username text)
returns boolean language plpgsql stable security definer set search_path = pg_catalog as $$
declare uid uuid := auth.uid(); uname text := lower(trim(coalesce(p_username,'')));
begin
  if uid is null then raise exception 'unauthorized' using errcode = '42501'; end if;
  if uname !~ '^[a-z0-9_]{3,30}$' or uname = 'student' then return false; end if;
  if exists(select 1 from public.profiles p where lower(p.username) = uname and p.id <> uid) then return false; end if;
  if length(uname) = 3 and not exists(select 1 from public.profiles p where p.id = uid and lower(p.username) = uname)
      and not exists(select 1 from public.student_short_username_entitlements e
                     where e.user_id = uid and lower(coalesce(e.reserved_username,'')) = uname) then
    return false;
  end if;
  return not exists(select 1 from public.student_short_username_entitlements e
             where lower(coalesce(e.reserved_username,'')) = uname and e.user_id <> uid);
end $$;
revoke all on function student_identity_private.username_available(text) from public, anon, authenticated;
grant execute on function student_identity_private.username_available(text) to authenticated;

create or replace function public.student_username_available_beta(p_username text)
returns boolean language sql stable security invoker set search_path = pg_catalog as $$
  select student_identity_private.username_available(p_username)
$$;
revoke all on function public.student_username_available_beta(text) from public, anon;
grant execute on function public.student_username_available_beta(text) to authenticated;

-- Canonical values: Iraq's current nineteen governorates (Official Gazette 4825, 2025).
create or replace function student_identity_private.valid_governorate(value text)
returns boolean language sql immutable set search_path = pg_catalog as $$
 select coalesce(value,'') in ('بغداد','نينوى','البصرة','صلاح الدين','دهوك','أربيل','السليمانية',
  'ديالى','واسط','ميسان','ذي قار','المثنى','بابل','كربلاء','النجف','الأنبار','الديوانية','كركوك','حلبجة')
$$;
revoke all on function student_identity_private.valid_governorate(text) from public, anon;
grant execute on function student_identity_private.valid_governorate(text) to authenticated;

-- The server decides both timestamps and lock validity; no caller-supplied lock field is trusted.
-- Trigger covers existing PATCH endpoints as well as the onboarding RPC. No role/verification changes.
-- SECURITY DEFINER is needed only to check avatar ownership in storage.objects.
create or replace function student_identity_private.guard_profile_identity()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
declare
  changed boolean;
  avatar_changed boolean;
  previously_locked boolean := false;
  complete boolean;
begin
  if tg_op = 'INSERT' then
    new.requires_identity_v2 := true;
    new.identity_locked_until := null;
    changed := true;
    avatar_changed := new.avatar_url is not null;
  else
    -- Deny timestamp tampering even on unrelated profile updates.
    new.requires_identity_v2 := old.requires_identity_v2;
    new.identity_locked_until := old.identity_locked_until;
    previously_locked := old.identity_locked_until is not null;
    changed := row(new.full_name,new.username,new.governorate,new.gender,new.requested_role,new.avatar_url)
        is distinct from row(old.full_name,old.username,old.governorate,old.gender,old.requested_role,old.avatar_url);
    avatar_changed := new.avatar_url is distinct from old.avatar_url;
    if not changed then return new; end if;
    if old.identity_locked_until > statement_timestamp() then
      raise exception 'profile_identity_locked' using errcode='42501';
    end if;
  end if;

  if new.gender is not null and new.gender not in ('male','female') then
    raise exception 'gender_invalid' using errcode='22023';
  end if;

  if avatar_changed and coalesce(new.avatar_url,'') <> '' then
    if new.avatar_url !~ '^https://[^/]+/storage/v1/object/public/avatars/.+$'
       or not exists(select 1 from storage.objects o where o.bucket_id='avatars'
         and o.name like new.id::text||'/%'
         and right(new.avatar_url, length('/avatars/'||o.name)) = '/avatars/'||o.name) then
      raise exception 'avatar_not_owned' using errcode='42501';
    end if;
  end if;

  complete := length(trim(coalesce(new.full_name,''))) between 2 and 100
      and lower(trim(coalesce(new.full_name,''))) not in ('student','مستخدم','طالب')
      and coalesce(new.username,'') ~ '^[a-z0-9_]{3,30}$' and new.username <> 'student'
      and student_identity_private.valid_governorate(new.governorate)
      and coalesce(new.gender,'') in ('male','female')
      and coalesce(new.requested_role,'') in ('student','teacher')
      and coalesce(new.avatar_url,'') <> '';

  if previously_locked and not complete then
    raise exception 'profile_identity_incomplete' using errcode='22023';
  end if;
  if complete then
    new.identity_locked_until := statement_timestamp() + interval '720 hours';
  end if;
  return new;
end $$;
revoke all on function student_identity_private.guard_profile_identity() from public, anon, authenticated;
drop trigger if exists student_profile_identity_guard_beta on public.profiles;
create trigger student_profile_identity_guard_beta
before insert or update on public.profiles for each row
execute function student_identity_private.guard_profile_identity();

-- Existing owner-only UPDATE/RLS rules continue to authorize this SECURITY INVOKER RPC.
-- Atomic save; the guard sets the 30-day interval. Only requested_role is a self-selected value.
create or replace function public.student_complete_profile_identity_v2(
  p_name text, p_username text, p_governorate text, p_requested_role text, p_avatar_url text, p_gender text
)
returns void language plpgsql security invoker set search_path=pg_catalog as $$
declare
  uid uuid := auth.uid();
  existing_role text;
  lock_until timestamptz;
  uname text := lower(trim(coalesce(p_username,'')));
begin
  if uid is null then raise exception 'unauthorized' using errcode='42501'; end if;
  select role into existing_role from public.profiles where id=uid for update;
  if not found then raise exception 'profile_not_found'; end if;
  if length(trim(coalesce(p_name,''))) not between 2 and 100
      or lower(trim(p_name)) in ('student','مستخدم','طالب') then raise exception 'real_name_required'; end if;
  if not student_identity_private.username_available(uname) then raise exception 'username_already_taken'; end if;
  if not student_identity_private.valid_governorate(p_governorate) then raise exception 'governorate_required'; end if;
  if coalesce(p_requested_role,'') not in ('student','teacher') then raise exception 'role_required'; end if;
  if coalesce(p_gender,'') not in ('male','female') then raise exception 'gender_required'; end if;
  if coalesce(p_avatar_url,'') !~ '^https://[^/]+/.+' then raise exception 'avatar_required'; end if;
  update public.profiles set full_name=trim(p_name),username=uname,governorate=p_governorate,
      gender=p_gender,requested_role=case when existing_role='teacher' then 'teacher' else p_requested_role end,
      avatar_url=p_avatar_url where id=uid returning identity_locked_until into lock_until;
  if not found or lock_until is null then raise exception 'profile_identity_not_saved'; end if;
end $$;
revoke all on function public.student_complete_profile_identity_v2(text,text,text,text,text,text) from public,anon;
grant execute on function public.student_complete_profile_identity_v2(text,text,text,text,text,text) to authenticated;

-- Confirm profile RLS and Data API column visibility in isolated Beta before deploying.
-- Gender is not rendered in public profile UI; review whether it should be a private field
-- before exposing this draft to Stable's broad profile SELECT policies.
commit;

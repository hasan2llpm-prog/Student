-- Owner-only three-character username grant, preserving the target's account and identity lock.
create schema if not exists student_admin_username_private;
revoke all on schema student_admin_username_private from public,anon,authenticated;
create table if not exists student_admin_username_private.operations (
 txid bigint not null, backend_pid integer not null, administrator uuid not null,
 target uuid not null, username text not null check(username ~ '^[a-z0-9_]{3}$'),
 primary key(txid,backend_pid)
);
alter table student_admin_username_private.operations enable row level security;
revoke all on student_admin_username_private.operations from public,anon,authenticated;

-- The private marker is only valid for the transaction, actor, target and exact new username.
-- Every other profile field must be identical, except the standard update timestamp.
create or replace function student_admin_username_private.allowed(p_old public.profiles,p_new public.profiles)
returns boolean language sql stable security definer set search_path='' as $$
 select student_admin_private.is_admin() and p_old.id=p_new.id
 and p_old.username is distinct from p_new.username
 and (to_jsonb(p_old)-array['username','updated_at']) is not distinct from (to_jsonb(p_new)-array['username','updated_at'])
 and exists(select 1 from student_admin_username_private.operations o
 where o.txid=txid_current() and o.backend_pid=pg_backend_pid() and o.administrator=auth.uid()
 and o.target=p_new.id and o.username=p_new.username)
$$;
revoke all on function student_admin_username_private.allowed(public.profiles,public.profiles) from public,anon,authenticated;

-- Preserve all existing identity-completion and lock logic for ordinary edits.
-- Only the exact server-authorized, username-only assignment bypasses both guards.
do $migration$
declare d text;
begin
 select pg_get_functiondef('student_preview_profile_private.guard()'::regprocedure) into d;
 if position('student_admin_username_private.allowed(old,new)' in d)=0 then
  if position('if row(new.full_name,new.display_name,new.username' in d)=0 then raise exception 'username_preview_guard_patch_missing';end if;
  d:=replace(d,'if row(new.full_name,new.display_name,new.username','if student_admin_username_private.allowed(old,new) then return new;end if; if row(new.full_name,new.display_name,new.username');
  execute d;
 end if;
 select pg_get_functiondef('student_identity_private.guard_profile_identity()'::regprocedure) into d;
 if position('student_admin_username_private.allowed(old,new)' in d)=0 then
  if position('changed:=row(new.full_name,new.username,new.governorate,new.requested_role,new.avatar_url)' in d)=0 then raise exception 'username_identity_guard_patch_missing';end if;
  d:=replace(d,'changed:=row(new.full_name,new.username,new.governorate,new.requested_role,new.avatar_url)','if student_admin_username_private.allowed(old,new) then return new; end if; changed:=row(new.full_name,new.username,new.governorate,new.requested_role,new.avatar_url)');
  execute d;
 end if;
end $migration$;

create or replace function student_admin_username_private.target_available(p_user uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select p_user is not null and p_user<>auth.uid() and exists(
 select 1 from public.profiles p join auth.users u on u.id=p.id
 where p.id=p_user and lower(coalesce(p.role,''))<>'admin' and (u.banned_until is null or u.banned_until<=now())
 and not exists(select 1 from public.admin_users a where a.user_id=p.id))
$$;
revoke all on function student_admin_username_private.target_available(uuid) from public,anon,authenticated;

create or replace function public.student_admin_short_username_available_v1(p_user uuid,p_username text)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare n text:=lower(btrim(coalesce(p_username,'')));
begin
 perform student_admin_private.require_admin();
 if n !~ '^[a-z0-9_]{3}$' or not student_admin_username_private.target_available(p_user) then return false;end if;
 return not exists(select 1 from public.profiles p where p.id<>p_user and lower(p.username)=n)
 and not exists(select 1 from public.student_short_username_entitlements e where e.user_id<>p_user and lower(e.reserved_username)=n);
end $$;

create or replace function public.student_admin_assign_short_username_v1(p_user uuid,p_username text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare n text:=lower(btrim(coalesce(p_username,'')));p public.profiles%rowtype;e public.student_short_username_entitlements%rowtype;before_lock timestamptz;after_lock timestamptz;new_row public.profiles%rowtype;
begin
 perform student_admin_private.require_admin();
 if n !~ '^[a-z0-9_]{3}$' then raise exception 'username_invalid';end if;
 if not student_admin_username_private.target_available(p_user) then raise exception 'username_target_protected' using errcode='42501';end if;
 -- Same advisory lock as canonical username3 purchase. Profile and reserved-name unique indexes remain final guards.
 perform pg_advisory_xact_lock(hashtext('student_username3:'||n));
 select * into p from public.profiles where id=p_user for update;
 if not found or not student_admin_username_private.target_available(p_user) then raise exception 'username_target_protected' using errcode='42501';end if;
 if exists(select 1 from public.profiles x where x.id<>p_user and lower(x.username)=n) then raise exception 'username_already_taken';end if;
 if exists(select 1 from public.student_short_username_entitlements x where x.user_id<>p_user and lower(x.reserved_username)=n) then raise exception 'username_already_reserved';end if;
 select * into e from public.student_short_username_entitlements where user_id=p_user for update;
 if e.source_order_id is not null and e.reserved_username is distinct from n then raise exception 'username_existing_paid_reservation';end if;
 if p.username=n and e.reserved_username=n then return jsonb_build_object('username',n,'previous_username',p.username,'unchanged',true);end if;
 -- Canonical entitlement is one reservation per user. Gift replaces that user's previous reservation only, never another user's.
 insert into public.student_short_username_entitlements(user_id,source_order_id,granted_at,reserved_username)
 values(p_user,null,clock_timestamp(),n)
 on conflict(user_id) do update set source_order_id=null,granted_at=excluded.granted_at,reserved_username=excluded.reserved_username;
 select identity_locked_until into before_lock from student_identity_private.identity_state where user_id=p_user;
 if p.username is distinct from n then
  insert into student_admin_username_private.operations(txid,backend_pid,administrator,target,username)
  values(txid_current(),pg_backend_pid(),auth.uid(),p_user,n);
  update public.profiles set username=n where id=p_user returning * into new_row;
  delete from student_admin_username_private.operations where txid=txid_current() and backend_pid=pg_backend_pid();
  if new_row.username is distinct from n or (to_jsonb(new_row)-array['username','updated_at']) is distinct from (to_jsonb(p)-array['username','updated_at']) then raise exception 'username_profile_invariant';end if;
 end if;
 select identity_locked_until into after_lock from student_identity_private.identity_state where user_id=p_user;
 if after_lock is distinct from before_lock then raise exception 'username_lock_invariant';end if;
 perform student_preview_admin_private.audit('short_username_grant','profile',p_user::text,jsonb_build_object('previous_username',p.username,'username',n,'previous_reservation',e.reserved_username,'identity_lock_preserved',true));
 return jsonb_build_object('username',n,'previous_username',p.username,'unchanged',false);
exception when unique_violation then raise exception 'username_already_taken' using errcode='23505';
end $$;

revoke all on function public.student_admin_short_username_available_v1(uuid,text),public.student_admin_assign_short_username_v1(uuid,text) from public,anon,authenticated;
grant execute on function public.student_admin_short_username_available_v1(uuid,text),public.student_admin_assign_short_username_v1(uuid,text) to authenticated;

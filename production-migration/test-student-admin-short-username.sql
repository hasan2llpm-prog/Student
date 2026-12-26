-- Run only after migration. All simulated user actions, audit rows, reservations and username changes roll back.
begin;
set local lock_timeout='3s';
create temp table test_short_name as
select
 (select p.id from public.profiles p join public.admin_users a on a.user_id=p.id join auth.users u on u.id=p.id where lower(p.role)='admin' and lower(a.role)='admin' and (u.banned_until is null or u.banned_until<=now()) limit 1) owner_id,
 (select p.id from public.profiles p join auth.users u on u.id=p.id join student_identity_private.identity_state s on s.user_id=p.id where p.role<>'admin' and s.identity_locked_until>now() and (u.banned_until is null or u.banned_until<=now()) and not exists(select 1 from public.admin_users a where a.user_id=p.id) limit 1) user_id,
 (select candidate from (select 'z'||substr('abcdefghijklmnopqrstuvwxyz0123456789_',i,1)||substr('abcdefghijklmnopqrstuvwxyz0123456789_',j,1) candidate from generate_series(1,37)i cross join generate_series(1,37)j) names where not exists(select 1 from public.profiles p where lower(p.username)=candidate) and not exists(select 1 from public.student_short_username_entitlements e where lower(e.reserved_username)=candidate) order by candidate limit 1) available;
alter table test_short_name add column profile_hash text,add column identity_hash text,add column old_username text,add column duplicate text;
update test_short_name t set profile_hash=md5((to_jsonb(p)-array['username','updated_at'])::text),old_username=p.username from public.profiles p where p.id=t.user_id;
update test_short_name t set identity_hash=md5(to_jsonb(s)::text) from student_identity_private.identity_state s where s.user_id=t.user_id;
update test_short_name t set duplicate=(select p.username from public.profiles p where p.id<>t.user_id and p.username ~ '^[a-z0-9_]{3}$' limit 1);
grant select on test_short_name to authenticated;
set local role authenticated;
do $$
declare t record; denied boolean:=false;r jsonb;
begin
 select * into strict t from pg_temp.test_short_name;
 if t.owner_id is null or t.user_id is null or t.available is null then raise exception 'locked fixture unavailable';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',t.user_id,'role','authenticated')::text,true);
 begin perform public.student_admin_assign_short_username_v1(t.user_id,t.available);exception when insufficient_privilege then denied:=true;end;
 if not denied then raise exception 'ordinary user granted a short username';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',t.owner_id,'role','authenticated')::text,true);
 if public.student_admin_short_username_available_v1(t.owner_id,t.available) then raise exception 'protected owner allowed';end if;
 if public.student_admin_short_username_available_v1(t.user_id,'ab!') then raise exception 'invalid name allowed';end if;
 if t.duplicate is not null and public.student_admin_short_username_available_v1(t.user_id,t.duplicate) then raise exception 'duplicate name allowed';end if;
 if not public.student_admin_short_username_available_v1(t.user_id,t.available) then raise exception 'free name not available';end if;
 r:=public.student_admin_assign_short_username_v1(t.user_id,upper(t.available));
 if r->>'username'<>t.available or r->>'previous_username' is distinct from t.old_username then raise exception 'assignment result mismatch';end if;
 if not (public.student_admin_assign_short_username_v1(t.user_id,t.available)->>'unchanged')::boolean then raise exception 'assignment not idempotent';end if;
end $$;
reset role;
do $$
declare t record;begin select * into strict t from pg_temp.test_short_name;
 if not exists(select 1 from public.profiles p where p.id=t.user_id and p.username=t.available and md5((to_jsonb(p)-array['username','updated_at'])::text)=t.profile_hash) then raise exception 'non-username profile fields changed';end if;
 if not exists(select 1 from student_identity_private.identity_state s where s.user_id=t.user_id and md5(to_jsonb(s)::text)=t.identity_hash and s.identity_locked_until>now()) then raise exception 'identity lock or metadata changed';end if;
 if not exists(select 1 from public.student_short_username_entitlements e where e.user_id=t.user_id and e.reserved_username=t.available) then raise exception 'entitlement reservation missing';end if;
 if exists(select 1 from student_admin_username_private.operations o where o.txid=txid_current() and o.backend_pid=pg_backend_pid()) then raise exception 'operation marker not cleared';end if;
 if not exists(select 1 from public.student_admin_audit_log_v21 l where l.admin_id=t.owner_id and l.action='short_username_grant' and l.target_id=t.user_id::text and l.details->>'username'=t.available) then raise exception 'audit entry missing';end if;
end $$;
rollback;
select 'Owner assignment to locked profile, exact preserved identity/profile fields, duplicate/invalid checks, idempotent entitlement, nonadmin denied and audit passed; rolled back' result,
not has_function_privilege('anon','public.student_admin_assign_short_username_v1(uuid,text)','execute') and not has_schema_privilege('authenticated','student_admin_username_private','usage') as protected;

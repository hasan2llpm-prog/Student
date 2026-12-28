-- Temporary provisioning authorization. Only the SHA-256 of a random secret
-- is stored here; private schema, short expiry and service-role-only verification.
begin;
create table if not exists student_education_bots_private.provision_authorization(
 singleton boolean primary key default true check(singleton),
 token_hash text not null check(token_hash ~ '^[0-9a-f]{64}$'),
 expires_at timestamptz not null
);
alter table student_education_bots_private.provision_authorization enable row level security;
revoke all on student_education_bots_private.provision_authorization from public,anon,authenticated;
create or replace function public.student_education_bot_verify_provision_v1(p_token text)
returns boolean language sql stable security definer set search_path='' as $$
 select auth.role()='service_role' and coalesce(p_token ~ '^[0-9a-f]{64}$',false) and exists(
  select 1 from student_education_bots_private.provision_authorization a
  where a.singleton and a.expires_at>statement_timestamp()
    and a.token_hash=encode(extensions.digest(convert_to(p_token,'UTF8'),'sha256'),'hex'))
$$;
revoke all on function public.student_education_bot_verify_provision_v1(text) from public,anon,authenticated;
grant execute on function public.student_education_bot_verify_provision_v1(text) to service_role;
commit;

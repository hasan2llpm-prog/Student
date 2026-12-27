-- Narrow, expiring email allowlist for handset QA while public Google remains hidden.
create table if not exists student_google_signup_private.test_allowlist(
 email_hash bytea primary key, expires_at timestamptz not null
);
alter table student_google_signup_private.test_allowlist enable row level security;
revoke all on student_google_signup_private.test_allowlist from public,anon,authenticated;
create or replace function public.student_google_signup_test_ready_v1(p_email text)
returns boolean language sql stable security definer set search_path='' as $$
 select public.student_referral_signup_enabled_v1() and exists(
   select 1 from student_google_signup_private.test_allowlist
   where email_hash=pg_catalog.sha256(pg_catalog.convert_to(lower(trim(coalesce(p_email,''))),'UTF8'))
   and expires_at>statement_timestamp()
 )
$$;
revoke all on function public.student_google_signup_test_ready_v1(text) from public,anon,authenticated;
grant execute on function public.student_google_signup_test_ready_v1(text) to anon,authenticated;
create or replace function public.student_google_signup_prepare_v1(p_email text,p_code text)
returns boolean language plpgsql security definer set search_path='' as $$
declare h bytea; e text:=lower(trim(coalesce(p_email,''))); c text:=trim(coalesce(p_code,''));
begin
 if not (public.student_google_signup_ready_v1() or public.student_google_signup_test_ready_v1(e)) then return false; end if;
 if length(e)>254 or e!~'^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
 or not public.student_referral_code_validate_v1(c) then return false; end if;
 h:=pg_catalog.sha256(pg_catalog.convert_to(e,'UTF8'));
 -- Serialize the small pre-auth queue to keep it bounded even under abuse.
 perform pg_catalog.pg_advisory_xact_lock(892346,1);
 delete from student_google_signup_private.intents where expires_at<=statement_timestamp();
 if not exists(select 1 from student_google_signup_private.intents where email_hash=h)
 and (select count(*) from student_google_signup_private.intents)>=3000 then return false; end if;
 insert into student_google_signup_private.intents(email_hash,code,expires_at)
 values(h,c,statement_timestamp()+interval '10 minutes')
 on conflict(email_hash) do update set code=excluded.code,created_at=statement_timestamp(),
 expires_at=excluded.expires_at
 where student_google_signup_private.intents.created_at<=statement_timestamp()-interval '5 seconds'
 or student_google_signup_private.intents.code=excluded.code;
 return found;
end$$;

create or replace function student_google_signup_private.capture()
returns trigger language plpgsql security definer set search_path='' as $$
declare c text;
begin
 if coalesce(new.raw_app_meta_data->>'provider','')<>'google' then return new; end if;
 if new.email is null or not (public.student_google_signup_ready_v1() or public.student_google_signup_test_ready_v1(new.email)) then
  raise exception 'student_google_signup_closed';
 end if;
 delete from student_google_signup_private.intents
 where email_hash=pg_catalog.sha256(pg_catalog.convert_to(lower(trim(new.email)),'UTF8'))
 and expires_at>statement_timestamp() returning code into c;
 if c is null or student_preview_referral_private.inviter(c) is null then
  raise exception 'student_google_referral_required';
 end if;
 insert into student_google_signup_private.pending(user_id,proposed_code) values(new.id,c);
 return new;
end$$;

revoke all on function student_google_signup_private.capture() from public,anon,authenticated;

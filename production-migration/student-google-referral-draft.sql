-- DRAFT: apply first to isolated Lab; never enable Google provider before testing.
-- New Google users require a valid, short-lived referral intent for the email
-- verified by Google. Existing email accounts and their IDs are untouched.
create schema if not exists student_google_signup_private;
revoke all on schema student_google_signup_private from public,anon,authenticated;
create table if not exists student_google_signup_private.intents (
 email_hash bytea primary key,
 code text not null,
 created_at timestamptz not null default statement_timestamp(),
 expires_at timestamptz not null
);
create table if not exists student_google_signup_private.pending (
 user_id uuid primary key references auth.users(id) on delete cascade,
 proposed_code text not null,
 confirmed_at timestamptz
);
alter table student_google_signup_private.intents enable row level security;
alter table student_google_signup_private.pending enable row level security;
revoke all on all tables in schema student_google_signup_private from public,anon,authenticated;

insert into public.student_preview_flags_v1(feature_key,name,state,description)
values('google_signup','التسجيل بحساب Google','hidden','رمز الإحالة إلزامي. لا تفعّل قبل ربط واختبار Google OAuth.')
on conflict(feature_key) do nothing;

create or replace function public.student_google_signup_ready_v1()
returns boolean language sql stable security definer set search_path='' as $$
select student_preview_referral_private.enabled('google_signup')
 and public.student_referral_signup_enabled_v1();
$$;

create or replace function public.student_google_signup_prepare_v1(p_email text,p_code text)
returns boolean language plpgsql security definer set search_path='' as $$
declare h bytea; e text:=lower(trim(coalesce(p_email,''))); c text:=trim(coalesce(p_code,''));
begin
 if not public.student_google_signup_ready_v1() then return false; end if;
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

-- GoTrue's server-owned app_metadata is used only at account creation.
-- A direct OAuth signup without a referral intent cannot create a user.
-- The intent is NOT authoritative for XP: the actually signed-in user must
-- confirm their chosen code in the app before profile completion.
create or replace function student_google_signup_private.capture()
returns trigger language plpgsql security definer set search_path='' as $$
declare c text;
begin
 if coalesce(new.raw_app_meta_data->>'provider','')<>'google' then return new; end if;
 if not public.student_google_signup_ready_v1() or new.email is null then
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
drop trigger if exists student_google_invite_on_signup on auth.users;
create trigger student_google_invite_on_signup after insert on auth.users
for each row execute function student_google_signup_private.capture();

create or replace function public.student_google_referral_pending_v1()
returns boolean language sql stable security definer set search_path='' as $$
select exists(select 1 from student_google_signup_private.pending
 where user_id=auth.uid() and confirmed_at is null);
$$;

create or replace function public.student_google_referral_confirm_v1(p_code text)
returns boolean language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); c text:=trim(coalesce(p_code,'')); who uuid;
begin
 if me is null then raise exception 'unauthorized' using errcode='42501'; end if;
 perform 1 from student_google_signup_private.pending where user_id=me and confirmed_at is null for update;
 if not found then return false; end if;
 if not exists(select 1 from auth.users where id=me
  and email_confirmed_at is not null and (banned_until is null or banned_until<=statement_timestamp()))
 then return false; end if;
 if c!~'^[1-9]([0-9]{0,4}|[0-9]{6,18})$' then return false; end if;
 who:=student_preview_referral_private.inviter(c);
 if who is null or who=me then return false; end if;
 -- Do not overwrite any existing attribution, even if metadata was tampered with.
 insert into student_preview_referral_private.attributions(referred_user,inviter_user,code_at_signup)
 values(me,who,c) on conflict(referred_user) do nothing;
 if not exists(select 1 from student_preview_referral_private.attributions
 where referred_user=me and inviter_user=who and code_at_signup=c) then return false; end if;
 update student_google_signup_private.pending set confirmed_at=statement_timestamp() where user_id=me;
 return true;
end$$;

create or replace function student_google_signup_private.guard_profile_complete()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from student_google_signup_private.pending
  where user_id=new.user_id and confirmed_at is null)
 then raise exception 'رمز الإحالة مطلوب لإكمال التسجيل' using errcode='42501'; end if;
 return new;
end$$;
drop trigger if exists student_google_referral_before_complete on student_preview_profile_private.completed;
create trigger student_google_referral_before_complete before insert or update on student_preview_profile_private.completed
for each row execute function student_google_signup_private.guard_profile_complete();

revoke all on function public.student_google_signup_ready_v1(),public.student_google_signup_prepare_v1(text,text),public.student_google_referral_pending_v1(),public.student_google_referral_confirm_v1(text) from public,anon,authenticated;
grant execute on function public.student_google_signup_ready_v1(),public.student_google_signup_prepare_v1(text,text) to anon,authenticated;
grant execute on function public.student_google_referral_pending_v1(),public.student_google_referral_confirm_v1(text) to authenticated;
revoke all on all functions in schema student_google_signup_private from public,anon,authenticated;

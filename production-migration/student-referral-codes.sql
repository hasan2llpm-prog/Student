-- Stable 7+ digit referral ID and signup-only attribution. No monetary transactions.
create schema if not exists student_preview_referral_private;
revoke all on schema student_preview_referral_private from public,anon,authenticated;
create sequence if not exists student_preview_referral_private.standard_code_seq as bigint start with 1000000 minvalue 1000000 no cycle;
create table if not exists student_preview_referral_private.codes(
 user_id uuid primary key references auth.users(id) on delete cascade,
 code text not null unique check(code~'^[1-9][0-9]{6,18}$'),
 created_at timestamptz not null default statement_timestamp()
);
create table if not exists student_preview_referral_private.attributions(
 referred_user uuid primary key references auth.users(id) on delete cascade,
 inviter_user uuid not null references auth.users(id) on delete cascade,
 code_at_signup text not null,
 created_at timestamptz not null default statement_timestamp(),
 awarded_xp integer check(awarded_xp>=0), awarded_at timestamptz,
 check(referred_user<>inviter_user),
 check((awarded_xp is null)=(awarded_at is null))
);
create table if not exists student_preview_referral_private.settings(
 id boolean primary key default true check(id),
 xp_bonus integer not null default 50 check(xp_bonus between 0 and 10000),
 updated_at timestamptz not null default statement_timestamp()
);
insert into student_preview_referral_private.settings(id) values(true) on conflict do nothing;
-- Short aliases are curated by the owner. Six-digit codes are reserved.
-- No checkout is available before a real payment integration is approved.
create table if not exists student_preview_referral_private.short_codes(
 code text primary key check(code~'^[1-9][0-9]{0,4}$'),
 price_iqd integer check(price_iqd between 1 and 100000000),
 state text not null default 'available' check(state in ('available','archived','claimed')),
 assigned_to uuid references auth.users(id) on delete set null,
 created_at timestamptz not null default statement_timestamp(),
 check(state='claimed' or assigned_to is null)
);
create unique index if not exists student_referral_one_short_alias on student_preview_referral_private.short_codes(assigned_to) where assigned_to is not null;
alter table student_preview_referral_private.codes enable row level security;
alter table student_preview_referral_private.attributions enable row level security;
alter table student_preview_referral_private.settings enable row level security;
alter table student_preview_referral_private.short_codes enable row level security;
revoke all on all tables in schema student_preview_referral_private from public,anon,authenticated;
revoke all on all sequences in schema student_preview_referral_private from public,anon,authenticated;
create index if not exists student_referral_inviter_idx on student_preview_referral_private.attributions(inviter_user);

insert into public.student_preview_flags_v1(feature_key,name,state,description)
values ('referral_codes','رمز الإحالة','active','إظهار الرمز الرقمي الخاص بكل حساب'),
 ('referral_signup','الإحالة عند التسجيل','active','اشتراط رمز دعوة صالح عند إنشاء حساب جديد من نسخة Student الجديدة، مع استثناء النسخة الأصلية القديمة'),
 ('referral_short_catalog','الأرقام المميزة','active','عرض الأرقام الأقصر من ستة أرقام في المتجر. الشراء متوقف إلى حين تفعيل الدفع')
on conflict(feature_key) do nothing;

create or replace function student_preview_referral_private.enabled(p_key text)
returns boolean language sql stable set search_path='' as $$
 select exists(select 1 from public.student_preview_flags_v1 where feature_key=p_key and
  (state='active' or (state='scheduled' and launch_at<=statement_timestamp())));
$$;
create or replace function student_preview_referral_private.ensure_code(p_user uuid)
returns text language plpgsql security definer set search_path='' as $$
declare c text;
begin
 select code into c from student_preview_referral_private.codes where user_id=p_user;
 if c is not null then return c; end if;
 loop
  insert into student_preview_referral_private.codes(user_id,code)
   values (p_user,nextval('student_preview_referral_private.standard_code_seq')::text)
   on conflict do nothing returning code into c;
  if c is not null then return c;end if;
  select code into c from student_preview_referral_private.codes where user_id=p_user;
  if c is not null then return c;end if;
 end loop;
end $$;
create or replace function student_preview_referral_private.inviter(p_code text)
returns uuid language sql stable security definer set search_path='' as $$
 select a.owner_id from (
  select user_id owner_id from student_preview_referral_private.codes where code=p_code
  union all
  select assigned_to from student_preview_referral_private.short_codes where code=p_code and state='claimed'
 ) a join auth.users u on u.id=a.owner_id join public.profiles p on p.id=u.id
 where u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=statement_timestamp())
 limit 1;
$$;

-- Backfill migrated users once, without changing their original Auth/profile.
insert into student_preview_referral_private.codes(user_id,code)
select u.id,nextval('student_preview_referral_private.standard_code_seq')::text
from auth.users u where not exists(select 1 from student_preview_referral_private.codes c where c.user_id=u.id)
order by u.created_at,u.id on conflict do nothing;

-- New app sends a signup-only policy marker. The original APK lacks the marker,
-- so legacy registration is unaffected. Updating user_metadata later cannot create attribution.
create or replace function student_preview_referral_private.capture_signup()
returns trigger language plpgsql security definer set search_path='' as $$
declare c text; owner_id uuid; mandatory boolean;
begin
 mandatory:=coalesce(new.raw_user_meta_data->>'student_referral_policy','')='v1'
 and student_preview_referral_private.enabled('referral_codes')
 and student_preview_referral_private.enabled('referral_signup');
 if mandatory then
  c:=btrim(coalesce(new.raw_user_meta_data->>'student_referral_code',''));
  if c!~'^[1-9]([0-9]{0,4}|[0-9]{6,18})$' then raise exception 'student_referral_required';end if;
  owner_id:=student_preview_referral_private.inviter(c);
  if owner_id is null or owner_id=new.id then raise exception 'student_referral_invalid';end if;
  insert into student_preview_referral_private.attributions(referred_user,inviter_user,code_at_signup)
  values(new.id,owner_id,c);
 end if;
 -- A registry-allocation failure must not interrupt the legacy original APK.
 begin
  if student_preview_referral_private.enabled('referral_codes') then
   perform student_preview_referral_private.ensure_code(new.id);
  end if;
 exception when others then
  raise warning 'Student referral allocation failed (SQLSTATE %)',sqlstate;
 end;
 return new;
end $$;
create or replace trigger student_preview_referral_on_signup after insert on auth.users
for each row execute function student_preview_referral_private.capture_signup();

-- XP awarded only once after verified email AND completed real new-app profile.
-- Snapshot reward at award time: modifying the bonus cannot retroactively modify grants.
create or replace function student_preview_referral_private.reward(p_referred uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 update student_preview_referral_private.attributions a set
 awarded_xp=(select xp_bonus from student_preview_referral_private.settings where id),
 awarded_at=statement_timestamp()
 where a.referred_user=p_referred and a.awarded_at is null
 and exists(select 1 from auth.users u where u.id=p_referred and u.email_confirmed_at is not null
    and (u.banned_until is null or u.banned_until<=statement_timestamp()))
 and exists(select 1 from student_preview_profile_private.completed p where p.user_id=p_referred);
end $$;
create or replace function student_preview_referral_private.profile_completed()
returns trigger language plpgsql security definer set search_path='' as $$
begin perform student_preview_referral_private.reward(new.user_id);return new;end $$;
create or replace function student_preview_referral_private.email_confirmed()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.email_confirmed_at is not null and old.email_confirmed_at is null then
  perform student_preview_referral_private.reward(new.id);
 end if;
 return new;
end $$;
create or replace trigger student_preview_referral_profile_reward after insert or update on student_preview_profile_private.completed
for each row execute function student_preview_referral_private.profile_completed();
create or replace trigger student_preview_referral_email_reward after update of email_confirmed_at on auth.users
for each row execute function student_preview_referral_private.email_confirmed();
create or replace function student_preview_referral_private.xp_total(p_user uuid) returns bigint
language sql stable security definer set search_path='' as $$
 select coalesce(sum(awarded_xp),0)::bigint from student_preview_referral_private.attributions where inviter_user=p_user and awarded_at is not null;
$$;

-- Anonymous RPCs reveal only feature state and a boolean code match, never owner identity.
create or replace function public.student_referral_signup_enabled_v1() returns boolean
language sql stable security definer set search_path='' as $$
 select student_preview_referral_private.enabled('referral_codes')
  and student_preview_referral_private.enabled('referral_signup');
$$;
create or replace function public.student_referral_code_validate_v1(p_code text) returns boolean
language sql stable security definer set search_path='' as $$
 select public.student_referral_signup_enabled_v1()
  and coalesce(p_code~'^[1-9]([0-9]{0,4}|[0-9]{6,18})$',false)
  and student_preview_referral_private.inviter(p_code) is not null;
$$;
create or replace function public.student_my_referral_v1() returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); c text; short_code text; completed integer; registered integer; bonus bigint;
begin
 if me is null or not coalesce(public.student_beta_chat_account_allowed(),false) then
  raise exception 'referral_auth_required' using errcode='42501';
 end if;
 if not student_preview_referral_private.enabled('referral_codes') then
  return jsonb_build_object('enabled',false);
 end if;
 c:=student_preview_referral_private.ensure_code(me);
 select code into short_code from student_preview_referral_private.short_codes where assigned_to=me;
 select count(*)::integer,count(*) filter(where awarded_at is not null)::integer into registered,completed
 from student_preview_referral_private.attributions where inviter_user=me;
 bonus:=student_preview_referral_private.xp_total(me);
 return jsonb_build_object('enabled',true,'code',coalesce(short_code,c),'standard_code',c,'registered',registered,'completed',completed,'xp',bonus);
end $$;
create or replace function public.student_referral_catalog_v1() returns jsonb
language sql stable security definer set search_path='' as $$
 select case when auth.uid() is null or not student_preview_referral_private.enabled('referral_short_catalog')
 then '[]'::jsonb else coalesce((select jsonb_agg(to_jsonb(x)) from
 (select code,price_iqd from student_preview_referral_private.short_codes where state='available'
 order by length(code),code limit 100)x),'[]'::jsonb) end;
$$;
create or replace function public.student_referral_admin_v1() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 perform student_preview_admin_private.require('roles');
 return jsonb_build_object('xp_bonus',(select xp_bonus from student_preview_referral_private.settings where id),
 'codes',coalesce((select jsonb_agg(to_jsonb(x)) from (select code,price_iqd,state from student_preview_referral_private.short_codes order by length(code),code limit 100)x),'[]'::jsonb));
end $$;
create or replace function public.student_referral_admin_bonus_v1(p_xp integer) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform student_preview_admin_private.require('roles');
 if p_xp is null or p_xp not between 0 and 10000 then raise exception 'invalid_referral_bonus';end if;
 update student_preview_referral_private.settings set xp_bonus=p_xp,updated_at=statement_timestamp() where id;
 perform student_preview_admin_private.audit('referral_bonus','settings','referral',jsonb_build_object('xp_bonus',p_xp));
end $$;
create or replace function public.student_referral_admin_short_save_v1(p_code text,p_price integer) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform student_preview_admin_private.require('roles');
 if p_code is null or p_code!~'^[1-9][0-9]{0,4}$' or (p_price is not null and p_price not between 1 and 100000000) then raise exception 'invalid_referral_short_code';end if;
 insert into student_preview_referral_private.short_codes(code,price_iqd) values(p_code,p_price)
 on conflict(code) do update set price_iqd=excluded.price_iqd,state='available' where student_preview_referral_private.short_codes.state<>'claimed';
 if not found then raise exception 'referral_code_taken';end if;
 perform student_preview_admin_private.audit('referral_short_save','referral_code',p_code,jsonb_build_object('price_iqd',p_price));
end $$;
create or replace function public.student_referral_admin_short_archive_v1(p_code text) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform student_preview_admin_private.require('roles');
 update student_preview_referral_private.short_codes set state='archived' where code=p_code and state='available';
 if not found then raise exception 'referral_code_unavailable';end if;
 perform student_preview_admin_private.audit('referral_short_archive','referral_code',p_code);
end $$;
create or replace function public.student_referral_admin_short_claim_v1(p_code text) returns void
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid();
begin
 perform student_preview_admin_private.require('roles');
 if not student_preview_referral_private.enabled('referral_short_catalog') then raise exception 'referral_catalog_disabled';end if;
 update student_preview_referral_private.short_codes set state='claimed',assigned_to=me where code=p_code and state='available';
 if not found then raise exception 'referral_code_unavailable';end if;
 perform student_preview_admin_private.audit('referral_short_claim','referral_code',p_code,jsonb_build_object('free',true));
end $$;
revoke all on all functions in schema student_preview_referral_private from public,anon,authenticated;
revoke all on function public.student_my_referral_v1(),public.student_referral_signup_enabled_v1(),public.student_referral_code_validate_v1(text),public.student_referral_catalog_v1(),public.student_referral_admin_v1(),public.student_referral_admin_bonus_v1(integer),public.student_referral_admin_short_save_v1(text,integer),public.student_referral_admin_short_archive_v1(text),public.student_referral_admin_short_claim_v1(text) from public,anon,authenticated;
grant execute on function public.student_my_referral_v1(),public.student_referral_catalog_v1(),public.student_referral_admin_v1(),public.student_referral_admin_bonus_v1(integer),public.student_referral_admin_short_save_v1(text,integer),public.student_referral_admin_short_archive_v1(text),public.student_referral_admin_short_claim_v1(text) to authenticated;
grant execute on function public.student_referral_signup_enabled_v1(),public.student_referral_code_validate_v1(text) to anon,authenticated;
-- Real available premium-code catalogue; payments remain intentionally disabled.
insert into student_preview_referral_private.short_codes(code,price_iqd)
values('77',null),('123',null),('2026',null),('12345',null)
on conflict(code) do nothing;

-- Reserve permanent official referral aliases, without replacing any previously
-- issued standard or premium code. The short-code registry is the common namespace:
-- official allocations reserve a claimed row, so the existing store cannot sell,
-- archive or overwrite them. No purchase, XP award, notification or role change here.
create table if not exists student_preview_referral_private.official_aliases(
 user_id uuid primary key references auth.users(id) on delete cascade,
 code text not null unique references student_preview_referral_private.short_codes(code) on delete restrict,
 kind text not null check(kind in ('owner','staff')),
 granted_at timestamptz not null default clock_timestamp(),
 granted_by uuid references auth.users(id) on delete set null,
 grant_origin text not null check(grant_origin in ('owner_setup','staff_backfill','staff_promotion')),
 check((kind='owner' and code='1') or
       (kind='staff' and code~'^[1-9][0-9]{3,4}$' and code::integer between 4444 and 99999))
);
alter table student_preview_referral_private.official_aliases enable row level security;
revoke all on student_preview_referral_private.official_aliases from public,anon,authenticated;
create sequence if not exists student_preview_referral_private.staff_code_seq
 as integer start with 4444 minvalue 4444 maxvalue 99999 no cycle;
revoke all on sequence student_preview_referral_private.staff_code_seq from public,anon,authenticated;

-- Owner's exact requested alias, never reassign another person's already claimed
-- code. A claimed row with NULL owner is a historical reservation: do not take it.
do $$
declare owner_id uuid; existing student_preview_referral_private.short_codes%rowtype; owner_count integer; inserted_code text;
begin
 select count(*) into owner_count from auth.users u
 join public.profiles p on p.id=u.id join public.admin_users a on a.user_id=u.id
 where u.email_confirmed_at is not null
 and lower(p.role)='admin' and lower(a.role)='admin'
 and (u.banned_until is null or u.banned_until<=statement_timestamp());
 if owner_count<>1 then raise exception 'referral_owner_not_unique';end if;
 select u.id into owner_id from auth.users u
 join public.profiles p on p.id=u.id join public.admin_users a on a.user_id=u.id
 where u.email_confirmed_at is not null
 and lower(p.role)='admin' and lower(a.role)='admin'
 and (u.banned_until is null or u.banned_until<=statement_timestamp());

 if exists(select 1 from student_preview_referral_private.official_aliases
   where code='1' and user_id<>owner_id) then raise exception 'official_referral_owner_conflict';end if;
 if exists(select 1 from student_preview_referral_private.official_aliases
   where user_id=owner_id and code<>'1') then raise exception 'official_referral_existing_alias';end if;

 insert into student_preview_referral_private.short_codes(code,state,price_iqd)
 values('1','claimed',null) on conflict(code) do nothing returning code into inserted_code;
 select * into existing from student_preview_referral_private.short_codes where code='1' for update;
 if existing.assigned_to is not null and existing.assigned_to<>owner_id then
   raise exception 'official_referral_code_1_already_claimed';
 end if;
 -- Existing reservation created by this migration has no assignee; a historic
 -- claimed placeholder without a matching official record cannot be stolen.
 if existing.state='claimed' and existing.assigned_to is null and
    not exists(select 1 from student_preview_referral_private.official_aliases where user_id=owner_id and code='1')
    and inserted_code is null then
    raise exception 'official_referral_code_1_historical_reservation';
 end if;
 update student_preview_referral_private.short_codes set state='claimed'
 where code='1';
 insert into student_preview_referral_private.official_aliases(user_id,code,kind,grant_origin)
 values(owner_id,'1','owner','owner_setup') on conflict(user_id) do nothing;
end $$;

-- A short-code placeholder is inserted atomically before the official grant.
-- Both staff promotions and owner catalogue changes contend on the same PK, so
-- concurrently listed/claimed/archived numbers cannot be stolen. Standard 7+
-- digit codes and any assigned premium alias stay valid forever.
create or replace function student_preview_referral_private.ensure_staff_alias(p_user uuid,p_origin text)
returns text language plpgsql security definer set search_path='' as $$
declare c text; candidate text; claimed text; actor uuid:=auth.uid();
begin
 if p_origin not in ('staff_backfill','staff_promotion') then raise exception 'invalid_staff_referral_origin';end if;
 if not exists(select 1 from student_preview_admin_private.staff where user_id=p_user) then
   raise exception 'staff_referral_role_required' using errcode='42501';
 end if;
 -- A promotion, role update or re-promotion should always return the same alias.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('student-official-referral:'||p_user::text,0));
 select code into c from student_preview_referral_private.official_aliases where user_id=p_user;
 if c is not null then return c;end if;
 loop
  begin
   candidate:=nextval('student_preview_referral_private.staff_code_seq')::text;
  exception when sequence_generator_limit_exceeded then
   raise exception 'staff_referral_codes_exhausted';
  end;
  claimed:=null;
  insert into student_preview_referral_private.short_codes(code,state,price_iqd)
  values(candidate,'claimed',null) on conflict(code) do nothing returning code into claimed;
  exit when claimed is not null;
 end loop;
 insert into student_preview_referral_private.official_aliases(user_id,code,kind,granted_by,grant_origin)
 values(p_user,candidate,'staff',actor,p_origin);
 -- Administrative UI role grants already have a real authenticated owner actor.
 -- Migration/server-side grants still retain durable grant origin and timestamp.
 if actor is not null and student_preview_admin_private.role()='owner' then
   perform student_preview_admin_private.audit('staff_referral_grant','referral_code',candidate,
      jsonb_build_object('user_id',p_user,'origin',p_origin));
 end if;
 return candidate;
end $$;
create or replace function student_preview_referral_private.on_staff_granted()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform student_preview_referral_private.ensure_staff_alias(new.user_id,'staff_promotion');
 return new;
end $$;
-- There is deliberately no DELETE trigger: demotion cannot remove a referral alias.
create or replace trigger student_preview_referral_staff_grant
after insert or update of role on student_preview_admin_private.staff
for each row execute function student_preview_referral_private.on_staff_granted();

-- Deterministic backfill for any staff already present.
do $$
declare r record;
begin
 for r in select user_id from student_preview_admin_private.staff order by granted_at,user_id
 loop
  perform student_preview_referral_private.ensure_staff_alias(r.user_id,'staff_backfill');
 end loop;
end $$;

-- Every assigned alias is resolved by the same signup-time identity function.
-- Referral attribution, self-checks, completion and one-time XP logic are
-- unchanged; alternate aliases therefore cannot create duplicate rewards.
create or replace function student_preview_referral_private.inviter(p_code text)
returns uuid language sql stable security definer set search_path='' as $$
 select a.owner_id from (
  select user_id owner_id from student_preview_referral_private.codes where code=p_code
  union all
  select assigned_to from student_preview_referral_private.short_codes where code=p_code and state='claimed'
  union all
  select user_id from student_preview_referral_private.official_aliases where code=p_code
 ) a join auth.users u on u.id=a.owner_id join public.profiles p on p.id=u.id
 where u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=statement_timestamp())
 limit 1;
$$;
create or replace function public.student_my_referral_v1() returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); c text; short_code text; official_code text; official_kind text; completed integer; registered integer; bonus bigint;
begin
 if me is null or not coalesce(public.student_beta_chat_account_allowed(),false) then
  raise exception 'referral_auth_required' using errcode='42501';
 end if;
 if not student_preview_referral_private.enabled('referral_codes') then
  return jsonb_build_object('enabled',false);
 end if;
 c:=student_preview_referral_private.ensure_code(me);
 select code into short_code from student_preview_referral_private.short_codes where assigned_to=me;
 select code,kind into official_code,official_kind from student_preview_referral_private.official_aliases where user_id=me;
 select count(*)::integer,count(*) filter(where awarded_at is not null)::integer into registered,completed
 from student_preview_referral_private.attributions where inviter_user=me;
 bonus:=student_preview_referral_private.xp_total(me);
 return jsonb_build_object('enabled',true,'code',coalesce(official_code,short_code,c),
  'standard_code',c,'official_code',official_code,'official_kind',official_kind,
  'premium_code',short_code,'registered',registered,'completed',completed,'xp',bonus);
end $$;
-- Only an owner can see the official assignment type and username in
-- the existing referral administration list. Public storefront unchanged.
create or replace function public.student_referral_admin_v1() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 perform student_preview_admin_private.require('roles');
 return jsonb_build_object('xp_bonus',(select xp_bonus from student_preview_referral_private.settings where id),
 'codes',coalesce((select jsonb_agg(to_jsonb(x)) from (
   select c.code,c.price_iqd,c.state,a.kind official_kind,p.username official_username
   from student_preview_referral_private.short_codes c
   left join student_preview_referral_private.official_aliases a using(code)
   left join public.profiles p on p.id=a.user_id
   order by (a.kind is null),length(c.code),c.code limit 100
 )x),'[]'::jsonb));
end $$;
revoke all on all functions in schema student_preview_referral_private from public,anon,authenticated;
revoke all on function public.student_my_referral_v1(),public.student_referral_admin_v1() from public,anon,authenticated;
grant execute on function public.student_my_referral_v1(),public.student_referral_admin_v1() to authenticated;

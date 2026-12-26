-- Smoke test rolls back every role and alias change. ALTER SEQUENCE RESTART
-- is transaction-safe (unlike setval), so tests do not consume staff codes.
-- No Auth users are created and no notifications or external messages are sent.
begin;
set local lock_timeout='3s';
alter sequence student_preview_referral_private.staff_code_seq restart with 4444;
do $$
declare owner_id uuid; a uuid; b uuid; alias1 text; alias2 text; standard1 text; reserved text; previous_xp bigint;
begin
 select user_id into owner_id from student_preview_referral_private.official_aliases where kind='owner' and code='1';
 if owner_id is null or student_preview_referral_private.inviter('1') is distinct from owner_id then
   raise exception 'Missing or invalid owner code';
 end if;
 if not exists(select 1 from public.profiles p join public.admin_users q on q.user_id=p.id where p.id=owner_id and lower(p.role)='admin' and lower(q.role)='admin') then
   raise exception 'Owner does not have canonical admin privileges';
 end if;
 if exists(select 1 from student_preview_referral_private.short_codes where code='1' and state='available') then
   raise exception 'Owner alias is for sale';
 end if;
 select u.id into a from auth.users u join public.profiles p on p.id=u.id
 where u.id<>owner_id and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now())
 and not exists(select 1 from student_preview_referral_private.official_aliases o where o.user_id=u.id)
 and not exists(select 1 from student_preview_admin_private.staff s where s.user_id=u.id)
 and not exists(select 1 from public.admin_users s where s.user_id=u.id)
 order by u.created_at,u.id limit 1;
 select u.id into b from auth.users u join public.profiles p on p.id=u.id
 where u.id<>owner_id and u.id<>a and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now())
 and not exists(select 1 from student_preview_referral_private.official_aliases o where o.user_id=u.id)
 and not exists(select 1 from student_preview_admin_private.staff s where s.user_id=u.id)
 and not exists(select 1 from public.admin_users s where s.user_id=u.id)
 order by u.created_at,u.id limit 1;
 if a is null or b is null then raise exception 'Need two confirmed non-staff test accounts';end if;
 -- Simulate an occupied code. No owner or account data is altered.
 insert into student_preview_referral_private.short_codes(code,state) values('4444','archived') on conflict do nothing;
 select code into reserved from student_preview_referral_private.short_codes where code='4444';
 if reserved is null then raise exception 'Fixture unavailable';end if;
 select code into standard1 from student_preview_referral_private.codes where user_id=a;
 if standard1 is null then raise exception 'Standard code missing for test account';end if;
 previous_xp:=student_preview_referral_private.xp_total(a);
 insert into student_preview_admin_private.staff(user_id,role) values(a,'moderator');
 insert into student_preview_admin_private.staff(user_id,role) values(b,'support');
 select code into alias1 from student_preview_referral_private.official_aliases where user_id=a;
 select code into alias2 from student_preview_referral_private.official_aliases where user_id=b;
 if alias1 is null or alias2 is null or alias1::integer<4445 or alias2::integer<=alias1::integer then
  raise exception 'Staff sequence did not skip occupied code';
 end if;
 if student_preview_referral_private.inviter(alias1) is distinct from a or student_preview_referral_private.inviter(standard1) is distinct from a then
  raise exception 'Official/old standard alias invalid';
 end if;
 if exists(select 1 from student_preview_referral_private.short_codes where code in (alias1,alias2) and state='available') then
  raise exception 'Staff aliases are for sale';
 end if;
 update student_preview_admin_private.staff set role='editor' where user_id=a;
 delete from student_preview_admin_private.staff where user_id=a;
 if student_preview_referral_private.inviter(alias1) is distinct from a then raise exception 'Demotion removed alias';end if;
 insert into student_preview_admin_private.staff(user_id,role) values(a,'support');
 if (select code from student_preview_referral_private.official_aliases where user_id=a) is distinct from alias1 then
  raise exception 'Re-promotion changed alias';
 end if;
 if student_preview_referral_private.xp_total(a)<>previous_xp then raise exception 'Role grant awarded duplicate XP';end if;
end $$;
rollback;
select not has_schema_privilege('authenticated','student_preview_referral_private','usage') private_denied,
 not has_function_privilege('authenticated','student_preview_referral_private.ensure_staff_alias(uuid,text)','execute') staff_rpc_denied,
 'Owner code, occupied code skip, successive grants, demotion permanence, original code validity and no XP duplication verified' result;

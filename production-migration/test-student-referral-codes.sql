-- Rollback smoke tests. Never send notifications or insert Auth users.
begin;
set local lock_timeout='3s';
do $$
declare a uuid; b uuid; c text; before_xp bigint; after_xp bigint; bonus integer; stamp timestamptz;
begin
 if exists(select 1 from student_preview_referral_private.codes where code!~'^[1-9][0-9]{6,18}$') then raise exception 'Bad standard code';end if;
 if (select count(*) from student_preview_referral_private.codes)<>(select count(distinct code) from student_preview_referral_private.codes) then raise exception 'Duplicate referral code';end if;
 select u.id into a from auth.users u join public.profiles p on p.id=u.id where u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now()) limit 1;
 if a is null then raise exception 'Need one confirmed account to test';end if;
 c:=student_preview_referral_private.ensure_code(a);
 if c is distinct from student_preview_referral_private.ensure_code(a) then raise exception 'Nonstable code';end if;
 if student_preview_referral_private.inviter(c) is distinct from a then raise exception 'Valid referral not found';end if;
 select u.id into b from auth.users u join student_preview_profile_private.completed p on p.user_id=u.id where u.id<>a and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now()) and not exists(select 1 from student_preview_referral_private.attributions x where x.referred_user=u.id) limit 1;
 if b is not null then
   select xp_bonus into bonus from student_preview_referral_private.settings where id;
   before_xp:=student_preview_referral_private.xp_total(a);
   -- Simulate the isolated private signup attribution only inside rollback.
   insert into student_preview_referral_private.attributions(referred_user,inviter_user,code_at_signup) values(b,a,c);
   perform student_preview_referral_private.reward(b);
   select awarded_at into stamp from student_preview_referral_private.attributions where referred_user=b;
   if stamp is null then raise exception 'Referral reward failed';end if;
   after_xp:=student_preview_referral_private.xp_total(a);
   if after_xp<>before_xp+bonus then raise exception 'Referral reward incorrect';end if;
   perform student_preview_referral_private.reward(b);
   if student_preview_referral_private.xp_total(a)<>after_xp then raise exception 'Duplicate XP award';end if;
 end if;
end $$;
rollback;
select not has_schema_privilege('authenticated','student_preview_referral_private','usage') private_denied,
 not has_function_privilege('anon','public.student_my_referral_v1()','execute') anon_profile_denied,
 has_function_privilege('anon','public.student_referral_signup_enabled_v1()','execute') signup_flag_visible,
 has_function_privilege('anon','public.student_referral_code_validate_v1(text)','execute') boolean_validation_visible,
 'Stable unique codes; reward idempotence tested when completed pair available' result;

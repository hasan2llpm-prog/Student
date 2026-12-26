begin;
do $$ declare u uuid;tid uuid;pid uuid;prior bigint;after_xp bigint; existing_reward int;
begin
select id,xp into tid,existing_reward from student_earned_verification_private.xp_tasks where metric='posts' and period='daily' and active and target=1 limit 1;
select p.id into u from public.profiles p join auth.users a on a.id=p.id where p.account_status='public' and (a.banned_until is null or a.banned_until<=now()) and not exists(select 1 from student_earned_verification_private.xp_awards x where x.user_id=p.id and x.task_id=tid and x.period_start=student_earned_verification_private.period_start('daily')) limit 1;
if u is null or tid is null then raise exception 'fixture unavailable';end if;
perform set_config('request.jwt.claim.sub',u::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
prior:=student_earned_verification_private.xp_total(u);
pid:=public.student_preview_community_write_v1('post_create',p_content=>'Community XP rollback fixture '||gen_random_uuid()::text);
if not exists(select 1 from student_earned_verification_private.xp_events x where x.user_id=u and x.metric='posts' and x.source_id=pid) then raise exception 'post event not recorded';end if;
if not exists(select 1 from student_earned_verification_private.xp_awards x where x.user_id=u and x.task_id=tid and x.period_start=student_earned_verification_private.period_start('daily') and x.xp=existing_reward) then raise exception 'existing daily award not recorded';end if;
after_xp:=student_earned_verification_private.xp_total(u);if after_xp<prior+existing_reward then raise exception 'XP score not credited';end if;
end $$; rollback;
select 'existing community post XP task awarded correctly; no test data retained' result;

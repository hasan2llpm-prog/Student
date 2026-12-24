
-- Source-only supplement to 20261224_dashboard_v1.sql (blob 7e40122e...).
-- The user has not authorized a build or deployment. No currency issuance,
-- deduction, reward claim, existing voice/study-room edits, or task progress.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
do $$begin
 if to_regprocedure('public.student_admin_feature_save_v2(text,text,text,timestamptz,text,text,timestamptz)') is null
 or to_regprocedure('student_admin_private.require_admin()') is null
 or to_regprocedure('student_admin_private.prior(uuid,jsonb)') is null
 or to_regprocedure('student_admin_private.finish(uuid,jsonb,jsonb,text,text,text,jsonb)') is null then
 raise exception 'dashboard_v1_required_before_leisure_registry';
 end if;
end $$;
alter table public.student_beta_feature_controls_v1 drop constraint if exists student_beta_feature_controls_v1_feature_key_check;
alter table public.student_beta_feature_controls_v1 add constraint student_beta_feature_controls_v1_feature_key_check check(feature_key in
('stories','reels','posts','chats','rooms','store','diamonds','file_reader','speech','education','game_hub','guess_game','word_duel','context_run','listen_spell','guess_game_diamonds','dictionary','leisure_hub','odd_one_out','word_wheel','speed_true_false'));
-- Do not overwrite administrator settings on retry, including existing voice-room row.
insert into public.student_beta_feature_controls_v1(feature_key,scope,availability,custom_message,display_name,description) values
('leisure_hub','beta','ACTIVE','','التسلية التعليمية','ألعاب تعليمية مجانية تعمل دون اتصال'),
('odd_one_out','beta','ACTIVE','','الكلمة المختلفة','اختر الكلمة التي لا تنتمي إلى المجموعة'),
('word_wheel','beta','ACTIVE','','عجلة الكلمات','رتّب الأحرف لتكوين كلمة'),
('speed_true_false','beta','ACTIVE','','صح أم خطأ','تحدّ سريع لمعاني المفردات')
on conflict(feature_key) do nothing;
create or replace function public.student_admin_feature_save_v2(p_feature_key text,p_availability text,p_custom_message text,p_launch_at timestamptz,p_name text,p_description text,p_expected_updated_at timestamptz)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare saved public.student_beta_feature_controls_v1%rowtype; st text:=upper(trim(coalesce(p_availability,'')));
begin
 perform student_admin_private.require_admin();
 if p_feature_key not in ('stories','reels','posts','chats','store','diamonds','file_reader','speech','education','game_hub','guess_game','word_duel','context_run','listen_spell','guess_game_diamonds','dictionary','leisure_hub','odd_one_out','word_wheel','speed_true_false') or p_feature_key is null then raise exception 'feature_not_editable';end if;
 if st not in ('ACTIVE','HIDDEN','COMING_SOON','SCHEDULED') or length(coalesce(p_custom_message,''))>500 or length(coalesce(p_name,''))>80 or length(coalesce(p_description,''))>500 then raise exception 'invalid_feature';end if;
 if (st='SCHEDULED' and (p_launch_at is null or p_launch_at<=statement_timestamp())) or (st<>'SCHEDULED' and p_launch_at is not null) then raise exception 'invalid_launch';end if;
 if p_expected_updated_at is null then raise exception 'refresh_required';end if;
 update public.student_beta_feature_controls_v1 set availability=st,custom_message=trim(coalesce(p_custom_message,'')),launch_at=p_launch_at,
 display_name=trim(coalesce(p_name,'')),description=trim(coalesce(p_description,'')),updated_at=clock_timestamp()
 where feature_key=p_feature_key and scope='beta' and updated_at=p_expected_updated_at returning * into saved;
 if not found then raise exception 'feature_changed_refresh_required' using errcode='40001';end if;
 insert into public.student_admin_audit_log_v21(admin_id,action,target_type,target_id,details)
 values(auth.uid(),'feature_save','feature',p_feature_key,jsonb_build_object('availability',st,'launch_at',p_launch_at));
 perform student_admin_private.signal('admin');
 return jsonb_build_object('server_now',statement_timestamp(),'control',to_jsonb(saved));
end $$;
revoke all on function public.student_admin_feature_save_v2(text,text,text,timestamptz,text,text,timestamptz) from public,anon;
grant execute on function public.student_admin_feature_save_v2(text,text,text,timestamptz,text,text,timestamptz) to authenticated;
-- Administrative draft settings only. A server-backed question/session validator
-- AND idempotent authoritative wallet settlement must be separately deployed and
-- tested before a future migration can lift these capability constraints.
-- Do not expose enabled reward/lifeline toggles or ask players to pay.
create table if not exists student_admin_private.leisure_finance_rules_v1 (
 mode text primary key check(mode in ('odd_one_out','word_wheel','speed_true_false')),
 proposed_reward_diamonds integer not null default 0 check(proposed_reward_diamonds between 0 and 10000),
 proposed_lifeline_cost_diamonds integer not null default 0 check(proposed_lifeline_cost_diamonds between 0 and 10000),
 server_verified boolean not null default false check(server_verified=false),
 reward_enabled boolean not null default false check(reward_enabled=false),
 lifeline_enabled boolean not null default false check(lifeline_enabled=false),
 daily_task_reward_eligible boolean not null default false check(daily_task_reward_eligible=false),
 updated_at timestamptz not null default clock_timestamp()
);
alter table student_admin_private.leisure_finance_rules_v1 enable row level security;
revoke all on student_admin_private.leisure_finance_rules_v1 from public,anon,authenticated;
insert into student_admin_private.leisure_finance_rules_v1(mode)
 values('odd_one_out'),('word_wheel'),('speed_true_false') on conflict(mode) do nothing;

create or replace function public.student_admin_leisure_finance_snapshot_v1()
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 perform student_admin_private.require_admin();
 return jsonb_build_object('server_now',statement_timestamp(),'capability','unavailable',
  'rules',coalesce((select jsonb_agg(to_jsonb(r) order by mode) from student_admin_private.leisure_finance_rules_v1 r),'[]'::jsonb));
end $$;
revoke all on function public.student_admin_leisure_finance_snapshot_v1() from public,anon;
grant execute on function public.student_admin_leisure_finance_snapshot_v1() to authenticated;

-- Saving a proposed amount does not activate any reward/cost. No client-originated
-- score or wallet credit/debit endpoint is created. Future activation requires
-- a reviewed migration that removes the hard disabled constraints.
create or replace function public.student_admin_leisure_finance_save_v1(
 p_mode text,p_reward_diamonds integer,p_lifeline_cost_diamonds integer,
 p_expected_updated_at timestamptz,p_operation uuid,
 p_reward_enabled boolean default false,p_lifeline_enabled boolean default false)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare req jsonb:=jsonb_build_object('action','leisure_finance_draft','mode',p_mode,'reward',p_reward_diamonds,'lifeline',p_lifeline_cost_diamonds,'expected',p_expected_updated_at,'reward_enabled',p_reward_enabled,'lifeline_enabled',p_lifeline_enabled);
 result jsonb; saved student_admin_private.leisure_finance_rules_v1%rowtype;
begin
 result:=student_admin_private.prior(p_operation,req);
 if result is not null then return result;end if;
 if p_mode is null or p_mode not in ('odd_one_out','word_wheel','speed_true_false') then raise exception 'invalid_leisure_mode';end if;
 if p_reward_enabled is distinct from false or p_lifeline_enabled is distinct from false then raise exception 'leisure_server_verification_not_installed';end if;
 if p_reward_diamonds is null or p_reward_diamonds not between 0 and 10000 or p_lifeline_cost_diamonds is null or p_lifeline_cost_diamonds not between 0 and 10000 then raise exception 'invalid_proposed_finance_amount';end if;
 if p_expected_updated_at is null then raise exception 'refresh_required';end if;
 update student_admin_private.leisure_finance_rules_v1 set proposed_reward_diamonds=p_reward_diamonds,
  proposed_lifeline_cost_diamonds=p_lifeline_cost_diamonds,updated_at=clock_timestamp()
 where mode=p_mode and updated_at=p_expected_updated_at and not server_verified and not reward_enabled and not lifeline_enabled and not daily_task_reward_eligible
 returning * into saved;
 if not found then raise exception 'leisure_finance_changed_refresh_required' using errcode='40001';end if;
 result:=jsonb_build_object('server_now',statement_timestamp(),'capability','unavailable','rule',to_jsonb(saved));
 return student_admin_private.finish(p_operation,req,result,'leisure_finance_draft_save','leisure_game',p_mode,
  jsonb_build_object('proposed_reward_diamonds',p_reward_diamonds,'proposed_lifeline_cost_diamonds',p_lifeline_cost_diamonds,'active',false));
end $$;
revoke all on function public.student_admin_leisure_finance_save_v1(text,integer,integer,timestamptz,uuid,boolean,boolean) from public,anon;
grant execute on function public.student_admin_leisure_finance_save_v1(text,integer,integer,timestamptz,uuid,boolean,boolean) to authenticated;
commit;

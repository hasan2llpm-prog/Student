
-- Source-only leisure hub leaderboard; separate from held Realtime ticker policy.
-- Requires admin control plane v1 + exact leisure registry supplemental.
-- No score/reward writes, no wallet/diamonds, no room/study changes.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
do $$begin
 if to_regnamespace('student_admin_private') is null
 or not exists(select 1 from public.student_beta_feature_controls_v1 where feature_key='leisure_hub')
 or to_regclass('student_duel_private.answers') is null or to_regclass('student_duel_private.questions') is null then
 raise exception 'leisure_registry_and_verified_progress_required';
 end if;
end $$;
create or replace function student_admin_private.leisure_feature_active(p_feature_key text)
returns boolean language sql stable security definer set search_path=pg_catalog as $$
 select p_feature_key in ('leisure_hub','odd_one_out','word_wheel','speed_true_false')
 and exists(select 1 from public.student_beta_feature_controls_v1 c where c.feature_key=p_feature_key and c.scope='beta'
 and (c.availability='ACTIVE' or (c.availability='SCHEDULED' and c.launch_at<=statement_timestamp())))
$$;
revoke all on function student_admin_private.leisure_feature_active(text) from public,anon,authenticated;
create or replace function student_admin_private.leisure_visible_between(p_viewer uuid,p_subject uuid)
returns boolean language sql stable security definer set search_path=pg_catalog as $$
 select p_viewer is not null and p_subject is not null
 and exists(select 1 from auth.users u join public.profiles p on p.id=u.id where u.id=p_viewer and (u.banned_until is null or u.banned_until<=statement_timestamp()))
 and exists(select 1 from auth.users u join public.profiles p on p.id=u.id where u.id=p_subject
   and (u.banned_until is null or u.banned_until<=statement_timestamp())
   and lower(trim(coalesce(p.account_status,'')))='public'
   and lower(trim(coalesce(p.role,''))) in ('student','teacher')
   and coalesce(nullif(trim(p.display_name),''),nullif(trim(p.full_name),''),nullif(trim(p.username),'')) is not null)
 and not exists(select 1 from public.blocks b where (b.blocker_id=p_viewer and b.blocked_id=p_subject) or (b.blocker_id=p_subject and b.blocked_id=p_viewer))
 and not exists(select 1 from public.chat_blocks b where (b.blocker_id=p_viewer and b.blocked_id=p_subject) or (b.blocker_id=p_subject and b.blocked_id=p_viewer))
$$;
revoke all on function student_admin_private.leisure_visible_between(uuid,uuid) from public,anon,authenticated;

create or replace function public.student_leisure_leaderboard_v1()
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare uid uuid:=auth.uid(); ts timestamptz:=statement_timestamp(); local_week timestamp;
 week_start timestamptz; week_end timestamptz; leaders jsonb;
begin
 if uid is null or not exists(select 1 from auth.users u join public.profiles p on p.id=u.id where u.id=uid and (u.banned_until is null or u.banned_until<=ts)) then
 raise exception 'unauthorized' using errcode='42501';
 end if;
 if not student_admin_private.leisure_feature_active('leisure_hub') then raise exception 'leisure_not_active';end if;
 local_week:=date_trunc('week',ts at time zone 'Asia/Baghdad');
 week_start:=local_week at time zone 'Asia/Baghdad';
 week_end:=(local_week+interval '7 days') at time zone 'Asia/Baghdad';
 -- Not a wallet/XP total. One point per actual server-validated correct English
 -- MCQ completion, and per private answer verified against its server question
 -- in a finished online duel. Current local/offline scores and user taps excluded.
 with question_points as (
  select c.user_id,count(*)::bigint correct_questions,0::bigint correct_duel_answers
  from public.english_user_completed_items c join public.english_mcq_questions q on q.id=c.item_id
  where c.item_type='question' and c.is_correct is true
  and c.completed_at>=week_start and c.completed_at<week_end and c.completed_at<=ts group by c.user_id
 ), duel_points as (
  select a.player_id user_id,0::bigint correct_questions,count(*)::bigint correct_duel_answers
  from student_duel_private.answers a
  join student_duel_private.questions q on q.duel_id=a.duel_id and q.position=a.position
  join public.student_word_duels_beta_v1 d on d.id=a.duel_id
  where d.status='finished' and d.starts_at is not null and d.ends_at is not null and d.ends_at<=ts
    and a.player_id in(d.inviter_id,d.invitee_id) and a.correct is true and a.selected_index=q.correct_index
    and a.answered_at>=d.starts_at and a.answered_at<d.ends_at
    and a.answered_at>=week_start and a.answered_at<week_end and a.answered_at<=ts
  group by a.player_id
 ), points as (
  select x.user_id,sum(x.correct_questions)::bigint correct_questions,sum(x.correct_duel_answers)::bigint correct_duel_answers
  from (select * from question_points union all select * from duel_points)x group by x.user_id
 ), top_two as (
  select p.id user_id, left(coalesce(nullif(trim(p.display_name),''),nullif(trim(p.full_name),''),nullif(trim(p.username),'')),80) display_name,
    case when p.avatar_url ~ '^https://mlcbixsyizsuxxfjwrym[.]supabase[.]co/storage/v1/object/public/avatars/[a-zA-Z0-9_./-]+$'
      and position('..' in p.avatar_url)=0 and length(p.avatar_url)<=1000 then p.avatar_url else null end avatar_url,
    left(nullif(trim(p.governorate),''),80) governorate,
    s.correct_questions+s.correct_duel_answers points,s.correct_questions,s.correct_duel_answers
  from points s join public.profiles p on p.id=s.user_id
  where s.correct_questions+s.correct_duel_answers>0 and student_admin_private.leisure_visible_between(uid,p.id)
  order by points desc,p.id limit 2
 ), ranked as (
  select (row_number() over(order by points desc,user_id))::integer rank,t.* from top_two t
 )
 select coalesce(jsonb_agg(to_jsonb(r) order by r.rank),'[]'::jsonb) into leaders from ranked r;
 return jsonb_build_object('week_start',week_start,'week_end',week_end,'server_now',ts,'leaders',leaders);
end $$;
revoke all on function public.student_leisure_leaderboard_v1() from public,anon;
grant execute on function public.student_leisure_leaderboard_v1() to authenticated;
-- Explicitly fail closed until the separately held private Realtime channel
-- policy migration is installed by an authorized Realtime table owner.
create or replace function public.student_leisure_activity_ready_v1()
returns boolean language sql stable set search_path=pg_catalog as $$select false$$;
revoke all on function public.student_leisure_activity_ready_v1() from public,anon;
grant execute on function public.student_leisure_activity_ready_v1() to authenticated;
commit;

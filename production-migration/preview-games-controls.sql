-- Per-game preview-only Feature Flags. Default closed until data and UI are verified.
insert into public.student_preview_flags_v1(feature_key,name,state,message) values
 ('game_guess','تحدي التخمين الذكي','coming_soon','سيتوفر قريباً'),
 ('game_duel','تحدي المفردات','coming_soon','سيتوفر قريباً'),
 ('game_context','سباق السياق والجمل','coming_soon','سيتوفر قريباً'),
 ('game_listen','الاستماع والإملاء','coming_soon','سيتوفر قريباً'),
 ('game_odd','الكلمة الدخيلة','coming_soon','سيتوفر قريباً'),
 ('game_wheel','صائد الحروف','coming_soon','سيتوفر قريباً'),
 ('game_truefalse','صح أم خطأ','coming_soon','سيتوفر قريباً')
on conflict(feature_key) do nothing;

-- Only vetted concrete picture keys may appear in guess snapshots.
-- Privileged seed SQL adds approved asset keys; clients cannot read/modify this list.
create table student_preview_games_private.visual_keys(
 visual_key text primary key check(length(visual_key) between 1 and 60 and visual_key ~ '^[a-z0-9_-]+$')
);
alter table student_preview_games_private.visual_keys enable row level security;
revoke all on student_preview_games_private.visual_keys from public,anon,authenticated;
insert into student_preview_games_private.visual_keys(visual_key) values
 ('apple'),('cat'),('dog'),('bird'),('house'),('car'),('table'),('chair'),('tree'),('book'),('phone'),('bicycle'),('banana'),('horse'),('flower'),('train'),('bus'),('umbrella'),('violin'),('guitar'),('elephant'),('lion'),('tiger'),('rabbit'),('fish'),('airplane'),('camera'),('clock'),('shoe'),('bread'),('orange'),('butterfly'),('sun'),('moon'),('mountain');

create function student_preview_games_private.require_enabled(p_mode text) returns void language plpgsql stable security definer set search_path='' as $$
declare n int;
begin
 if p_mode not in ('guess','duel','context','listen','odd','wheel','truefalse') or p_mode is null then raise exception 'game_mode_invalid';end if;
 select count(*) into n from public.student_preview_flags_v1 where feature_key in (
 'game_'||p_mode,case when p_mode in ('odd','wheel','truefalse') then 'entertainment' else 'game_hub' end
 ) and (state='active' or (state='scheduled' and launch_at<=now()));
 if n<>2 then raise exception 'game_feature_disabled';end if;
end $$;
revoke all on function student_preview_games_private.require_enabled(text) from public,anon,authenticated;

create or replace function student_preview_games_private.snapshot(p_match uuid,m uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.student_preview_game_matches_v1; questions jsonb; answers jsonb;
begin
 select * into r from public.student_preview_game_matches_v1 where id=p_match and m in(inviter_id,invitee_id);
 if not found then raise exception 'game_not_found' using errcode='42501'; end if;
 -- Explicit allow-list: never return raw question JSON or another player's answers.
 select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
 'position',q.position,'prompt',q.question->'prompt','options',q.question->'options','kind',q.question->'kind','letters',q.question->'letters','seconds',q.question->'seconds',
 'audio_word',case when r.mode='listen' then q.question->'word' else null end,
 'visual_key',case when r.mode='guess' and exists(select 1 from student_preview_games_private.visual_keys k where k.visual_key=q.question->>'visual_key') then q.question->'visual_key' else null end,
 'hint',case when r.mode='wheel' then q.question->'hint' else null end
 )) order by q.position),'[]'::jsonb) into questions
 from student_preview_games_private.round_questions q where q.match_id=p_match;
 select coalesce(jsonb_agg(jsonb_build_object('position',a.position,'correct',a.correct,'word',q.question->'word','meaning',q.question->'meaning',
 'correct_index',case when q.question->>'kind'<>'letters' then (q.question->>'correct')::int else null end,'answer',a.answer) order by a.position),'[]'::jsonb) into answers
 from student_preview_games_private.answers a join student_preview_games_private.round_questions q using(match_id,position)
 where a.match_id=p_match and a.player_id=m;
 return student_preview_games_private.summary(r,m)||jsonb_build_object('questions',questions,'my_answers',answers);
end $$;
create or replace function public.student_preview_game_invite_v1(p_mode text,p_username text) returns jsonb language plpgsql security definer set search_path='' as $$
declare m uuid:=student_preview_games_private.me(); other uuid; a_name text; b_name text; r public.student_preview_game_matches_v1; normalized text:=lower(ltrim(trim(coalesce(p_username,'')),'@')); t timestamptz:=clock_timestamp();
begin
 if p_mode is null or p_mode not in ('guess','duel','context','listen','odd','wheel','truefalse') then raise exception 'game_mode_invalid';end if;
 perform student_preview_games_private.require_enabled(p_mode);
 if length(normalized) not between 1 and 80 then raise exception 'game_account_missing'; end if;
 select p.id,coalesce(nullif(trim(p.full_name),''),p.username) into other,b_name
 from public.profiles p join auth.users u on u.id=p.id where lower(p.username)=normalized and (u.banned_until is null or u.banned_until<=now());
 if not found or other=m then raise exception 'game_account_missing'; end if;
 select coalesce(nullif(trim(p.full_name),''),p.username,'Student') into a_name from public.profiles p where p.id=m;
 if (select count(*) from (select 1 from public.student_preview_game_questions_v1 where mode=p_mode limit 10)k)<10 then raise exception 'game_questions_unavailable';end if;
 -- Serializes invitations made by one user and checks existing open matches.
 perform pg_advisory_xact_lock(hashtextextended(m::text,4521));
 perform student_preview_games_private.expire(m);
 select * into r from public.student_preview_game_matches_v1 where least(inviter_id,invitee_id)=least(m,other) and greatest(inviter_id,invitee_id)=greatest(m,other) and mode=p_mode and status in ('pending','active');
 if found then return student_preview_games_private.summary(r,m); end if;
 if (select count(*) from public.student_preview_game_matches_v1 where inviter_id=m and status in ('pending','active'))>=5 then raise exception 'game_too_many_invites';end if;
 begin
  insert into public.student_preview_game_matches_v1(mode,inviter_id,invitee_id,inviter_name,invitee_name,invite_expires_at)
  values(p_mode,m,other,a_name,coalesce(b_name,'Student'),t+interval '5 minutes') returning * into r;
 exception when unique_violation then
  select * into r from public.student_preview_game_matches_v1 where least(inviter_id,invitee_id)=least(m,other) and greatest(inviter_id,invitee_id)=greatest(m,other) and mode=p_mode and status in ('pending','active');
  if not found then raise;end if;
 end;
 return student_preview_games_private.summary(r,m);
end $$;
create or replace function public.student_preview_game_respond_v1(p_match uuid,p_action text) returns jsonb language plpgsql security definer set search_path='' as $$
declare m uuid:=student_preview_games_private.me(); r public.student_preview_game_matches_v1;t timestamptz; qcount int;
begin
 perform student_preview_games_private.expire(m,p_match);
 select * into r from public.student_preview_game_matches_v1 where id=p_match and m in(inviter_id,invitee_id) for update;
 if not found then raise exception 'game_not_found' using errcode='42501'; end if;
 if p_action is null or p_action not in ('accept','decline','cancel') then raise exception 'game_action_invalid';end if;
 if (p_action in ('accept','decline') and m<>r.invitee_id) or (p_action='cancel' and m<>r.inviter_id) then raise exception 'game_action_denied' using errcode='42501';end if;
 if r.status<>'pending' then return student_preview_games_private.snapshot(p_match,m);end if;
 t:=clock_timestamp();
 if p_action='accept' then
  perform student_preview_games_private.require_enabled(r.mode);
  -- Same ten vetted bank questions for both players, immutable for this match.
  insert into student_preview_games_private.round_questions(match_id,position,question)
   select p_match,(row_number() over(order by random())-1)::int,q.question
   from (select question from public.student_preview_game_questions_v1 where mode=r.mode order by random() limit 10) q;
  get diagnostics qcount=row_count;
  if qcount<>10 then raise exception 'game_questions_unavailable';end if;
  update public.student_preview_game_matches_v1 set status='active',starts_at=t,ends_at=t+case when mode='duel' then interval '60 seconds' else interval '120 seconds' end,updated_at=t where id=p_match;
 else
  update public.student_preview_game_matches_v1 set status=case when p_action='decline' then 'declined' else 'cancelled' end,updated_at=t where id=p_match;
 end if;
 return student_preview_games_private.snapshot(p_match,m);
end $$;

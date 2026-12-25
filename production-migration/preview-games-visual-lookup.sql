-- Preview-only visual image lookup hints. No legacy changes or rewards.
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
 -- Free visual guessing games use this lexical key solely for picture lookup.
 -- It is not rendered as text or a scoring key in the client.
 'visual_query',case when r.mode='guess' and (q.question->>'word') ~ '^[A-Za-z][A-Za-z ''-]{0,39}$' then q.question->'word' else null end,
 'hint',case when r.mode='wheel' then q.question->'hint' else null end
 )) order by q.position),'[]'::jsonb) into questions
 from student_preview_games_private.round_questions q where q.match_id=p_match;
 select coalesce(jsonb_agg(jsonb_build_object('position',a.position,'correct',a.correct,'word',q.question->'word','meaning',q.question->'meaning',
 'correct_index',case when q.question->>'kind'<>'letters' then (q.question->>'correct')::int else null end,'answer',a.answer) order by a.position),'[]'::jsonb) into answers
 from student_preview_games_private.answers a join student_preview_games_private.round_questions q using(match_id,position)
 where a.match_id=p_match and a.player_id=m;
 return student_preview_games_private.summary(r,m)||jsonb_build_object('questions',questions,'my_answers',answers);
end $$;

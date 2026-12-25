-- Preview-only visual guessing round balance; existing matches are untouched.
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
  if r.mode='guess' then
   -- Draw up to seven verified concrete pictures, then prefer non-image rows.
   -- Deduplicate by normalized word and randomize final presentation order.
   insert into student_preview_games_private.round_questions(match_id,position,question)
   with candidates as materialized (
    select distinct on (lower(trim(q.question->>'word'))) lower(trim(q.question->>'word')) as word,
     q.question,exists(select 1 from student_preview_games_private.visual_keys k where k.visual_key=q.question->>'visual_key') as verified
    from public.student_preview_game_questions_v1 q where q.mode='guess'
    order by lower(trim(q.question->>'word')),exists(select 1 from student_preview_games_private.visual_keys k where k.visual_key=q.question->>'visual_key') desc,random()
   ), picture as materialized (
    select * from candidates where verified order by random() limit 7
   ), remaining as materialized (
    select * from candidates c where not exists(select 1 from picture p where p.word=c.word)
    order by c.verified,random() limit (10-(select count(*) from picture))
   )
   select p_match,(row_number() over(order by random())-1)::int,q.question
   from (select question from picture union all select question from remaining)q;
  else
   insert into student_preview_games_private.round_questions(match_id,position,question)
    select p_match,(row_number() over(order by random())-1)::int,q.question
    from (select question from public.student_preview_game_questions_v1 where mode=r.mode order by random() limit 10) q;
  end if;
  get diagnostics qcount=row_count;
  if qcount<>10 then raise exception 'game_questions_unavailable';end if;
  update public.student_preview_game_matches_v1 set status='active',starts_at=t,ends_at=t+case when mode='duel' then interval '60 seconds' else interval '120 seconds' end,updated_at=t where id=p_match;
 else
  update public.student_preview_game_matches_v1 set status=case when p_action='decline' then 'declined' else 'cancelled' end,updated_at=t where id=p_match;
 end if;
 return student_preview_games_private.snapshot(p_match,m);
end $$;

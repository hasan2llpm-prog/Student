-- Preview multiplayer only: reuse canonical moderation/block policy. Existing active games may finish.
create or replace function student_preview_games_private.me() returns uuid language plpgsql stable security definer set search_path='' as $$
declare m uuid:=auth.uid();
begin
 if m is null or not coalesce(public.student_beta_chat_account_allowed(),false) or not exists(select 1 from auth.users u join public.profiles p on p.id=u.id where u.id=m and (u.banned_until is null or u.banned_until<=now())) then
   raise exception 'game_auth_required' using errcode='42501';
 end if;
 return m;
end $$;
create or replace function public.student_preview_game_invite_v1(p_mode text,p_username text) returns jsonb language plpgsql security definer set search_path='' as $$
declare m uuid:=student_preview_games_private.me(); other uuid; a_name text; b_name text; r public.student_preview_game_matches_v1; normalized text:=lower(ltrim(trim(coalesce(p_username,'')),'@')); t timestamptz:=clock_timestamp();
begin
 if p_mode is null or p_mode not in ('guess','duel','context','listen','odd','wheel','truefalse') then raise exception 'game_mode_invalid';end if;
 perform student_preview_games_private.require_enabled(p_mode);
 if length(normalized) not between 1 and 80 then raise exception 'game_account_missing'; end if;
 select p.id,coalesce(nullif(trim(p.full_name),''),p.username) into other,b_name
 from public.profiles p join auth.users u on u.id=p.id where lower(p.username)=normalized and (u.banned_until is null or u.banned_until<=now());
 if not found or other=m or coalesce(public.student_is_blocked_with(other),true) then raise exception 'game_account_missing'; end if;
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
  if coalesce(public.student_is_blocked_with(r.inviter_id),true) then raise exception 'game_account_missing';end if;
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

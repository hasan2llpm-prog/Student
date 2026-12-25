-- Free Student Preview multiplayer only. Never writes legacy duels, wallet, rooms or notifications.
-- Server-only bank: seed with vetted base questions through privileged SQL, never a client.
create schema student_preview_games_private;
revoke all on schema student_preview_games_private from public,anon,authenticated;

create table public.student_preview_game_questions_v1 (
 mode text not null check(mode in ('guess','duel','context','listen','odd','wheel','truefalse')),
 question jsonb not null,
 check(jsonb_typeof(question)='object' and length(question::text)<=12000
   and question ?& array['prompt','options','correct','word','meaning','kind','seconds']
   and jsonb_typeof(question->'prompt')='string' and length(question->>'prompt') between 1 and 3000
   and jsonb_typeof(question->'options')='array'
   and jsonb_typeof(question->'word')='string' and length(question->>'word') between 1 and 150
   and jsonb_typeof(question->'meaning')='string'
   and jsonb_typeof(question->'seconds')='number'
   and question->>'kind' in ('choice','letters','truefalse')
   and case when question->>'kind'='letters' then jsonb_typeof(question->'letters')='array'
      else case when question->>'correct' ~ '^[0-9]+$' then
        length(question->>'correct')<=2 and (question->>'correct')::int < jsonb_array_length(question->'options')
        and jsonb_array_length(question->'options') between 2 and 8
      else false end end)
);
create index preview_game_bank_mode on public.student_preview_game_questions_v1(mode);
alter table public.student_preview_game_questions_v1 enable row level security;
revoke all on public.student_preview_game_questions_v1 from public,anon,authenticated;
-- Only summaries, no answer keys, are visible through Postgres changes or SELECT.
create table public.student_preview_game_matches_v1 (
 id uuid primary key default gen_random_uuid(),
 mode text not null check(mode in ('guess','duel','context','listen','odd','wheel','truefalse')),
 status text not null default 'pending' check(status in ('pending','active','finished','declined','cancelled','expired')),
 inviter_id uuid not null references auth.users(id) on delete cascade,
 invitee_id uuid not null references auth.users(id) on delete cascade,
 inviter_name text not null, invitee_name text not null,
 inviter_score int not null default 0 check(inviter_score between 0 and 10),
 invitee_score int not null default 0 check(invitee_score between 0 and 10),
 inviter_answered int not null default 0 check(inviter_answered between 0 and 10),
 invitee_answered int not null default 0 check(invitee_answered between 0 and 10),
 invite_expires_at timestamptz not null, starts_at timestamptz, ends_at timestamptz,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 check(inviter_id<>invitee_id), check((starts_at is null)=(ends_at is null))
);
alter table public.student_preview_game_matches_v1 enable row level security;
revoke all on public.student_preview_game_matches_v1 from public,anon,authenticated;
grant select on public.student_preview_game_matches_v1 to authenticated;
create policy preview_game_participants on public.student_preview_game_matches_v1 for select to authenticated using ((select auth.uid()) in (inviter_id,invitee_id));
create index preview_games_inviter on public.student_preview_game_matches_v1(inviter_id,created_at desc);
create index preview_games_invitee on public.student_preview_game_matches_v1(invitee_id,created_at desc);
-- Disallow competing duplicate invitations in either direction, only while open.
create unique index preview_games_pair_open on public.student_preview_game_matches_v1(least(inviter_id,invitee_id),greatest(inviter_id,invitee_id),mode) where status in ('pending','active');
alter publication supabase_realtime add table public.student_preview_game_matches_v1;

create table student_preview_games_private.round_questions (
 match_id uuid not null references public.student_preview_game_matches_v1(id) on delete cascade,
 position int not null check(position between 0 and 9),
 question jsonb not null,
 primary key(match_id,position)
);
create table student_preview_games_private.answers (
 match_id uuid not null, position int not null, player_id uuid not null references auth.users(id) on delete cascade,
 answer text not null, correct boolean not null, answered_at timestamptz not null default clock_timestamp(),
 primary key(match_id,position,player_id),
 foreign key(match_id,position) references student_preview_games_private.round_questions(match_id,position) on delete cascade
);
alter table student_preview_games_private.round_questions enable row level security;
alter table student_preview_games_private.answers enable row level security;
revoke all on all tables in schema student_preview_games_private from public,anon,authenticated;

create function student_preview_games_private.me() returns uuid language plpgsql stable security definer set search_path='' as $$
declare m uuid:=auth.uid();
begin
 if m is null or not exists(select 1 from auth.users u join public.profiles p on p.id=u.id where u.id=m and (u.banned_until is null or u.banned_until<=now())) then
   raise exception 'game_auth_required' using errcode='42501';
 end if;
 return m;
end $$;

-- Close stale rounds/invites lazily at any authenticated game entry point.
-- No scheduled job touches the stable app, and scores remain unchanged.
create function student_preview_games_private.expire(m uuid,p_match uuid default null) returns void language sql security definer set search_path='' as $$
 update public.student_preview_game_matches_v1 set
  status=case when status='pending' then 'expired' else 'finished' end, updated_at=clock_timestamp()
 where m in (inviter_id,invitee_id) and (p_match is null or id=p_match)
  and ((status='pending' and invite_expires_at<=clock_timestamp()) or (status='active' and ends_at<=clock_timestamp()));
$$;
create function student_preview_games_private.summary(r public.student_preview_game_matches_v1,m uuid) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',r.id,'mode',r.mode,'status',r.status,
 'inviter_id',r.inviter_id,'invitee_id',r.invitee_id,'inviter_name',r.inviter_name,'invitee_name',r.invitee_name,
 'inviter_score',r.inviter_score,'invitee_score',r.invitee_score,'starts_at',r.starts_at,'ends_at',r.ends_at,
 'invite_expires_at',r.invite_expires_at,'my_done',r.status='finished' or case when m=r.inviter_id then r.inviter_answered=10 else r.invitee_answered=10 end,
 'other_done',r.status='finished' or case when m=r.inviter_id then r.invitee_answered=10 else r.inviter_answered=10 end);
$$;
create function student_preview_games_private.snapshot(p_match uuid,m uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.student_preview_game_matches_v1; questions jsonb; answers jsonb;
begin
 select * into r from public.student_preview_game_matches_v1 where id=p_match and m in(inviter_id,invitee_id);
 if not found then raise exception 'game_not_found' using errcode='42501'; end if;
 -- Explicit allow-list: never return raw question JSON or another player's answers.
 select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
 'position',q.position,'prompt',q.question->'prompt','options',q.question->'options','kind',q.question->'kind','letters',q.question->'letters','seconds',q.question->'seconds',
 'audio_word',case when r.mode='listen' then q.question->'word' else null end,
 'hint',case when r.mode='wheel' then q.question->'hint' else null end
 )) order by q.position),'[]'::jsonb) into questions
 from student_preview_games_private.round_questions q where q.match_id=p_match;
 select coalesce(jsonb_agg(jsonb_build_object('position',a.position,'correct',a.correct,'word',q.question->'word','meaning',q.question->'meaning',
 'correct_index',case when q.question->>'kind'<>'letters' then (q.question->>'correct')::int else null end,'answer',a.answer) order by a.position),'[]'::jsonb) into answers
 from student_preview_games_private.answers a join student_preview_games_private.round_questions q using(match_id,position)
 where a.match_id=p_match and a.player_id=m;
 return student_preview_games_private.summary(r,m)||jsonb_build_object('questions',questions,'my_answers',answers);
end $$;

create function public.student_preview_game_lobby_v1() returns jsonb language plpgsql security definer set search_path='' as $$
declare m uuid:=student_preview_games_private.me(); res jsonb;
begin
 perform student_preview_games_private.expire(m);
 select coalesce(jsonb_agg(student_preview_games_private.summary(r,m) order by (r.status in ('pending','active')) desc,r.created_at desc),'[]'::jsonb)
 into res from (select * from public.student_preview_game_matches_v1 where m in(inviter_id,invitee_id) order by (status in ('pending','active')) desc,created_at desc limit 50)r;
 return res;
end $$;

create function public.student_preview_game_invite_v1(p_mode text,p_username text) returns jsonb language plpgsql security definer set search_path='' as $$
declare m uuid:=student_preview_games_private.me(); other uuid; a_name text; b_name text; r public.student_preview_game_matches_v1; normalized text:=lower(ltrim(trim(coalesce(p_username,'')),'@')); t timestamptz:=clock_timestamp();
begin
 if p_mode is null or p_mode not in ('guess','duel','context','listen','odd','wheel','truefalse') then raise exception 'game_mode_invalid';end if;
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

create function public.student_preview_game_respond_v1(p_match uuid,p_action text) returns jsonb language plpgsql security definer set search_path='' as $$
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

create function public.student_preview_game_snapshot_v1(p_match uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare m uuid:=student_preview_games_private.me();
begin
 perform student_preview_games_private.expire(m,p_match);
 return student_preview_games_private.snapshot(p_match,m);
end $$;

create function public.student_preview_game_answer_v1(p_match uuid,p_position int,p_answer text) returns jsonb language plpgsql security definer set search_path='' as $$
declare m uuid:=student_preview_games_private.me(); r public.student_preview_game_matches_v1; q jsonb; a text:=lower(trim(coalesce(p_answer,''))); c boolean; t timestamptz:=clock_timestamp();
begin
 perform student_preview_games_private.expire(m,p_match);
 select * into r from public.student_preview_game_matches_v1 where id=p_match and m in(inviter_id,invitee_id) for update;
 if not found then raise exception 'game_not_found' using errcode='42501';end if;
 -- Retry is idempotent even after completion/expiry.
 if exists(select 1 from student_preview_games_private.answers where match_id=p_match and position=p_position and player_id=m) then return student_preview_games_private.snapshot(p_match,m);end if;
 if r.status<>'active' or r.ends_at<=clock_timestamp() then
  perform student_preview_games_private.expire(m,p_match);
  return student_preview_games_private.snapshot(p_match,m);
 end if;
 if p_position is null or p_position not between 0 and 9 or p_position<>(case when m=r.inviter_id then r.inviter_answered else r.invitee_answered end) then raise exception 'game_position_invalid';end if;
 select question into q from student_preview_games_private.round_questions where match_id=p_match and position=p_position;
 if not found then raise exception 'game_question_missing';end if;
 -- An empty submission is a deliberate skip/timeout and is always scored wrong.
 if length(a)>150 then raise exception 'game_answer_invalid';end if;
 if a='' then c:=false;
 elsif q->>'kind'='letters' then c:=a=lower(trim(q->>'word'));
 else
  if a !~ '^[0-9]$' then raise exception 'game_answer_invalid';end if;
  if a::int>=jsonb_array_length(q->'options') then raise exception 'game_answer_invalid';end if;
  c:=a::int=(q->>'correct')::int;
 end if;
 insert into student_preview_games_private.answers(match_id,position,player_id,answer,correct) values(p_match,p_position,m,a,c);
 update public.student_preview_game_matches_v1 set
 inviter_answered=inviter_answered+case when m=inviter_id then 1 else 0 end,
 invitee_answered=invitee_answered+case when m=invitee_id then 1 else 0 end,
 inviter_score=inviter_score+case when m=inviter_id and c then 1 else 0 end,
 invitee_score=invitee_score+case when m=invitee_id and c then 1 else 0 end,
 status=case when (inviter_answered+case when m=inviter_id then 1 else 0 end)=10 and (invitee_answered+case when m=invitee_id then 1 else 0 end)=10 then 'finished' else status end,
 updated_at=clock_timestamp()
 where id=p_match;
 return student_preview_games_private.snapshot(p_match,m);
end $$;

revoke all on all functions in schema student_preview_games_private from public,anon,authenticated;
revoke all on function public.student_preview_game_lobby_v1(),public.student_preview_game_invite_v1(text,text),public.student_preview_game_respond_v1(uuid,text),public.student_preview_game_snapshot_v1(uuid),public.student_preview_game_answer_v1(uuid,int,text) from public,anon,authenticated;
grant execute on function public.student_preview_game_lobby_v1(),public.student_preview_game_invite_v1(text,text),public.student_preview_game_respond_v1(uuid,text),public.student_preview_game_snapshot_v1(uuid),public.student_preview_game_answer_v1(uuid,int,text) to authenticated;

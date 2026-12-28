-- Verified online bot games; apply AFTER student-home-game-activity.sql
-- and student-placement-level-routing.sql. Offline games remain local practice.
-- No notification, XP, wallet or legacy match writes. All answer keys stay private.
begin;
insert into public.student_preview_flags_v1(feature_key,name,description,state)
values('game_verified_bot','تحديات البوت الموثقة','احتساب جولات البوت أونلاين على الخادم وإتاحة الفوز لشريط الأخبار بموافقة اللاعب','active')
on conflict(feature_key) do nothing;

create table if not exists student_preview_games_private.bot_rounds (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 mode text not null check(mode in ('guess','duel','context','listen','odd','wheel','truefalse')),
 status text not null default 'active' check(status in ('active','finished','abandoned','expired')),
 questions jsonb not null check(jsonb_typeof(questions)='array' and jsonb_array_length(questions)=10),
 bot_marks boolean[] not null check(cardinality(bot_marks)=10),
 answers jsonb not null default '[]'::jsonb check(jsonb_typeof(answers)='array' and jsonb_array_length(answers)<=10),
 score int not null default 0 check(score between 0 and 10),
 bot_score int not null default 0 check(bot_score between 0 and 10),
 created_at timestamptz not null default clock_timestamp(),
 question_ends_at timestamptz not null,
 ends_at timestamptz not null,
 finished_at timestamptz,
 check((status='finished')=(finished_at is not null))
);
alter table student_preview_games_private.bot_rounds enable row level security;
revoke all on student_preview_games_private.bot_rounds from public,anon,authenticated;
create unique index if not exists student_bot_open_round on student_preview_games_private.bot_rounds(user_id) where status='active';
create index if not exists student_bot_user_created on student_preview_games_private.bot_rounds(user_id,created_at desc);
create index if not exists student_bot_recent_wins on student_preview_games_private.bot_rounds(finished_at desc)
where status='finished' and score>bot_score and jsonb_array_length(answers)=10;

create or replace function student_preview_games_private.verified_bot_enabled()
returns boolean language sql stable set search_path='' as $$
 select exists(select 1 from public.student_preview_flags_v1 f where f.feature_key='game_verified_bot'
 and (f.state='active' or (f.state='scheduled' and f.launch_at<=statement_timestamp())));
$$;
revoke all on function student_preview_games_private.verified_bot_enabled() from public,anon,authenticated;

create or replace function student_preview_games_private.bot_snapshot(r student_preview_games_private.bot_rounds)
returns jsonb language plpgsql stable set search_path='' as $$
declare pos int:=jsonb_array_length(r.answers); q jsonb; public_q jsonb;
begin
 if r.status='active' and pos<10 then
  q:=r.questions->pos;
  public_q:=jsonb_strip_nulls(jsonb_build_object('position',pos,'prompt',q->'prompt','options',q->'options','kind',q->'kind',
  'seconds',q->'seconds','letters',q->'letters',
  'audio_word',case when r.mode='listen' then q->'word' else null end,
  'visual_key',case when r.mode='guess' and exists(select 1 from student_preview_games_private.visual_keys k where k.visual_key=q->>'visual_key') then q->'visual_key' else null end,
  'hint',case when r.mode='wheel' then q->'hint' else null end));
 end if;
 return jsonb_build_object('id',r.id,'mode',r.mode,'status',r.status,'position',pos,'score',r.score,'bot_score',r.bot_score,
 'question',public_q,'answers',r.answers,'question_ends_at',r.question_ends_at,'ends_at',r.ends_at,'server_now',clock_timestamp());
end $$;
revoke all on function student_preview_games_private.bot_snapshot(student_preview_games_private.bot_rounds) from public,anon,authenticated;

create or replace function public.student_preview_start_bot_v1(p_mode text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare m uuid:=student_preview_games_private.me(); r student_preview_games_private.bot_rounds; bank jsonb; target numeric; t timestamptz; endtime timestamptz; marks boolean[];
begin
 perform student_preview_games_private.require_enabled(p_mode);
 if not student_preview_games_private.verified_bot_enabled() then raise exception 'game_verified_bot_disabled';end if;
 perform pg_advisory_xact_lock(hashtextextended(m::text,87104));
 t:=clock_timestamp();
 update student_preview_games_private.bot_rounds set status='expired' where user_id=m and status='active' and ends_at<=t;
 select * into r from student_preview_games_private.bot_rounds where user_id=m and status='active' for update;
 if found then
  if r.mode=p_mode then return student_preview_games_private.bot_snapshot(r); end if;
  update student_preview_games_private.bot_rounds set status='abandoned' where id=r.id;
 end if;
 delete from student_preview_games_private.bot_rounds where user_id=m and created_at<t-interval '7 days' and status<>'active';
 if (select count(*) from student_preview_games_private.bot_rounds where user_id=m and created_at>=t-interval '24 hours')>=30 then
  raise exception 'game_bot_limit';
 end if;
 -- Keep same proficiency-routing principle as friend matches; a user can never
 -- supply their own question set, bot score, level, result or finish timestamp.
 select least(5,coalesce((select student_preview_games_private.level_rank(p.overall_level) from public.student_english_profiles p where p.user_id=m and p.placement_completed_at is not null),1)) into target;
 with candidates as materialized (
  select distinct on(lower(b.question->>'word')) b.question,
    exists(select 1 from student_preview_games_private.visual_keys k where k.visual_key=b.question->>'visual_key') verified,
    coalesce((select min(abs(least(5,student_preview_games_private.level_rank(v.level))-target)) from public.english_vocabulary v where v.is_active and lower(v.word)=lower(b.question->>'word')),9) distance
  from public.student_preview_game_questions_v1 b where b.mode=p_mode
  order by lower(b.question->>'word'),verified desc,random()
 ), selected as (
  select question from candidates order by distance,case when p_mode='guess' and verified then 0 else 1 end,random() limit 10
 )
 select jsonb_agg(question order by random()) into bank from selected;
 if coalesce(jsonb_array_length(bank),0)<>10 then raise exception 'game_questions_unavailable';end if;
 select array_agg(random()<0.67) into marks from generate_series(1,10);
 -- start timing after the bank has been assembled, never on a client clock.
 t:=clock_timestamp();endtime:=t+case when p_mode='duel' then interval '60 seconds' else interval '210 seconds' end;
 insert into student_preview_games_private.bot_rounds(user_id,mode,questions,bot_marks,question_ends_at,ends_at,created_at)
 values(m,p_mode,bank,marks,least(endtime,t+make_interval(secs=>greatest(3,least(30,(bank->0->>'seconds')::int)))+interval '1 second'),endtime,t)
 returning * into r;
 return student_preview_games_private.bot_snapshot(r);
end $$;

create or replace function public.student_preview_bot_snapshot_v1(p_round uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare m uuid:=student_preview_games_private.me(); r student_preview_games_private.bot_rounds;
begin
 select * into r from student_preview_games_private.bot_rounds where id=p_round and user_id=m for update;
 if not found then raise exception 'game_not_found' using errcode='42501';end if;
 if r.status='active' and r.ends_at<=clock_timestamp() then
  update student_preview_games_private.bot_rounds set status='expired' where id=r.id returning * into r;
 end if;
 return student_preview_games_private.bot_snapshot(r);
end $$;

create or replace function public.student_preview_bot_answer_v1(p_round uuid,p_position int,p_answer text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare m uuid:=student_preview_games_private.me(); r student_preview_games_private.bot_rounds; q jsonb; pos int; a text:=lower(trim(coalesce(p_answer,''))); hit boolean:=false; t timestamptz; result jsonb;
begin
 select * into r from student_preview_games_private.bot_rounds where id=p_round and user_id=m for update;
 if not found then raise exception 'game_not_found' using errcode='42501';end if;
 -- Retry of a committed answer is read-only, including after finish.
 pos:=jsonb_array_length(r.answers);
 if p_position is null or p_position<0 or p_position>9 then raise exception 'game_position_invalid';end if;
 if p_position<pos or r.status<>'active' then return student_preview_games_private.bot_snapshot(r);end if;
 if p_position<>pos then raise exception 'game_position_invalid';end if;
 t:=clock_timestamp();
 if t>=r.ends_at then
  update student_preview_games_private.bot_rounds set status='expired' where id=r.id returning * into r;
  return student_preview_games_private.bot_snapshot(r);
 end if;
 if length(a)>150 then raise exception 'game_answer_invalid';end if;
 q:=r.questions->pos;
 if a<>'' then
  if q->>'kind'='letters' then hit:=a=lower(trim(q->>'word'));
  else
   if a!~'^[0-9]$' then raise exception 'game_answer_invalid';end if;
   if a::int>=jsonb_array_length(q->'options') then raise exception 'game_answer_invalid';end if;
   hit:=a::int=(q->>'correct')::int;
  end if;
 end if;
 if t>r.question_ends_at+interval '1 second' then hit:=false;end if;
 result:=jsonb_build_object('position',pos,'correct',hit,'answer',a,'word',q->>'word','meaning',q->>'meaning',
 'correct_index',case when q->>'kind'<>'letters' then (q->>'correct')::int else null end);
 update student_preview_games_private.bot_rounds set
 answers=answers||jsonb_build_array(result),score=score+hit::int,bot_score=bot_score+bot_marks[pos+1]::int,
 status=case when pos=9 then 'finished' else 'active' end,
 finished_at=case when pos=9 then t else null end,
 question_ends_at=case when pos=9 then question_ends_at else least(ends_at,t+make_interval(secs=>greatest(3,least(30,(questions->(pos+1)->>'seconds')::int)))+interval '1.2 seconds') end
 where id=r.id returning * into r;
 return student_preview_games_private.bot_snapshot(r);
end $$;

create or replace function public.student_preview_cancel_bot_v1(p_round uuid)
returns void language plpgsql security definer set search_path='' as $$
declare m uuid:=student_preview_games_private.me();
begin
 update student_preview_games_private.bot_rounds set status='abandoned' where id=p_round and user_id=m and status='active';
end $$;
revoke all on function public.student_preview_start_bot_v1(text),public.student_preview_bot_snapshot_v1(uuid),public.student_preview_bot_answer_v1(uuid,int,text),public.student_preview_cancel_bot_v1(uuid) from public,anon,authenticated;
grant execute on function public.student_preview_start_bot_v1(text),public.student_preview_bot_snapshot_v1(uuid),public.student_preview_bot_answer_v1(uuid,int,text),public.student_preview_cancel_bot_v1(uuid) to authenticated;

-- Reuse the consent/privacy/block rules from friend headlines. Only full online
-- server-scored wins qualify; no local practice, expired/abandoned rounds, ties,
-- or results from before the user's explicit consent.
create or replace function public.student_preview_recent_game_wins_v1()
returns table(winner_name text,mode text,opponent_kind text)
language plpgsql stable security definer set search_path='' as $$
declare m uuid:=student_preview_games_private.me();
begin
 if not student_preview_games_private.public_activity_enabled() then return; end if;
 return query
 with friend as (
   select g.id,g.mode,g.updated_at,
     case when g.inviter_score>g.invitee_score then g.inviter_id else g.invitee_id end winner_id,'friend'::text opponent_kind
   from public.student_preview_game_matches_v1 g
   where g.status='finished' and g.starts_at is not null and g.inviter_score<>g.invitee_score
     and g.inviter_answered>0 and g.invitee_answered>0
     and g.updated_at between statement_timestamp()-interval '6 hours' and statement_timestamp()
   order by g.updated_at desc,g.id limit 250
 ), bot as (
   select b.id,b.mode,b.finished_at updated_at,b.user_id winner_id,'bot'::text opponent_kind
   from student_preview_games_private.bot_rounds b
   where student_preview_games_private.verified_bot_enabled()
     and b.status='finished' and b.score>b.bot_score and jsonb_array_length(b.answers)=10
     and b.finished_at between statement_timestamp()-interval '6 hours' and statement_timestamp()
   order by b.finished_at desc,b.id limit 250
 ), recent as (
   select * from friend union all select * from bot
 ), permitted as (
   select left(btrim(p.full_name),80) winner_name,r.mode,r.updated_at,r.id,r.opponent_kind,
     row_number() over(partition by r.winner_id order by r.updated_at desc,r.id) newer
   from recent r
   join student_preview_games_private.public_activity_consent c on c.user_id=r.winner_id and c.shared_since<=r.updated_at
   join public.profiles p on p.id=r.winner_id and p.account_status='public'
   join auth.users u on u.id=r.winner_id
   where char_length(btrim(coalesce(p.full_name,'')))>=2
     and (u.banned_until is null or u.banned_until<=statement_timestamp())
     and (p.id=m or not coalesce(public.student_is_blocked_with(p.id),true))
 )
 select r.winner_name,r.mode,r.opponent_kind from permitted r where r.newer=1 order by r.updated_at desc,r.id limit 8;
end $$;
revoke all on function public.student_preview_recent_game_wins_v1() from public,anon,authenticated;
grant execute on function public.student_preview_recent_game_wins_v1() to authenticated;
commit;

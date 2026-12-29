-- Additive multiplayer rooms; legacy two-player and bot games remain untouched.
create schema if not exists student_group_games;
revoke all on schema student_group_games from public,anon,authenticated;
create table student_group_games.rooms(
 id uuid primary key default gen_random_uuid(), host uuid not null references auth.users(id) on delete cascade,
 mode text not null check(mode in ('guess','duel','context','listen','odd','wheel','truefalse')),
 state text not null default 'waiting' check(state in ('waiting','active','finished','cancelled','expired')),
 created_at timestamptz not null default clock_timestamp(), expires_at timestamptz not null default clock_timestamp()+interval '5 minutes',
 starts_at timestamptz, ends_at timestamptz
);
create table student_group_games.members(
 room_id uuid not null references student_group_games.rooms on delete cascade, user_id uuid not null references auth.users(id) on delete cascade,
 seat int not null check(seat between 1 and 4), state text not null check(state in ('invited','joined','left','declined')),
 ready boolean not null default false, participated boolean not null default false, score int not null default 0 check(score between 0 and 10), answered int not null default 0 check(answered between 0 and 10),
 primary key(room_id,user_id)
);
create unique index student_group_games_seat on student_group_games.members(room_id,seat) where state in ('invited','joined');
create index student_group_games_user on student_group_games.members(user_id,room_id);
create table student_group_games.questions(room_id uuid not null references student_group_games.rooms on delete cascade, position int not null check(position between 0 and 9), question jsonb not null, primary key(room_id,position));
create table student_group_games.answers(room_id uuid not null, user_id uuid not null, position int not null, answer text not null, correct boolean not null, primary key(room_id,user_id,position), foreign key(room_id,user_id) references student_group_games.members on delete cascade, foreign key(room_id,position) references student_group_games.questions on delete cascade);
alter table student_group_games.rooms enable row level security;
alter table student_group_games.members enable row level security;
alter table student_group_games.questions enable row level security;
alter table student_group_games.answers enable row level security;
revoke all on all tables in schema student_group_games from public,anon,authenticated;
-- Signal contains only a personal revision, never names, scores, answers or room content.
create table public.student_group_game_signal_v1(user_id uuid primary key references auth.users(id) on delete cascade,revision bigint not null default 1);
alter table public.student_group_game_signal_v1 enable row level security;
revoke all on public.student_group_game_signal_v1 from public,anon,authenticated;
grant select on public.student_group_game_signal_v1 to authenticated;
create policy student_group_game_signal_own on public.student_group_game_signal_v1 for select to authenticated using((select auth.uid())=user_id);
alter publication supabase_realtime add table public.student_group_game_signal_v1;
insert into public.student_preview_flags_v1(feature_key,name,description,state,message) values('game_group_friends','التحديات الجماعية','تحديات من لاعبين إلى أربعة مع غرفة انتظار واستعداد وأركان اللاعبين.','active','') on conflict(feature_key) do nothing;

create function student_group_games.signal(p_room uuid) returns void language sql security definer set search_path='' as $$
 insert into public.student_group_game_signal_v1(user_id) select user_id from student_group_games.members where room_id=p_room order by user_id
 on conflict(user_id) do update set revision=student_group_game_signal_v1.revision+1
$$;
create function student_group_games.enabled(p_mode text) returns void language plpgsql security definer set search_path='' as $$
begin
 perform student_preview_games_private.require_enabled(p_mode);
 if (select count(*) from public.student_preview_flags_v1 where feature_key in ('game_group_friends','game_friend_invites') and (state='active' or (state='scheduled' and launch_at<=now())))<>2 then raise exception 'game_feature_disabled'; end if;
end$$;
create function student_group_games.compatible(a uuid,b uuid) returns boolean language sql stable security definer set search_path='' as $$
select a<>b and exists(select 1 from auth.users u join public.profiles p on p.id=u.id where u.id=b and (u.banned_until is null or u.banned_until<=now())) and not exists(select 1 from public.blocks where (blocker_id=a and blocked_id=b) or (blocker_id=b and blocked_id=a)) and not exists(select 1 from public.chat_blocks where (blocker_id=a and blocked_id=b) or (blocker_id=b and blocked_id=a))
$$;
create function student_group_games.expire(p_room uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 update student_group_games.rooms set state=case when state='active' then 'finished' else 'expired' end where id=p_room and ((state='waiting' and expires_at<=clock_timestamp()) or (state='active' and ends_at<=clock_timestamp()));
 if found then perform student_group_games.signal(p_room);end if;
end$$;
create function student_group_games.snapshot(p_room uuid,m uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare r student_group_games.rooms; mine student_group_games.members; roster jsonb; qs jsonb:='[]'; ans jsonb:='[]';
begin
 select * into mine from student_group_games.members where room_id=p_room and user_id=m;
 if not found then raise exception 'game_not_found' using errcode='42501';end if;
 perform student_group_games.expire(p_room);
 select * into r from student_group_games.rooms where id=p_room;
 -- Only room members; a declined/removed invitation cannot see current play.
 if mine.state in ('left','declined') and mine.answered=0 then
  return jsonb_build_object('id',r.id,'mode',r.mode,'status','cancelled','host_id',r.host,'players','[]'::jsonb,'questions','[]'::jsonb,'my_answers','[]'::jsonb,'my_state',mine.state,'server_now',clock_timestamp());
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',case when a.user_id=m or student_group_games.compatible(m,a.user_id) then a.user_id end,'name',case when a.user_id=m or student_group_games.compatible(m,a.user_id) then coalesce(nullif(trim(p.full_name),''),p.username,'Student') else 'لاعب' end,
 'avatar_url',case when a.user_id=m or student_group_games.compatible(m,a.user_id) then p.avatar_url end,'seat',a.seat,'state',a.state,'ready',a.ready,'score',a.score,'answered',a.answered) order by a.seat),'[]') into roster
 from student_group_games.members a join public.profiles p on p.id=a.user_id where a.room_id=p_room and (a.state in ('joined','invited') or a.participated);
 if mine.state='joined' and r.state in ('active','finished') then
 select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('position',q.position,'prompt',q.question->'prompt','options',q.question->'options','kind',q.question->'kind','letters',q.question->'letters','seconds',q.question->'seconds','audio_word',case when r.mode='listen' then q.question->'word' end,'visual_query',case when r.mode='guess' and (q.question->>'word')~'^[A-Za-z][A-Za-z ''-]{0,39}$' then q.question->'word' end,'hint',case when r.mode='wheel' then q.question->'hint' end)) order by q.position),'[]') into qs from student_group_games.questions q where q.room_id=p_room;
 select coalesce(jsonb_agg(jsonb_build_object('position',a.position,'correct',a.correct,'word',q.question->'word','meaning',q.question->'meaning','correct_index',case when q.question->>'kind'<>'letters' then (q.question->>'correct')::int end,'answer',a.answer) order by a.position),'[]') into ans from student_group_games.answers a join student_group_games.questions q using(room_id,position) where a.room_id=p_room and a.user_id=m;
 end if;
 return jsonb_build_object('id',r.id,'mode',r.mode,'status',r.state,'host_id',r.host,'players',roster,'questions',qs,'my_answers',ans,'my_state',mine.state,'server_now',clock_timestamp(),'expires_at',r.expires_at,'starts_at',r.starts_at,'ends_at',r.ends_at);
end$$;

create function student_group_games.fresh_group_bank(p_mode text,p_target numeric,p_users uuid[])
returns jsonb language plpgsql security invoker set search_path='' as $$
declare h1 jsonb:='{}'; h2 jsonb:='{}'; bank jsonb:='[]'; q jsonb; patch jsonb; uid uuid; a record; d record; wrong text[]; normalized text[]; options text[]; letters text[]; meaning text; truth boolean; compatible boolean; v text; stamp bigint; i integer; review_words text[]; latest1 bigint; latest2 bigint; today date:=(clock_timestamp() at time zone 'Asia/Baghdad')::date;
begin
 if p_mode not in ('guess','duel','context','listen','odd','wheel','truefalse') or cardinality(p_users) not between 2 and 4 or exists(select 1 from unnest(p_users) x where x is null) then raise exception 'game_invalid';end if;
 -- A separate lock namespace, deterministic user ordering for simultaneous invites.
 for uid in select distinct x from unnest(p_users) x order by x loop
   perform pg_advisory_xact_lock(hashtextextended(uid::text||':'||p_mode,87432));
 end loop;
 -- Use the newest timestamp for each word across the group, while review eligibility
 -- excludes every player's current same-day round. The six/ four pattern remains.
 with histories as (select coalesce(h.seen,'{}'::jsonb) seen from unnest(p_users) member_row(user_id) left join student_preview_games_private.question_history_v2 h on h.user_id=member_row.user_id and h.mode=p_mode),
 words as (select key w,max(value::bigint) seen_at from histories cross join lateral jsonb_each_text(seen) group by key)
 select coalesce(jsonb_object_agg(w,seen_at),'{}') into h1 from words;
 with histories as (select coalesce(h.seen,'{}'::jsonb) seen from unnest(p_users) member_row(user_id) left join student_preview_games_private.question_history_v2 h on h.user_id=member_row.user_id and h.mode=p_mode),
 previous as (select seen,(select coalesce(max(value::bigint),0) from jsonb_each_text(seen)) latest from histories)
 select coalesce(array_agg(w),'{}') into review_words from (
  select w from jsonb_object_keys(h1) w where not exists(select 1 from previous h where h.seen ? w and (h.seen->>w)::bigint=h.latest and (to_timestamp((h.seen->>w)::double precision/1000) at time zone 'Asia/Baghdad')::date=today)
  order by (h1->>w)::bigint,random() limit 6
 ) due;

 if p_mode in ('context','odd') then
   -- Vetted context sentences and semantic groups remain authoritative: never invent
   -- ambiguous auto-completed sentences. Prefer unseen answers before visual/order ties.
   with vocab as materialized (select lower(trim(word)) w,min(abs(least(5,student_preview_games_private.level_rank(level))-p_target)) distance from public.english_vocabulary where is_active group by 1),
   candidates as (select distinct on (lower(trim(b.question->>'word'))) b.question, lower(trim(b.question->>'word')) w, coalesce(v.distance,9) distance from public.student_preview_game_questions_v1 b left join vocab v on v.w=lower(trim(b.question->>'word')) where b.mode=p_mode and v.w is not null order by lower(trim(b.question->>'word')),random()),
   chosen as (select question from candidates order by distance,case when w=any(review_words) then -1 else greatest(coalesce((h1->>w)::bigint,0),coalesce((h2->>w)::bigint,0)) end,random() limit 10)
   select coalesce(jsonb_agg(question order by random()),'[]') into bank from chosen;
 else
  for a in
   with vocab as materialized (select distinct on(lower(trim(v.word))) lower(trim(v.word)) w,trim(v.word) word,v.meaning_ar meaning,student_preview_games_private.normal_game_gloss_v2(v.meaning_ar) gloss,least(5,student_preview_games_private.level_rank(v.level)) rank from public.english_vocabulary v where v.is_active and trim(v.word)~'^[A-Za-z]+([-''-][A-Za-z]+)*$' and length(trim(v.word))<=40 and v.meaning_ar~'[ء-ي]' order by lower(trim(v.word)),abs(least(5,student_preview_games_private.level_rank(v.level))-p_target),v.source_rank nulls last)
   select v.*, exists(select 1 from student_preview_games_private.visual_keys k where k.visual_key=v.w) visual
   from vocab v where (p_mode<>'listen' or v.w~'^[a-z]{3,12}$') and (p_mode<>'wheel' or v.w~'^[a-z]{5,6}$')
   order by abs(v.rank-p_target),case when v.w=any(review_words) then -1 else greatest(coalesce((h1->>v.w)::bigint,0),coalesce((h2->>v.w)::bigint,0)) end,case when p_mode='guess' and exists(select 1 from student_preview_games_private.visual_keys k where k.visual_key=v.w) then 0 else 1 end,random() limit 40
  loop
   q:=null;
   if p_mode in ('listen','wheel') then
    select array_agg(substr(a.w,n,1) order by random()) into letters from generate_series(1,length(a.w)) n;
    if array_to_string(letters,'')=a.w and length(a.w)>1 then letters:=letters[2:cardinality(letters)]||letters[1];end if;
    q:=jsonb_strip_nulls(jsonb_build_object('kind','letters','word',a.word,'meaning',a.meaning,'prompt',case when p_mode='listen' then 'استمع ثم رتّب الحروف' else 'رتّب الحروف لتكوين الكلمة' end,'letters',letters,'options','[]'::jsonb,'correct',0,'seconds',case when p_mode='listen' then 20 else 30 end,'hint',case when p_mode='wheel' then a.meaning else null end));
   else
    truth:=p_mode='truefalse' and random()<0.5;
    wrong:=array[]::text[];normalized:=array[]::text[];meaning:=a.meaning;
    if not truth then
     for d in select * from (select distinct on(lower(trim(v.word))) trim(v.word) word,v.meaning_ar meaning,student_preview_games_private.normal_game_gloss_v2(v.meaning_ar) gloss,abs(least(5,student_preview_games_private.level_rank(v.level))-a.rank) distance from public.english_vocabulary v where v.is_active and trim(v.word)~'^[A-Za-z]+([-''-][A-Za-z]+)*$' and v.meaning_ar~'[ء-ي]' and lower(trim(v.word))<>a.w order by lower(trim(v.word)),random()) choices order by distance,random() limit 80 loop
      if not student_preview_games_private.game_compatible_v2(a.w,a.gloss,lower(d.word),d.gloss) then continue;end if;
      compatible:=true;
      for i in 1..cardinality(wrong) loop
       if not student_preview_games_private.game_compatible_v2(lower(wrong[i]),normalized[i],lower(d.word),d.gloss) then compatible:=false;exit;end if;
      end loop;
      if not compatible then continue;end if;
      wrong:=array_append(wrong,d.word); normalized:=array_append(normalized,d.gloss);meaning:=d.meaning;
      exit when cardinality(wrong)>=case when p_mode='truefalse' then 1 else 3 end;
     end loop;
    end if;
    if p_mode='truefalse' then
     if not truth and cardinality(wrong)<1 then continue;end if;
     q:=jsonb_build_object('kind','truefalse','word',a.word,'meaning',a.meaning,'prompt',a.word||' = '||meaning,'options',jsonb_build_array('صح','خطأ'),'correct',case when truth then 0 else 1 end,'seconds',4);
    elsif cardinality(wrong)=3 then
     select array_agg(x order by random()) into options from unnest(wrong||a.word) x;
     q:=jsonb_strip_nulls(jsonb_build_object('kind','choice','word',a.word,'meaning',a.meaning,'prompt',a.meaning,'options',options,'correct',array_position(options,a.word)-1,'seconds',case when p_mode='duel' then 10 else 15 end,'visual_key',case when p_mode='guess' and a.visual then a.w else null end));
    end if;
   end if;
   if q is not null then bank:=bank||jsonb_build_array(q);end if;
   exit when jsonb_array_length(bank)>=10;
  end loop;
  select coalesce(jsonb_agg(value order by random()),'[]') into bank from jsonb_array_elements(bank);
 end if;
 if jsonb_array_length(bank)<>10 then raise exception 'game_questions_unavailable';end if;
 stamp:=(extract(epoch from clock_timestamp())*1000)::bigint;
 select jsonb_object_agg(lower(trim(x->>'word')),stamp) into patch from jsonb_array_elements(bank) x;
 foreach uid in array p_users loop
  insert into student_preview_games_private.question_history_v2(user_id,mode,seen) values(uid,p_mode,patch)
  on conflict(user_id,mode) do update set seen=student_preview_games_private.question_history_v2.seen||excluded.seen;
 end loop;
 return bank;
end $$;

create function public.student_group_game_lobby_v1() returns jsonb language plpgsql security definer set search_path='' as $$
declare m uuid:=student_preview_games_private.me(); rid uuid; result jsonb;
begin
 for rid in select r.id from student_group_games.rooms r join student_group_games.members a on a.room_id=r.id and a.user_id=m and a.state in ('joined','invited') where r.state in ('waiting','active') and (r.expires_at<=now() or r.ends_at<=now()) loop perform student_group_games.expire(rid);end loop;
 select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'mode',r.mode,'status',r.state,'host_id',r.host,'my_state',a.state,'starts_at',r.starts_at,'player_count',(select count(*) from student_group_games.members x where x.room_id=r.id and x.state='joined')) order by r.created_at desc),'[]') into result from student_group_games.rooms r join student_group_games.members a on a.room_id=r.id and a.user_id=m where a.state in ('invited','joined') and (r.state in('active','waiting') or (r.state='finished' and r.ends_at>now()-interval '10 minutes')) and r.created_at>now()-interval '30 minutes';
 return result;
end$$;

create function public.student_group_game_action_v1(p_action text,p_room uuid default null,p_mode text default null,p_peer uuid default null,p_position int default null,p_answer text default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare m uuid:=student_preview_games_private.me(); r student_group_games.rooms; mine student_group_games.members; rid uuid; seat_no int; players uuid[]; target numeric; q jsonb; answer_text text:=lower(trim(coalesce(p_answer,''))); correct boolean; t timestamptz; host_name text;
begin
 if p_action='create' then
  perform student_group_games.enabled(p_mode);
  perform pg_advisory_xact_lock(hashtextextended(m::text,86326));
  -- Reopening a waiting room is idempotent, no duplicate rooms per host/mode.
  select id into rid from student_group_games.rooms where host=m and mode=p_mode and state='waiting' and expires_at>now() order by created_at desc limit 1;
  if rid is not null then return student_group_games.snapshot(rid,m);end if;
  if (select count(*) from student_group_games.rooms where host=m and created_at>now()-interval '1 hour')>=20 then raise exception 'game_already_open';end if;
  if (select count(*) from student_group_games.rooms where host=m and state in ('waiting','active') and coalesce(ends_at,expires_at)>now())>=2 then raise exception 'game_already_open'; end if;
  insert into student_group_games.rooms(host,mode) values(m,p_mode) returning id into rid;
  insert into student_group_games.members(room_id,user_id,seat,state) values(rid,m,1,'joined');
  perform student_group_games.signal(rid);
  return student_group_games.snapshot(rid,m);
 end if;
 select * into mine from student_group_games.members where room_id=p_room and user_id=m;
 if not found then raise exception 'game_not_found' using errcode='42501'; end if;
 if p_action='snapshot' then return student_group_games.snapshot(p_room,m);end if;
 -- All modifications serialized per room, including invitations, readiness and answers.
 select * into r from student_group_games.rooms where id=p_room for update;
 perform student_group_games.expire(p_room);
 select * into r from student_group_games.rooms where id=p_room;
 select * into mine from student_group_games.members where room_id=p_room and user_id=m;
 if r.state not in ('waiting','active') then return student_group_games.snapshot(p_room,m);end if;
 if p_action='invite' then
  if r.state<>'waiting' or m<>r.host or mine.state<>'joined' or mine.ready then raise exception 'game_action_denied';end if;
  perform student_group_games.enabled(r.mode);
  if p_peer is null or p_peer=m or not student_group_games.compatible(m,p_peer) then raise exception 'game_account_missing';end if;
  if not student_preview_games_private.is_online(p_peer) then raise exception 'game_peer_offline';end if;
  if not exists(select 1 from public.profiles p where p.id=p_peer and (p.account_status='public' or p.account_status='private' and exists(select 1 from public.follows f where f.follower_id=m and f.following_id=p_peer))) then raise exception 'game_account_missing'; end if;
  if exists(select 1 from student_group_games.members a where a.room_id=p_room and a.state in ('joined','invited') and a.user_id=p_peer) then return student_group_games.snapshot(p_room,m);end if;
  if exists(select 1 from student_group_games.members a where a.room_id=p_room and a.state in ('joined','invited') and not student_group_games.compatible(a.user_id,p_peer)) then raise exception 'game_account_missing';end if;
  select s into seat_no from generate_series(2,4) s where not exists(select 1 from student_group_games.members a where a.room_id=p_room and a.seat=s and a.state in ('joined','invited')) order by s limit 1;
  if seat_no is null then raise exception 'game_room_full';end if;
  -- Don't spam someone who previously declined this same room.
  if exists(select 1 from student_group_games.members where room_id=p_room and user_id=p_peer) then raise exception 'game_already_invited';end if;
  insert into student_group_games.members(room_id,user_id,seat,state) values(p_room,p_peer,seat_no,'invited');
  select coalesce(nullif(trim(full_name),''),username,'Student') into host_name from public.profiles where id=m;
  insert into public.notifications(user_id,actor_id,type,kind,title,body,reference_type,reference_id,audience,is_broadcast,is_read,link,metadata)
  values(p_peer,m,'game_invite','game_invite','دعوة تحدٍّ جماعي',host_name||' يدعوك إلى غرفة تحدي الأصدقاء. انضم واضغط مستعد.','game_group',p_room,'user',false,false,'game_group/'||p_room,jsonb_build_object('target_type','game_group','target_id',p_room::text,'actor_name',host_name,'mode',r.mode));
 elsif p_action='join' then
  if r.state<>'waiting' or mine.state<>'invited' then return student_group_games.snapshot(p_room,m);end if;
  perform student_group_games.enabled(r.mode);
  if exists(select 1 from student_group_games.members a where a.room_id=p_room and a.state='joined' and a.user_id<>m and not student_group_games.compatible(m,a.user_id)) then raise exception 'game_account_missing';end if;
  update student_group_games.members set state='joined',ready=false where room_id=p_room and user_id=m;
 elsif p_action='decline' then
  if r.state='waiting' and mine.state='invited' then update student_group_games.members set state='declined' where room_id=p_room and user_id=m;end if;
 elsif p_action='remove_invite' then
  if m<>r.host or r.state<>'waiting' then raise exception 'game_action_denied';end if;
  update student_group_games.members set state='declined',ready=false where room_id=p_room and user_id=p_peer and state='invited';
 elsif p_action='leave' then
  if r.state='waiting' and m=r.host then update student_group_games.rooms set state='cancelled' where id=p_room;
  elsif mine.state in ('joined','invited') then
   update student_group_games.members set state='left',ready=false where room_id=p_room and user_id=m;
   if r.state='active' and ((select count(*) from student_group_games.members where room_id=p_room and state='joined')<2 or not exists(select 1 from student_group_games.members where room_id=p_room and state='joined' and answered<10)) then update student_group_games.rooms set state='finished' where id=p_room;end if;
  end if;
 elsif p_action in ('ready','unready') then
  if r.state<>'waiting' or mine.state<>'joined' then return student_group_games.snapshot(p_room,m);end if;
  perform student_group_games.enabled(r.mode);
  update student_group_games.members set ready=(p_action='ready') where room_id=p_room and user_id=m;
 elsif p_action='answer' then
  if r.state<>'active' or mine.state<>'joined' then return student_group_games.snapshot(p_room,m);end if;
  if exists(select 1 from student_group_games.answers where room_id=p_room and user_id=m and position=p_position) then return student_group_games.snapshot(p_room,m);end if;
  if p_position is null or p_position<>mine.answered or p_position not between 0 and 9 or length(answer_text)>150 then raise exception 'game_position_invalid';end if;
  select question into q from student_group_games.questions where room_id=p_room and position=p_position;
  if not found then raise exception 'game_question_missing';end if;
  if answer_text='' then correct:=false;
  elsif q->>'kind'='letters' then correct:=answer_text=lower(trim(q->>'word'));
  else
   if answer_text!~'^[0-9]$' then raise exception 'game_answer_invalid';end if;
   if answer_text::int>=jsonb_array_length(q->'options') then raise exception 'game_answer_invalid';end if;
   correct:=answer_text::int=(q->>'correct')::int;
  end if;
  insert into student_group_games.answers values(p_room,m,p_position,answer_text,correct);
  update student_group_games.members set answered=answered+1,score=score+correct::int where room_id=p_room and user_id=m;
  if not exists(select 1 from student_group_games.members where room_id=p_room and state='joined' and answered<10) then update student_group_games.rooms set state='finished' where id=p_room;end if;
 else raise exception 'game_action_invalid';
 end if;
 -- Automatically start with 2, 3, or 4 joined, ready members; pending invitations never block start.
 if r.state='waiting' and p_action in ('ready','leave','remove_invite','decline') and exists(select 1 from student_group_games.rooms where id=p_room and state='waiting') then
  select array_agg(user_id order by seat) into players from student_group_games.members where room_id=p_room and state='joined';
  if cardinality(players)>=2 and not exists(select 1 from student_group_games.members where room_id=p_room and state='joined' and not ready) then
   perform student_group_games.enabled(r.mode);
   if exists(select 1 from unnest(players) a join unnest(players) b on a<b where not student_group_games.compatible(a,b)) then raise exception 'game_account_missing';end if;
   select least(5,min(coalesce(student_preview_games_private.level_rank(p.overall_level),1))) into target from unnest(players) a(user_id) left join public.student_english_profiles p on p.user_id=a.user_id and p.placement_completed_at is not null;
   insert into student_group_games.questions(room_id,position,question) select p_room,(ordinality-1)::int,x.question from jsonb_array_elements(student_group_games.fresh_group_bank(r.mode,target,players)) with ordinality x(question,ordinality);
   if (select count(*) from student_group_games.questions where room_id=p_room)<>10 then raise exception 'game_questions_unavailable';end if;
   update student_group_games.members set participated=true where room_id=p_room and state='joined';
   update student_group_games.members set state='declined' where room_id=p_room and state='invited';
   t:=clock_timestamp();update student_group_games.rooms set state='active',starts_at=t,ends_at=t+case when r.mode='duel' then interval '60 seconds' else interval '120 seconds' end where id=p_room;
  end if;
 end if;
 perform student_group_games.signal(p_room);
 return student_group_games.snapshot(p_room,m);
end$$;

revoke all on all functions in schema student_group_games from public,anon,authenticated;
revoke execute on function public.student_group_game_action_v1(text,uuid,text,uuid,int,text),public.student_group_game_lobby_v1() from public,anon;
grant execute on function public.student_group_game_action_v1(text,uuid,text,uuid,int,text),public.student_group_game_lobby_v1() to authenticated;
CREATE OR REPLACE FUNCTION student_push_private.resolve(p_notice uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 n public.notifications%rowtype;
 k text; nam text; ttl text; msg text; route text; me uuid; actor uuid;
 target uuid; mid uuid; conv uuid; room uuid; do_preview boolean:=true;
 m public.chat_messages%rowtype; c public.chat_conversations%rowtype;
 match public.student_preview_game_matches_v1%rowtype; r public.student_rooms_v3%rowtype;
 private_kind boolean; audience_name text; hide_actor boolean:=false; request_notice jsonb;
begin
 -- Do not accept a forged role from the request body or a caller-supplied recipient.
 if coalesce(auth.role(),'')<>'service_role' then raise exception 'unauthorized' using errcode='42501';end if;
 select * into n from public.notifications where id=p_notice;
 if not found or n.created_at<statement_timestamp()-interval '1 day' then return null;end if;
 k:=lower(coalesce(nullif(n.kind,''),nullif(n.type,''),'general'));
 if k in ('app_update_push','app_update') then return null; end if;
 me:=n.user_id;actor:=n.actor_id;audience_name:=coalesce(n.audience,'all');
 private_kind:= (k ~ '(message|chat|follow|invite|stale_chat|private)' and k not like 'admin_%') or k in ('request_review_needed','request_review_result');
 if me is null and (not coalesce(n.is_broadcast,false) or private_kind) then return null; end if;
 if me is not null and (coalesce(n.is_broadcast,false) or me=actor or not student_preview_chat_private.active(me)) then return null;end if;
 if k not in ('request_review_needed','request_review_result') and me is not null and actor is not null and (
   not student_preview_chat_private.active(actor) or student_preview_chat_private.blocked(me,actor)) then return null;end if;
 if actor is not null then
  select student_push_private.clip(coalesce(nullif(p.full_name,''),nullif(p.username,''),'مستخدم'),55)
  into nam from public.profiles p where p.id=actor;
 end if;
 nam:=coalesce(nullif(nam,''),'مستخدم');
 ttl:=coalesce(nullif(student_push_private.clip(n.title,110),''),'Student');
 msg:=coalesce(nullif(student_push_private.clip(n.body,180),''),'لديك إشعار جديد');
 -- Navigation always derives from the trusted notification ID. Route is a
 -- sanitized convenience field; native app re-fetches authorized record on tap.
 route:=null;
 if k in ('request_review_needed','request_review_result') then
  -- The request-event migration exclusively verifies the canonical request,
  -- exact owner admin/claimant and current review state. Never use the raw body.
  if me is null or actor is null or to_regprocedure('public.student_request_notice_push_v1(uuid)') is null then return null;end if;
  execute 'select public.student_request_notice_push_v1($1)' into request_notice using n.id;
  if request_notice is null or coalesce(request_notice->>'title','')='' or coalesce(request_notice->>'body','')='' then return null;end if;
  ttl:=request_notice->>'title';msg:=request_notice->>'body';route:=request_notice->>'link';hide_actor:=true;
 elsif k in ('message','chat_message') then
  if me is null or actor is null then return null; end if;
  mid:=student_push_private.safe_uuid(coalesce(n.metadata->>'message_id',case when n.reference_type='message' then n.reference_id::text end));
  conv:=student_push_private.safe_uuid(coalesce(n.metadata->>'conversation_id',case when n.metadata->>'target_type' in ('message','chat','conversation') then n.metadata->>'target_id' end,case when n.reference_type in ('chat','conversation') then n.reference_id::text end));
  if mid is null or conv is null then return null; end if;
  select * into m from public.chat_messages where id=mid and conversation_id=conv and sender_id=actor and deleted_at is null;
  if not found then return null; end if;
  select * into c from public.chat_conversations where id=conv;
  if not found then return null; end if;
  if not exists(select 1 from public.chat_members cm where cm.conversation_id=conv and cm.user_id=me
     and not coalesce(cm.is_banned,false) and (cm.muted_until is null or cm.muted_until<=statement_timestamp())
     and cm.joined_at<=m.created_at)
  or not exists(select 1 from public.chat_members cm where cm.conversation_id=conv and cm.user_id=actor and not coalesce(cm.is_banned,false))
  or exists(select 1 from student_preview_chat_private.stale_chat_state s where s.conversation_id=conv and s.user_id=me and s.deleted_before>=m.created_at)
  then return null;end if;
  select coalesce(p.private_message_previews,true) into do_preview from public.student_notification_preferences p where p.user_id=me;
  do_preview:=coalesce(do_preview,true);
  route:='message/'||conv;
  if not do_preview then
   ttl:='رسالة جديدة';msg:='افتح Student لقراءة الرسالة.';hide_actor:=true;
  else
   ttl:='رسالة من '||nam;
   msg:=case lower(coalesce(m.message_type,''))
    when 'text' then coalesce(nullif(student_push_private.clip(m.body,150),''),'رسالة جديدة')
    when 'image' then 'أرسل صورة'
    when 'photo' then 'أرسل صورة'
    when 'video' then 'أرسل فيديو'
    when 'audio' then 'أرسل تسجيلًا صوتيًا'
    when 'voice' then 'أرسل تسجيلًا صوتيًا'
    when 'voice_note' then 'أرسل تسجيلًا صوتيًا'
    when 'pdf' then 'أرسل ملف PDF'
    when 'file' then 'أرسل ملفًا'
    when 'document' then 'أرسل مستندًا'
    else 'أرسل مرفقًا جديدًا' end;
   if c.kind<>'direct' then msg:='في «'||coalesce(nullif(student_push_private.clip(c.title,45),''),'محادثة')||'»: '||msg;end if;
  end if;
 elsif k='follow' then
  if me is null or actor is null or not exists(select 1 from public.follows f where f.follower_id=actor and f.following_id=me) then return null;end if;
  ttl:='متابعة جديدة من '||nam;msg:='بدأ '||nam||' بمتابعتك.';route:='profile/'||actor;
 elsif k in ('follow_request','friend_request') then
  if me is null or actor is null or not exists(select 1 from public.follow_requests f where f.sender_id=actor and f.receiver_id=me and f.status='pending') then return null;end if;
  ttl:='طلب متابعة من '||nam;msg:='أرسل إليك '||nam||' طلب متابعة.';route:='profile/'||actor;
 elsif k='game_invite' and n.reference_type='game_group' then
  if me is null or actor is null then return null;end if;
  target:=student_push_private.safe_uuid(coalesce(n.metadata->>'target_id',n.reference_id::text));
  if n.reference_id is distinct from target or not exists(select 1 from student_group_games.rooms g join student_group_games.members a on a.room_id=g.id and a.user_id=me and a.state='invited' where g.id=target and g.host=actor and g.state='waiting' and g.expires_at>statement_timestamp()) then return null;end if;
  ttl:='دعوة تحدٍّ جماعي من '||nam;msg:='يدعوك '||nam||' إلى غرفة تحدي الأصدقاء. انضم واضغط مستعد.';route:='game_group/'||target;
 elsif k='game_invite' then
  if me is null or actor is null then return null;end if;
  target:=student_push_private.safe_uuid(coalesce(n.metadata->>'target_id',n.reference_id::text));
  select * into match from public.student_preview_game_matches_v1 where id=target and inviter_id=actor and invitee_id=me and status='pending' and invite_expires_at>statement_timestamp();
  if not found then return null;end if;
  ttl:='دعوة تحدٍّ من '||nam;
  msg:='يدعوك '||nam||' إلى لعبة '||case match.mode when 'guess' then 'التخمين الذكي' when 'duel' then 'المفردات' when 'context' then 'سباق السياق' when 'listen' then 'الاستماع والإملاء' when 'odd' then 'الكلمة الدخيلة' when 'wheel' then 'صائد الحروف' when 'truefalse' then 'صح أم خطأ' else 'تعليمية' end||'.';
  route:='game/'||target;
 elsif k='room_invite' then
  if me is null or actor is null then return null;end if;
  room:=student_push_private.safe_uuid(coalesce(n.metadata->>'target_id',n.reference_id::text));
  select * into r from public.student_rooms_v3 where id=room and created_by=actor and not is_private;
  if not found or not exists(select 1 from public.student_rooms_v3_members rm where rm.room_id=room and rm.user_id=actor and rm.is_owner and rm.expires_at>statement_timestamp())
   or exists(select 1 from public.student_notification_preferences p where p.user_id=me and coalesce((to_jsonb(p)->>'room_invites')::boolean,true)=false) then return null;end if;
  ttl:='دعوة غرفة من '||nam;msg:='يدعوك '||nam||' إلى غرفة «'||student_push_private.clip(r.name,75)||'».';route:='rooms/'||room;
 elsif k in ('post_like','reel_like','story_like','story_reaction','comment','post_comment','comment_reply','post_comment_reply','reel_comment','comment_mention') then
  if me is null or actor is null then return null;end if;
  ttl:=case when k like '%like' or k='story_reaction' then 'تفاعل من '||nam else 'تعليق من '||nam end;
  msg:=case k when 'post_like' then 'أعجب '||nam||' بمنشورك.' when 'reel_like' then 'أعجب '||nam||' بالريلز الخاص بك.'
  when 'story_like' then 'أعجب '||nam||' بقصتك.' when 'story_reaction' then 'تفاعل '||nam||' مع قصتك.'
  when 'comment_mention' then 'ذكرك '||nam||' في تعليق.' when 'reel_comment' then 'علّق '||nam||' على مقطعك.'
  when 'comment_reply' then 'ردّ '||nam||' على تعليقك.' when 'post_comment_reply' then 'ردّ '||nam||' على تعليقك.'
  else 'علّق '||nam||' على منشورك.' end;
 elsif k='chat_invite' or k='stale_chat_reminder' then
  -- These contain private chat context; no raw body or identifying title.
  ttl:=case when k='chat_invite' then 'دعوة إلى محادثة' else 'تذكير بمحادثة قديمة' end;
  msg:='افتح Student لعرض التفاصيل.';hide_actor:=true;
 end if;
 if me is null and audience_name not in ('all','admin') then return null;end if;
 return jsonb_build_object('id',n.id,'user_id',me,'actor_id',actor,'title',student_push_private.clip(ttl,120),
 'body',student_push_private.clip(msg,190),'kind',k,'link',coalesce(route,''),'audience',audience_name,
 'is_broadcast',coalesce(n.is_broadcast,false),'private_message',k in ('message','chat_message'),
 'hide_actor',hide_actor);
end $function$
;


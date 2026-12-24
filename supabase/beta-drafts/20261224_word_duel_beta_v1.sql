-- Free live Word Duel for an isolated Beta database. No wagers, diamond
-- transfers, paid entry or simulated opponent IDs. Review before deployment.
-- Prerequisite: feature-controls v1 draft with game_hub and word_duel keys.
begin;
create schema if not exists student_duel_private;
revoke all on schema student_duel_private from public,anon,authenticated;

create table if not exists public.student_word_duels_beta_v1 (
 id uuid primary key default gen_random_uuid(),
 inviter_id uuid not null references public.profiles(id) on delete cascade,
 invitee_id uuid not null references public.profiles(id) on delete cascade,
 status text not null default 'pending' check(status in ('pending','active','finished','declined','cancelled','expired')),
 inviter_score int not null default 0 check(inviter_score between 0 and 40),
 invitee_score int not null default 0 check(invitee_score between 0 and 40),
 created_at timestamptz not null default statement_timestamp(),
 invite_expires_at timestamptz not null default (statement_timestamp()+interval '2 minutes'),
 starts_at timestamptz, ends_at timestamptz,
 updated_at timestamptz not null default clock_timestamp(),
 check(inviter_id<>invitee_id),
 check((starts_at is null and ends_at is null) or (starts_at is not null and ends_at=starts_at+interval '60 seconds'))
);
create index if not exists student_word_duels_inviter_idx on public.student_word_duels_beta_v1(inviter_id,status,created_at desc);
create index if not exists student_word_duels_invitee_idx on public.student_word_duels_beta_v1(invitee_id,status,created_at desc);
alter table public.student_word_duels_beta_v1 enable row level security;
revoke all on public.student_word_duels_beta_v1 from public,anon,authenticated;
grant select on public.student_word_duels_beta_v1 to authenticated;
drop policy if exists word_duel_participants_read_beta on public.student_word_duels_beta_v1;
create policy word_duel_participants_read_beta on public.student_word_duels_beta_v1
 for select to authenticated using(auth.uid() in (inviter_id,invitee_id));

-- Correct answers and queued questions are never exposed by the public match table.
create table if not exists student_duel_private.questions(
 duel_id uuid not null references public.student_word_duels_beta_v1(id) on delete cascade,
 position int not null check(position between 1 and 40),
 prompt text not null,
 choices text[] not null check(cardinality(choices)=4),
 correct_index int not null check(correct_index between 0 and 3),
 primary key(duel_id,position)
);
create table if not exists student_duel_private.answers(
 duel_id uuid not null,
 position int not null,
 player_id uuid not null references public.profiles(id) on delete cascade,
 selected_index int not null check(selected_index between 0 and 3),
 correct boolean not null,
 answered_at timestamptz not null default clock_timestamp(),
 primary key(duel_id,player_id,position),
 foreign key(duel_id,position) references student_duel_private.questions(duel_id,position) on delete cascade
);
alter table student_duel_private.questions enable row level security;
alter table student_duel_private.answers enable row level security;
revoke all on all tables in schema student_duel_private from public,anon,authenticated;

-- Feature controls are authoritative on the game server, not just a client gate.
-- Both keys must exist and be ACTIVE or past the scheduled launch timestamp.
create or replace function student_duel_private.feature_enabled()
returns boolean language sql stable security definer set search_path=pg_catalog as $$
 select count(*)=2 and coalesce(bool_and(availability='ACTIVE' or
    (availability='SCHEDULED' and launch_at<=statement_timestamp())),false)
 from public.student_beta_feature_controls_v1 where scope='beta' and feature_key in ('game_hub','word_duel')
$$;
revoke all on function student_duel_private.feature_enabled() from public,anon,authenticated;

-- Serialize scoring/invitations against admin changes. Every mutating RPC takes
-- this shared lock before a duel-row lock; administrative status edits wait.
create or replace function student_duel_private.feature_lock_enabled()
returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare entry record; n int:=0; enabled boolean:=true;
begin
 for entry in select availability,launch_at from public.student_beta_feature_controls_v1
    where scope='beta' and feature_key in ('game_hub','word_duel') order by feature_key for share loop
   n:=n+1;
   enabled:=enabled and (entry.availability='ACTIVE' or
       (entry.availability='SCHEDULED' and coalesce(entry.launch_at<=clock_timestamp(),false)));
 end loop;
 return n=2 and enabled;
end $$;
revoke all on function student_duel_private.feature_lock_enabled() from public,anon,authenticated;

-- Student's friend relationship is mutual following. Blocked or banned accounts
-- cannot invite, accept or score, even with an old client token.
create or replace function student_duel_private.pair_allowed(a uuid,b uuid)
returns boolean language sql stable security definer set search_path=pg_catalog as $$
 select a is not null and b is not null and a<>b
 and exists(select 1 from auth.users where id=a and (banned_until is null or banned_until<=now()))
 and exists(select 1 from auth.users where id=b and (banned_until is null or banned_until<=now()))
 and exists(select 1 from public.follows where follower_id=a and following_id=b)
 and exists(select 1 from public.follows where follower_id=b and following_id=a)
 and not exists(select 1 from public.blocks where (blocker_id=a and blocked_id=b) or (blocker_id=b and blocked_id=a))
 and not exists(select 1 from public.chat_blocks where (blocker_id=a and blocked_id=b) or (blocker_id=b and blocked_id=a))
$$;
revoke all on function student_duel_private.pair_allowed(uuid,uuid) from public,anon,authenticated;

-- No client-provided answer key. The question bank comes from the existing,
-- approved 5,000 translated Oxford entries. Exclude other translations of the
-- same headword from distractors, and choose four unique Arabic choices.
create or replace function student_duel_private.create_questions(p_duel uuid)
returns void language plpgsql security definer set search_path=pg_catalog as $$
declare n int;
begin
 with source_bank as materialized (
   select id, lower(trim(word)) word_key, trim(word) prompt, trim(meaning_ar) meaning, source_rank
   from public.english_vocabulary
   where is_active and source in ('oxford3000_user_pdf','oxford5000_additional_user_pdf')
     and nullif(trim(word),'') is not null and nullif(trim(meaning_ar),'') is not null
 ), bank as materialized (
   select distinct on(word_key) * from source_bank
   order by word_key,source_rank nulls last,id
 ), targets as materialized (
   select *,random() draw from bank order by draw limit 40
 )
 insert into student_duel_private.questions(duel_id,position,prompt,choices,correct_index)
 select p_duel,row_number() over(order by t.draw,t.id)::int,t.prompt,opts.choices,
        array_position(opts.choices,t.meaning)-1
 from targets t
 cross join lateral (
   select array_agg(choice order by shuffle) choices from (
     select t.meaning choice,random() shuffle
     union all
     select d.meaning,random() from (
       select x.meaning from (
         select distinct s.meaning from source_bank s
         where s.word_key<>t.word_key and not exists(
           select 1 from source_bank a where a.word_key=t.word_key and a.meaning=s.meaning
         )
       ) x order by random() limit 3
     ) d
   ) shuffled
 ) opts
 where cardinality(opts.choices)=4;
 get diagnostics n=row_count;
 if n<>40 then raise exception 'duel_word_bank_unavailable'; end if;
end $$;
revoke all on function student_duel_private.create_questions(uuid) from public,anon,authenticated;

-- Advance only the requesting player's relevant timed states. No rewards.
create or replace function student_duel_private.expire_for(uid uuid)
returns void language plpgsql security definer set search_path=pg_catalog as $$
begin
 if not student_duel_private.feature_enabled() then
   update public.student_word_duels_beta_v1 set status='cancelled',updated_at=clock_timestamp()
   where uid in (inviter_id,invitee_id) and status in ('pending','active');
   return;
 end if;
 update public.student_word_duels_beta_v1
 set status=case when status='pending' then 'expired' else 'finished' end,updated_at=clock_timestamp()
 where uid in (inviter_id,invitee_id) and
   ((status='pending' and invite_expires_at<=clock_timestamp()) or
    (status='active' and ends_at<=clock_timestamp()));
end $$;
revoke all on function student_duel_private.expire_for(uuid) from public,anon,authenticated;

create or replace function student_duel_private.state(p_duel uuid,uid uuid,include_question boolean,p_last_correct boolean default null)
returns jsonb language sql stable security definer set search_path=pg_catalog as $$
 select jsonb_build_object(
 'id',d.id,'status',d.status,'inviter_id',d.inviter_id,'invitee_id',d.invitee_id,
 'inviter_name',coalesce(i.full_name,i.username,''),'invitee_name',coalesce(e.full_name,e.username,''),
 'inviter_username',coalesce(i.username,''),'invitee_username',coalesce(e.username,''),
 'inviter_score',d.inviter_score,'invitee_score',d.invitee_score,'server_now',statement_timestamp(),
 'my_answered',(select count(*) from student_duel_private.answers a where a.duel_id=d.id and a.player_id=uid),
 'starts_at',d.starts_at,'ends_at',d.ends_at,'invite_expires_at',d.invite_expires_at,
 'last_correct',p_last_correct,
 'question',case when include_question and student_duel_private.feature_enabled() and d.status='active' and statement_timestamp()>=d.starts_at and statement_timestamp()<d.ends_at
    then (select jsonb_build_object('position',q.position,'prompt',q.prompt,'choices',q.choices)
      from student_duel_private.questions q where q.duel_id=d.id
      and q.position=1+(select count(*) from student_duel_private.answers a where a.duel_id=d.id and a.player_id=uid)) else null end
 )
 from public.student_word_duels_beta_v1 d
 join public.profiles i on i.id=d.inviter_id join public.profiles e on e.id=d.invitee_id
 where d.id=p_duel and uid is not null and uid in (d.inviter_id,d.invitee_id)
$$;
revoke all on function student_duel_private.state(uuid,uuid,boolean,boolean) from public,anon,authenticated;

create or replace function public.student_duel_invite_beta_v1(p_username text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare uid uuid:=auth.uid(); peer uuid; rid uuid; target_count int;
uname text:=lower(trim(both '@' from trim(coalesce(p_username,''))));
begin
 if uid is null or uname !~ '^[a-z0-9_]{3,30}$' then raise exception 'duel_invalid_friend'; end if;
 select count(*)::int into target_count from public.profiles where lower(username)=uname;
 if target_count<>1 then raise exception 'duel_friend_unavailable'; end if;
 select id into peer from public.profiles where lower(username)=uname;
 if not student_duel_private.pair_allowed(uid,peer) then raise exception 'duel_friend_unavailable'; end if;
 if not student_duel_private.feature_lock_enabled() then raise exception 'duel_feature_disabled'; end if;
 -- Serialize invitations involving either account in consistent UUID order.
 perform pg_advisory_xact_lock(hashtextextended(least(uid,peer)::text,0));
 perform pg_advisory_xact_lock(hashtextextended(greatest(uid,peer)::text,0));
 perform student_duel_private.expire_for(uid);
 perform student_duel_private.expire_for(peer);
 select id into rid from public.student_word_duels_beta_v1 where
   ((inviter_id=uid and invitee_id=peer) or (inviter_id=peer and invitee_id=uid)) and status in ('pending','active') limit 1;
 if rid is not null then return student_duel_private.state(rid,uid,true); end if;
 if exists(select 1 from public.student_word_duels_beta_v1
   where status in ('pending','active') and (uid in (inviter_id,invitee_id) or peer in (inviter_id,invitee_id))) then
   raise exception 'duel_friend_busy';
 end if;
 insert into public.student_word_duels_beta_v1(inviter_id,invitee_id) values(uid,peer) returning id into rid;
 return student_duel_private.state(rid,uid,false);
end $$;

create or replace function public.student_duel_lobby_beta_v1()
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare uid uuid:=auth.uid();
begin
 if uid is null then raise exception 'unauthorized' using errcode='42501'; end if;
 perform student_duel_private.expire_for(uid);
 return coalesce((select jsonb_agg(student_duel_private.state(x.id,uid,false) order by x.created_at desc)
    from (select id,created_at from public.student_word_duels_beta_v1 where uid in (inviter_id,invitee_id)
    and (status in ('pending','active') or (status='finished' and ends_at>now()-interval '1 hour'))
    order by created_at desc limit 20) x),'[]'::jsonb);
end $$;

create or replace function public.student_duel_snapshot_beta_v1(p_duel uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare uid uuid:=auth.uid(); d public.student_word_duels_beta_v1%rowtype;
begin
 select * into d from public.student_word_duels_beta_v1 where id=p_duel and uid in (inviter_id,invitee_id) for update;
 if not found then raise exception 'duel_not_participant' using errcode='42501'; end if;
 perform student_duel_private.expire_for(uid);
 if d.status in ('pending','active') and not student_duel_private.pair_allowed(d.inviter_id,d.invitee_id) then
   update public.student_word_duels_beta_v1 set status='cancelled',updated_at=clock_timestamp()
   where id=p_duel and status in ('pending','active');
 end if;
 return student_duel_private.state(p_duel,uid,true);
end $$;

-- Only invitee accepts/declines; only inviter cancels an unanswered challenge.
create or replace function public.student_duel_respond_beta_v1(p_duel uuid,p_action text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare uid uuid:=auth.uid(); d public.student_word_duels_beta_v1%rowtype; start_time timestamptz; enabled boolean:=true;
begin
 if p_action='accept' then enabled:=student_duel_private.feature_lock_enabled(); end if;
 select * into d from public.student_word_duels_beta_v1 where id=p_duel and uid in (inviter_id,invitee_id) for update;
 if not found then raise exception 'duel_not_participant' using errcode='42501'; end if;
 if p_action in ('accept','decline') and uid<>d.invitee_id then raise exception 'duel_not_invitee'; end if;
 if p_action='cancel' and uid<>d.inviter_id then raise exception 'duel_not_inviter'; end if;
 if p_action not in ('accept','decline','cancel') or p_action is null then raise exception 'duel_invalid_action'; end if;
 if d.status<>'pending' then return student_duel_private.state(p_duel,uid,true); end if;
 if d.invite_expires_at<=clock_timestamp() then
    update public.student_word_duels_beta_v1 set status='expired',updated_at=clock_timestamp() where id=p_duel;
 elsif p_action='accept' and not enabled then
    update public.student_word_duels_beta_v1 set status='cancelled',updated_at=clock_timestamp() where id=p_duel;
 elsif p_action='accept' then
    if not student_duel_private.pair_allowed(d.inviter_id,d.invitee_id) then raise exception 'duel_friend_unavailable'; end if;
    perform student_duel_private.create_questions(p_duel);
    start_time:=clock_timestamp()+interval '4 seconds';
    update public.student_word_duels_beta_v1 set status='active',starts_at=start_time,
      ends_at=start_time+interval '60 seconds',updated_at=clock_timestamp() where id=p_duel;
 else
    update public.student_word_duels_beta_v1 set status=case p_action when 'decline' then 'declined' else 'cancelled' end,
      updated_at=clock_timestamp() where id=p_duel;
 end if;
 return student_duel_private.state(p_duel,uid,true);
end $$;

-- Position is monotonic; one stored answer per player/question. Score comes
-- exclusively from the server's private answer key, never a client total.
create or replace function public.student_duel_answer_beta_v1(p_duel uuid,p_position int,p_option_index int)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare uid uuid:=auth.uid(); d public.student_word_duels_beta_v1%rowtype;
expected int; correct_choice int; was_correct boolean; previous student_duel_private.answers%rowtype; enabled boolean;
begin
 if p_position is null or p_position not between 1 and 40 or p_option_index is null or p_option_index not between 0 and 3 then
    raise exception 'duel_invalid_answer'; end if;
 if uid is null then raise exception 'unauthorized' using errcode='42501'; end if;
 enabled:=student_duel_private.feature_lock_enabled();
 select * into d from public.student_word_duels_beta_v1 where id=p_duel and uid in (inviter_id,invitee_id) for update;
 if not found then raise exception 'duel_not_participant' using errcode='42501'; end if;
 if not enabled then
   update public.student_word_duels_beta_v1 set status='cancelled',updated_at=clock_timestamp()
   where id=p_duel and status in ('pending','active');
   return student_duel_private.state(p_duel,uid,false);
 end if;
 select * into previous from student_duel_private.answers where duel_id=p_duel and player_id=uid and position=p_position;
 if found then
   if previous.selected_index<>p_option_index then raise exception 'duel_answer_already_recorded'; end if;
   perform student_duel_private.expire_for(uid);
   return student_duel_private.state(p_duel,uid,true,previous.correct);
 end if;
 if d.status<>'active' then raise exception 'duel_not_active'; end if;
 if clock_timestamp()>=d.ends_at then
   update public.student_word_duels_beta_v1 set status='finished',updated_at=clock_timestamp() where id=p_duel;
   return student_duel_private.state(p_duel,uid,false);
 end if;
 if clock_timestamp()<d.starts_at then raise exception 'duel_not_started'; end if;
 if not student_duel_private.pair_allowed(d.inviter_id,d.invitee_id) then
   update public.student_word_duels_beta_v1 set status='cancelled',updated_at=clock_timestamp() where id=p_duel;
   return student_duel_private.state(p_duel,uid,false);
 end if;
 select 1+count(*)::int into expected from student_duel_private.answers where duel_id=p_duel and player_id=uid;
 if p_position<>expected then raise exception 'duel_wrong_question_position'; end if;
 select correct_index into correct_choice from student_duel_private.questions where duel_id=p_duel and position=p_position;
 if correct_choice is null then raise exception 'duel_question_missing'; end if;
 was_correct:=correct_choice=p_option_index;
 insert into student_duel_private.answers(duel_id,position,player_id,selected_index,correct)
 values(p_duel,p_position,uid,p_option_index,was_correct);
 update public.student_word_duels_beta_v1 set
   inviter_score=inviter_score+case when uid=inviter_id and was_correct then 1 else 0 end,
   invitee_score=invitee_score+case when uid=invitee_id and was_correct then 1 else 0 end,
   updated_at=clock_timestamp() where id=p_duel;
 return student_duel_private.state(p_duel,uid,true,was_correct);
end $$;

revoke all on function public.student_duel_invite_beta_v1(text),public.student_duel_lobby_beta_v1(),
 public.student_duel_snapshot_beta_v1(uuid),public.student_duel_respond_beta_v1(uuid,text),
 public.student_duel_answer_beta_v1(uuid,int,int) from public,anon;
grant execute on function public.student_duel_invite_beta_v1(text),public.student_duel_lobby_beta_v1(),
 public.student_duel_snapshot_beta_v1(uuid),public.student_duel_respond_beta_v1(uuid,text),
 public.student_duel_answer_beta_v1(uuid,int,int) to authenticated;

-- Realtime is only a participant-scoped invalidation; correct answers are private.
do $$
begin
 if exists(select 1 from pg_catalog.pg_publication where pubname='supabase_realtime')
 and not exists(select 1 from pg_catalog.pg_publication_tables where pubname='supabase_realtime'
 and schemaname='public' and tablename='student_word_duels_beta_v1') then
  alter publication supabase_realtime add table public.student_word_duels_beta_v1;
 end if;
end $$;
commit;

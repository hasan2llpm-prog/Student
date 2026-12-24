-- OPTIONAL future Diamond mode for the Oxford guessing game. Isolated Beta only.
-- The current game is free/offline. Do not apply this to the shared Student database,
-- do not activate any feature flag here, and do not run the paid RPCs without explicit
-- admin activation of game_hub + guess_game + diamonds + guess_game_diamonds and the independently enabled Guess rule.
-- Dependency: feature_controls_v1 draft, extended by the admin feature migration to
-- support guess_game and guess_game_diamonds (HIDDEN by default).
begin;

create schema if not exists student_oxford_game_private;
revoke all on schema student_oxford_game_private from public,anon,authenticated;
create table if not exists student_oxford_game_private.clues(
  word text primary key check(word ~ '^[a-z]{4,20}$'),
  clue text not null check(length(trim(clue)) between 8 and 300 and strpos(lower(clue),word)=0),
  clue_type text not null check(clue_type in ('definition','example')),
  source text not null check(length(trim(source)) between 1 and 300 and lower(source) !~ ('(^|[^a-z])'||word||'([^a-z]|$)')),
  attribution text not null check(length(trim(attribution)) between 1 and 800 and lower(attribution) !~ ('(^|[^a-z])'||word||'([^a-z]|$)'))
);
-- Trusted clue inserts are separately reviewed/seeded by an administrator; no client input.
-- Admin rules: all modes are disabled by default, all financial amounts zero.
-- Only Guess has a server-verified challenge implementation today.
create table if not exists student_oxford_game_private.reward_rules(
 mode_key text primary key check(mode_key in ('guess_game','word_duel','context_run','listen_spell')),
 server_capable boolean not null default false,
 enabled boolean not null default false check(not enabled or server_capable),
 reward_threshold int not null default 8 check(reward_threshold between 1 and 10),
 standard_reward int not null default 0 check(standard_reward between 0 and 2),
 perfect_reward int not null default 0 check(perfect_reward between standard_reward and 2),
 fifty_fifty_cost int not null default 0 check(fifty_fifty_cost between 0 and 2),
 translation_cost int not null default 0 check(translation_cost between 0 and 1),
 updated_at timestamptz not null default clock_timestamp(),
 check(server_capable or (fifty_fifty_cost=0 and translation_cost=0))
);
insert into student_oxford_game_private.reward_rules(mode_key,server_capable) values
 ('guess_game',true),('word_duel',false),('context_run',false),('listen_spell',false)
on conflict(mode_key) do nothing;

create table if not exists student_oxford_game_private.rounds(
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  day_key date not null,
  started_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  current_position int not null default 1 check(current_position between 1 and 10),
  status text not null default 'active' check(status in ('active','complete','claimed')),
  completed_at timestamptz,
  claimed_at timestamptz,
  awarded_diamonds int not null default 0 check(awarded_diamonds between 0 and 2),
  reward_threshold int not null check(reward_threshold between 1 and 10),
  standard_reward int not null check(standard_reward between 0 and 2),
  perfect_reward int not null check(perfect_reward between standard_reward and 2),
  fifty_fifty_cost int not null check(fifty_fifty_cost between 0 and 2),
  translation_cost int not null check(translation_cost between 0 and 1),
  unique(user_id,day_key)
);
create table if not exists student_oxford_game_private.questions(
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null references student_oxford_game_private.rounds(id) on delete cascade,
  position int not null check(position between 1 and 10),
  word text not null,
  clue text not null,
  clue_type text not null check(clue_type in ('spelling','definition','example')),
  clue_source text,
  clue_attribution text,
  choices text[] not null check(cardinality(choices)=4),
  correct_index int not null check(correct_index between 0 and 3),
  translation text not null,
  opened_at timestamptz,
  deadline_at timestamptz,
  answered_at timestamptz,
  submitted_choice int check(submitted_choice between 0 and 3),
  correct boolean,
  timed_out boolean,
  unique(round_id,position),
  unique(round_id,word),
  check(choices[correct_index+1]=word)
);
create table if not exists student_oxford_game_private.hints(
  question_id uuid not null references student_oxford_game_private.questions(id) on delete cascade,
  hint_type text not null check(hint_type in ('fifty_fifty','translation')),
  cost int not null check(cost between 0 and 2),
  payload jsonb not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key(question_id,hint_type)
);
alter table student_oxford_game_private.reward_rules enable row level security;
alter table student_oxford_game_private.clues enable row level security;
alter table student_oxford_game_private.rounds enable row level security;
alter table student_oxford_game_private.questions enable row level security;
alter table student_oxford_game_private.hints enable row level security;
revoke all on all tables in schema student_oxford_game_private from public,anon,authenticated;

-- No flag row = disabled. Lock each required row in deterministic order so an
-- admin disabling a flag cannot race a debit/credit already being committed.
-- SCHEDULED is considered active only once its server-clock launch time is due.
create or replace function student_oxford_game_private.require_paid_mode()
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare uid uuid:=auth.uid(); c record; n int:=0; enabled boolean;
begin
 if uid is null then raise exception 'auth_required' using errcode='42501'; end if;
 if to_regclass('public.student_beta_feature_controls_v1') is null then raise exception 'guess_game_diamonds_disabled'; end if;
 for c in select feature_key,availability,launch_at from public.student_beta_feature_controls_v1
   where scope='beta' and feature_key in ('game_hub','diamonds','guess_game','guess_game_diamonds') order by feature_key for share
 loop
   n:=n+1;
   enabled:=c.availability='ACTIVE' or (c.availability='SCHEDULED' and c.launch_at is not null and c.launch_at<=clock_timestamp());
   if not coalesce(enabled,false) then raise exception 'guess_game_diamonds_disabled'; end if;
 end loop;
 if n<>4 then raise exception 'guess_game_diamonds_disabled'; end if;
 perform 1 from student_oxford_game_private.reward_rules where mode_key='guess_game' and enabled and server_capable for share;
 if not found then raise exception 'guess_game_reward_rule_disabled'; end if;
 return uid;
end $$;

-- Canonical wallet ledger is the only money authority; never overwrite an old legacy balance.
create or replace function student_oxford_game_private.balance(uid uuid)
returns bigint language sql stable security definer set search_path=pg_catalog as $$
 select coalesce((select available_balance from public.store_wallets where user_id=uid),0::bigint)
$$;
create or replace function student_oxford_game_private.score(rid uuid)
returns int language sql stable security definer set search_path=pg_catalog as $$
 select count(*)::int from student_oxford_game_private.questions where round_id=rid and correct is true
$$;

-- Oxford table in current schema has no examples/translations. Join actual active
-- English vocabulary by exact normalized headword; curated definitions are optional.
-- Masked spelling is an honest fallback, not a synthetic dictionary definition.
create or replace function student_oxford_game_private.pool()
returns table(word text,part_of_speech text,level text,translation text,clue text,clue_type text,clue_source text,clue_attribution text)
language sql stable security definer set search_path=pg_catalog as $$
 select distinct on (lower(trim(o.word))) lower(trim(o.word)),o.part_of_speech,o.cefr_level,
   left(trim(e.meaning_ar),300),c.clue,c.clue_type,c.source,c.attribution
 from public.oxford_5000_words o
 join public.english_vocabulary e on lower(trim(e.word))=lower(trim(o.word))
 left join student_oxford_game_private.clues c on c.word=lower(trim(o.word))
 where lower(trim(o.word))~'^[a-z]{4,20}$' and e.is_active
   and trim(coalesce(e.meaning_ar,''))<>'' and e.meaning_ar ~ '[ء-ي]'
 order by lower(trim(o.word)),(lower(coalesce(e.part_of_speech,''))=lower(o.part_of_speech)) desc,
   e.source_rank asc nulls last,e.id,o.source_order
$$;

-- Never serialize answer index or unpaid translation before the answer. Resume restores
-- previously purchased hints only, with their original payload and absolute server deadline.
create or replace function student_oxford_game_private.current_question(rid uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog as $$
 select jsonb_build_object(
   'question_id',q.id,'choices',to_jsonb(q.choices),'clue',q.clue,'clue_type',q.clue_type,
   'clue_source',q.clue_source,'clue_attribution',q.clue_attribution,
   'round_number',q.position,'total_questions',10,
   'server_now_ms',floor(extract(epoch from clock_timestamp())*1000)::bigint,
   'deadline_ms',floor(extract(epoch from q.deadline_at)*1000)::bigint,
   'eliminated_indexes',coalesce((select h.payload->'eliminated_indexes' from student_oxford_game_private.hints h
                                  where h.question_id=q.id and h.hint_type='fifty_fifty'),'[]'::jsonb),
   'translation',(select h.payload->>'translation' from student_oxford_game_private.hints h
                   where h.question_id=q.id and h.hint_type='translation'),
   'fifty_fifty_cost',r.fifty_fifty_cost,'translation_cost',r.translation_cost)
 from student_oxford_game_private.rounds r
 join student_oxford_game_private.questions q on q.round_id=r.id and q.position=r.current_position
 where r.id=rid and r.status='active' and q.answered_at is null
$$;
create or replace function student_oxford_game_private.round_snapshot(rid uuid,uid uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog as $$
 select jsonb_build_object('round_id',r.id,'question',student_oxford_game_private.current_question(r.id),
   'score',student_oxford_game_private.score(r.id),'balance',student_oxford_game_private.balance(uid),'status',r.status)
 from student_oxford_game_private.rounds r where r.id=rid and r.user_id=uid
$$;

create or replace function public.student_oxford_game_start_beta()
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare uid uuid; day date; r student_oxford_game_private.rounds%rowtype;
 target record; options text[]; distractors text[]; n int:=0; started timestamptz;
 real_clue text; real_type text; rule student_oxford_game_private.reward_rules%rowtype;
begin
 uid:=student_oxford_game_private.require_paid_mode();
 -- Only established accounts can opt into optional rewards; free practice has no such restriction.
 if not exists(select 1 from auth.users u join public.profiles p on p.id=u.id
   where u.id=uid and u.created_at<=clock_timestamp()-interval '24 hours'
   and trim(coalesce(p.full_name,''))<>'' and trim(coalesce(p.username,''))<>'' and trim(coalesce(p.avatar_url,''))<>'') then
   raise exception 'guess_game_reward_account_not_eligible';
 end if;
 day:=(clock_timestamp() at time zone 'Asia/Baghdad')::date;
 perform pg_advisory_xact_lock(hashtextextended('oxford-game:'||uid::text||':'||day::text,0));
 select * into r from student_oxford_game_private.rounds where user_id=uid and day_key=day for update;
 if found then
   if r.status='active' and r.expires_at<=clock_timestamp() then raise exception 'guess_game_round_expired_daily_limit'; end if;
   return student_oxford_game_private.round_snapshot(r.id,uid);
 end if;
 select * into strict rule from student_oxford_game_private.reward_rules where mode_key='guess_game';
 -- Snapshot prices/rewards so admin changes affect future rounds, not a displayed quote.
 insert into student_oxford_game_private.rounds(user_id,day_key,expires_at,reward_threshold,standard_reward,perfect_reward,fifty_fifty_cost,translation_cost)
   values(uid,day,clock_timestamp()+interval '10 minutes',rule.reward_threshold,rule.standard_reward,rule.perfect_reward,rule.fifty_fifty_cost,rule.translation_cost) returning * into r;
 for target in select p.* from student_oxford_game_private.pool() p order by random() limit 10 loop
   n:=n+1;
   -- Prefer similarly leveled alternatives; for spelling clues only one option may
   -- match the first/last letter and length shown by the server.
   select array_agg(sub.word order by random()) into distractors from (
     select p.word from student_oxford_game_private.pool() p
      where p.word<>target.word and
       (target.clue is not null or not (length(p.word)=length(target.word)
          and left(p.word,1)=left(target.word,1) and right(p.word,1)=right(target.word,1)))
      order by (p.level=target.level) desc,random() limit 3
   ) sub;
   if coalesce(cardinality(distractors),0)<>3 then raise exception 'guess_game_not_enough_vocabulary'; end if;
   select array_agg(w order by random()) into options from unnest(array[target.word]||distractors) w;
   real_type:=coalesce(target.clue_type,'spelling');
   real_clue:=coalesce(target.clue,left(target.word,1)||repeat(' _',length(target.word)-2)||' '||right(target.word,1)
                 ||'  ('||length(target.word)::text||' letters)');
   insert into student_oxford_game_private.questions(round_id,position,word,clue,clue_type,clue_source,clue_attribution,
      choices,correct_index,translation)
    values(r.id,n,target.word,real_clue,real_type,target.clue_source,target.clue_attribution,
           options,array_position(options,target.word)-1,target.translation);
 end loop;
 if n<>10 then raise exception 'guess_game_not_enough_vocabulary'; end if;
 -- The first clock starts only after all ten private questions exist. Later questions
 -- are not returned until the prior question has been answered or timed out.
 started:=clock_timestamp();
 update student_oxford_game_private.questions set opened_at=started,deadline_at=started+interval '15 seconds'
   where round_id=r.id and position=1;
 return student_oxford_game_private.round_snapshot(r.id,uid);
end $$;

create or replace function public.student_oxford_game_answer_beta(p_round_id uuid,p_question_id uuid,p_choice_index int default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare uid uuid; r student_oxford_game_private.rounds%rowtype; q student_oxford_game_private.questions%rowtype;
 received timestamptz; timed boolean; ok boolean; next_open timestamptz;
begin
 uid:=student_oxford_game_private.require_paid_mode();
 select * into r from student_oxford_game_private.rounds where id=p_round_id and user_id=uid for update;
 if not found then raise exception 'guess_game_round_not_found' using errcode='42501'; end if;
 select * into q from student_oxford_game_private.questions where round_id=r.id and id=p_question_id for update;
 if not found then raise exception 'guess_game_question_not_found'; end if;
 if q.answered_at is null then
   if r.status<>'active' or r.expires_at<=clock_timestamp() or q.position<>r.current_position or q.deadline_at is null then
     raise exception 'guess_game_question_not_current';
   end if;
   if p_choice_index is not null and p_choice_index not between 0 and 3 then raise exception 'guess_game_invalid_choice'; end if;
   received:=clock_timestamp();
   if p_choice_index is null and received<q.deadline_at then raise exception 'guess_game_timer_not_finished'; end if;
   timed:=received>=q.deadline_at;
   ok:=not timed and p_choice_index is not null and p_choice_index=q.correct_index;
   update student_oxford_game_private.questions set answered_at=received,submitted_choice=case when timed then null else p_choice_index end,
       correct=ok,timed_out=timed where id=q.id returning * into q;
   if q.position=10 then
     update student_oxford_game_private.rounds set status='complete',completed_at=received where id=r.id returning * into r;
   else
     update student_oxford_game_private.rounds set current_position=current_position+1 where id=r.id returning * into r;
     next_open:=clock_timestamp();
     update student_oxford_game_private.questions set opened_at=next_open,deadline_at=next_open+interval '15 seconds'
       where round_id=r.id and position=r.current_position and opened_at is null;
   end if;
 end if;
 -- Repeated/lost-response submission returns the already recorded answer without another score.
 return jsonb_build_object('round_id',r.id,'question_id',q.id,'correct_index',q.correct_index,'correct',q.correct,
     'timed_out',q.timed_out,'score',student_oxford_game_private.score(r.id),
     'next_question',student_oxford_game_private.current_question(r.id),'completed',r.status in ('complete','claimed'));
end $$;

create or replace function public.student_oxford_game_hint_beta(p_round_id uuid,p_question_id uuid,p_hint text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare uid uuid; r student_oxford_game_private.rounds%rowtype; q student_oxford_game_private.questions%rowtype;
 h student_oxford_game_private.hints%rowtype; payload jsonb; indexes jsonb; new_balance bigint; price int;
begin
 uid:=student_oxford_game_private.require_paid_mode();
 if p_hint not in ('fifty_fifty','translation') or p_hint is null then raise exception 'guess_game_invalid_hint'; end if;
 select * into r from student_oxford_game_private.rounds where id=p_round_id and user_id=uid for update;
 if not found then raise exception 'guess_game_round_not_found' using errcode='42501'; end if;
 select * into q from student_oxford_game_private.questions where round_id=r.id and id=p_question_id for update;
 if not found then raise exception 'guess_game_question_not_found'; end if;
 select * into h from student_oxford_game_private.hints where question_id=q.id and hint_type=p_hint;
 if found then
   return h.payload||jsonb_build_object('hint_type',p_hint,'charged_diamonds',0,'balance',student_oxford_game_private.balance(uid));
 end if;
 if r.status<>'active' or r.expires_at<=clock_timestamp() or q.position<>r.current_position
    or q.answered_at is not null or q.deadline_at is null or q.deadline_at<=clock_timestamp() then
   raise exception 'guess_game_question_not_current';
 end if;
 if p_hint='fifty_fifty' then
   select jsonb_agg(i order by i) into indexes from
    (select i from generate_series(0,3) i where i<>q.correct_index order by random() limit 2) pick;
   payload:=jsonb_build_object('eliminated_indexes',indexes,'translation',null);
 else payload:=jsonb_build_object('eliminated_indexes','[]'::jsonb,'translation',q.translation);
 end if;
 price:=case p_hint when 'fifty_fifty' then r.fifty_fifty_cost else r.translation_cost end;
 if price>0 then
   -- Lock canonical wallet before rechecking time; no queued debit after timeout.
   perform public.store_ensure_wallet(uid);
   if q.deadline_at<=clock_timestamp() or r.expires_at<=clock_timestamp() then raise exception 'guess_game_question_not_current'; end if;
   new_balance:=public.store_wallet_debit(uid,price,'oxford_game_hint','Oxford guessing game hint','oxford_game_question',q.id,
     'oxford-hint:'||r.id::text||':'||q.id::text||':'||p_hint);
 else new_balance:=student_oxford_game_private.balance(uid);
 end if;
 insert into student_oxford_game_private.hints(question_id,hint_type,cost,payload) values(q.id,p_hint,price,payload);
 return payload||jsonb_build_object('hint_type',p_hint,'charged_diamonds',price,'balance',new_balance);
end $$;

create or replace function public.student_oxford_game_finish_beta(p_round_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare uid uuid; r student_oxford_game_private.rounds%rowtype; points int; award int; new_balance bigint;
begin
 uid:=student_oxford_game_private.require_paid_mode();
 select * into r from student_oxford_game_private.rounds where id=p_round_id and user_id=uid for update;
 if not found then raise exception 'guess_game_round_not_found' using errcode='42501'; end if;
 points:=student_oxford_game_private.score(r.id);
 if r.status='claimed' then
   return jsonb_build_object('round_id',r.id,'score',points,'awarded_diamonds',r.awarded_diamonds,
       'balance',student_oxford_game_private.balance(uid),'already_claimed',true);
 end if;
 if r.status<>'complete' or r.completed_at is null or r.completed_at>r.expires_at
    or r.day_key<>(clock_timestamp() at time zone 'Asia/Baghdad')::date
    or (select count(*) from student_oxford_game_private.questions where round_id=r.id and answered_at is not null)<>10 then
   raise exception 'guess_game_round_not_claimable';
 end if;
 -- Exactly one round/account/Baghdad day (including abandoned rounds), reward max 2.
 -- No client supplied amount, correctness, score or idempotency key.
 award:=case when points=10 then r.perfect_reward when points>=r.reward_threshold then r.standard_reward else 0 end;
 if award>0 then
   perform public.store_ensure_wallet(uid);
   if r.day_key<>(clock_timestamp() at time zone 'Asia/Baghdad')::date then raise exception 'guess_game_round_not_claimable'; end if;
   new_balance:=public.store_wallet_credit(uid,award,'oxford_game_reward','Oxford guessing game daily reward','oxford_game_round',r.id,
     'oxford-reward:'||uid::text||':'||r.day_key::text);
 else new_balance:=student_oxford_game_private.balance(uid);
 end if;
 update student_oxford_game_private.rounds set status='claimed',claimed_at=clock_timestamp(),awarded_diamonds=award where id=r.id;
 return jsonb_build_object('round_id',r.id,'score',points,'awarded_diamonds',award,'balance',new_balance,'already_claimed',false);
end $$;



-- Read-only discoverability, not a round reservation and not a wallet access. Client only
-- calls when feature flags are active. Missing RPC means paid UI remains hidden.
create or replace function public.student_oxford_game_paid_status_beta()
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare uid uuid:=auth.uid(); c int; rule student_oxford_game_private.reward_rules%rowtype;
 r student_oxford_game_private.rounds%rowtype; eligible boolean; state text;
begin
 if uid is null then raise exception 'auth_required' using errcode='42501'; end if;
 if to_regclass('public.student_beta_feature_controls_v1') is null then
   return jsonb_build_object('available',false,'reason','feature_not_installed'); end if;
 select count(*) into c from public.student_beta_feature_controls_v1
 where scope='beta' and feature_key in ('game_hub','diamonds','guess_game','guess_game_diamonds')
 and (availability='ACTIVE' or (availability='SCHEDULED' and launch_at<=statement_timestamp()));
 select * into rule from student_oxford_game_private.reward_rules where mode_key='guess_game';
 if c<>4 or not coalesce(rule.enabled,false) or not coalesce(rule.server_capable,false) then
   return jsonb_build_object('available',false,'reason','feature_disabled'); end if;
 select exists(select 1 from auth.users u join public.profiles p on p.id=u.id
   where u.id=uid and u.created_at<=statement_timestamp()-interval '24 hours'
   and trim(coalesce(p.full_name,''))<>'' and trim(coalesce(p.username,''))<>'' and trim(coalesce(p.avatar_url,''))<>'')
 into eligible;
 if not eligible then return jsonb_build_object('available',false,'reason','account_not_eligible'); end if;
 select * into r from student_oxford_game_private.rounds
 where user_id=uid and day_key=(statement_timestamp() at time zone 'Asia/Baghdad')::date;
 state:=case when r.id is null then 'new' when r.status='active' and r.expires_at<=statement_timestamp() then 'expired' else r.status end;
 return jsonb_build_object('available',state not in ('claimed','expired'),'reason',case when state in ('claimed','expired') then 'daily_limit' else null end,
   'round_status',state,'reward_threshold',coalesce(r.reward_threshold,rule.reward_threshold),
   'standard_reward',coalesce(r.standard_reward,rule.standard_reward),'perfect_reward',coalesce(r.perfect_reward,rule.perfect_reward),
   'fifty_fifty_cost',coalesce(r.fifty_fifty_cost,rule.fifty_fifty_cost),'translation_cost',coalesce(r.translation_cost,rule.translation_cost));
end $$;
revoke all on function public.student_oxford_game_paid_status_beta() from public,anon;
grant execute on function public.student_oxford_game_paid_status_beta() to authenticated;

-- Administration of optional, capped future rewards. Saving rules never changes feature flags.
-- Unsupported modes may store planned reward amounts but cannot enable until a reviewed
-- server-verifiable game implementation marks server_capable=true in a future migration.
create or replace function public.student_admin_game_reward_rules_beta()
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 if auth.uid() is null or not coalesce(public.current_user_is_admin(),false) then
   raise exception 'forbidden' using errcode='42501';
 end if;
 return coalesce((select jsonb_agg(to_jsonb(r) order by r.mode_key) from student_oxford_game_private.reward_rules r),'[]'::jsonb);
end $$;
create or replace function public.student_admin_save_game_reward_rule_beta(
 p_mode_key text,p_enabled boolean,p_reward_threshold int,p_standard_reward int,p_perfect_reward int,
 p_fifty_fifty_cost int,p_translation_cost int,p_expected_updated_at timestamptz
)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare old student_oxford_game_private.reward_rules%rowtype; saved student_oxford_game_private.reward_rules%rowtype;
begin
 if auth.uid() is null or not coalesce(public.current_user_is_admin(),false) then
   raise exception 'forbidden' using errcode='42501';
 end if;
 select * into old from student_oxford_game_private.reward_rules where mode_key=p_mode_key for update;
 if not found then raise exception 'invalid_game_mode'; end if;
 if p_expected_updated_at is null or old.updated_at<>p_expected_updated_at then raise exception 'game_rule_changed_refresh_required' using errcode='40001'; end if;
 if p_enabled is null or p_reward_threshold is null or p_reward_threshold not between 1 and 10
    or p_standard_reward is null or p_standard_reward not between 0 and 2
    or p_perfect_reward is null or p_perfect_reward not between p_standard_reward and 2
    or p_fifty_fifty_cost is null or p_fifty_fifty_cost not between 0 and 2
    or p_translation_cost is null or p_translation_cost not between 0 and 1 then
    raise exception 'invalid_game_reward_rule';
 end if;
 if not old.server_capable and (p_enabled or p_fifty_fifty_cost<>0 or p_translation_cost<>0) then
    raise exception 'game_server_verification_not_available';
 end if;
 update student_oxford_game_private.reward_rules set enabled=p_enabled,reward_threshold=p_reward_threshold,
    standard_reward=p_standard_reward,perfect_reward=p_perfect_reward,fifty_fifty_cost=p_fifty_fifty_cost,
    translation_cost=p_translation_cost,updated_at=clock_timestamp()
 where mode_key=p_mode_key returning * into saved;
 return to_jsonb(saved);
end $$;
revoke all on function public.student_admin_game_reward_rules_beta(),
 public.student_admin_save_game_reward_rule_beta(text,boolean,int,int,int,int,int,timestamptz) from public,anon;
grant execute on function public.student_admin_game_reward_rules_beta(),
 public.student_admin_save_game_reward_rule_beta(text,boolean,int,int,int,int,int,timestamptz) to authenticated;

revoke all on all functions in schema student_oxford_game_private from public,anon,authenticated;
revoke all on function public.student_oxford_game_start_beta(),public.student_oxford_game_answer_beta(uuid,uuid,int),
 public.student_oxford_game_hint_beta(uuid,uuid,text),public.student_oxford_game_finish_beta(uuid) from public,anon;
grant execute on function public.student_oxford_game_start_beta(),public.student_oxford_game_answer_beta(uuid,uuid,int),
 public.student_oxford_game_hint_beta(uuid,uuid,text),public.student_oxford_game_finish_beta(uuid) to authenticated;

-- Review retention and economy before activation. No cron, flags, wallet, or ledger balances
-- are changed by applying this schema. Free clients never need these endpoints.
commit;

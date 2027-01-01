-- Shared student vocabulary is separate from Oxford and all private translation caches.
-- Opt-in is OFF until the student explicitly enables it, and publication uses a server translation.
-- Lexical allowlist seed: SCOWL en_US distribution (see third-party/scowl/LICENSE.txt).
insert into public.student_preview_flags_v1(feature_key,name,description,state)
values('shared_student_vocabulary','مفردات الطلاب','قائمة مشتركة لكلمات القاموس الجديدة فقط، بمشاركة اختيارية متاحة لكل طالب.','active')
on conflict(feature_key) do nothing;
create schema if not exists student_shared_vocab_private;
revoke all on schema student_shared_vocab_private from public,anon,authenticated;
create table if not exists student_shared_vocab_private.lexicon(
 word text primary key check(word ~ '^[a-z]{2,40}$')
);
create table if not exists student_shared_vocab_private.user_budget(
 user_id uuid not null references auth.users(id) on delete cascade,
 day_utc date not null, used integer not null check(used between 1 and 20),
 primary key(user_id,day_utc)
);
create table if not exists student_shared_vocab_private.global_budget(
 day_utc date primary key, used integer not null check(used between 1 and 200)
);
create table if not exists student_shared_vocab_private.pending(
 word text primary key references student_shared_vocab_private.lexicon(word) on delete cascade,
 expires_at timestamptz not null
);
alter table student_shared_vocab_private.pending enable row level security;
alter table student_shared_vocab_private.lexicon enable row level security;
alter table student_shared_vocab_private.user_budget enable row level security;
alter table student_shared_vocab_private.global_budget enable row level security;
revoke all on all tables in schema student_shared_vocab_private from public,anon,authenticated;

create table if not exists public.student_shared_vocab_preferences_v1(
 user_id uuid primary key references auth.users(id) on delete cascade,
 enabled boolean not null default false
);
alter table public.student_shared_vocab_preferences_v1 enable row level security;
revoke all on public.student_shared_vocab_preferences_v1 from public,anon,authenticated;
grant select,insert,update on public.student_shared_vocab_preferences_v1 to authenticated;
drop policy if exists shared_vocab_preference_read on public.student_shared_vocab_preferences_v1;
create policy shared_vocab_preference_read on public.student_shared_vocab_preferences_v1 for select to authenticated using ((select auth.uid())=user_id);
drop policy if exists shared_vocab_preference_insert on public.student_shared_vocab_preferences_v1;
create policy shared_vocab_preference_insert on public.student_shared_vocab_preferences_v1 for insert to authenticated with check ((select auth.uid())=user_id);
drop policy if exists shared_vocab_preference_update on public.student_shared_vocab_preferences_v1;
create policy shared_vocab_preference_update on public.student_shared_vocab_preferences_v1 for update to authenticated using ((select auth.uid())=user_id) with check ((select auth.uid())=user_id);
create table if not exists public.student_shared_vocab_words_v1(
 word text primary key check(word ~ '^[a-z]{2,40}$'),
 meaning_ar text not null check(length(meaning_ar) between 2 and 120 AND meaning_ar ~ '[ء-ي]'),
 created_at timestamptz not null default now(),
 hidden boolean not null default false
);
-- Never attach contributor, original free text, context, personal word IDs, or account data.
create index if not exists student_shared_vocab_recent_v1 on public.student_shared_vocab_words_v1(created_at desc,word) where not hidden;
alter table public.student_shared_vocab_words_v1 enable row level security;
revoke all on public.student_shared_vocab_words_v1 from public,anon,authenticated;
grant select(word,meaning_ar,created_at) on public.student_shared_vocab_words_v1 to authenticated;
drop policy if exists shared_vocab_read on public.student_shared_vocab_words_v1;
create policy shared_vocab_read on public.student_shared_vocab_words_v1 for select to authenticated using (not hidden);

create or replace function student_shared_vocab_private.eligible(p_word text)
returns boolean language sql stable set search_path='' as $$
 select p_word ~ '^[a-z]{2,40}$'
 and exists(select 1 from student_shared_vocab_private.lexicon where word=p_word)
 and not exists(
  select 1 from public.english_vocabulary v cross join lateral regexp_split_to_table(lower(v.word),'[[:space:]]*/[[:space:]]*') part
  where btrim(part)=p_word
 )
$$;
create or replace function student_shared_vocab_private.consented(p_user uuid)
returns boolean language sql stable set search_path='' as $$
 select student_earned_verification_private.flag_enabled('shared_student_vocabulary')
 and exists(select 1 from auth.users u where u.id=p_user and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now()))
 and exists(select 1 from public.student_shared_vocab_preferences_v1 p where p.user_id=p_user and p.enabled)
$$;
revoke all on function student_shared_vocab_private.eligible(text),student_shared_vocab_private.consented(uuid) from public,anon,authenticated;
-- Only the Edge Function's service role may reserve/publish. Inputs never include an arbitrary translation from the app.
create or replace function public.student_shared_vocab_reserve_v1(p_user uuid,p_word text)
returns text language plpgsql security definer set search_path='' as $$
declare d date:=(clock_timestamp() at time zone 'UTC')::date; used integer;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'service_only' using errcode='42501';end if;
 if not student_shared_vocab_private.consented(p_user) then return 'disabled';end if;
 if not student_shared_vocab_private.eligible(p_word) then return 'not_eligible';end if;
 if exists(select 1 from public.student_shared_vocab_words_v1 where word=p_word) then return 'exists';end if;
 perform pg_advisory_xact_lock(hashtextextended('student_shared_vocab:'||d::text,0));
 if exists(select 1 from public.student_shared_vocab_words_v1 where word=p_word) then return 'exists';end if;
 delete from student_shared_vocab_private.pending where expires_at<=clock_timestamp();
 if exists(select 1 from student_shared_vocab_private.pending where word=p_word) then return 'pending';end if;
 if (select count(*) from public.student_shared_vocab_words_v1)>=60000 then return 'quota';end if;
 if coalesce((select q.used from student_shared_vocab_private.user_budget q where q.user_id=p_user and q.day_utc=d),0)>=20
 or coalesce((select q.used from student_shared_vocab_private.global_budget q where q.day_utc=d),0)>=200 then return 'quota';end if;
 -- Keep only daily counts, no contributor-to-word association or translation history.
 delete from student_shared_vocab_private.user_budget where day_utc<d-2;
 delete from student_shared_vocab_private.global_budget where day_utc<d-2;
 insert into student_shared_vocab_private.user_budget as q(user_id,day_utc,used) values(p_user,d,1)
 on conflict(user_id,day_utc) do update set used=q.used+1;
 insert into student_shared_vocab_private.global_budget as q(day_utc,used) values(d,1)
 on conflict(day_utc) do update set used=q.used+1;
 insert into student_shared_vocab_private.pending(word,expires_at) values(p_word,clock_timestamp()+interval '20 seconds');
 return 'reserved';
end $$;
create or replace function public.student_shared_vocab_publish_v1(p_user uuid,p_word text,p_meaning_ar text)
returns text language plpgsql security definer set search_path='' as $$
declare meaning text:=btrim(p_meaning_ar); saved text;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'service_only' using errcode='42501';end if;
 if not student_shared_vocab_private.consented(p_user) then return 'disabled';end if;
 if not student_shared_vocab_private.eligible(p_word) then return 'not_eligible';end if;
 if not exists(select 1 from student_shared_vocab_private.pending where word=p_word and expires_at>clock_timestamp()) then return 'expired';end if;
 -- Reject HTML, URLs, digits, Latin content, bidi controls, errors, and long provider output.
 if coalesce(length(meaning),0) not between 2 and 120 or meaning !~ '[ء-ي]' or meaning !~ '^[ء-يً-ٰٟ ،؛.()/-]+$' or array_length(regexp_split_to_array(meaning,' +'),1)>10 then return 'not_eligible';end if;
 insert into public.student_shared_vocab_words_v1(word,meaning_ar) values(p_word,meaning) on conflict do nothing returning word into saved;
 delete from student_shared_vocab_private.pending where word=p_word;
 return case when saved is null then 'exists' else 'added' end;
end $$;
revoke all on function public.student_shared_vocab_reserve_v1(uuid,text),public.student_shared_vocab_publish_v1(uuid,text,text) from public,anon,authenticated;
grant execute on function public.student_shared_vocab_reserve_v1(uuid,text),public.student_shared_vocab_publish_v1(uuid,text,text) to service_role;
notify pgrst,'reload schema';

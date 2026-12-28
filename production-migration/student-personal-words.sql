-- Personal translated words only. Do not insert into Oxford, cohort progress, global lists or XP.
-- Reuse the user's existing saved-items vocabulary and daily review queue.
insert into public.student_preview_flags_v1(feature_key,name,description,state)
values('personal_translation_words','حفظ الكلمات المترجمة الجديدة','حفظ الكلمات الإنجليزية غير الموجودة في مفردات أكسفورد تلقائياً في كلماتي ومراجعتها يومياً، مع إمكانية الإيقاف.','active')
on conflict(feature_key) do nothing;
create schema if not exists student_personal_words_private;
revoke all on schema student_personal_words_private from public,anon,authenticated;
create table if not exists student_personal_words_private.preferences(
 user_id uuid primary key references public.profiles(id) on delete cascade,
 enabled boolean not null default true
);
-- Keep only a digest of explicitly removed words, to avoid silently saving them again.
create table if not exists student_personal_words_private.removed(
 user_id uuid not null references public.profiles(id) on delete cascade,
 word_digest text not null check(word_digest ~ '^[0-9a-f]{32}$'),
 primary key(user_id,word_digest)
);
alter table student_personal_words_private.preferences enable row level security;
alter table student_personal_words_private.removed enable row level security;
revoke all on student_personal_words_private.preferences,student_personal_words_private.removed from public,anon,authenticated;

create or replace function student_personal_words_private.normalized(p_word text)
returns text language sql immutable set search_path='' as $function$
 select replace(replace(lower(btrim(coalesce(p_word,''))),'’',chr(39)),'‘',chr(39))
$function$;
create or replace function student_personal_words_private.enabled(u uuid)
returns boolean language sql stable set search_path='' as $function$
 select student_earned_verification_private.flag_enabled('personal_translation_words')
 and coalesce((select p.enabled from student_personal_words_private.preferences p where p.user_id=u),true)
$function$;
revoke all on function student_personal_words_private.normalized(text),student_personal_words_private.enabled(uuid) from public,anon,authenticated;

create or replace function public.student_personal_word_add_v1(p_word text,p_meaning_ar text)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare u uuid:=student_earned_verification_private.require_user(); k text:=student_personal_words_private.normalized(p_word);
 meaning text:=btrim(coalesce(p_meaning_ar,'')); saved public.student_saved_items%rowtype; review_due timestamptz; was_personal boolean;
begin
 if not student_personal_words_private.enabled(u) then return jsonb_build_object('status','disabled');end if;
 -- Accept a single plausible English token, never a sentence, URL, username, email, number, or arbitrary input blob.
 -- Arabic meaning must be compact plain text. This does not claim the word or meaning is an Oxford entry.
 if length(k) not between 2 and 40 or k !~ $rx$^[a-z]+([-'][a-z]+)*$$rx$
 or length(meaning) not between 1 and 180 or meaning !~ '[ء-ي]' or meaning ~ '[[:cntrl:]]'
 or meaning ~* 'http[s]?://|www[.]|[@<>]' or array_length(regexp_split_to_array(meaning,'[[:space:]]+'),1)>15 then
  raise exception 'personal_word_invalid';
 end if;
 -- Check the actual canonical dictionary, not a client-supplied claim/rank.
 if exists(select 1 from public.english_vocabulary v where student_personal_words_private.normalized(v.word)=k) then return jsonb_build_object('status','oxford','word_key',k);end if;
 perform pg_advisory_xact_lock(hashtextextended('student_personal_words:'||u::text,0));
 -- Re-check opt-out inside the same lock used by preference updates/deletes.
 if not student_personal_words_private.enabled(u) then return jsonb_build_object('status','disabled');end if;
 if exists(select 1 from student_personal_words_private.removed r where r.user_id=u and r.word_digest=md5(k)) then return jsonb_build_object('status','removed','word_key',k);end if;
 select * into saved from public.student_saved_items s where s.user_id=u and s.content_type='vocabulary' and s.content_id=k for update;
 was_personal:=found and coalesce(saved.metadata->>'personal_translation','false')='true';
 if not was_personal and (select count(*) from public.student_saved_items s where s.user_id=u and s.content_type='vocabulary' and s.metadata->>'personal_translation'='true')>=5000 then raise exception 'personal_word_limit';end if;
 -- ON CONFLICT only fills in personal metadata if not already acquired: repeat translations never rewrite a meaning or due date.
 insert into public.student_saved_items(user_id,content_type,content_id,title,subtitle,source,target,metadata)
 values(u,'vocabulary',k,k,meaning,'personal_translation','english/vocabulary',
  jsonb_build_object('personal_translation',true,'meaning_ar',meaning,'reminder',true))
 on conflict(user_id,content_type,content_id) do update
 set subtitle=case when student_saved_items.metadata->>'personal_translation'='true' then student_saved_items.subtitle else excluded.subtitle end,
  metadata=case when student_saved_items.metadata->>'personal_translation'='true' then student_saved_items.metadata else student_saved_items.metadata||excluded.metadata end,
  updated_at=case when student_saved_items.metadata->>'personal_translation'='true' then student_saved_items.updated_at else now() end
 returning * into saved;
 -- Preserve all existing review progress, including strength and expected review timestamp.
 insert into public.english_review_queue(user_id,word_key,next_review_at,interval_days,strength,updated_at)
 values(u,k,now()+interval '1 day',1,0,now()) on conflict(user_id,word_key) do nothing;
 select q.next_review_at into review_due from public.english_review_queue q where q.user_id=u and q.word_key=k;
 return jsonb_build_object('status',case when was_personal then 'exists' else 'added' end,'word_key',k,
  'meaning_ar',saved.metadata->>'meaning_ar','next_review_at',review_due);
end $function$;

create or replace function public.student_personal_words_v1(p_limit integer default 100,p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $function$
declare u uuid:=student_earned_verification_private.require_user(); rows jsonb;
begin
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc,x.word_key),'[]'::jsonb) into rows from (
  select s.content_id as word_key,s.title,s.metadata->>'meaning_ar' as meaning_ar,q.next_review_at,s.created_at
  from public.student_saved_items s left join public.english_review_queue q on q.user_id=s.user_id and q.word_key=s.content_id
  where s.user_id=u and s.content_type='vocabulary' and s.metadata->>'personal_translation'='true'
  order by s.created_at desc,s.content_id limit greatest(1,least(coalesce(p_limit,100),200)) offset greatest(0,least(coalesce(p_offset,0),5000))
 ) x;
 return jsonb_build_object('enabled',student_personal_words_private.enabled(u),'preference_enabled',coalesce((select p.enabled from student_personal_words_private.preferences p where p.user_id=u),true),'feature_enabled',student_earned_verification_private.flag_enabled('personal_translation_words'),'items',rows);
end $function$;

create or replace function public.student_personal_words_preference_v1(p_enabled boolean)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare u uuid:=student_earned_verification_private.require_user();
begin
 if p_enabled is null then raise exception 'personal_word_invalid';end if;
 perform pg_advisory_xact_lock(hashtextextended('student_personal_words:'||u::text,0));
 insert into student_personal_words_private.preferences(user_id,enabled) values(u,p_enabled)
 on conflict(user_id) do update set enabled=excluded.enabled;
 return jsonb_build_object('enabled',student_personal_words_private.enabled(u),'preference_enabled',p_enabled,'feature_enabled',student_earned_verification_private.flag_enabled('personal_translation_words'));
end $function$;

create or replace function public.student_personal_word_delete_v1(p_word text)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare u uuid:=student_earned_verification_private.require_user();k text:=student_personal_words_private.normalized(p_word);
begin
 if length(k) not between 2 and 40 or k !~ $rx$^[a-z]+([-'][a-z]+)*$$rx$ then raise exception 'personal_word_invalid';end if;
 perform pg_advisory_xact_lock(hashtextextended('student_personal_words:'||u::text,0));
 -- Do not delete an ordinary Oxford/manual saved item via this new API.
 delete from public.student_saved_items s where s.user_id=u and s.content_type='vocabulary' and s.content_id=k and s.metadata->>'personal_translation'='true';
 if found then
  -- Preserve any review explicitly linked to a canonical vocabulary row.
  delete from public.english_review_queue q where q.user_id=u and q.word_key=k and q.vocabulary_id is null
   and not exists(select 1 from public.english_vocabulary v where student_personal_words_private.normalized(v.word)=k);
 end if;
 -- Also suppress a pending offline addition, even if it has not synchronized yet.
 if not exists(select 1 from public.english_vocabulary v where student_personal_words_private.normalized(v.word)=k) then
  insert into student_personal_words_private.removed(user_id,word_digest) values(u,md5(k)) on conflict do nothing;
 end if;
 return jsonb_build_object('status','removed','word_key',k);
end $function$;

revoke all on function public.student_personal_word_add_v1(text,text),public.student_personal_words_v1(integer,integer),public.student_personal_words_preference_v1(boolean),public.student_personal_word_delete_v1(text) from public,anon;
grant execute on function public.student_personal_word_add_v1(text,text),public.student_personal_words_v1(integer,integer),public.student_personal_words_preference_v1(boolean),public.student_personal_word_delete_v1(text) to authenticated;
notify pgrst,'reload schema';

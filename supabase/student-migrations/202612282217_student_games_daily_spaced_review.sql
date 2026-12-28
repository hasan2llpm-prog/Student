create or replace function student_preview_games_private.fresh_game_bank_v2(p_mode text,p_target numeric,p_users uuid[])
returns jsonb language plpgsql security invoker set search_path='' as $$
declare h1 jsonb:='{}'; h2 jsonb:='{}'; bank jsonb:='[]'; q jsonb; patch jsonb; uid uuid; a record; d record; wrong text[]; normalized text[]; options text[]; letters text[]; meaning text; truth boolean; compatible boolean; v text; stamp bigint; i integer; review_words text[]; latest1 bigint; latest2 bigint; today date:=(clock_timestamp() at time zone 'Asia/Baghdad')::date;
begin
 if p_mode not in ('guess','duel','context','listen','odd','wheel','truefalse') or cardinality(p_users) not between 1 and 2 or exists(select 1 from unnest(p_users) x where x is null) then raise exception 'game_invalid';end if;
 -- A separate lock namespace, deterministic user ordering for simultaneous invites.
 for uid in select distinct x from unnest(p_users) x order by x loop
   perform pg_advisory_xact_lock(hashtextextended(uid::text||':'||p_mode,87432));
 end loop;
 select coalesce((select seen from student_preview_games_private.question_history_v2 where user_id=p_users[1] and mode=p_mode),'{}') into h1;
 select coalesce((select seen from student_preview_games_private.question_history_v2 where user_id=p_users[2] and mode=p_mode),'{}') into h2;
 -- Prefer six older words for spaced review and four fresh words. The previous
 -- same-day round is excluded from review; yesterday's round is eligible today.
 select coalesce(max(value::bigint),0) into latest1 from jsonb_each_text(h1);
 select coalesce(max(value::bigint),0) into latest2 from jsonb_each_text(h2);
 select coalesce(array_agg(w),'{}') into review_words from (
   select w from jsonb_object_keys(h1||h2) w
   where (coalesce((h1->>w)::bigint,0)<latest1 or not h1 ? w or (to_timestamp((h1->>w)::double precision/1000) at time zone 'Asia/Baghdad')::date<today)
     and (coalesce((h2->>w)::bigint,0)<latest2 or not h2 ? w or (to_timestamp((h2->>w)::double precision/1000) at time zone 'Asia/Baghdad')::date<today)
   order by greatest(coalesce((h1->>w)::bigint,0),coalesce((h2->>w)::bigint,0)),random() limit 6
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

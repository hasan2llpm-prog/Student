-- Rollback-only test. Synthetic lexical fixtures, no external requests, no genuine user word disclosure.
begin;
do $function$
declare a uuid;b uuid;candidate uuid; known text; w text:='testlexeme'||translate(replace(gen_random_uuid()::text,'-',''),'0123456789','abcdefghij'); k text;
 before_xp bigint; before_old_xp integer; before_progress jsonb; before_count bigint; j jsonb; due timestamptz; later timestamptz;
begin
 w:=left(w,35); k:=w||'s';
 -- Locate two eligible profiles using the same authorization predicate; no personal details returned.
 for candidate in select p.id from public.profiles p join auth.users u on p.id=u.id where u.deleted_at is null and (u.banned_until is null or u.banned_until<=now()) loop
  perform set_config('request.jwt.claim.sub',candidate::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',candidate,'role','authenticated')::text,true);
  if not coalesce(public.student_beta_chat_account_allowed(),false) then continue;end if;
  if a is null then a:=candidate;else b:=candidate;exit;end if;
 end loop;
 if a is null or b is null then raise exception 'two eligible profiles required';end if;
 select student_personal_words_private.normalized(v.word) into known from public.english_vocabulary v where v.word ~ '^[a-z]{2,20}$' limit 1;
 if known is null then raise exception 'Oxford dictionary unavailable';end if;
 if has_function_privilege('anon','public.student_personal_word_add_v1(text,text)','EXECUTE')
 or has_function_privilege('anon','public.student_personal_words_v1(integer,integer)','EXECUTE')
 or has_schema_privilege('authenticated','student_personal_words_private','USAGE') then raise exception 'unsafe grants';end if;
 update public.student_preview_flags_v1 set state='active' where feature_key='personal_translation_words';
 perform set_config('request.jwt.claim.sub',a::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated')::text,true);
 perform public.student_personal_words_preference_v1(true);
 before_xp:=student_earned_verification_private.xp_total(a);
 select coalesce((select xp from public.english_user_stats where user_id=a),0) into before_old_xp;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.section_key),'[]'::jsonb) into before_progress from public.student_learning_progress_v24 x where x.user_id=a;
 select count(*) into before_count from public.english_vocabulary;
 j:=public.student_personal_word_add_v1(known,'معنى تجريبي');
 if j->>'status' is distinct from 'oxford' then raise exception 'Oxford word saved as personal';end if;
 begin perform public.student_personal_word_add_v1('a full sentence','معنى');raise exception 'sentence accepted';exception when others then if sqlerrm<>'personal_word_invalid' then raise;end if;end;
 begin perform public.student_personal_word_add_v1('mail@example.invalid','معنى');raise exception 'email accepted';exception when others then if sqlerrm<>'personal_word_invalid' then raise;end if;end;
 begin perform public.student_personal_word_add_v1(w,'<span>معنى</span>');raise exception 'markup accepted';exception when others then if sqlerrm<>'personal_word_invalid' then raise;end if;end;
 j:=public.student_personal_word_add_v1(upper(w),'معنى تجريبي');
 if j->>'status' is distinct from 'added' or j->>'word_key' is distinct from w then raise exception 'personal add failed';end if;
 due:=(j->>'next_review_at')::timestamptz;
 if due is distinct from now()+interval '1 day' then raise exception 'first daily review schedule invalid';end if;
 j:=public.student_personal_word_add_v1(w,'معنى آخر');
 if j->>'status' is distinct from 'exists' or j->>'meaning_ar' is distinct from 'معنى تجريبي' or (j->>'next_review_at')::timestamptz is distinct from due then raise exception 'duplicate changed meaning or due';end if;
 -- Migrate a previously remembered non-Oxford word without losing its existing review state.
 perform public.student_english_remember_word(k);
 update public.english_review_queue set next_review_at=now()-interval '1 hour',strength=3,interval_days=4 where user_id=a and word_key=k;
 j:=public.student_personal_word_add_v1(k,'كلمة اختبار');
 if (j->>'next_review_at')::timestamptz is distinct from now()-interval '1 hour' or not exists(select 1 from public.english_review_queue where user_id=a and word_key=k and strength=3 and interval_days=4) then raise exception 'prior review progress overwritten';end if;
 later:=public.student_preview_review_done_v1(k,(j->>'next_review_at')::timestamptz);
 if later is distinct from statement_timestamp()+interval '1 day' then raise exception 'existing review did not reschedule';end if;
 j:=public.student_personal_words_v1(200,0);
 if not exists(select 1 from jsonb_array_elements(j->'items') i where i->>'word_key'=w and i->>'meaning_ar'='معنى تجريبي') then raise exception 'personal item not in list';end if;
 perform set_config('request.jwt.claim.sub',b::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',b,'role','authenticated')::text,true);
 j:=public.student_personal_words_v1(200,0);
 if exists(select 1 from jsonb_array_elements(j->'items') i where i->>'word_key'=w) then raise exception 'cross account leak';end if;
 perform public.student_personal_word_delete_v1(w);
 if not exists(select 1 from public.student_saved_items where user_id=a and content_id=w and metadata->>'personal_translation'='true') then raise exception 'cross account deletion';end if;
 perform set_config('request.jwt.claim.sub',a::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated')::text,true);
 perform public.student_personal_word_delete_v1(w);
 if exists(select 1 from public.student_saved_items where user_id=a and content_id=w) or exists(select 1 from public.english_review_queue where user_id=a and word_key=w) then raise exception 'word deletion incomplete';end if;
 j:=public.student_personal_word_add_v1(w,'معنى تجريبي');if j->>'status' is distinct from 'removed' then raise exception 'deleted word auto-resaved';end if;
 perform public.student_personal_words_preference_v1(false);
 j:=public.student_personal_word_add_v1(k,'معنى آخر');if j->>'status' is distinct from 'disabled' then raise exception 'opt-out ignored';end if;
 perform public.student_personal_words_preference_v1(true);
 update public.student_preview_flags_v1 set state='hidden' where feature_key='personal_translation_words';
 j:=public.student_personal_word_add_v1(k,'معنى آخر');if j->>'status' is distinct from 'disabled' then raise exception 'admin flag ignored';end if;
 j:=public.student_personal_words_v1(200,0);if not exists(select 1 from jsonb_array_elements(j->'items') i where i->>'word_key'=k) then raise exception 'disabled feature erased personal words';end if;
 if (select count(*) from public.english_vocabulary)<>before_count or student_earned_verification_private.xp_total(a)<>before_xp or coalesce((select xp from public.english_user_stats where user_id=a),0)<>before_old_xp or (select coalesce(jsonb_agg(to_jsonb(x) order by x.section_key),'[]'::jsonb) from public.student_learning_progress_v24 x where x.user_id=a) is distinct from before_progress then raise exception 'shared dictionary, XP, or cohort progress changed';end if;
 raise notice 'PASS private personal add, Oxford prevention, lexical validation, duplicate due preservation, existing review, ownership, delete suppression, flags/opt-out and no XP or global change';
end $function$;
rollback;

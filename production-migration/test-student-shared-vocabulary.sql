-- Run AFTER schema & a lexical seed, INSIDE an outer BEGIN/ROLLBACK, in Student Lab.
do $test$
declare a uuid;b uuid;d date:=current_date; n int;
begin
 select id into a from auth.users where deleted_at is null and (banned_until is null or banned_until<=now()) limit 1;
 select id into b from auth.users where id<>a and deleted_at is null and (banned_until is null or banned_until<=now()) limit 1;
 if a is null or b is null then raise exception 'two lab accounts required';end if;
 if has_function_privilege('authenticated','public.student_shared_vocab_publish_v1(uuid,text,text)','EXECUTE')
 or has_function_privilege('anon','public.student_shared_vocab_reserve_v1(uuid,text)','EXECUTE')
 or has_table_privilege('authenticated','public.student_shared_vocab_words_v1','INSERT') then raise exception 'unsafe write grant';end if;
 insert into student_shared_vocab_private.lexicon(word) values('anagram'),('anaesthetic'),('testoxford'),('testvariant') on conflict do nothing;
 insert into public.english_vocabulary(word,meaning_ar) values('testoxford / testvariant','اختبار');
 perform set_config('request.jwt.claims',jsonb_build_object('role','service_role')::text,true);
 if public.student_shared_vocab_reserve_v1(a,'anagram')<>'disabled' then raise exception 'default sharing not off';end if;
 insert into public.student_shared_vocab_preferences_v1(user_id,enabled) values(a,true);
 if public.student_shared_vocab_reserve_v1(a,'testoxford')<>'not_eligible' or public.student_shared_vocab_reserve_v1(a,'testvariant')<>'not_eligible' or public.student_shared_vocab_reserve_v1(a,'not a word')<>'not_eligible' or public.student_shared_vocab_reserve_v1(a,'madeupsecretxyz')<>'not_eligible' then raise exception 'invalid or canonical word accepted';end if;
 if public.student_shared_vocab_reserve_v1(a,'anagram')<>'reserved' then raise exception 'reservation failed';end if;
 if public.student_shared_vocab_reserve_v1(a,'anagram')<>'pending' then raise exception 'overlapping provider calls';end if;
 if public.student_shared_vocab_publish_v1(a,'anagram','hello@gmail.com')<>'not_eligible' then raise exception 'PII accepted';end if;
 if public.student_shared_vocab_publish_v1(a,'anagram','جناس')<>'added' then raise exception 'publish failed';end if;
 if public.student_shared_vocab_reserve_v1(a,'anagram')<>'exists' then raise exception 'duplicate word reserved';end if;
 if public.student_shared_vocab_publish_v1(a,'anaesthetic','مخدر')<>'expired' then raise exception 'publish without reserve';end if;
 if public.student_shared_vocab_reserve_v1(a,'anaesthetic')<>'reserved' then raise exception 'second reservation';end if;
 update public.student_shared_vocab_preferences_v1 set enabled=false where user_id=a;
 if public.student_shared_vocab_publish_v1(a,'anaesthetic','مخدر')<>'disabled' then raise exception 'opt-out ignored mid flight';end if;
 if (select count(*) from public.student_shared_vocab_words_v1)<>1 then raise exception 'published invalid entries';end if;
 -- Confirm consent is not needed to read, and RLS rejects writes/other preferences.
 perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',b)::text,true);
 perform set_config('request.jwt.claim.sub',b::text,true);
 execute 'set local role authenticated';
 select count(word) into n from public.student_shared_vocab_words_v1;
 if n<>1 then raise exception 'noncontributor cannot read';end if;
 select count(user_id) into n from public.student_shared_vocab_preferences_v1;
 if n<>0 then raise exception 'other consent leaked';end if;
 begin insert into public.student_shared_vocab_words_v1(word,meaning_ar) values('malicious','اختبار');raise exception 'public insert accepted';exception when insufficient_privilege then null;end;
 begin perform public.student_shared_vocab_publish_v1(b,'anagram','اختبار');raise exception 'public publish accepted';exception when insufficient_privilege then null;end;
 begin insert into public.student_shared_vocab_preferences_v1(user_id,enabled) values(a,true);raise exception 'another user consent accepted';exception when insufficient_privilege then null;end;
 execute 'reset role';
end $test$;
select 'PASS consent defaults/opt-out, lexicon/Oxford variant, PII rejection, duplicate/race, no client publish and RLS cross-user read' as result;

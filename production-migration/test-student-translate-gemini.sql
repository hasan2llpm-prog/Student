-- Rollback only: validates private caps/feature gates. No real Gemini requests or key.
begin;
do $$
declare u uuid; d date:=(clock_timestamp() at time zone 'UTC')::date; j jsonb;
begin
 select id into u from auth.users where deleted_at is null and (banned_until is null or banned_until<=now()) limit 1;
 if u is null then raise exception 'active account required for rollback test';end if;
 if has_function_privilege('anon','public.student_translation_gemini_reserve_v1(uuid,integer)','EXECUTE') or has_function_privilege('authenticated','public.student_translation_gemini_reserve_v1(uuid,integer)','EXECUTE') or not has_function_privilege('service_role','public.student_translation_gemini_reserve_v1(uuid,integer)','EXECUTE') or has_schema_privilege('authenticated','student_gemini_private','USAGE') then raise exception 'unsafe grants';end if;
 perform set_config('request.jwt.claim.role','authenticated',true);
 perform set_config('request.jwt.claims','{"role":"authenticated"}',true);
 begin perform public.student_translation_gemini_reserve_v1(u,1);raise exception 'role bypass';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.role','service_role',true);
 perform set_config('request.jwt.claims','{"role":"service_role"}',true);
 update public.student_preview_flags_v1 set state='active' where feature_key='translation';
 update public.student_preview_flags_v1 set state='coming_soon' where feature_key='translation_gemini';
 j:=public.student_translation_gemini_reserve_v1(u,1);if j->>'reason' is distinct from 'disabled' then raise exception 'disabled gate ignored';end if;
 update public.student_preview_flags_v1 set state='scheduled',launch_at=now()-interval '1 minute' where feature_key='translation_gemini';
 update student_gemini_private.quota_config set enabled=true,daily_requests=2,daily_chars=3 where singleton;
 insert into student_gemini_private.daily_budget(day_utc,reserved_requests,reserved_chars) values(d,0,0) on conflict(day_utc) do update set reserved_requests=0,reserved_chars=0;
 j:=public.student_translation_gemini_reserve_v1(u,2001);if j->>'reason' is distinct from 'invalid_size' then raise exception 'invalid size accepted';end if;
 j:=public.student_translation_gemini_reserve_v1(u,2);if j->>'allowed' is distinct from 'true' then raise exception 'first reservation failed';end if;
 j:=public.student_translation_gemini_reserve_v1(u,2);if j->>'reason' is distinct from 'quota' then raise exception 'character cap ignored';end if;
 j:=public.student_translation_gemini_reserve_v1(u,1);if j->>'allowed' is distinct from 'true' then raise exception 'last permitted reservation failed';end if;
 j:=public.student_translation_gemini_reserve_v1(u,1);if j->>'reason' is distinct from 'quota' then raise exception 'request cap ignored';end if;
 if not exists(select 1 from student_gemini_private.daily_budget where day_utc=d and reserved_requests=2 and reserved_chars=3) then raise exception 'quota counters incorrect';end if;
 update public.student_preview_flags_v1 set state='hidden' where feature_key='translation';
 j:=public.student_translation_gemini_reserve_v1(u,1);if j->>'reason' is distinct from 'disabled' then raise exception 'parent flag ignored';end if;
 raise notice 'PASS private Gemini quota, service role only, both flags, scheduled activation, request and character cap';
end $$;
rollback;

select 'Gemini free tier disabled by default, service-only quota, limits and flags passed; rollback' as result;

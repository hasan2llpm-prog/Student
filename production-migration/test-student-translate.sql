-- Rollback only. Fictional address, no external requests; nothing persists.
begin;
do $$
declare u uuid; d date:=(clock_timestamp() at time zone 'UTC')::date; r jsonb;
begin
 select id into u from auth.users where deleted_at is null and (banned_until is null or banned_until<=now()) limit 1;
 if u is null then raise exception 'active auth account required for rollback test';end if;
 if has_function_privilege('anon','public.student_translation_reserve_v1(uuid,integer)','EXECUTE')
 or has_function_privilege('authenticated','public.student_translation_reserve_v1(uuid,integer)','EXECUTE')
 or not has_function_privilege('service_role','public.student_translation_reserve_v1(uuid,integer)','EXECUTE')
 or has_schema_privilege('authenticated','student_translation_private','USAGE')
 or has_table_privilege('authenticated','student_translation_private.config','SELECT') then raise exception 'unsafe grants';end if;
 perform set_config('request.jwt.claim.role','authenticated',true);
 perform set_config('request.jwt.claims','{"role":"authenticated"}',true);
 begin perform public.student_translation_reserve_v1(u,1);raise exception 'role bypass';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.role','service_role',true);
 perform set_config('request.jwt.claims','{"role":"service_role"}',true);
 update public.student_preview_flags_v1 set state='active' where feature_key in ('translation','translation_mymemory');
 update student_translation_private.config set enabled=true,contact_email=null,daily_limit=50000 where singleton;
 r:=public.student_translation_reserve_v1(u,1);
 if r->>'reason' is distinct from 'unavailable' or r?'de' then raise exception 'missing config exposed';end if;
 update student_translation_private.config set contact_email='fixture@example.invalid' where singleton;
 insert into student_translation_private.daily_budget(day_utc,reserved_units) values(d,0) on conflict(day_utc) do update set reserved_units=excluded.reserved_units;
 update public.student_preview_flags_v1 set state='hidden' where feature_key='translation_mymemory';
 r:=public.student_translation_reserve_v1(u,1);
 if r->>'reason' is distinct from 'disabled' then raise exception 'online feature ignored';end if;
 update public.student_preview_flags_v1 set state='active' where feature_key='translation_mymemory';
 update public.student_preview_flags_v1 set state='hidden' where feature_key='translation';
 r:=public.student_translation_reserve_v1(u,1);
 if r->>'reason' is distinct from 'disabled' then raise exception 'translation parent flag ignored';end if;
 update public.student_preview_flags_v1 set state='active' where feature_key='translation';
 update public.student_preview_flags_v1 set state='scheduled',launch_at=now()-interval '1 minute' where feature_key='translation_mymemory';
 r:=public.student_translation_reserve_v1(u,500);
 if r->>'allowed' is distinct from 'true' or (select reserved_units from student_translation_private.daily_budget where day_utc=d)<>500 then raise exception 'quota reserve failed';end if;
 r:=public.student_translation_reserve_v1(u,501);if r->>'reason' is distinct from 'invalid_size' then raise exception 'invalid size accepted';end if;
 update student_translation_private.daily_budget set reserved_units=49999 where day_utc=d;
 r:=public.student_translation_reserve_v1(u,2);if r->>'reason' is distinct from 'quota' or r?'de' then raise exception 'quota overflow';end if;
 r:=public.student_translation_reserve_v1(u,1);if r->>'allowed' is distinct from 'true' then raise exception 'last character rejected';end if;
 r:=public.student_translation_reserve_v1(u,1);if r->>'reason' is distinct from 'quota' or (select reserved_units from student_translation_private.daily_budget where day_utc=d)<>50000 then raise exception 'daily quota not enforced';end if;
 raise notice 'PASS: private configuration, service-only reservation, both feature flags, elapsed schedule, size and hard shared daily quota';
end $$;
rollback;

select 'MyMemory service-only reservation, 500-character bounds, feature flags and daily quota passed; rollback' as result;

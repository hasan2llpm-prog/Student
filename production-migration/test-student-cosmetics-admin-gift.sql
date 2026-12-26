-- Rollback-only gift, permission and idempotency smoke test; no notifications or actual gifts persist.
begin;
set local lock_timeout='4s';
create temp table gift_test_actors(owner_id uuid,member_id uuid,xp bigint);
do $$
declare a record; owner_id uuid; member_id uuid;
begin
 for a in select p.id from public.profiles p join auth.users u on u.id=p.id where u.banned_until is null or u.banned_until<=now() loop
  perform set_config('request.jwt.claims',jsonb_build_object('sub',a.id,'role','authenticated','session_id',gen_random_uuid())::text,true);
  if public.student_beta_chat_account_allowed() then
   if student_preview_admin_private.role()='owner' then owner_id:=coalesce(owner_id,a.id);
   elsif student_preview_admin_private.role() is null then member_id:=coalesce(member_id,a.id);end if;
  end if;
 end loop;
 if owner_id is null or member_id is null then raise exception 'No test actors';end if;
 insert into gift_test_actors values(owner_id,member_id,student_earned_verification_private.xp_total(member_id));
 if has_function_privilege('anon','public.student_cosmetics_admin_gift_v1(uuid,uuid)','EXECUTE') then raise exception 'Anonymous gift exposed';end if;
 if has_function_privilege('anon','public.student_cosmetics_admin_people_v1(text)','EXECUTE') then raise exception 'Anonymous account picker exposed';end if;
end $$;
grant select on gift_test_actors to authenticated;
set local role authenticated;
do $$
declare a record; item uuid; result jsonb; denied boolean:=false;
begin
 select * into a from gift_test_actors;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',a.owner_id,'role','authenticated','session_id',gen_random_uuid())::text,true);
 result:=public.student_cosmetics_admin_people_v1(a.member_id::text);
 if not exists(select 1 from jsonb_array_elements(result) x where x->>'id'=a.member_id::text) then raise exception 'Owner recipient lookup failed';end if;
 result:=public.student_cosmetics_admin_save_v1(jsonb_build_object('title','TEST gift rollback only','kind','gradient','color1','#A1A1A1','color2','#B2B2B2','min_xp',100000000,'active',true));
 item:=(result->>'id')::uuid;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',a.member_id,'role','authenticated','session_id',gen_random_uuid())::text,true);
 begin perform public.student_cosmetics_admin_gift_v1(a.member_id,item);
 exception when insufficient_privilege then denied:=true;end;
 if not denied then raise exception 'Non-owner may gift';end if;
 denied:=false;
 begin perform public.student_cosmetics_admin_people_v1('');
 exception when insufficient_privilege then denied:=true;end;
 if not denied then raise exception 'Non-owner may use gift picker';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',a.owner_id,'role','authenticated','session_id',gen_random_uuid())::text,true);
 result:=public.student_cosmetics_admin_gift_v1(a.member_id,item);
 if result->>'granted' is distinct from 'true' then raise exception 'Gift failed';end if;
 result:=public.student_cosmetics_admin_gift_v1(a.member_id,item);
 if result->>'already_owned' is distinct from 'true' then raise exception 'Repeat gift not idempotent';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',a.member_id,'role','authenticated','session_id',gen_random_uuid())::text,true);
 result:=public.student_cosmetics_catalog_v1();
 if not exists(select 1 from jsonb_array_elements(result->'items') x where x->>'id'=item::text and (x->>'owned')::boolean and not (x->>'equipped')::boolean) then raise exception 'Gift not owned or incorrectly auto-equipped';end if;
 if (result->>'xp')::bigint is distinct from a.xp then raise exception 'Gift charged XP';end if;
 perform public.student_cosmetics_equip_v1(item,'name');
 if (public.student_cosmetic_name_v1(a.member_id)->'name'->>'color2') is distinct from '#B2B2B2' then raise exception 'Recipient cannot equip free gift';end if;
end $$;
reset role;
rollback;
select 'owner-only cosmetic gift, idempotent grant, no XP debit, voluntary equip passed' as result;

-- Rollback-only verification. Never disclose IDs or persist test equipment/award/audit rows.
begin;
set local lock_timeout='4s';
create temp table cosmetics_test_actors(owner_id uuid,member_id uuid);
do $$
declare a record; owner_id uuid; member_id uuid;
begin
 for a in select p.id from public.profiles p join auth.users u on u.id=p.id where u.banned_until is null or u.banned_until<=now() loop
   perform set_config('request.jwt.claims',jsonb_build_object('sub',a.id,'role','authenticated','session_id',gen_random_uuid())::text,true);
   if public.student_beta_chat_account_allowed() then
     if student_preview_admin_private.role()='owner' then owner_id:=coalesce(owner_id,a.id);
     elsif student_preview_admin_private.role() is null then member_id:=coalesce(member_id,a.id); end if;
   end if;
 end loop;
 if owner_id is null or member_id is null then raise exception 'No active test actors';end if;
 insert into cosmetics_test_actors values(owner_id,member_id);
 if has_table_privilege('authenticated','student_earned_verification_private.cosmetic_unlocks','INSERT') then raise exception 'Unlock ledger exposed';end if;
 if has_function_privilege('anon','public.student_cosmetics_catalog_v1()','EXECUTE') then raise exception 'Anonymous catalog exposed';end if;
end $$;
grant select on cosmetics_test_actors to authenticated;
set local role authenticated;
do $$
declare a record; item uuid; free_item uuid; v jsonb; denied boolean:=false;
begin
 select * into a from cosmetics_test_actors;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',a.owner_id,'role','authenticated','session_id',gen_random_uuid())::text,true);
 v:=public.student_cosmetics_admin_save_v1(jsonb_build_object('title','TEST rollback only','kind','gradient','color1','#A1A1A1','color2','#B2B2B2','min_xp',100000000,'active',true));
 item:=(v->>'id')::uuid;
 v:=public.student_cosmetics_admin_save_v1(jsonb_build_object('title','TEST free rollback only','kind','sticker','color1','#A1A1A1','sticker','VIP','min_xp',0,'active',true));
 free_item:=(v->>'id')::uuid;
 if not coalesce((public.student_cosmetics_equip_v1(item,'name')->>'ok')::boolean,false) then raise exception 'Owner exemption failed';end if;
 v:=public.student_cosmetic_name_v1(a.owner_id);
 if (v->'name'->>'color2') is distinct from '#B2B2B2' then raise exception 'Gradient equip failed';end if;
 perform public.student_cosmetics_equip_v1(null,'name');
 perform set_config('request.jwt.claims',jsonb_build_object('sub',a.member_id,'role','authenticated','session_id',gen_random_uuid())::text,true);
 begin
   perform public.student_cosmetics_equip_v1(item,'name');
 exception when others then
   if sqlerrm='insufficient_xp' then denied:=true;else raise;end if;
 end;
 if not denied then raise exception 'Unverified XP accepted';end if;
 denied:=false;
 begin
   perform public.student_cosmetics_admin_v1();
 exception when insufficient_privilege then denied:=true;
 end;
 if not denied then raise exception 'Owner-only admin exposed';end if;
 perform public.student_cosmetics_equip_v1(free_item,'sticker');
 v:=public.student_cosmetic_names_v1(array[a.member_id]);
 if (v->(a.member_id::text)->'sticker'->>'sticker') is distinct from 'VIP' then raise exception 'Batch equipment projection failed';end if;
 perform public.student_cosmetics_equip_v1(null,'sticker');
end $$;
reset role;
rollback;
select 'XP cosmetics: valid equips, owner exemption and permissions passed' as result;

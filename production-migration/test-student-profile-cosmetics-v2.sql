-- Run only after migration. All label, price, gift, equipment, visibility, revision and audit rows roll back.
begin;
set local lock_timeout='3s';
create temp table test_cosmetics_v2 as select
 (select p.id from public.profiles p join public.admin_users a on a.user_id=p.id join auth.users u on u.id=p.id where lower(p.role)='admin' and lower(a.role)='admin' and (u.banned_until is null or u.banned_until<=now()) limit 1) owner_id,
 (select p.id from public.profiles p join auth.users u on u.id=p.id where lower(coalesce(p.role,''))<>'admin' and (u.banned_until is null or u.banned_until<=now()) and not exists(select 1 from public.admin_users a where a.user_id=p.id) order by p.is_verified desc nulls last,p.id limit 1) peer_id;
grant select on test_cosmetics_v2 to authenticated;
set local role authenticated;
do $$
declare t record;c jsonb; item_id uuid; xp_before bigint; gift jsonb; saved jsonb; proj jsonb; factual boolean; denied boolean:=false; initial_visibility boolean;
begin
 select * into strict t from pg_temp.test_cosmetics_v2;
 if t.owner_id is null or t.peer_id is null then raise exception 'fixture accounts unavailable';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',t.owner_id,'role','authenticated')::text,true);
 saved:=public.student_cosmetics_admin_save_v1(jsonb_build_object('kind','frame','title','XP rollback test frame','color1','#2DD4BF','color2','#38BDF8','sticker',null,'min_xp',0,'price_iqd',12345,'active',true));
 item_id:=(saved->>'id')::uuid;
 if (saved->>'price_iqd')::int<>12345 then raise exception 'IQD price not persisted';end if;
 -- Old admin editor omitted price; it must not accidentally turn a paid item free.
 saved:=public.student_cosmetics_admin_save_v1(jsonb_build_object('id',item_id,'kind','frame','title','XP rollback test frame edited','color1','#2DD4BF','color2','#38BDF8','sticker',null,'min_xp',0,'active',true));
 if (saved->>'price_iqd')::int<>12345 then raise exception 'old client removed paid price';end if;
 if not (public.student_cosmetics_equip_v1(item_id,'frame')->>'equipped')::boolean then raise exception 'owner gratis equip failed';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',t.peer_id,'role','authenticated')::text,true);
 c:=public.student_cosmetics_catalog_v1();xp_before:=(c->>'xp')::bigint;
 if (c->>'payment_enabled')::boolean then raise exception 'payment unexpectedly enabled';end if;
 begin perform public.student_cosmetics_equip_v1(item_id,'frame');exception when others then
   if sqlerrm='cosmetic_payment_disabled' then denied:=true;else raise;end if;
 end;
 if not denied then raise exception 'paid item unlocked by XP';end if;
 denied:=false;
 begin perform public.student_cosmetics_admin_gift_v1(t.peer_id,item_id);exception when insufficient_privilege then denied:=true;end;
 if not denied then raise exception 'regular user granted cosmetics';end if;
 perform public.student_cosmetic_visibility_v1('frame',false);
 select p.is_verified into factual from public.profiles p where p.id=t.peer_id;
 perform public.student_cosmetic_visibility_v1('verification',false);
 proj:=public.student_cosmetic_name_v1(t.peer_id);
 if (proj->>'verification_visible')::boolean or (proj->'verification'->>'is_verified')::boolean is distinct from factual then raise exception 'verification hide changed factual state';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',t.owner_id,'role','authenticated')::text,true);
 gift:=public.student_cosmetics_admin_gift_v1(t.peer_id,item_id);
 if not (gift->>'granted')::boolean or not (gift->>'equipped')::boolean or not (gift->>'visible')::boolean then raise exception 'new gift did not immediately equip/reveal';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',t.peer_id,'role','authenticated')::text,true);
 c:=public.student_cosmetics_catalog_v1();proj:=public.student_cosmetic_name_v1(t.peer_id);
 if not (proj?'frame') or not exists(select 1 from jsonb_array_elements(c->'items') el where el->>'id'=item_id::text and (el->>'owned')::boolean and (el->>'equipped')::boolean) then raise exception 'gift missing from projection/catalog';end if;
 if not exists(select 1 from public.student_cosmetic_revision_v1 r where r.user_id=t.peer_id) or exists(select 1 from public.student_cosmetic_revision_v1 r where r.user_id=t.owner_id) then raise exception 'own revision RLS wrong';end if;
 perform public.student_cosmetic_visibility_v1('frame',false);
 c:=public.student_cosmetics_catalog_v1();proj:=public.student_cosmetic_name_v1(t.peer_id);
 if proj?'frame' or not (c->'hidden'->>'frame')::boolean or not exists(select 1 from jsonb_array_elements(c->'items') el where el->>'id'=item_id::text and (el->>'owned')::boolean and (el->>'equipped')::boolean) then raise exception 'hide lost equipment or exposed frame';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',t.owner_id,'role','authenticated')::text,true);
 gift:=public.student_cosmetics_admin_gift_v1(t.peer_id,item_id);
 if not (gift->>'already_owned')::boolean or (gift->>'granted')::boolean or (gift->>'visible')::boolean then raise exception 'duplicate gift overwrote hide choice';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',t.peer_id,'role','authenticated')::text,true);
 perform public.student_cosmetic_visibility_v1('frame',true);
 if not (public.student_cosmetic_name_v1(t.peer_id)?'frame') then raise exception 'show failed';end if;
 perform public.student_cosmetics_equip_v1(null,'frame');
 c:=public.student_cosmetics_catalog_v1();
 if not exists(select 1 from jsonb_array_elements(c->'items') el where el->>'id'=item_id::text and (el->>'owned')::boolean and not (el->>'equipped')::boolean) then raise exception 'remove destroyed ownership';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',t.owner_id,'role','authenticated')::text,true);
 gift:=public.student_cosmetics_admin_gift_v1(t.peer_id,item_id);
 if (gift->>'equipped')::boolean then raise exception 'duplicate gift overrode removal';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',t.peer_id,'role','authenticated')::text,true);
 perform public.student_cosmetics_equip_v1(item_id,'frame');
 c:=public.student_cosmetics_catalog_v1();
 if (c->>'xp')::bigint<>xp_before then raise exception 'gift/equip charged XP';end if;
 perform public.student_cosmetic_visibility_v1('verification',true);
 if not (public.student_cosmetic_name_v1(t.peer_id)->>'verification_visible')::boolean then raise exception 'show verification failed';end if;
 select p.is_verified into initial_visibility from public.profiles p where p.id=t.peer_id;
 if initial_visibility is distinct from factual then raise exception 'verification factual state modified';end if;
end $$;
reset role;
rollback;
select 'paid blocked, old price retained, owner gratis, gift immediate, hide/show/remove/re-equip, duplicate gift idempotent, own revision RLS, no badge mutation or XP charge passed; rolled back' result,
not has_function_privilege('anon','public.student_cosmetic_visibility_v1(text,boolean)','execute') and not has_table_privilege('authenticated','public.student_cosmetic_revision_v1','insert') and not has_schema_privilege('authenticated','student_earned_verification_private','usage') as protected;

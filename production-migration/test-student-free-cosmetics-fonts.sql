-- Rollback-only. Run after migration; no changes to genuine user accounts are retained.
begin;
do $$
declare u uuid; owner_id uuid;candidate uuid; item uuid; item2 uuid; raw jsonb; before_xp bigint; after_xp bigint; awarded int; chosen_style text; daykey text:=(now() at time zone 'Asia/Baghdad')::date::text;
begin
 -- Find eligible accounts using server-side predicates, do not print personal data.
 for candidate in select p.id from public.profiles p join auth.users a on a.id=p.id where a.banned_until is null or a.banned_until<=now() loop
  perform set_config('request.jwt.claim.sub',candidate::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',candidate,'role','authenticated')::text,true);
  if not coalesce(public.student_beta_chat_account_allowed(),false) then continue; end if;
  if student_preview_admin_private.role()='owner' then owner_id:=candidate;
  elsif student_preview_admin_private.role() is null then u:=candidate;end if;
  exit when owner_id is not null and u is not null;
 end loop;
 if owner_id is null or u is null then raise exception 'test needs owner and regular profile';end if;
 -- Deterministic rollback fixtures; no real items are changed.
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
 perform public.student_cosmetic_use_xp_set_v1(5);
 raw:=public.student_cosmetics_admin_save_v1('{"title":"rollback test cosmetic","kind":"frame","color1":"#123456","min_xp":0,"active":true,"price_iqd":null}'::jsonb);
 item:=(raw->>'id')::uuid;
 raw:=public.student_cosmetics_admin_save_v1('{"title":"rollback test gift","kind":"sticker","color1":"#123456","sticker":"VIP","min_xp":0,"active":true,"price_iqd":null}'::jsonb);
 item2:=(raw->>'id')::uuid;
 perform public.student_cosmetic_font_price_v1('decorative',5000);
 -- Clear only temporary test state, rolled back.
 delete from student_earned_verification_private.font_unlocks where user_id=u and style='decorative';
 delete from student_earned_verification_private.xp_credits where user_id=u and source='cosmetic_use' and source_key=daykey;
 before_xp:=student_earned_verification_private.xp_total(u);
 perform public.student_cosmetics_admin_gift_v1(u,item2);
 if student_earned_verification_private.xp_total(u)<>before_xp then raise exception 'gift credited XP';end if;
 perform set_config('request.jwt.claim.sub',u::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
 begin perform public.student_cosmetic_font_price_v1('decorative',null);raise exception 'nonowner price change';exception when insufficient_privilege then null;end;
 begin perform public.student_cosmetic_use_xp_set_v1(100);raise exception 'nonowner xp edit';exception when insufficient_privilege then null;end;
 begin perform public.student_name_font_set_v1('decorative');raise exception 'unowned paid font selectable';exception when others then if sqlerrm<>'cosmetic_payment_disabled' then raise;end if;end;
 raw:=public.student_cosmetics_equip_v1(item,'frame');
 if (raw->>'xp_awarded')::int is distinct from 5 then raise exception 'first equip not rewarded';end if;
 raw:=public.student_cosmetics_equip_v1(item,'frame');
 if (raw->>'xp_awarded')::int is distinct from 0 then raise exception 'repeat equip rewarded';end if;
 raw:=public.student_cosmetic_use_v1();
 if (raw->>'xp_awarded')::int is distinct from 0 then raise exception 'self-use duplication';end if;
 -- Free font then paid ownership: same user continues to own and use it.
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
 perform public.student_cosmetic_font_price_v1('decorative',null);
 perform set_config('request.jwt.claim.sub',u::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
 chosen_style:=public.student_name_font_set_v1('decorative');
 if chosen_style is distinct from 'decorative' then raise exception 'legacy text return broken';end if;
 after_xp:=student_earned_verification_private.xp_total(u);
 if after_xp<>before_xp+5 then raise exception 'XP total does not equal one award';end if;
 update student_earned_verification_private.font_unlocks set acquired_at=now()-interval '31 days' where user_id=u and style='decorative';
 update student_earned_verification_private.cosmetic_unlocks set earned_at=now()-interval '31 days' where user_id=u and item_id=item;
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
 perform public.student_cosmetic_font_price_v1('decorative',5000);
 begin perform public.student_cosmetic_font_price_v1('normal',5000);raise exception 'normal font can be paid';exception when others then if sqlerrm<>'invalid_font_price' then raise;end if;end;
 update student_earned_verification_private.cosmetics set price_iqd=5000,min_xp=99999999 where id=item;
 perform set_config('request.jwt.claim.sub',u::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
 perform public.student_name_font_set_v1('normal');
 perform public.student_name_font_set_v1('decorative');
 perform public.student_cosmetics_equip_v1(null,'frame');
 perform public.student_cosmetics_equip_v1(item,'frame');
 raw:=public.student_cosmetics_catalog_v1();
 if raw->>'payment_enabled' is distinct from 'false' or raw->>'use_xp_earned_today' is distinct from 'true' then raise exception 'catalog state wrong';end if;
 if not exists(select 1 from jsonb_array_elements(raw->'items') i where i->>'id'=item::text and i->>'permanent'='true' and i->>'owned'='true' and i->>'equipped'='true') then raise exception 'permanent cosmetic ownership lost';end if;
 if not exists(select 1 from jsonb_array_elements(raw->'fonts') i where i->>'style'='decorative' and i->>'permanent'='true' and i->>'owned'='true' and i->>'equipped'='true') then raise exception 'permanent font ownership lost';end if;
 if has_function_privilege('anon','public.student_cosmetic_use_v1()','EXECUTE') or has_function_privilege('anon','public.student_cosmetic_font_price_v1(text,integer)','EXECUTE') or has_function_privilege('authenticated','student_earned_verification_private.award_cosmetic_use(uuid)','EXECUTE') then raise exception 'unsafe grants';end if;
 raise notice 'PASS: no gift XP, one daily award, free/paid ownership persistence, permanent after 30 days, owner-only pricing, private ledger';
end $$;
rollback;

select '5 XP once per Baghdad day; permanent ownership; price controls; payment disabled; rollback passed' as result;

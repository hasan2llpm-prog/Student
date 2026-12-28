-- Extend only the existing cosmetic-font allowlists, without resetting currency,
-- profile identities, owned fonts, selected fonts, or prices. Constraint swaps
-- and existing RPC replacements happen in one transaction; no data is deleted.
begin;
alter table student_earned_verification_private.font_prices drop constraint font_prices_style_check, add constraint font_prices_style_check check(style in ('normal','bold','heavy','book','decorative','elongated','sparkles','heart','leaves','quotes','classic_bold','classic_italic','dots'));
alter table student_earned_verification_private.name_fonts drop constraint name_fonts_font_check, add constraint name_fonts_font_check check(font in ('normal','bold','heavy','book','decorative','elongated','sparkles','heart','leaves','quotes','classic_bold','classic_italic','dots'));
insert into student_earned_verification_private.font_prices(style) values ('elongated'),('sparkles'),('heart'),('leaves'),('quotes'),('classic_bold'),('classic_italic'),('dots') on conflict do nothing;
CREATE OR REPLACE FUNCTION public.student_cosmetic_font_price_v1(p_style text, p_price_iqd integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare prev integer;
begin
 perform student_earned_verification_private.require_owner();
 if p_style is null or p_style not in ('normal','bold','heavy','book','decorative','elongated','sparkles','heart','leaves','quotes','classic_bold','classic_italic','dots')
 or (p_price_iqd is not null and p_price_iqd not between 1 and 1000000000)
 or (p_style='normal' and p_price_iqd is not null) then raise exception 'invalid_font_price';end if;
 select price_iqd into prev from student_earned_verification_private.font_prices where style=p_style for update;
 update student_earned_verification_private.font_prices set price_iqd=p_price_iqd where style=p_style;
 perform student_preview_admin_private.audit('cosmetic_font_price_edit','cosmetic',p_style,jsonb_build_object('old_price_iqd',prev,'price_iqd',p_price_iqd));
 return jsonb_build_object('style',p_style,'price_iqd',p_price_iqd);
end $function$;

CREATE OR REPLACE FUNCTION public.student_cosmetics_catalog_v1()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare u uuid:=student_earned_verification_private.require_user();
 owner boolean:=student_preview_admin_private.role()='owner';
 xp bigint:=student_earned_verification_private.xp_total(u);
 enabled boolean:=student_earned_verification_private.flag_enabled('xp_cosmetics');
begin
 return jsonb_build_object('enabled',enabled,'owner',coalesce(owner,false),'xp',xp,'payment_enabled',false,
  'daily_use_xp',(select daily_xp from student_earned_verification_private.cosmetic_use_settings where singleton),
  'use_xp_earned_today',exists(select 1 from student_earned_verification_private.xp_credits a where a.user_id=u and a.source='cosmetic_use' and a.source_key=(now() at time zone 'Asia/Baghdad')::date::text),
  'verification_visible',student_earned_verification_private.cosmetic_is_visible(u,'verification'),
  'hidden',coalesce((select jsonb_object_agg(v.category,not v.visible) from student_earned_verification_private.cosmetic_visibility v where v.user_id=u and v.category<>'verification'),'{}'::jsonb),
  'items',case when enabled then coalesce((
   select jsonb_agg(jsonb_build_object('id',c.id,'title',c.title,'kind',c.kind,'category',student_earned_verification_private.cosmetic_category(c.kind),
    'color1',c.color1,'color2',c.color2,'sticker',c.sticker,'min_xp',c.min_xp,'price_iqd',c.price_iqd,'active',c.active,
    'owned',o.item_id is not null,'equipped',e.item_id is not null,'acquired_at',o.earned_at,
    'permanent',coalesce(o.earned_at<=now()-interval '30 days',false)) order by c.active desc,c.min_xp,c.kind,c.id)
   from student_earned_verification_private.cosmetics c
   left join student_earned_verification_private.cosmetic_unlocks o on o.item_id=c.id and o.user_id=u
   left join student_earned_verification_private.cosmetic_equipped e on e.item_id=c.id and e.user_id=u
   where c.active or o.item_id is not null),'[]'::jsonb) else '[]'::jsonb end,
  'fonts',coalesce((select jsonb_agg(jsonb_build_object('style',p.style,'title',case p.style when 'normal' then 'عادي' when 'bold' then 'عريض' when 'heavy' then 'ثقيل' when 'book' then 'كتابي' when 'decorative' then 'مزخرف' when 'elongated' then 'حروف ممتدة' when 'sparkles' then 'نجوم لامعة' when 'heart' then 'قلوب رقيقة' when 'leaves' then 'غصون أنيقة' when 'quotes' then 'أقواس زخرفية' when 'classic_bold' then 'كلاسيكي عريض' when 'classic_italic' then 'كلاسيكي مائل' when 'dots' then 'حبات لؤلؤ' else p.style end,
   'price_iqd',p.price_iqd,'owned',p.style='normal' or o.style is not null,'acquired_at',o.acquired_at,
   'permanent',p.style='normal' or coalesce(o.acquired_at<=now()-interval '30 days',false),
   'equipped',coalesce(f.font,'normal')=p.style) order by array_position(array['normal','bold','heavy','book','decorative','elongated','sparkles','heart','leaves','quotes','classic_bold','classic_italic','dots'],p.style))
   from student_earned_verification_private.font_prices p
   left join student_earned_verification_private.font_unlocks o on o.style=p.style and o.user_id=u
   left join student_earned_verification_private.name_fonts f on f.user_id=u),'[]'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION public.student_name_font_set_v1(p_font text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare u uuid:=student_earned_verification_private.require_user();price integer;owned boolean;
begin
 if not student_earned_verification_private.flag_enabled('profile_name_fonts') then raise exception 'feature_disabled';end if;
 if p_font is null or p_font not in ('normal','bold','heavy','book','decorative','elongated','sparkles','heart','leaves','quotes','classic_bold','classic_italic','dots') then raise exception 'invalid_name_font';end if;
 perform pg_advisory_xact_lock(hashtextextended('student_cosmetic:'||u::text,0));
 select price_iqd into price from student_earned_verification_private.font_prices where style=p_font for share;
 if not found then raise exception 'invalid_name_font';end if;
 select exists(select 1 from student_earned_verification_private.font_unlocks where user_id=u and style=p_font) into owned;
 if price is not null and not owned and student_preview_admin_private.role() is distinct from 'owner' then raise exception 'cosmetic_payment_disabled';end if;
 if p_font<>'normal' then
  insert into student_earned_verification_private.font_unlocks(user_id,style) values(u,p_font) on conflict do nothing;
 end if;
 insert into student_earned_verification_private.name_fonts(user_id,font) values(u,p_font)
 on conflict(user_id) do update set font=excluded.font,updated_at=now();
 if p_font<>'normal' then perform student_earned_verification_private.award_cosmetic_use(u);end if;
 perform student_earned_verification_private.touch_cosmetic_revision(u);
 return p_font;
end $function$;

-- CREATE OR REPLACE keeps existing authenticated grants intact; assert the same boundaries.
revoke execute on function public.student_name_font_set_v1(text),public.student_cosmetic_font_price_v1(text,integer),public.student_cosmetics_catalog_v1() from public,anon;
grant execute on function public.student_name_font_set_v1(text),public.student_cosmetic_font_price_v1(text,integer),public.student_cosmetics_catalog_v1() to authenticated;
notify pgrst,'reload schema';
commit;

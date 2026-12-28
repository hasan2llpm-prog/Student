-- Additive migration; current cosmetic prices/thresholds are deliberately not reset here.
create table if not exists student_earned_verification_private.font_prices(
 style text primary key check(style in ('normal','bold','heavy','book','decorative')),
 price_iqd integer check(price_iqd between 1 and 1000000000),
 check(style<>'normal' or price_iqd is null)
);
insert into student_earned_verification_private.font_prices(style) values
 ('normal'),('bold'),('heavy'),('book'),('decorative') on conflict do nothing;
create table if not exists student_earned_verification_private.font_unlocks(
 user_id uuid not null references public.profiles(id) on delete cascade,
 style text not null references student_earned_verification_private.font_prices(style),
 acquired_at timestamptz not null default clock_timestamp(),
 primary key(user_id,style)
);
insert into student_earned_verification_private.font_unlocks(user_id,style,acquired_at)
select user_id,font,updated_at from student_earned_verification_private.name_fonts
where font<>'normal' on conflict do nothing;
create table if not exists student_earned_verification_private.cosmetic_use_settings(
 singleton boolean primary key default true check(singleton),
 daily_xp integer not null default 5 check(daily_xp between 0 and 100)
);
insert into student_earned_verification_private.cosmetic_use_settings(singleton) values(true) on conflict do nothing;
alter table student_earned_verification_private.font_prices enable row level security;
alter table student_earned_verification_private.font_unlocks enable row level security;
alter table student_earned_verification_private.cosmetic_use_settings enable row level security;
revoke all on student_earned_verification_private.font_prices, student_earned_verification_private.font_unlocks, student_earned_verification_private.cosmetic_use_settings from public,anon,authenticated;

-- No externally supplied amount/date/recipient. Shared key across all cosmetics/fonts.
create or replace function student_earned_verification_private.award_cosmetic_use(u uuid)
returns integer language plpgsql set search_path='' as $$
declare amount integer; awarded integer;
begin
 select daily_xp into amount from student_earned_verification_private.cosmetic_use_settings where singleton;
 if coalesce(amount,0)<=0 then return 0;end if;
 insert into student_earned_verification_private.xp_credits(user_id,source,source_key,xp)
 values(u,'cosmetic_use',(clock_timestamp() at time zone 'Asia/Baghdad')::date::text,amount)
 on conflict(user_id,source,source_key) do nothing returning xp into awarded;
 return coalesce(awarded,0);
end $$;
revoke all on function student_earned_verification_private.award_cosmetic_use(uuid) from public,anon,authenticated;

create or replace function public.student_cosmetic_use_xp_set_v1(p_xp integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare old_xp integer;
begin
 perform student_earned_verification_private.require_owner();
 if p_xp is null or p_xp not between 0 and 100 then raise exception 'invalid_daily_xp';end if;
 select daily_xp into old_xp from student_earned_verification_private.cosmetic_use_settings where singleton for update;
 update student_earned_verification_private.cosmetic_use_settings set daily_xp=p_xp where singleton;
 perform student_preview_admin_private.audit('cosmetic_use_xp_edit','cosmetic','daily_use_xp',jsonb_build_object('old_xp',old_xp,'xp',p_xp));
 return jsonb_build_object('daily_use_xp',p_xp);
end $$;

create or replace function public.student_cosmetic_font_price_v1(p_style text,p_price_iqd integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare prev integer;
begin
 perform student_earned_verification_private.require_owner();
 if p_style is null or p_style not in ('normal','bold','heavy','book','decorative')
 or (p_price_iqd is not null and p_price_iqd not between 1 and 1000000000)
 or (p_style='normal' and p_price_iqd is not null) then raise exception 'invalid_font_price';end if;
 select price_iqd into prev from student_earned_verification_private.font_prices where style=p_style for update;
 update student_earned_verification_private.font_prices set price_iqd=p_price_iqd where style=p_style;
 perform student_preview_admin_private.audit('cosmetic_font_price_edit','cosmetic',p_style,jsonb_build_object('old_price_iqd',prev,'price_iqd',p_price_iqd));
 return jsonb_build_object('style',p_style,'price_iqd',p_price_iqd);
end $$;

-- Authenticated self-use of an actual visible equipped item/non-default selected font.
-- No client counts, no grant to another profile, no award simply for receiving a gift.
create or replace function public.student_cosmetic_use_v1()
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=student_earned_verification_private.require_user(); awarded integer:=0;
begin
 perform pg_advisory_xact_lock(hashtextextended('student_cosmetic:'||u::text,0));
 if (student_earned_verification_private.flag_enabled('xp_cosmetics') and exists(
  select 1 from student_earned_verification_private.cosmetic_equipped e
  join student_earned_verification_private.cosmetics c on c.id=e.item_id and c.active
  join student_earned_verification_private.cosmetic_unlocks o on o.item_id=e.item_id and o.user_id=e.user_id
  where e.user_id=u and student_earned_verification_private.cosmetic_is_visible(u,e.category)))
 or (student_earned_verification_private.flag_enabled('profile_name_fonts') and exists(
  select 1 from student_earned_verification_private.name_fonts f
  join student_earned_verification_private.font_unlocks o on o.user_id=f.user_id and o.style=f.font
  where f.user_id=u and f.font<>'normal')) then
  awarded:=student_earned_verification_private.award_cosmetic_use(u);
 end if;
 return jsonb_build_object('xp_awarded',awarded);
end $$;

create or replace function public.student_cosmetics_catalog_v1()
returns jsonb language plpgsql stable security definer set search_path='' as $$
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
  'fonts',coalesce((select jsonb_agg(jsonb_build_object('style',p.style,'title',case p.style when 'normal' then 'عادي' when 'bold' then 'عريض' when 'heavy' then 'ثقيل' when 'book' then 'كتابي' else 'مزخرف' end,
   'price_iqd',p.price_iqd,'owned',p.style='normal' or o.style is not null,'acquired_at',o.acquired_at,
   'permanent',p.style='normal' or coalesce(o.acquired_at<=now()-interval '30 days',false),
   'equipped',coalesce(f.font,'normal')=p.style) order by array_position(array['normal','bold','heavy','book','decorative'],p.style))
   from student_earned_verification_private.font_prices p
   left join student_earned_verification_private.font_unlocks o on o.style=p.style and o.user_id=u
   left join student_earned_verification_private.name_fonts f on f.user_id=u),'[]'::jsonb));
end $$;

create or replace function public.student_cosmetics_equip_v1(p_id uuid,p_category text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=student_earned_verification_private.require_user();c student_earned_verification_private.cosmetics%rowtype;item_category text;already boolean;owner boolean;awarded integer;
begin
 if p_category is null or p_category not in ('name','sticker','frame','profile') then raise exception 'invalid_category';end if;
 perform pg_advisory_xact_lock(hashtextextended('student_cosmetic:'||u::text,0));
 if p_id is null then
  delete from student_earned_verification_private.cosmetic_equipped e where e.user_id=u and e.category=p_category;
  perform student_earned_verification_private.touch_cosmetic_revision(u);
  return jsonb_build_object('ok',true,'equipped',false,'xp_awarded',0);
 end if;
 if not student_earned_verification_private.flag_enabled('xp_cosmetics') then raise exception 'feature_disabled';end if;
 select * into c from student_earned_verification_private.cosmetics where id=p_id and active for share;
 if not found then raise exception 'cosmetic_not_found';end if;
 item_category:=student_earned_verification_private.cosmetic_category(c.kind);
 if item_category is distinct from p_category then raise exception 'invalid_category';end if;
 select exists(select 1 from student_earned_verification_private.cosmetic_unlocks where user_id=u and item_id=c.id) into already;
 owner:=student_preview_admin_private.role()='owner';
 if not already and not coalesce(owner,false) then
  if c.price_iqd is not null then raise exception 'cosmetic_payment_disabled';end if;
  if student_earned_verification_private.xp_total(u)<c.min_xp then raise exception 'insufficient_xp';end if;
 end if;
 insert into student_earned_verification_private.cosmetic_unlocks(user_id,item_id) values(u,c.id) on conflict do nothing;
 insert into student_earned_verification_private.cosmetic_equipped(user_id,category,item_id) values(u,item_category,c.id)
 on conflict(user_id,category) do update set item_id=excluded.item_id;
 insert into student_earned_verification_private.cosmetic_visibility(user_id,category,visible) values(u,item_category,true)
 on conflict(user_id,category) do update set visible=true,updated_at=clock_timestamp();
 awarded:=student_earned_verification_private.award_cosmetic_use(u);
 perform student_earned_verification_private.touch_cosmetic_revision(u);
 return jsonb_build_object('ok',true,'equipped',true,'xp_awarded',awarded);
end $$;

-- Keep legacy text response: already-installed OTA43 clients continue to work.
create or replace function public.student_name_font_set_v1(p_font text)
returns text language plpgsql security definer set search_path='' as $$
declare u uuid:=student_earned_verification_private.require_user();price integer;owned boolean;
begin
 if not student_earned_verification_private.flag_enabled('profile_name_fonts') then raise exception 'feature_disabled';end if;
 if p_font is null or p_font not in ('normal','bold','heavy','book','decorative') then raise exception 'invalid_name_font';end if;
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
end $$;

revoke all on function public.student_cosmetic_use_xp_set_v1(integer),public.student_cosmetic_font_price_v1(text,integer),public.student_cosmetic_use_v1() from public,anon;
grant execute on function public.student_cosmetic_use_xp_set_v1(integer),public.student_cosmetic_font_price_v1(text,integer),public.student_cosmetic_use_v1() to authenticated;
notify pgrst,'reload schema';

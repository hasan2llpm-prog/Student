-- Profile decoration v2: bounded renderable presets, permanent ownership, removable presentation.
-- No payment checkout, payment receipt, credit-card data or charges are introduced.
alter table student_earned_verification_private.cosmetics add column if not exists price_iqd integer;
alter table student_earned_verification_private.cosmetics drop constraint if exists cosmetics_kind_check;
alter table student_earned_verification_private.cosmetics add constraint cosmetics_kind_check check(kind in ('solid','gradient','sticker','frame','profile'));
alter table student_earned_verification_private.cosmetics drop constraint if exists cosmetics_check;
alter table student_earned_verification_private.cosmetics add constraint cosmetics_check check(
 (kind='solid' and color2 is null and sticker is null)
 or (kind='gradient' and color2 is not null and sticker is null)
 or (kind='sticker' and color2 is null and sticker is not null)
 or (kind in ('frame','profile') and sticker is null));
alter table student_earned_verification_private.cosmetics drop constraint if exists cosmetics_sticker_check;
alter table student_earned_verification_private.cosmetics add constraint cosmetics_sticker_check check(sticker in ('VIP','نجم','متميز','مجتهد','متفوق','قارئ','باحث','مبدع','نشيط','رائد','لغوي','بطل','مثابر','طموح','متعلم','كاتب','طالب علم','سفير','قدوة'));
alter table student_earned_verification_private.cosmetics drop constraint if exists cosmetics_price_iqd_check;
alter table student_earned_verification_private.cosmetics add constraint cosmetics_price_iqd_check check(price_iqd is null or price_iqd between 1 and 1000000000);
alter table student_earned_verification_private.cosmetic_equipped drop constraint if exists cosmetic_equipped_category_check;
alter table student_earned_verification_private.cosmetic_equipped add constraint cosmetic_equipped_category_check check(category in ('name','sticker','frame','profile'));
create index if not exists student_cosmetic_unlocks_item_v2 on student_earned_verification_private.cosmetic_unlocks(item_id,user_id);
create table if not exists student_earned_verification_private.cosmetic_visibility(
 user_id uuid not null references public.profiles(id) on delete cascade,
 category text not null check(category in ('name','sticker','frame','profile','verification')),
 visible boolean not null default true,updated_at timestamptz not null default clock_timestamp(),
 primary key(user_id,category)
);
alter table student_earned_verification_private.cosmetic_visibility enable row level security;
revoke all on student_earned_verification_private.cosmetic_visibility from public,anon,authenticated;

-- Own-account invalidation only. No public equipment detail, no permission to write revisions.
create table if not exists public.student_cosmetic_revision_v1(
 user_id uuid primary key references public.profiles(id) on delete cascade,
 changed_at timestamptz not null default clock_timestamp()
);
alter table public.student_cosmetic_revision_v1 enable row level security;
revoke all on public.student_cosmetic_revision_v1 from public,anon,authenticated;
grant select on public.student_cosmetic_revision_v1 to authenticated;
drop policy if exists own_cosmetic_revision_select on public.student_cosmetic_revision_v1;
create policy own_cosmetic_revision_select on public.student_cosmetic_revision_v1
 for select to authenticated using(user_id=(select auth.uid()));
do $$
begin
 if exists(select 1 from pg_publication where pubname='supabase_realtime' and not puballtables)
 and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='student_cosmetic_revision_v1')
 then alter publication supabase_realtime add table public.student_cosmetic_revision_v1;end if;
end $$;
create or replace function student_earned_verification_private.touch_cosmetic_revision(u uuid)
returns void language sql volatile security definer set search_path='' as $$
 insert into public.student_cosmetic_revision_v1(user_id,changed_at) values(u,clock_timestamp())
 on conflict(user_id) do update set changed_at=excluded.changed_at
$$;
create or replace function student_earned_verification_private.cosmetic_category(k text)
returns text language sql immutable set search_path='' as $$ select case when k in ('solid','gradient') then 'name' when k in ('sticker','frame','profile') then k else null end $$;
create or replace function student_earned_verification_private.cosmetic_is_visible(u uuid,k text)
returns boolean language sql stable set search_path='' as $$ select coalesce((select v.visible from student_earned_verification_private.cosmetic_visibility v where v.user_id=u and v.category=k),true) $$;

-- Actual valid color/sticker presets. Existing items and ownership are unchanged.
-- All initial presets are XP-based; owner can explicitly set IQD prices later.
insert into student_earned_verification_private.cosmetics(id,kind,title,color1,color2,sticker,min_xp,active) values
 ('ce000000-0000-4000-8000-000000000001','solid','الاسم الفيروزي','#2DD4BF',null,null,100,true),
 ('ce000000-0000-4000-8000-000000000002','solid','الاسم البنفسجي','#A78BFA',null,null,180,true),
 ('ce000000-0000-4000-8000-000000000003','solid','الاسم الوردي','#F9A8D4',null,null,220,true),
 ('ce000000-0000-4000-8000-000000000004','solid','الاسم الياقوتي','#FB7185',null,null,350,true),
 ('ce000000-0000-4000-8000-000000000005','solid','الاسم الفضي','#CBD5E1',null,null,150,true),
 ('ce000000-0000-4000-8000-000000000006','solid','الاسم الزمردي','#34D399',null,null,300,true),
 ('ce000000-0000-4000-8000-000000000007','gradient','تدرج الفجر','#FBBF24','#F472B6',null,550,true),
 ('ce000000-0000-4000-8000-000000000008','gradient','تدرج الشفق','#A78BFA','#38BDF8',null,600,true),
 ('ce000000-0000-4000-8000-000000000009','gradient','تدرج اللؤلؤ','#F9A8D4','#93C5FD',null,650,true),
 ('ce000000-0000-4000-8000-000000000010','gradient','تدرج الغابة','#34D399','#A3E635',null,750,true),
 ('ce000000-0000-4000-8000-000000000011','gradient','تدرج المرجان','#FB7185','#FDBA74',null,800,true),
 ('ce000000-0000-4000-8000-000000000012','sticker','ملصق مجتهد','#0F766E',null,'مجتهد',120,true),
 ('ce000000-0000-4000-8000-000000000013','sticker','ملصق قارئ','#0369A1',null,'قارئ',150,true),
 ('ce000000-0000-4000-8000-000000000014','sticker','ملصق متفوق','#B45309',null,'متفوق',350,true),
 ('ce000000-0000-4000-8000-000000000015','sticker','ملصق مبدع','#7C3AED',null,'مبدع',300,true),
 ('ce000000-0000-4000-8000-000000000016','sticker','ملصق باحث','#1D4ED8',null,'باحث',250,true),
 ('ce000000-0000-4000-8000-000000000017','sticker','ملصق مثابر','#047857',null,'مثابر',200,true),
 ('ce000000-0000-4000-8000-000000000018','sticker','ملصق لغوي','#0E7490',null,'لغوي',400,true),
 ('ce000000-0000-4000-8000-000000000019','sticker','ملصق بطل','#BE123C',null,'بطل',500,true),
 ('ce000000-0000-4000-8000-000000000020','sticker','ملصق طموح','#9333EA',null,'طموح',300,true),
 ('ce000000-0000-4000-8000-000000000021','sticker','ملصق متعلم','#065F46',null,'متعلم',80,true),
 ('ce000000-0000-4000-8000-000000000022','sticker','ملصق كاتب','#1E40AF',null,'كاتب',220,true),
 ('ce000000-0000-4000-8000-000000000023','frame','إطار فضي','#CBD5E1',null,null,250,true),
 ('ce000000-0000-4000-8000-000000000024','frame','إطار ذهبي','#FBBF24','#F97316',null,450,true),
 ('ce000000-0000-4000-8000-000000000025','frame','إطار زمردي','#2DD4BF','#34D399',null,500,true),
 ('ce000000-0000-4000-8000-000000000026','frame','إطار أزرق كهربائي','#38BDF8','#818CF8',null,550,true),
 ('ce000000-0000-4000-8000-000000000027','frame','إطار الشفق','#C084FC','#F472B6',null,650,true),
 ('ce000000-0000-4000-8000-000000000028','frame','إطار المرجان','#FB7185','#FACC15',null,700,true),
 ('ce000000-0000-4000-8000-000000000029','frame','إطار قطبي','#22D3EE','#E0F2FE',null,800,true),
 ('ce000000-0000-4000-8000-000000000030','profile','ثيم ملف هادئ','#0F766E','#164E63',null,350,true),
 ('ce000000-0000-4000-8000-000000000031','profile','ثيم ليل أزرق','#1D4ED8','#312E81',null,450,true),
 ('ce000000-0000-4000-8000-000000000032','profile','ثيم بنفسجي','#6D28D9','#9D174D',null,500,true),
 ('ce000000-0000-4000-8000-000000000033','profile','ثيم حديقة','#047857','#365314',null,550,true),
 ('ce000000-0000-4000-8000-000000000034','profile','ثيم شروق','#B45309','#BE123C',null,650,true),
 ('ce000000-0000-4000-8000-000000000035','profile','ثيم فضاء','#1E293B','#4338CA',null,750,true),
 ('ce000000-0000-4000-8000-000000000036','profile','ثيم ميناء','#0E7490','#1E3A8A',null,850,true)
on conflict(id) do nothing;

-- Settings are owned by the recipient. Hiding is non-destructive and does not change actual verification.
create or replace function public.student_cosmetic_visibility_v1(p_category text,p_visible boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=student_earned_verification_private.require_user();
begin
 if p_category is null or p_category not in ('name','sticker','frame','profile','verification') or p_visible is null then raise exception 'invalid_category';end if;
 if p_category<>'verification' and p_visible and not student_earned_verification_private.flag_enabled('xp_cosmetics') then raise exception 'feature_disabled';end if;
 perform pg_advisory_xact_lock(hashtextextended('student_cosmetic:'||u::text,0));
 insert into student_earned_verification_private.cosmetic_visibility(user_id,category,visible)
 values(u,p_category,p_visible) on conflict(user_id,category) do update set visible=excluded.visible,updated_at=clock_timestamp();
 perform student_earned_verification_private.touch_cosmetic_revision(u);
 return jsonb_build_object('ok',true,'category',p_category,'visible',p_visible);
end $$;

create or replace function public.student_cosmetics_catalog_v1() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare u uuid:=student_earned_verification_private.require_user(); owner boolean:=student_preview_admin_private.role()='owner';
 xp bigint:=student_earned_verification_private.xp_total(u); enabled boolean:=student_earned_verification_private.flag_enabled('xp_cosmetics');
begin
 return jsonb_build_object('enabled',enabled,'owner',coalesce(owner,false),'xp',xp,'payment_enabled',false,
  'verification_visible',student_earned_verification_private.cosmetic_is_visible(u,'verification'),
  'hidden',coalesce((select jsonb_object_agg(v.category,not v.visible) from student_earned_verification_private.cosmetic_visibility v where v.user_id=u and v.category<>'verification'),'{}'::jsonb),
  'items',case when enabled then coalesce((
   select jsonb_agg(jsonb_build_object('id',c.id,'title',c.title,'kind',c.kind,'category',student_earned_verification_private.cosmetic_category(c.kind),
    'color1',c.color1,'color2',c.color2,'sticker',c.sticker,'min_xp',c.min_xp,'price_iqd',c.price_iqd,'active',c.active,
    'owned',o.item_id is not null,'equipped',e.item_id is not null) order by c.active desc,c.min_xp,c.kind,c.id)
   from student_earned_verification_private.cosmetics c
   left join student_earned_verification_private.cosmetic_unlocks o on o.item_id=c.id and o.user_id=u
   left join student_earned_verification_private.cosmetic_equipped e on e.item_id=c.id and e.user_id=u
   where c.active or o.item_id is not null),'[]'::jsonb) else '[]'::jsonb end);
end $$;

create or replace function public.student_cosmetics_equip_v1(p_id uuid,p_category text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=student_earned_verification_private.require_user();c student_earned_verification_private.cosmetics%rowtype; item_category text; already boolean; owner boolean;
begin
 if p_category is null or p_category not in ('name','sticker','frame','profile') then raise exception 'invalid_category';end if;
 perform pg_advisory_xact_lock(hashtextextended('student_cosmetic:'||u::text,0));
 if p_id is null then
  delete from student_earned_verification_private.cosmetic_equipped e where e.user_id=u and e.category=p_category;
  perform student_earned_verification_private.touch_cosmetic_revision(u);return jsonb_build_object('ok',true,'equipped',false);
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
 perform student_earned_verification_private.touch_cosmetic_revision(u);
 return jsonb_build_object('ok',true,'equipped',true);
end $$;

create or replace function public.student_cosmetics_admin_gift_v1(p_user uuid,p_item uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c student_earned_verification_private.cosmetics%rowtype; inserted boolean; k text; equipped boolean; visible boolean;
begin
 perform student_earned_verification_private.require_owner();
 if not student_earned_verification_private.flag_enabled('xp_cosmetics') then raise exception 'feature_disabled';end if;
 if p_user is null or not exists(select 1 from public.profiles p join auth.users u on u.id=p.id where p.id=p_user and (u.banned_until is null or u.banned_until<=now())) then raise exception 'cosmetic_recipient_not_found';end if;
 perform pg_advisory_xact_lock(hashtextextended('student_cosmetic:'||p_user::text,0));
 select * into c from student_earned_verification_private.cosmetics where id=p_item and active for share;
 if not found then raise exception 'cosmetic_not_found';end if;
 k:=student_earned_verification_private.cosmetic_category(c.kind);
 insert into student_earned_verification_private.cosmetic_unlocks(user_id,item_id) values(p_user,c.id) on conflict do nothing;
 inserted:=found;
 if inserted then
  insert into student_earned_verification_private.cosmetic_equipped(user_id,category,item_id) values(p_user,k,c.id)
  on conflict(user_id,category) do update set item_id=excluded.item_id;
  insert into student_earned_verification_private.cosmetic_visibility(user_id,category,visible) values(p_user,k,true)
  on conflict(user_id,category) do update set visible=true,updated_at=clock_timestamp();
  perform student_earned_verification_private.touch_cosmetic_revision(p_user);
  perform student_preview_admin_private.audit('cosmetic_gift','profile',p_user::text,jsonb_build_object('item_id',c.id,'title',c.title,'kind',c.kind,'category',k,'xp_cost',0,'auto_equipped',true));
 end if;
 -- Retried gift does not override a recipient's subsequent explicit removal/hide/equip.
 select exists(select 1 from student_earned_verification_private.cosmetic_equipped e where e.user_id=p_user and e.category=k and e.item_id=c.id) into equipped;
 visible:=student_earned_verification_private.cosmetic_is_visible(p_user,k);
 return jsonb_build_object('ok',true,'granted',inserted,'already_owned',not inserted,'equipped',equipped,'visible',equipped and visible);
end $$;

create or replace function public.student_cosmetics_admin_save_v1(p_item jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r student_earned_verification_private.cosmetics%rowtype; old_row student_earned_verification_private.cosmetics%rowtype;
 i uuid;k text;t text;a text;b text;s text;n bigint;v boolean; price integer;
begin
 perform student_earned_verification_private.require_owner();
 if jsonb_typeof(p_item) is distinct from 'object' then raise exception 'invalid_cosmetic';end if;
 i:=nullif(p_item->>'id','')::uuid;k:=p_item->>'kind';t:=btrim(p_item->>'title');a:=p_item->>'color1';
 b:=nullif(p_item->>'color2','');s:=nullif(p_item->>'sticker','');
 if coalesce(p_item->>'min_xp','') !~ '^[0-9]+$' or (p_item?'active' and jsonb_typeof(p_item->'active')<>'boolean') then raise exception 'invalid_cosmetic';end if;
 n:=(p_item->>'min_xp')::bigint;v:=coalesce((p_item->>'active')::boolean,true);
 if k is null or k not in ('solid','gradient','sticker','frame','profile') or coalesce(length(t),0) not between 2 and 80
 or a is null or a !~ '^#[0-9a-fA-F]{6}$' or (b is not null and b !~ '^#[0-9a-fA-F]{6}$') or n not between 0 and 100000000
 or (k='solid' and (b is not null or s is not null))
 or (k='gradient' and (b is null or s is not null))
 or (k='sticker' and (b is not null or s is null or s not in ('VIP','نجم','متميز','مجتهد','متفوق','قارئ','باحث','مبدع','نشيط','رائد','لغوي','بطل','مثابر','طموح','متعلم','كاتب','طالب علم','سفير','قدوة')))
 or (k in ('frame','profile') and s is not null) then raise exception 'invalid_cosmetic';end if;
 -- Old admin clients omit price_iqd entirely: preserve any existing paid setting. Explicit JSON null clears the paid price.
 if p_item?'price_iqd' and jsonb_typeof(p_item->'price_iqd')<>'null' then
  if coalesce(p_item->>'price_iqd','') !~ '^[0-9]+$' or (p_item->>'price_iqd')::numeric not between 1 and 1000000000 then raise exception 'invalid_cosmetic_price';end if;
  price:=(p_item->>'price_iqd')::integer;
 end if;
 if i is null then
  perform pg_advisory_xact_lock(hashtextextended('student_cosmetics_catalog',0));
  if (select count(*) from student_earned_verification_private.cosmetics)>=250 then raise exception 'catalog_limit';end if;
  insert into student_earned_verification_private.cosmetics(kind,title,color1,color2,sticker,min_xp,active,price_iqd)
  values(k,t,a,b,s,n,v,price) returning * into r;
 else
  select * into old_row from student_earned_verification_private.cosmetics where id=i for update;
  if not found then raise exception 'cosmetic_not_found';end if;
  if old_row.kind<>k then raise exception 'cannot_change_kind';end if;
  if not p_item?'price_iqd' then price:=old_row.price_iqd;end if;
  update student_earned_verification_private.cosmetics set title=t,color1=a,color2=b,sticker=s,min_xp=n,active=v,price_iqd=price,updated_at=clock_timestamp() where id=i returning * into r;
  -- Catalog edits/archives invalidate only owners of the item, not everybody's personal equipment.
  insert into public.student_cosmetic_revision_v1(user_id,changed_at)
  select o.user_id,clock_timestamp() from student_earned_verification_private.cosmetic_unlocks o where o.item_id=r.id
  on conflict(user_id) do update set changed_at=excluded.changed_at;
 end if;
 perform student_preview_admin_private.audit(case when i is null then 'cosmetic_create' when not v then 'cosmetic_archive' else 'cosmetic_edit' end,'cosmetic',r.id::text,
 jsonb_build_object('title',r.title,'kind',r.kind,'min_xp',r.min_xp,'price_iqd',r.price_iqd,'old_price_iqd',old_row.price_iqd,'active',r.active));
 return to_jsonb(r);
end $$;

-- Safe public projection only for self, unblocked public accounts and already-followed private accounts.
-- Hide is strictly presentation: the factual verification object remains unchanged for ranking, permissions and auditing.
create or replace function public.student_cosmetic_names_v1(p_users uuid[]) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare u uuid:=student_earned_verification_private.require_user();
 cosmetics_enabled boolean:=student_earned_verification_private.flag_enabled('xp_cosmetics');
 fonts_enabled boolean:=student_earned_verification_private.flag_enabled('profile_name_fonts');
begin
 if coalesce(cardinality(p_users),0)>100 then raise exception 'too_many_users';end if;
 return coalesce((select jsonb_object_agg(p.id,
   jsonb_build_object('verification',jsonb_build_object('is_verified',p.is_verified,'verification_color',p.verification_color,'role',p.role),
    'verification_visible',student_earned_verification_private.cosmetic_is_visible(p.id,'verification'))
   ||case when fonts_enabled then jsonb_build_object('font',coalesce((select f.font from student_earned_verification_private.name_fonts f where f.user_id=p.id),'normal')) else '{}'::jsonb end
   ||case when cosmetics_enabled then coalesce((
     select jsonb_object_agg(e.category,jsonb_build_object('kind',c.kind,'color1',c.color1,'color2',c.color2,'sticker',c.sticker))
     from student_earned_verification_private.cosmetic_equipped e
     join student_earned_verification_private.cosmetics c on c.id=e.item_id and c.active
     where e.user_id=p.id and student_earned_verification_private.cosmetic_is_visible(p.id,e.category)
   ),'{}'::jsonb) else '{}'::jsonb end)
   from public.profiles p
   where p.id=any(p_users) and (p.id=u or (not coalesce(public.student_is_blocked_with(p.id),true) and (p.account_status='public' or exists(select 1 from public.follows f where f.follower_id=u and f.following_id=p.id))))),'{}'::jsonb);
end $$;
create or replace function public.student_cosmetic_name_v1(p_user uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(public.student_cosmetic_names_v1(array[p_user])->(p_user::text),'{}'::jsonb)
$$;

revoke all on function student_earned_verification_private.touch_cosmetic_revision(uuid),student_earned_verification_private.cosmetic_category(text),student_earned_verification_private.cosmetic_is_visible(uuid,text) from public,anon,authenticated;
revoke all on function public.student_cosmetic_visibility_v1(text,boolean),public.student_cosmetics_catalog_v1(),public.student_cosmetics_equip_v1(uuid,text),public.student_cosmetics_admin_gift_v1(uuid,uuid),public.student_cosmetics_admin_save_v1(jsonb),public.student_cosmetic_names_v1(uuid[]),public.student_cosmetic_name_v1(uuid) from public,anon,authenticated;
grant execute on function public.student_cosmetic_visibility_v1(text,boolean),public.student_cosmetics_catalog_v1(),public.student_cosmetics_equip_v1(uuid,text),public.student_cosmetics_admin_gift_v1(uuid,uuid),public.student_cosmetics_admin_save_v1(jsonb),public.student_cosmetic_names_v1(uuid[]),public.student_cosmetic_name_v1(uuid) to authenticated;

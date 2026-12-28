-- Store cosmetics are earned rewards, not purchases or account privileges.
-- Apply after student-earned-verification-center.sql and the XP migration.
create table if not exists student_earned_verification_private.cosmetics(
 id uuid primary key default gen_random_uuid(),
 kind text not null check(kind in ('solid','gradient','sticker')),
 title text not null check(length(btrim(title)) between 2 and 80),
 color1 text not null check(color1 ~ '^#[0-9a-fA-F]{6}$'),
 color2 text check(color2 ~ '^#[0-9a-fA-F]{6}$'),
 sticker text check(sticker in ('VIP','نجم','متميز','مجتهد')),
 min_xp bigint not null check(min_xp between 0 and 100000000),
 active boolean not null default true,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 check((kind='solid' and color2 is null and sticker is null) or (kind='gradient' and color2 is not null and sticker is null) or (kind='sticker' and color2 is null and sticker is not null))
);
create table if not exists student_earned_verification_private.cosmetic_unlocks(
 user_id uuid not null references public.profiles(id) on delete cascade,
 item_id uuid not null references student_earned_verification_private.cosmetics(id),
 earned_at timestamptz not null default now(),
 primary key(user_id,item_id)
);
create table if not exists student_earned_verification_private.cosmetic_equipped(
 user_id uuid not null references public.profiles(id) on delete cascade,
 category text not null check(category in ('name','sticker')),
 item_id uuid not null,
 primary key(user_id,category),
 foreign key(user_id,item_id) references student_earned_verification_private.cosmetic_unlocks(user_id,item_id) on delete cascade
);
alter table student_earned_verification_private.cosmetics enable row level security;
alter table student_earned_verification_private.cosmetic_unlocks enable row level security;
alter table student_earned_verification_private.cosmetic_equipped enable row level security;
revoke all on student_earned_verification_private.cosmetics,student_earned_verification_private.cosmetic_unlocks,student_earned_verification_private.cosmetic_equipped from public,anon,authenticated;

insert into public.student_preview_flags_v1(feature_key,name,state,description)
values ('xp_cosmetics','مكافآت الأسماء والملصقات','active','زينة الحساب المكتسبة من نقاط XP؛ الإدارة مستثناة من الشروط.')
on conflict(feature_key) do nothing;

-- Real, adjustable awards. Keep stable IDs across deploys; the owner may edit/archive.
insert into student_earned_verification_private.cosmetics(id,kind,title,color1,color2,sticker,min_xp)
values ('ca000000-0000-4000-8000-000000000001','solid','الاسم الذهبي','#E8A11F',null,null,100),
 ('ca000000-0000-4000-8000-000000000002','solid','الاسم السماوي','#20A8D9',null,null,150),
 ('ca000000-0000-4000-8000-000000000003','gradient','تدرج الغروب','#F97316','#DB2777',null,300),
 ('ca000000-0000-4000-8000-000000000004','gradient','تدرج المحيط','#0EA5E9','#8B5CF6',null,500),
 ('ca000000-0000-4000-8000-000000000005','sticker','ملصق VIP','#D97706',null,'VIP',750),
 ('ca000000-0000-4000-8000-000000000006','sticker','ملصق نجم','#9333EA',null,'نجم',250),
 ('ca000000-0000-4000-8000-000000000007','sticker','ملصق متميز','#059669',null,'متميز',500)
on conflict(id) do nothing;

create or replace function public.student_cosmetics_catalog_v1() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare u uuid:=student_earned_verification_private.require_user();
 owner boolean:=student_preview_admin_private.role()='owner';
 xp bigint:=student_earned_verification_private.xp_total(u);
 enabled boolean:=student_earned_verification_private.flag_enabled('xp_cosmetics');
begin
 return jsonb_build_object('enabled',enabled,'owner',coalesce(owner,false),'xp',xp,'items',case when enabled then
   coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'title',c.title,'kind',c.kind,'color1',c.color1,'color2',c.color2,'sticker',c.sticker,'min_xp',c.min_xp,'owned',o.item_id is not null,'equipped',e.item_id is not null) order by c.min_xp,c.kind,c.id)
     from student_earned_verification_private.cosmetics c
     left join student_earned_verification_private.cosmetic_unlocks o on o.item_id=c.id and o.user_id=u
     left join student_earned_verification_private.cosmetic_equipped e on e.item_id=c.id and e.user_id=u
     where c.active),'[]'::jsonb)
   else '[]'::jsonb end);
end $$;

create or replace function public.student_cosmetics_equip_v1(p_id uuid,p_category text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=student_earned_verification_private.require_user();
 c student_earned_verification_private.cosmetics%rowtype;
 item_category text; already boolean;
begin
 if p_category is null or p_category not in ('name','sticker') then raise exception 'invalid_category';end if;
 -- Allow removal even while disabled. Do not permit unlocks or equips.
 if p_id is null then
   delete from student_earned_verification_private.cosmetic_equipped as e where e.user_id=u and e.category=p_category;
   return jsonb_build_object('ok',true);
 end if;
 if not student_earned_verification_private.flag_enabled('xp_cosmetics') then raise exception 'feature_disabled';end if;
 select * into c from student_earned_verification_private.cosmetics where id=p_id and active for share;
 if not found then raise exception 'cosmetic_not_found';end if;
 item_category:=case when c.kind='sticker' then 'sticker' else 'name' end;
 if item_category<>p_category then raise exception 'invalid_category';end if;
 select exists(select 1 from student_earned_verification_private.cosmetic_unlocks where user_id=u and item_id=c.id) into already;
 if not already and student_preview_admin_private.role() is distinct from 'owner' and student_earned_verification_private.xp_total(u)<c.min_xp then raise exception 'insufficient_xp';end if;
 insert into student_earned_verification_private.cosmetic_unlocks(user_id,item_id) values(u,c.id) on conflict do nothing;
 insert into student_earned_verification_private.cosmetic_equipped(user_id,category,item_id) values(u,item_category,c.id)
 on conflict(user_id,category) do update set item_id=excluded.item_id;
 return jsonb_build_object('ok',true);
end $$;

-- Only decorative public profile data. This exposes neither XP nor entitlements of another user.
create or replace function public.student_cosmetic_name_v1(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare u uuid:=student_earned_verification_private.require_user();
begin
 if p_user is null or not student_earned_verification_private.flag_enabled('xp_cosmetics') then return '{}'::jsonb;end if;
 if p_user<>u and (coalesce(public.student_is_blocked_with(p_user),true) or not exists(select 1 from public.profiles p where p.id=p_user and (p.account_status='public' or exists(select 1 from public.follows f where f.follower_id=u and f.following_id=p_user)))) then return '{}'::jsonb;end if;
 return coalesce((select jsonb_object_agg(e.category,jsonb_build_object('kind',c.kind,'color1',c.color1,'color2',c.color2,'sticker',c.sticker)) from student_earned_verification_private.cosmetic_equipped e
 join student_earned_verification_private.cosmetics c on c.id=e.item_id and c.active where e.user_id=p_user),'{}'::jsonb);
end $$;

create or replace function public.student_cosmetics_admin_v1() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 perform student_earned_verification_private.require_owner();
 return coalesce((select jsonb_agg(to_jsonb(c) order by c.active desc,c.min_xp,c.id) from student_earned_verification_private.cosmetics c),'[]'::jsonb);
end $$;

create or replace function public.student_cosmetics_admin_save_v1(p_item jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r student_earned_verification_private.cosmetics%rowtype; i uuid; k text; t text; a text; b text; s text; n bigint; v boolean; oldkind text;
begin
 perform student_earned_verification_private.require_owner();
 if jsonb_typeof(p_item)<>'object' then raise exception 'invalid_cosmetic';end if;
 i:=nullif(p_item->>'id','')::uuid;k:=p_item->>'kind';t:=btrim(p_item->>'title');a:=p_item->>'color1';b:=nullif(p_item->>'color2','');s:=nullif(p_item->>'sticker','');n:=(p_item->>'min_xp')::bigint;v:=coalesce((p_item->>'active')::boolean,true);
 if k is null or k not in ('solid','gradient','sticker') or coalesce(length(t),0) not between 2 and 80 or a is null or a !~ '^#[0-9a-fA-F]{6}$' or n is null or n not between 0 and 100000000
   or (k='gradient' and (b is null or b !~ '^#[0-9a-fA-F]{6}$' or s is not null))
   or (k='solid' and (b is not null or s is not null))
   or (k='sticker' and (b is not null or s is null or s not in ('VIP','نجم','متميز','مجتهد'))) then raise exception 'invalid_cosmetic';end if;
 if i is null then
   if (select count(*) from student_earned_verification_private.cosmetics)>=250 then raise exception 'catalog_limit';end if;
   insert into student_earned_verification_private.cosmetics(kind,title,color1,color2,sticker,min_xp,active) values(k,t,a,b,s,n,v) returning * into r;
 else
   select kind into oldkind from student_earned_verification_private.cosmetics where id=i for update;
   if not found then raise exception 'cosmetic_not_found';end if;
   if oldkind<>k then raise exception 'cannot_change_kind';end if;
   update student_earned_verification_private.cosmetics set title=t,color1=a,color2=b,sticker=s,min_xp=n,active=v,updated_at=clock_timestamp() where id=i returning * into r;
 end if;
 perform student_preview_admin_private.audit(case when i is null then 'cosmetic_create' when not v then 'cosmetic_archive' else 'cosmetic_edit' end,'cosmetic',r.id::text,jsonb_build_object('title',r.title,'kind',r.kind,'min_xp',r.min_xp,'active',r.active));
 return to_jsonb(r);
end $$;
revoke execute on function public.student_cosmetics_catalog_v1(),public.student_cosmetics_equip_v1(uuid,text),public.student_cosmetic_name_v1(uuid),public.student_cosmetics_admin_v1(),public.student_cosmetics_admin_save_v1(jsonb) from public,anon;
grant execute on function public.student_cosmetics_catalog_v1(),public.student_cosmetics_equip_v1(uuid,text),public.student_cosmetic_name_v1(uuid),public.student_cosmetics_admin_v1(),public.student_cosmetics_admin_save_v1(jsonb) to authenticated;

-- Batched visible decorations for suggestions/search, bounded on server.
create or replace function public.student_cosmetic_names_v1(p_users uuid[]) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare u uuid:=student_earned_verification_private.require_user();
begin
 if not student_earned_verification_private.flag_enabled('xp_cosmetics') then return '{}'::jsonb;end if;
 if coalesce(cardinality(p_users),0)>100 then raise exception 'too_many_users';end if;
 return coalesce((select jsonb_object_agg(d.user_id,d.decorations) from (
    select p.id user_id,jsonb_object_agg(e.category,jsonb_build_object('kind',c.kind,'color1',c.color1,'color2',c.color2,'sticker',c.sticker)) decorations
    from public.profiles p join student_earned_verification_private.cosmetic_equipped e on e.user_id=p.id
    join student_earned_verification_private.cosmetics c on c.id=e.item_id and c.active
    where p.id=any(p_users) and (p.id=u or (not coalesce(public.student_is_blocked_with(p.id),true) and (p.account_status='public' or exists(select 1 from public.follows f where f.follower_id=u and f.following_id=p.id))))
    group by p.id
  ) d),'{}'::jsonb);
end $$;
revoke execute on function public.student_cosmetic_names_v1(uuid[]) from public,anon;
grant execute on function public.student_cosmetic_names_v1(uuid[]) to authenticated;

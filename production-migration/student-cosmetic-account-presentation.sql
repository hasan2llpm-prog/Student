-- Extend the existing bounded, privacy-checked cosmetic batch projection with
-- canonical verification state. Existing clients ignore the extra property.
-- Verification remains available when cosmetic equipment is disabled.
-- The font is cosmetic, independent of the locked identity fields and XP.
create table if not exists student_earned_verification_private.name_fonts(
 user_id uuid primary key references public.profiles(id) on delete cascade,
 font text not null check(font in ('normal','bold','heavy','book','decorative')),
 updated_at timestamptz not null default now()
);
alter table student_earned_verification_private.name_fonts enable row level security;
revoke all on student_earned_verification_private.name_fonts from public,anon,authenticated;
insert into public.student_preview_flags_v1(feature_key,name,description,state) values
 ('profile_name_fonts','خطوط الأسماء المجانية','اختيار مظهر الاسم دون تعديل الاسم أو احتساب مدة القفل.','active')
on conflict(feature_key) do nothing;
create or replace function public.student_name_font_set_v1(p_font text) returns text
language plpgsql security definer set search_path='' as $$
declare u uuid:=student_earned_verification_private.require_user();
begin
 if not student_earned_verification_private.flag_enabled('profile_name_fonts') then raise exception 'feature_disabled';end if;
 if p_font is null or p_font not in ('normal','bold','heavy','book','decorative') then raise exception 'invalid_name_font';end if;
 insert into student_earned_verification_private.name_fonts(user_id,font) values(u,p_font)
 on conflict(user_id) do update set font=excluded.font,updated_at=now();
 return p_font;
end $$;
revoke execute on function public.student_name_font_set_v1(text) from public,anon;
grant execute on function public.student_name_font_set_v1(text) to authenticated;

create or replace function public.student_cosmetic_names_v1(p_users uuid[]) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare u uuid:=student_earned_verification_private.require_user();
 cosmetics_enabled boolean:=student_earned_verification_private.flag_enabled('xp_cosmetics');
begin
 if coalesce(cardinality(p_users),0)>100 then raise exception 'too_many_users';end if;
 return coalesce((select jsonb_object_agg(p.id,
   jsonb_build_object('verification',jsonb_build_object('is_verified',p.is_verified,'verification_color',p.verification_color,'role',p.role))
   ||case when student_earned_verification_private.flag_enabled('profile_name_fonts') then
     jsonb_build_object('font',coalesce((select f.font from student_earned_verification_private.name_fonts f where f.user_id=p.id),'normal')) else '{}'::jsonb end
   ||case when cosmetics_enabled then coalesce((
     select jsonb_object_agg(e.category,jsonb_build_object('kind',c.kind,'color1',c.color1,'color2',c.color2,'sticker',c.sticker))
     from student_earned_verification_private.cosmetic_equipped e
     join student_earned_verification_private.cosmetics c on c.id=e.item_id and c.active
     where e.user_id=p.id
   ),'{}'::jsonb) else '{}'::jsonb end)
   from public.profiles p
   where p.id=any(p_users) and (p.id=u or (not coalesce(public.student_is_blocked_with(p.id),true) and (p.account_status='public' or exists(select 1 from public.follows f where f.follower_id=u and f.following_id=p.id))))),'{}'::jsonb);
end $$;
revoke execute on function public.student_cosmetic_names_v1(uuid[]) from public,anon;
grant execute on function public.student_cosmetic_names_v1(uuid[]) to authenticated;

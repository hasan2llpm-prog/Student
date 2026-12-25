create or replace function public.student_preview_save_profile_v1(p_name text,p_username text,p_province text,p_gender text,p_school text,p_university text,p_department text,p_stage text,p_role text,p_avatar text) returns void language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid();old public.profiles%rowtype;st student_identity_private.identity_state%rowtype;ap uuid;uname text:=lower(trim(p_username));province text:=case when p_province='القادسية' then 'الديوانية' else p_province end;owner boolean;selected_role text;begin
 if me is null then raise exception 'unauthorized' using errcode='42501';end if;
 select * into old from public.profiles where id=me for update;if not found then raise exception 'profile_not_found';end if;
 insert into student_identity_private.identity_state(user_id,requires_identity_v2) values(me,false) on conflict(user_id) do nothing;
 select * into st from student_identity_private.identity_state where user_id=me for update;owner:=student_admin_private.is_admin();selected_role:=case when old.role in ('teacher','instructor','professor') then 'teacher' else p_role end;
 if owner then
  -- The owner can edit without onboarding, without a lock, and without granting any new privilege.
  uname:=coalesce(nullif(uname,''),old.username);province:=coalesce(nullif(province,''),old.governorate);
  if uname is distinct from old.username and (uname !~ '^[a-z0-9_]{3,30}$' or uname='student' or exists(select 1 from public.profiles p where lower(p.username)=uname and p.id<>me) or exists(select 1 from public.student_short_username_entitlements e where lower(coalesce(e.reserved_username,''))=uname and e.user_id<>me)) then raise exception 'اسم المستخدم غير متاح';end if;
  if province is distinct from old.governorate and not student_identity_private.valid_governorate(province) then raise exception 'اختر محافظة صحيحة';end if;
  if nullif(p_gender,'') is not null and p_gender not in ('male','female') then raise exception 'الجنس غير صالح';end if;
  if length(coalesce(trim(p_name),''))>100 or greatest(length(coalesce(p_school,'')),length(coalesce(p_university,'')),length(coalesce(p_department,'')),length(coalesce(p_stage,'')))>150 then raise exception 'البيانات طويلة جداً';end if;
  if nullif(p_avatar,'') is not null and p_avatar is distinct from old.avatar_url then perform student_identity_private.avatar_object(me,p_avatar,true);end if;
  update student_identity_private.identity_state set identity_locked_until=case when identity_locked_until is null then null else statement_timestamp() end where user_id=me;
  update public.profiles set full_name=coalesce(nullif(trim(p_name),''),old.full_name),display_name=coalesce(nullif(trim(p_name),''),old.display_name),username=uname,governorate=province,school_name=coalesce(nullif(trim(p_school),''),old.school_name),university_name=nullif(trim(coalesce(p_university,'')),''),university=nullif(trim(coalesce(p_university,'')),''),department=nullif(trim(coalesce(p_department,'')),''),stage=nullif(trim(coalesce(p_stage,'')),''),requested_role=case when selected_role in ('student','teacher') then selected_role else old.requested_role end,avatar_url=coalesce(nullif(p_avatar,''),old.avatar_url) where id=me;
  update student_identity_private.identity_state set gender=coalesce(nullif(p_gender,''),gender),identity_locked_until=case when identity_locked_until is null then null else statement_timestamp() end where user_id=me;
  return;
 end if;
 if coalesce(length(trim(p_name)),0) not between 3 and 100 or uname is null or uname !~ '^[a-z0-9_]{3,30}$' or (length(uname)>24 and uname is distinct from old.username) or not student_identity_private.valid_governorate(province) or p_gender not in ('male','female') or p_gender is null or coalesce(length(trim(p_school)),0) not between 2 and 150 or selected_role not in ('student','teacher') or selected_role is null or greatest(length(coalesce(p_university,'')),length(coalesce(p_department,'')),length(coalesce(p_stage,'')))>150 then raise exception 'البيانات الإلزامية غير مكتملة أو غير صالحة';end if;
 if uname is distinct from old.username and not student_identity_private.username_available(uname) then raise exception 'اسم المستخدم غير متاح';end if;
 if not student_identity_private.identity_complete(trim(p_name),uname,province,p_gender,selected_role,p_avatar) then raise exception 'البيانات الإلزامية غير مكتملة';end if;
 perform student_identity_private.avatar_object(me,p_avatar,p_avatar is distinct from old.avatar_url);
 if not owner and st.identity_locked_until>statement_timestamp() then select id into ap from public.student_preview_profile_requests_v1 where user_id=me and status='approved' for update;if ap is null then raise exception 'تعديل البيانات مقفل. قدّم طلب تعديل مبكر' using errcode='42501';end if;end if;
 if owner or ap is not null then update student_identity_private.identity_state set identity_locked_until=statement_timestamp() where user_id=me;end if;
 -- Optional fields first, before the canonical identity RPC relocks the base attributes.
 update public.profiles set display_name=trim(p_name),school_name=trim(p_school),university_name=nullif(trim(coalesce(p_university,'')),''),university=nullif(trim(coalesce(p_university,'')),''),department=nullif(trim(coalesce(p_department,'')),''),stage=nullif(trim(coalesce(p_stage,'')),'') where id=me;
 perform public.student_update_profile_identity_v2(trim(p_name),uname,old.bio,case when old.account_status in ('public','private') then old.account_status else 'public' end,province,trim(p_school),nullif(trim(coalesce(p_university,'')),''),p_gender,selected_role,p_avatar);
 -- Validate and preserve the canonical owned avatar object/version even if only educational fields changed.
 perform student_identity_private.lock_identity(me,p_avatar,false);
 update student_identity_private.identity_state set identity_locked_until=case when owner then statement_timestamp() else statement_timestamp()+interval '14 days' end where user_id=me;
 update public.profiles set profile_completed_at=coalesce(profile_completed_at,statement_timestamp()),account_type_selected=true where id=me;
 insert into student_preview_profile_private.completed(user_id) values(me) on conflict(user_id) do nothing;
 update public.student_preview_profile_requests_v1 set status=case when status='approved' then 'used' else 'cancelled' end,used_at=statement_timestamp() where user_id=me and status in ('approved','pending');
end$$;
create function public.student_preview_username_available_v1(p_username text) returns boolean language plpgsql stable security definer set search_path='' as $$declare me uuid:=auth.uid();u text:=lower(trim(coalesce(p_username,'')));begin if me is null then return false;end if;if not student_admin_private.is_admin() then return student_identity_private.username_available(u);end if;return u ~ '^[a-z0-9_]{3,30}$' and u<>'student' and not exists(select 1 from public.profiles where id<>me and lower(username)=u) and not exists(select 1 from public.student_short_username_entitlements where user_id<>me and lower(coalesce(reserved_username,''))=u);end$$;
revoke all on function public.student_preview_username_available_v1(text) from public,anon;grant execute on function public.student_preview_username_available_v1(text) to authenticated;

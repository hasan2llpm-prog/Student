
-- Student Lab only: mandatory profile details and a server-enforced 14-day editing window.
alter table public.profiles add column if not exists gender text check(gender in('male','female'));
alter table public.profiles add column if not exists lab_details_completed_at timestamptz;
alter table public.profiles add column if not exists lab_profile_edit_at timestamptz;
create table public.lab_profile_edit_requests(
 id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
 reason text not null check(length(trim(reason)) between 5 and 1000),
 status text not null default 'pending' check(status in('pending','approved','rejected','used','cancelled')),
 created_at timestamptz not null default now(), reviewed_at timestamptz, reviewed_by uuid references auth.users(id), review_note text, used_at timestamptz
);
create unique index lab_profile_one_open on public.lab_profile_edit_requests(user_id) where status in('pending','approved');
create index lab_profile_requests_user_date on public.lab_profile_edit_requests(user_id,created_at desc);
create index lab_profile_requests_status_date on public.lab_profile_edit_requests(status,created_at desc);
alter table public.lab_profile_edit_requests enable row level security;
revoke all on public.lab_profile_edit_requests from public,anon,authenticated;
grant select on public.lab_profile_edit_requests to authenticated;
create policy lab_profile_request_read on public.lab_profile_edit_requests for select to authenticated using(user_id=(select auth.uid()) or (select lab_private.is_admin()));
-- Block old client paths and direct writes of locked attributes.
revoke update(full_name,display_name,avatar_url,governorate,username) on public.profiles from authenticated,anon;
revoke execute on function public.lab_complete_profile(text,text,text,text,text) from public,anon,authenticated;
revoke execute on function lab_private.complete_profile(text,text,text,text,text) from public,anon,authenticated;
create function lab_private.profile_save_v2(p_name text,p_username text,p_province text,p_gender text,p_school text,p_university text,p_department text,p_stage text,p_role text,p_avatar text) returns void
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); old public.profiles%rowtype; approval uuid; uname text:=lower(trim(p_username));
begin
 if me is null then raise exception 'Authentication required';end if;
 select * into old from public.profiles where id=me for update;
 if not found then raise exception 'الحساب غير موجود';end if;
 if coalesce(length(trim(p_name)),0) not between 3 and 100 or uname is null or uname !~ '^[a-z0-9_.]{3,24}$' then raise exception 'الاسم أو اسم المستخدم غير صالح';end if;
 if p_province is null or p_province not in ('بغداد','المثنى','البصرة','النجف','كربلاء','ذي قار','ميسان','واسط','القادسية','بابل','ديالى','الأنبار','صلاح الدين','نينوى','كركوك','أربيل','دهوك','السليمانية','حلبجة') then raise exception 'اختر محافظة';end if;
 if p_gender is null or p_gender not in('male','female') or coalesce(length(trim(p_school)),0) not between 2 and 150 then raise exception 'الجنس والمدرسة مطلوبان';end if;
 if p_role is null or p_role not in('student','teacher') or greatest(length(coalesce(p_university,'')),length(coalesce(p_department,'')),length(coalesce(p_stage,'')))>150 then raise exception 'البيانات غير صحيحة';end if;
 if p_avatar is null or split_part(p_avatar,'/',1)<>me::text or not exists(select 1 from storage.objects where bucket_id='student-lab-avatars' and name=p_avatar) then raise exception 'ارفع صورة شخصية';end if;
 if exists(select 1 from public.profiles where lower(username)=uname and id<>me) then raise exception 'اسم المستخدم مستخدم بالفعل';end if;
 if old.lab_details_completed_at is not null and old.lab_profile_edit_at>now() then
  select id into approval from public.lab_profile_edit_requests where user_id=me and status='approved' for update;
  if approval is null then raise exception 'تعديل البيانات مقفل لمدة 14 يوماً. يمكنك تقديم طلب تعديل مبكر.';end if;
 end if;
 update public.profiles set full_name=trim(p_name),display_name=trim(p_name),username=uname,governorate=p_province,gender=p_gender,school_name=trim(p_school),university_name=nullif(trim(p_university),''),university=nullif(trim(p_university),''),department=nullif(trim(p_department),''),stage=nullif(trim(p_stage),''),requested_role=p_role,role=case when role='admin' then 'admin' else p_role end,avatar_url=p_avatar,account_type_selected=true,profile_completed_at=coalesce(profile_completed_at,now()),lab_details_completed_at=coalesce(lab_details_completed_at,now()),lab_profile_edit_at=now()+interval '14 days',updated_at=now() where id=me;
 update public.lab_profile_edit_requests set status=case when status='approved' then 'used' else 'cancelled' end,used_at=now() where user_id=me and status in('approved','pending');
 exception when unique_violation then raise exception 'اسم المستخدم مستخدم بالفعل';
end$$;
create function lab_private.profile_request_edit(p_reason text) returns uuid language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); p public.profiles%rowtype; req uuid;
begin
 if me is null then raise exception 'Authentication required';end if;
 select * into p from public.profiles where id=me for update;
 if not found or p.lab_details_completed_at is null or p.lab_profile_edit_at is null or p.lab_profile_edit_at<=now() then raise exception 'يمكنك تعديل بياناتك مباشرة';end if;
 if coalesce(length(trim(p_reason)),0) not between 5 and 1000 then raise exception 'اكتب سبباً واضحاً للطلب';end if;
 if exists(select 1 from public.lab_profile_edit_requests where user_id=me and status in('pending','approved')) then raise exception 'لديك طلب قائم بالفعل';end if;
 insert into public.lab_profile_edit_requests(user_id,reason) values(me,trim(p_reason)) returning id into req;return req;
end$$;
create function lab_private.profile_review_edit(p_request uuid,p_approve boolean,p_note text) returns void language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); req public.lab_profile_edit_requests%rowtype;
begin
 if me is null or not lab_private.is_admin() then raise exception 'غير مصرح';end if;
 select * into req from public.lab_profile_edit_requests where id=p_request and status='pending';
 if not found or req.user_id=me then raise exception 'لا يمكنك مراجعة طلبك أو طلب غير موجود';end if;
 perform 1 from public.profiles where id=req.user_id for update;
 update public.lab_profile_edit_requests set status=case when p_approve then 'approved' else 'rejected' end,reviewed_at=now(),reviewed_by=me,review_note=nullif(left(trim(p_note),500),'') where id=p_request and status='pending';
 if not found then raise exception 'تمت مراجعة الطلب مسبقاً';end if;
end$$;
create function lab_private.profile_username_available(p_username text) returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and lower(trim(p_username)) ~ '^[a-z0-9_.]{3,24}$' and not exists(select 1 from public.profiles where lower(username)=lower(trim(p_username)) and id<>auth.uid())
$$;
create function public.lab_save_profile_v2(p_name text,p_username text,p_province text,p_gender text,p_school text,p_university text,p_department text,p_stage text,p_role text,p_avatar text) returns void language sql set search_path='' as $$select lab_private.profile_save_v2(p_name,p_username,p_province,p_gender,p_school,p_university,p_department,p_stage,p_role,p_avatar)$$;
create function public.lab_request_profile_edit(p_reason text) returns uuid language sql set search_path='' as $$select lab_private.profile_request_edit(p_reason)$$;
create function public.lab_review_profile_edit(p_request uuid,p_approve boolean,p_note text) returns void language sql set search_path='' as $$select lab_private.profile_review_edit(p_request,p_approve,p_note)$$;
create function public.lab_username_available(p_username text) returns boolean language sql stable set search_path='' as $$select lab_private.profile_username_available(p_username)$$;
revoke all on function lab_private.profile_save_v2(text,text,text,text,text,text,text,text,text,text),lab_private.profile_request_edit(text),lab_private.profile_review_edit(uuid,boolean,text),lab_private.profile_username_available(text),public.lab_save_profile_v2(text,text,text,text,text,text,text,text,text,text),public.lab_request_profile_edit(text),public.lab_review_profile_edit(uuid,boolean,text),public.lab_username_available(text) from public,anon;
grant execute on function lab_private.profile_save_v2(text,text,text,text,text,text,text,text,text,text),lab_private.profile_request_edit(text),lab_private.profile_review_edit(uuid,boolean,text),lab_private.profile_username_available(text),public.lab_save_profile_v2(text,text,text,text,text,text,text,text,text,text),public.lab_request_profile_edit(text),public.lab_review_profile_edit(uuid,boolean,text),public.lab_username_available(text) to authenticated;
alter publication supabase_realtime add table public.lab_profile_edit_requests;


-- Reuse canonical original profiles, identity state, storage and user IDs.
-- Only accounts that save through the Preview profile editor opt into the additional lock guard.
create schema student_preview_profile_private;
revoke all on schema student_preview_profile_private from public,anon,authenticated;
create table student_preview_profile_private.completed(user_id uuid primary key references auth.users(id) on delete cascade,completed_at timestamptz not null default now());
alter table student_preview_profile_private.completed enable row level security;
create table public.student_preview_profile_requests_v1(id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users(id) on delete cascade,reason text not null check(length(trim(reason)) between 5 and 1000),status text not null default 'pending' check(status in ('pending','approved','rejected','used','cancelled')),created_at timestamptz not null default now(),reviewed_at timestamptz,reviewed_by uuid references auth.users(id),review_note text,used_at timestamptz);
create unique index student_preview_profile_one_open on public.student_preview_profile_requests_v1(user_id) where status in ('pending','approved');
create index student_preview_profile_req_user_date on public.student_preview_profile_requests_v1(user_id,created_at desc);
create index student_preview_profile_req_status on public.student_preview_profile_requests_v1(status,created_at desc);
alter table public.student_preview_profile_requests_v1 enable row level security;
revoke all on public.student_preview_profile_requests_v1 from public,anon,authenticated;
grant select on public.student_preview_profile_requests_v1 to authenticated;
create policy student_preview_profile_req_read on public.student_preview_profile_requests_v1 for select to authenticated using(user_id=(select auth.uid()) or ((select public.student_preview_admin_access_v1())->'permissions' ? 'profiles'));
alter publication supabase_realtime add table public.student_preview_profile_requests_v1;
-- This guard does not touch legacy users who haven't completed Preview onboarding.
create function student_preview_profile_private.guard() returns trigger language plpgsql security definer set search_path='' as $$begin
 if row(new.full_name,new.display_name,new.username,new.avatar_url,new.governorate,new.school_name,new.university_name,new.university,new.department,new.stage,new.requested_role) is not distinct from row(old.full_name,old.display_name,old.username,old.avatar_url,old.governorate,old.school_name,old.university_name,old.university,old.department,old.stage,old.requested_role) then return new;end if;
 if old.id=auth.uid() and student_admin_private.is_admin() then return new;end if;
 if exists(select 1 from student_preview_profile_private.completed where user_id=old.id) and exists(select 1 from student_identity_private.identity_state where user_id=old.id and identity_locked_until>statement_timestamp()) then raise exception 'profile_identity_locked' using errcode='42501';end if;return new;
end$$;
revoke all on function student_preview_profile_private.guard() from public,anon,authenticated;
create trigger aa_student_preview_profile_guard before update on public.profiles for each row execute function student_preview_profile_private.guard();
create function public.student_preview_my_profile_v1() returns jsonb language plpgsql stable security definer set search_path='' as $$declare me uuid:=auth.uid();p public.profiles%rowtype;st student_identity_private.identity_state%rowtype;c timestamptz;own boolean;complete boolean;begin
 if me is null then raise exception 'unauthorized' using errcode='42501';end if;select * into p from public.profiles where id=me;if not found then raise exception 'profile_not_found';end if;select * into st from student_identity_private.identity_state where user_id=me;select completed_at into c from student_preview_profile_private.completed where user_id=me;own:=student_admin_private.is_admin();
 complete:=c is not null and student_identity_private.identity_complete(p.full_name,p.username,p.governorate,st.gender,p.requested_role,p.avatar_url) and length(trim(coalesce(p.school_name,'')))>=2;
 return jsonb_build_object('id',p.id,'username',p.username,'full_name',p.full_name,'role',p.role,'governorate',p.governorate,'avatar_url',p.avatar_url,'profile_completed_at',p.profile_completed_at,'requested_role',p.requested_role,'gender',st.gender,'school_name',p.school_name,'university_name',p.university_name,'university',p.university,'department',p.department,'stage',p.stage,'lab_details_completed_at',c,'lab_profile_edit_at',case when own then null else st.identity_locked_until end,'requires_setup',not own and not complete,'owner_exempt',own);
end$$;
create function public.student_preview_save_profile_v1(p_name text,p_username text,p_province text,p_gender text,p_school text,p_university text,p_department text,p_stage text,p_role text,p_avatar text) returns void language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid();old public.profiles%rowtype;st student_identity_private.identity_state%rowtype;ap uuid;uname text:=lower(trim(p_username));province text:=case when p_province='القادسية' then 'الديوانية' else p_province end;owner boolean;selected_role text;begin
 if me is null then raise exception 'unauthorized' using errcode='42501';end if;
 select * into old from public.profiles where id=me for update;if not found then raise exception 'profile_not_found';end if;
 insert into student_identity_private.identity_state(user_id,requires_identity_v2) values(me,false) on conflict(user_id) do nothing;
 select * into st from student_identity_private.identity_state where user_id=me for update;owner:=student_admin_private.is_admin();selected_role:=case when old.role in ('teacher','instructor','professor') then 'teacher' else p_role end;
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
create function public.student_preview_request_profile_edit_v1(p_reason text) returns uuid language plpgsql security definer set search_path='' as $$declare me uuid:=auth.uid();id uuid;locked timestamptz;begin
 if me is null then raise exception 'unauthorized' using errcode='42501';end if;
 perform 1 from public.profiles where public.profiles.id=me for update;select identity_locked_until into locked from student_identity_private.identity_state where user_id=me;
 if student_admin_private.is_admin() or locked is null or locked<=statement_timestamp() then raise exception 'يمكنك تعديل بياناتك مباشرة';end if;
 if coalesce(length(trim(p_reason)),0) not between 5 and 1000 then raise exception 'اكتب سبباً واضحاً للطلب';end if;
 if exists(select 1 from public.student_preview_profile_requests_v1 where user_id=me and status in ('pending','approved')) then raise exception 'لديك طلب قائم بالفعل';end if;
 insert into public.student_preview_profile_requests_v1(user_id,reason) values(me,trim(p_reason)) returning student_preview_profile_requests_v1.id into id;return id;
end$$;
create function public.student_preview_review_profile_edit_v1(p_request uuid,p_approve boolean,p_note text) returns void language plpgsql security definer set search_path='' as $$declare me uuid:=auth.uid();u uuid;begin
 perform student_preview_admin_private.require('profiles');if p_approve is null or length(coalesce(p_note,''))>500 then raise exception 'invalid_request';end if;
 select user_id into u from public.student_preview_profile_requests_v1 where id=p_request and status='pending';if not found or u=me then raise exception 'الطلب غير متاح';end if;
 perform 1 from public.profiles where id=u for update;
 update public.student_preview_profile_requests_v1 set status=case when p_approve then 'approved' else 'rejected' end,reviewed_at=statement_timestamp(),reviewed_by=me,review_note=nullif(trim(p_note),'') where id=p_request and status='pending';if not found then raise exception 'تمت مراجعة الطلب مسبقاً';end if;
 perform student_preview_admin_private.audit(case when p_approve then 'approve_profile_edit' else 'reject_profile_edit' end,'profile_request',p_request::text);
end$$;
create function public.student_preview_profile_metrics_v1() returns integer language plpgsql stable security definer set search_path='' as $$begin perform student_preview_admin_private.require('profiles');return (select count(*)::int from public.student_preview_profile_requests_v1 where status='pending');end$$;
revoke all on function public.student_preview_my_profile_v1(),public.student_preview_save_profile_v1(text,text,text,text,text,text,text,text,text,text),public.student_preview_request_profile_edit_v1(text),public.student_preview_review_profile_edit_v1(uuid,boolean,text),public.student_preview_profile_metrics_v1() from public,anon;
grant execute on function public.student_preview_my_profile_v1(),public.student_preview_save_profile_v1(text,text,text,text,text,text,text,text,text,text),public.student_preview_request_profile_edit_v1(text),public.student_preview_review_profile_edit_v1(uuid,boolean,text),public.student_preview_profile_metrics_v1() to authenticated;
-- New features are controlled from the same Preview-only admin flags. Mandatory onboarding is not bypassed by hiding a menu.
insert into public.student_preview_flags_v1(feature_key,name,state) values('profile','الملف الشخصي','active'),('speech','النطق','active'),('daily_review','المراجعة اليومية','active'),('profile_edit_requests','طلب تعديل الملف','active') on conflict(feature_key) do nothing;

-- The true existing owner may publish digital goods without a separate seller ID request.
alter table public.student_preview_market_items add column seller_admin boolean not null default false;
create or replace function student_preview_market_private.storage_access(b text,p text,a text) returns boolean language sql stable security definer set search_path='' as $$
 select student_preview_market_private.active() and case when a='insert' then split_part(p,'/',1)=auth.uid()::text and length(p)<300 and (b<>'student-preview-market-files' or student_admin_private.is_admin() or exists(select 1 from public.student_preview_market_verifications where user_id=auth.uid() and status='approved'))
 when a='read' then case b when 'student-preview-market-images' then split_part(p,'/',1)=auth.uid()::text or exists(select 1 from public.student_preview_market_items i where i.image_path=p and i.status in('active','reserved','sold')) or student_admin_private.is_admin() and exists(select 1 from public.student_preview_market_items i where i.image_path=p)
 when 'student-preview-market-id' then split_part(p,'/',1)=auth.uid()::text or student_admin_private.is_admin() and exists(select 1 from public.student_preview_market_verifications v where v.document_path=p)
 when 'student-preview-market-receipts' then split_part(p,'/',1)=auth.uid()::text or exists(select 1 from public.student_preview_market_orders o where o.receipt_path=p and (o.seller_id=auth.uid() or student_admin_private.is_admin()))
 when 'student-preview-market-files' then split_part(p,'/',1)=auth.uid()::text or exists(select 1 from public.student_preview_market_delivery d join public.student_preview_market_orders o on o.item_id=d.item_id where d.file_path=p and o.buyer_id=auth.uid() and o.status='released') else false end else false end
$$;
create or replace function public.student_preview_market_publish_live(p_kind text,p_title text,p_description text,p_price integer,p_image text,p_file text default null,p_filename text default null,p_name text default null,p_service text default null,p_reference text default null,p_accept boolean default false) returns uuid language plpgsql security definer set search_path='' as $$declare me uuid:=auth.uid();item uuid;begin
 if not student_preview_market_private.active() or p_accept is distinct from true then raise exception 'يجب الموافقة على قواعد البيع';end if;
 if p_kind not in('physical','digital') or p_kind is null then raise exception 'نوع غير صالح';end if;
 if split_part(p_image,'/',1)<>me::text or not exists(select 1 from storage.objects where bucket_id='student-preview-market-images' and name=p_image) then raise exception 'صورة المنتج مطلوبة';end if;
 if p_kind='digital' then
 if not student_admin_private.is_admin() and not exists(select 1 from public.student_preview_market_verifications where user_id=me and status='approved' and live_consent_at is not null) then raise exception 'يلزم توثيق الهوية وموافقة الإدارة';end if;
 if p_file is null or split_part(p_file,'/',1)<>me::text or not exists(select 1 from storage.objects where bucket_id='student-preview-market-files' and name=p_file) then raise exception 'ملف المنتج مطلوب';end if;
 if coalesce(length(trim(p_name)),0) not between 2 and 100 or coalesce(length(trim(p_service)),0) not between 2 and 60 or not student_preview_market_private.valid_transfer(p_reference) or p_filename is null or length(p_filename)>180 then raise exception 'بيانات حساب التحويل غير صالحة';end if;
 -- Do not accept full payment card details elsewhere in recipient fields.
 if concat(p_name,' ',p_service) ~ '[0-9]{12,}' then raise exception 'لا تدخل رقم بطاقة مصرفية';end if;
 end if;
 insert into public.student_preview_market_items(seller_id,kind,title,description,price_iqd,image_path,demo,seller_admin) values(me,p_kind,trim(p_title),trim(p_description),p_price,p_image,false,student_admin_private.is_admin()) returning id into item;
 if p_kind='digital' then insert into public.student_preview_market_delivery(item_id,seller_id,file_path,file_name,recipient_name,test_card_last4,transfer_service,transfer_reference) values(item,me,p_file,p_filename,trim(p_name),null,trim(p_service),upper(regexp_replace(trim(p_reference),'[[:space:]-]','','g')));end if;return item;end$$;
create or replace function public.student_preview_market_reserve_live(p_item uuid,p_accept boolean) returns uuid language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); it public.student_preview_market_items%rowtype; new_order uuid;
begin
 if not student_preview_market_private.active() or p_accept is distinct from true then raise exception 'Authentication required';end if;
 select * into it from public.student_preview_market_items where id=p_item for update;
 if not found or it.demo or it.kind<>'digital' or it.seller_id=me then raise exception 'المنتج غير متاح';end if;
 if it.status='reserved' then
  update public.student_preview_market_orders set status='cancelled',resolution='انتهت مهلة الدفع',updated_at=now() where item_id=it.id and status='waiting_payment' and expires_at<now();
  if found then update public.student_preview_market_items set status='active' where id=it.id; it.status:='active';end if;
 end if;
 if it.status<>'active' or not (exists(select 1 from public.student_preview_market_verifications where user_id=it.seller_id and status='approved' and live_consent_at is not null) or exists(select 1 from public.profiles p join public.admin_users a on a.user_id=p.id join auth.users u on u.id=p.id where p.id=it.seller_id and p.role='admin' and a.role='admin' and (u.banned_until is null or u.banned_until<=now()))) then raise exception 'المنتج محجوز أو غير متاح';end if;
 insert into public.student_preview_market_orders(item_id,buyer_id,seller_id,price_iqd,title,live) values(it.id,me,it.seller_id,it.price_iqd,it.title,true) returning id into new_order;
 update public.student_preview_market_items set status='reserved' where id=it.id;
 return new_order;
end$$;

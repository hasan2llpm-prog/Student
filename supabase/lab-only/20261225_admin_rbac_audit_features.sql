
-- Student Lab only. Existing admin_users retains the owner role; staff privilege sets are explicit.
create table public.lab_staff_roles(
 user_id uuid primary key references auth.users(id) on delete cascade,
 role text not null check(role in('moderator','support','editor')),
 granted_by uuid references auth.users(id), granted_at timestamptz not null default now()
);
alter table public.lab_staff_roles enable row level security;
revoke all on public.lab_staff_roles from public,anon,authenticated;
grant select on public.lab_staff_roles to authenticated;
create policy staff_roles_read on public.lab_staff_roles for select to authenticated using(user_id=(select auth.uid()) or (select lab_private.is_admin()));
create function lab_private.staff_role() returns text language sql stable security definer set search_path='' as $$
select case when lab_private.is_admin() then 'owner' else (select role from public.lab_staff_roles where user_id=auth.uid()) end
$$;
create function lab_private.staff_permissions() returns text[] language sql stable security definer set search_path='' as $$
 select case lab_private.staff_role()
 when 'owner' then array['overview','users','reports','profiles','market','flags','audit','errors','content','notices','settings','roles','export']
 when 'moderator' then array['overview','users','reports','content']
 when 'support' then array['overview','users','profiles','errors','notices']
 when 'editor' then array['overview','content']
 else array[]::text[] end
$$;
create function lab_private.staff_has(p_permission text) returns boolean language sql stable security definer set search_path='' as $$select auth.uid() is not null and p_permission=any(lab_private.staff_permissions())$$;
create function public.lab_admin_access() returns jsonb language sql stable set search_path='' as $$select jsonb_build_object('role',lab_private.staff_role(),'permissions',lab_private.staff_permissions())$$;
revoke all on function lab_private.staff_role(),lab_private.staff_permissions(),lab_private.staff_has(text),public.lab_admin_access() from public,anon;
grant execute on function lab_private.staff_role(),lab_private.staff_permissions(),lab_private.staff_has(text),public.lab_admin_access() to authenticated;

create table public.lab_admin_audit(
 id bigint generated always as identity primary key, actor_id uuid references auth.users(id) on delete set null,
 actor_role text not null, action text not null, object_type text not null, object_id text,
 details jsonb not null default '{}'::jsonb, created_at timestamptz not null default now()
);
create index lab_admin_audit_date on public.lab_admin_audit(created_at desc);
alter table public.lab_admin_audit enable row level security;
revoke all on public.lab_admin_audit from public,anon,authenticated;
grant select on public.lab_admin_audit to authenticated;
create policy lab_admin_audit_read on public.lab_admin_audit for select to authenticated using((select lab_private.staff_has('audit')));
create function lab_private.log_admin(p_action text,p_type text,p_id text,p_details jsonb default '{}'::jsonb) returns void language plpgsql security definer set search_path='' as $$
begin
 if lab_private.staff_role() is null then return;end if;
 insert into public.lab_admin_audit(actor_id,actor_role,action,object_type,object_id,details) values(auth.uid(),lab_private.staff_role(),p_action,p_type,p_id,coalesce(p_details,'{}'::jsonb));
end$$;
revoke all on function lab_private.log_admin(text,text,text,jsonb) from public,anon,authenticated;
create function lab_private.staff_set(p_user uuid,p_role text) returns void language plpgsql security definer set search_path='' as $$
begin
 if not lab_private.staff_has('roles') or p_user=auth.uid() or exists(select 1 from public.admin_users where user_id=p_user) then raise exception 'غير مصرح بتغيير هذا الحساب';end if;
 if not exists(select 1 from public.profiles where id=p_user) then raise exception 'الحساب غير موجود';end if;
 if p_role is null or p_role='none' then delete from public.lab_staff_roles where user_id=p_user;perform lab_private.log_admin('revoke_staff','staff',p_user::text);
 elsif p_role in('moderator','support','editor') then insert into public.lab_staff_roles(user_id,role,granted_by) values(p_user,p_role,auth.uid()) on conflict(user_id) do update set role=excluded.role,granted_by=excluded.granted_by,granted_at=now();perform lab_private.log_admin('assign_staff','staff',p_user::text,jsonb_build_object('role',p_role));
 else raise exception 'دور غير صالح';end if;
end$$;
create function public.lab_admin_set_staff(p_user uuid,p_role text) returns void language sql set search_path='' as $$select lab_private.staff_set(p_user,p_role)$$;
revoke all on function lab_private.staff_set(uuid,text),public.lab_admin_set_staff(uuid,text) from public,anon;
grant execute on function lab_private.staff_set(uuid,text),public.lab_admin_set_staff(uuid,text) to authenticated;

-- Staff only receives the required data/action, never global administrator status.
create policy lab_staff_profiles_read on public.profiles for select to authenticated using((select lab_private.staff_has('users')));
create policy lab_staff_report_read on public.lab_chat_reports for select to authenticated using((select lab_private.staff_has('reports')));
create policy lab_staff_profile_request_read on public.lab_profile_edit_requests for select to authenticated using((select lab_private.staff_has('profiles')));
create or replace function lab_private.review_report(report uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 if not lab_private.staff_has('reports') then raise exception 'غير مصرح' using errcode='42501';end if;
 update public.lab_chat_reports set status='reviewed',reviewed_at=now() where id=report and status='pending';
 if not found then raise exception 'البلاغ غير متاح';end if;
 perform lab_private.log_admin('review_report','chat_report',report::text);
end$$;
create or replace function lab_private.profile_review_edit(p_request uuid,p_approve boolean,p_note text) returns void language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); req public.lab_profile_edit_requests%rowtype;
begin
 if not lab_private.staff_has('profiles') then raise exception 'غير مصرح';end if;
 select * into req from public.lab_profile_edit_requests where id=p_request and status='pending';
 if not found or req.user_id=me then raise exception 'لا يمكنك مراجعة طلبك أو طلب غير موجود';end if;
 perform 1 from public.profiles where id=req.user_id for update;
 update public.lab_profile_edit_requests set status=case when p_approve then 'approved' else 'rejected' end,reviewed_at=now(),reviewed_by=me,review_note=nullif(left(trim(p_note),500),'') where id=p_request and status='pending';
 if not found then raise exception 'تمت مراجعة الطلب مسبقاً';end if;
 perform lab_private.log_admin(case when p_approve then 'approve_profile_edit' else 'reject_profile_edit' end,'profile_request',p_request::text);
end$$;
-- Audit marketplace administrative decisions without storing private identity, receipt, or payment details.
create function lab_private.audit_market_admin() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if lab_private.staff_has('market') then
  if tg_table_name='lab_market_verifications' and old.status is distinct from new.status and new.status in('approved','rejected') then
   perform lab_private.log_admin('review_identity','market_verification',new.user_id::text,jsonb_build_object('status',new.status));
  elsif tg_table_name='lab_market_orders' and old.status='disputed' and new.status in('released','cancelled') and new.reviewed_by=auth.uid() then
   perform lab_private.log_admin('resolve_dispute','market_order',new.id::text,jsonb_build_object('status',new.status));
  elsif tg_table_name='lab_market_items' and old.status is distinct from new.status and new.status='hidden' then
   perform lab_private.log_admin('hide_listing','market_item',new.id::text);
  end if;
 end if;
 return new;
end$$;
revoke all on function lab_private.audit_market_admin() from public,anon,authenticated;
create trigger lab_market_verify_audit after update on public.lab_market_verifications for each row execute function lab_private.audit_market_admin();
create trigger lab_market_order_audit after update on public.lab_market_orders for each row execute function lab_private.audit_market_admin();
create trigger lab_market_item_audit after update on public.lab_market_items for each row execute function lab_private.audit_market_admin();

-- State is null until explicitly configured: legacy preview behavior is preserved. Rooms are excluded.
alter table public.feature_flags add column if not exists lab_state text check(lab_state in('active','hidden','coming_soon','scheduled'));
alter table public.feature_flags add column if not exists lab_message text;
grant select(lab_state,lab_message,release_at,description) on public.feature_flags to authenticated;
revoke update on public.feature_flags from authenticated,anon;
revoke update(enabled,name,description,release_at,lab_state,lab_message) on public.feature_flags from authenticated,anon;
insert into public.feature_flags(feature_key,name,enabled) 
select x.key,x.title,true from (values('game_hub','ساحة التحديات'),('entertainment','التسلية التعليمية'),('grammar','القواعد'),('verbs','الأفعال'),('skills','مهارات اللغة'),('file_reader','قارئ الملفات')) x(key,title)
where not exists(select 1 from public.feature_flags f where f.feature_key=x.key);
create function lab_private.admin_set_feature(p_id bigint,p_state text,p_message text,p_release timestamptz,p_name text) returns void language plpgsql security definer set search_path='' as $$
declare k text;
begin
 if not lab_private.staff_has('flags') then raise exception 'غير مصرح';end if;
 select feature_key into k from public.feature_flags where id=p_id for update;
 if not found or k ~* '(room|voice|diamond|wallet|gem)' then raise exception 'الميزة غير متاحة للتحكم هنا';end if;
 if p_state not in('active','hidden','coming_soon','scheduled') or p_state is null or coalesce(length(trim(p_name)),0) not between 1 and 100 or length(coalesce(p_message,''))>500 then raise exception 'إعداد غير صالح';end if;
 if p_state='scheduled' and (p_release is null or p_release<=now()) then raise exception 'اختر تاريخ إطلاق مستقبلي';end if;
 update public.feature_flags set lab_state=p_state,enabled=(p_state='active'),lab_message=nullif(trim(p_message),''),release_at=case when p_state='scheduled' then p_release else null end,name=trim(p_name),updated_at=now() where id=p_id;
 perform lab_private.log_admin('feature_state','feature',k,jsonb_build_object('state',p_state,'release_at',p_release));
end$$;
create function public.lab_admin_set_feature(p_id bigint,p_state text,p_message text,p_release timestamptz,p_name text) returns void language sql set search_path='' as $$select lab_private.admin_set_feature(p_id,p_state,p_message,p_release,p_name)$$;
revoke all on function lab_private.admin_set_feature(bigint,text,text,timestamptz,text),public.lab_admin_set_feature(bigint,text,text,timestamptz,text) from public,anon;
grant execute on function lab_private.admin_set_feature(bigint,text,text,timestamptz,text),public.lab_admin_set_feature(bigint,text,text,timestamptz,text) to authenticated;
create function public.lab_server_time() returns timestamptz language sql stable set search_path='' as $$select now()$$;
revoke all on function public.lab_server_time() from public,anon;grant execute on function public.lab_server_time() to authenticated;


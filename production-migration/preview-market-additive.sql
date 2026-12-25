
-- Student Preview only. Payment simulation: no real card data or identity documents. No changes to legacy store.
create table public.student_preview_market_verifications(
 user_id uuid primary key references auth.users(id) on delete cascade,
 document_path text not null, status text not null default 'pending' check(status in('pending','approved','rejected')),
 submitted_at timestamptz not null default now(), reviewed_at timestamptz, reviewed_by uuid references auth.users(id), reason text
);
create table public.student_preview_market_items(
 id uuid primary key default gen_random_uuid(), seller_id uuid not null references auth.users(id) on delete cascade,
 kind text not null check(kind in('physical','digital')), title text not null check(length(title) between 2 and 100),
 description text not null check(length(description) between 2 and 1500), price_iqd integer not null check(price_iqd between 1 and 100000000),
 image_path text not null unique, status text not null default 'active' check(status in('active','reserved','sold','hidden')),
 demo boolean not null default true, created_at timestamptz not null default now()
);
create table public.student_preview_market_delivery(
 item_id uuid primary key references public.student_preview_market_items(id) on delete cascade,
 seller_id uuid not null references auth.users(id), file_path text not null unique, file_name text not null,
 recipient_name text not null check(length(recipient_name) between 2 and 100),
 test_card_last4 text not null check(test_card_last4 ~ '^[0-9]{4}$')
);
create table public.student_preview_market_orders(
 id uuid primary key default gen_random_uuid(), item_id uuid not null references public.student_preview_market_items(id),
 buyer_id uuid not null references auth.users(id), seller_id uuid not null references auth.users(id),
 price_iqd integer not null, title text not null, status text not null default 'waiting_payment' check(status in('waiting_payment','paid','disputed','released','cancelled')),
 receipt_path text unique, dispute_reason text, resolution text, reviewed_by uuid references auth.users(id),
 created_at timestamptz not null default now(), expires_at timestamptz not null default (now()+interval '30 minutes'), updated_at timestamptz not null default now(),
 check(buyer_id<>seller_id)
);
create unique index student_preview_market_one_active_order on public.student_preview_market_orders(item_id) where status in('waiting_payment','paid','disputed','released');
create index student_preview_market_items_status_time on public.student_preview_market_items(status,created_at desc);
create index student_preview_market_items_seller on public.student_preview_market_items(seller_id);
create index student_preview_market_orders_buyer on public.student_preview_market_orders(buyer_id,created_at desc);
create index student_preview_market_orders_seller on public.student_preview_market_orders(seller_id,created_at desc);
create index student_preview_market_orders_status on public.student_preview_market_orders(status,created_at desc);
alter table public.student_preview_market_verifications enable row level security;
alter table public.student_preview_market_items enable row level security;
alter table public.student_preview_market_delivery enable row level security;
alter table public.student_preview_market_orders enable row level security;
revoke all on public.student_preview_market_verifications,public.student_preview_market_items,public.student_preview_market_delivery,public.student_preview_market_orders from public,anon,authenticated;
grant select on public.student_preview_market_verifications,public.student_preview_market_items,public.student_preview_market_orders to authenticated;
create policy student_preview_market_verification_read on public.student_preview_market_verifications for select to authenticated using(user_id=(select auth.uid()) or (select public.student_is_dashboard_admin_v1()));
create policy student_preview_market_item_read on public.student_preview_market_items for select to authenticated using(status in('active','reserved','sold') or seller_id=(select auth.uid()) or (select public.student_is_dashboard_admin_v1()));
create policy student_preview_market_order_read on public.student_preview_market_orders for select to authenticated using(buyer_id=(select auth.uid()) or seller_id=(select auth.uid()) or (select public.student_is_dashboard_admin_v1()));
-- Delivery metadata should never include a usable PAN. Only seller or order participants can see it; file bytes are gated separately.
-- No client SELECT on delivery metadata; only the narrow RPC below exposes released files.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values
 ('student-preview-market-images','student-preview-market-images',false,5242880,array['image/jpeg','image/png','image/webp']),
 ('student-preview-market-files','student-preview-market-files',false,20971520,array['application/pdf','text/plain','image/jpeg','image/png','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/zip']),
 ('student-preview-market-id','student-preview-market-id',false,5242880,array['image/jpeg','image/png','image/webp']),
 ('student-preview-market-receipts','student-preview-market-receipts',false,5242880,array['image/jpeg','image/png','image/webp','application/pdf']);
create schema student_preview_market_private;
revoke all on schema student_preview_market_private from public,anon,authenticated;
grant usage on schema student_preview_market_private to authenticated;
create function student_preview_market_private.active() returns boolean language sql stable security definer set search_path='' as $$select auth.uid() is not null and exists(select 1 from auth.users where id=auth.uid() and (banned_until is null or banned_until<=now()))$$;
create function student_preview_market_private.storage_access(b text,p text,a text) returns boolean language sql stable security definer set search_path='' as $$
 select student_preview_market_private.active() and case when a='insert' then split_part(p,'/',1)=auth.uid()::text and length(p)<300 and (b<>'student-preview-market-files' or exists(select 1 from public.student_preview_market_verifications where user_id=auth.uid() and status='approved'))
 when a='read' then case b when 'student-preview-market-images' then split_part(p,'/',1)=auth.uid()::text or exists(select 1 from public.student_preview_market_items i where i.image_path=p and i.status in('active','reserved','sold')) or student_admin_private.is_admin() and exists(select 1 from public.student_preview_market_items i where i.image_path=p)
 when 'student-preview-market-id' then split_part(p,'/',1)=auth.uid()::text or student_admin_private.is_admin() and exists(select 1 from public.student_preview_market_verifications v where v.document_path=p)
 when 'student-preview-market-receipts' then split_part(p,'/',1)=auth.uid()::text or exists(select 1 from public.student_preview_market_orders o where o.receipt_path=p and (o.seller_id=auth.uid() or student_admin_private.is_admin()))
 when 'student-preview-market-files' then split_part(p,'/',1)=auth.uid()::text or exists(select 1 from public.student_preview_market_delivery d join public.student_preview_market_orders o on o.item_id=d.item_id where d.file_path=p and o.buyer_id=auth.uid() and o.status='released') else false end else false end
$$;
revoke all on all functions in schema student_preview_market_private from public,anon,authenticated;
grant execute on function student_preview_market_private.active(),student_preview_market_private.storage_access(text,text,text) to authenticated;
create policy student_preview_market_insert on storage.objects for insert to authenticated with check(bucket_id in('student-preview-market-images','student-preview-market-files','student-preview-market-id','student-preview-market-receipts') and student_preview_market_private.storage_access(bucket_id,name,'insert'));
create policy student_preview_market_read on storage.objects for select to authenticated using(bucket_id in('student-preview-market-images','student-preview-market-files','student-preview-market-id','student-preview-market-receipts') and student_preview_market_private.storage_access(bucket_id,name,'read'));
create policy student_preview_market_insert_guard on storage.objects as restrictive for insert to authenticated with check(bucket_id not in('student-preview-market-images','student-preview-market-files','student-preview-market-id','student-preview-market-receipts') or student_preview_market_private.storage_access(bucket_id,name,'insert'));
create policy student_preview_market_read_guard on storage.objects as restrictive for select to authenticated using(bucket_id not in('student-preview-market-images','student-preview-market-files','student-preview-market-id','student-preview-market-receipts') or student_preview_market_private.storage_access(bucket_id,name,'read'));
create policy student_preview_market_update_guard on storage.objects as restrictive for update to authenticated using(bucket_id not in('student-preview-market-images','student-preview-market-files','student-preview-market-id','student-preview-market-receipts')) with check(bucket_id not in('student-preview-market-images','student-preview-market-files','student-preview-market-id','student-preview-market-receipts'));
create policy student_preview_market_delete_guard on storage.objects as restrictive for delete to authenticated using(bucket_id not in('student-preview-market-images','student-preview-market-files','student-preview-market-id','student-preview-market-receipts'));
create policy student_preview_market_item_active on public.student_preview_market_items as restrictive for select to authenticated using((select student_preview_market_private.active()));
create policy student_preview_market_order_active on public.student_preview_market_orders as restrictive for select to authenticated using((select student_preview_market_private.active()));
create policy student_preview_market_verification_active on public.student_preview_market_verifications as restrictive for select to authenticated using((select student_preview_market_private.active()));
-- All transitions are server-authorized and atomic. A physical listing requires no verification.
create function public.student_preview_market_verify(p_path text) returns void language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid();
begin
 if not student_preview_market_private.active() then raise exception 'Authentication required'; end if;
 if split_part(p_path,'/',1)<>me::text or not exists(select 1 from storage.objects where bucket_id='student-preview-market-id' and name=p_path) then raise exception 'ارفع مستند الاختبار أولاً'; end if;
 insert into public.student_preview_market_verifications(user_id,document_path) values(me,p_path)
 on conflict(user_id) do update set document_path=excluded.document_path,status='pending',submitted_at=now(),reviewed_at=null,reviewed_by=null,reason=null
 where public.student_preview_market_verifications.status='rejected';
 if not found then raise exception 'يوجد طلب توثيق سابق'; end if;
end$$;
create function public.student_preview_market_review_id(p_user uuid,p_approve boolean,p_reason text) returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not student_admin_private.is_admin() or auth.uid()=p_user then raise exception 'غير مصرح'; end if;
 update public.student_preview_market_verifications set status=case when p_approve then 'approved' else 'rejected' end,reviewed_at=now(),reviewed_by=auth.uid(),reason=left(p_reason,500) where user_id=p_user and status='pending' and (p_approve or length(trim(coalesce(p_reason,'')))>=2);
 if not found then raise exception 'الطلب غير متاح';end if;
 perform student_preview_admin_private.audit('review_identity','market_verification',p_user::text,jsonb_build_object('approved',p_approve));
end$$;
create function public.student_preview_market_publish(p_kind text,p_title text,p_description text,p_price integer,p_image text,p_file text default null,p_filename text default null,p_name text default null,p_last4 text default null) returns uuid language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); item uuid;
begin
 if not student_preview_market_private.active() then raise exception 'Authentication required'; end if;
 if p_kind not in('physical','digital') or p_kind is null then raise exception 'نوع غير صالح'; end if;
 if split_part(p_image,'/',1)<>me::text or not exists(select 1 from storage.objects where bucket_id='student-preview-market-images' and name=p_image) then raise exception 'صورة المنتج مطلوبة'; end if;
 if p_kind='digital' then
  if not exists(select 1 from public.student_preview_market_verifications where user_id=me and status='approved') then raise exception 'يلزم توثيق البائع وموافقة الإدارة';end if;
  if p_file is null or split_part(p_file,'/',1)<>me::text or not exists(select 1 from storage.objects where bucket_id='student-preview-market-files' and name=p_file) then raise exception 'ملف المنتج مطلوب';end if;
  if p_name is null or p_last4 is null or p_last4 !~ '^[0-9]{4}$' or p_filename is null or length(p_filename)>180 then raise exception 'بيانات التحويل التجريبي مطلوبة';end if;
 end if;
 insert into public.student_preview_market_items(seller_id,kind,title,description,price_iqd,image_path) values(me,p_kind,trim(p_title),trim(p_description),p_price,p_image) returning id into item;
 if p_kind='digital' then insert into public.student_preview_market_delivery values(item,me,p_file,p_filename,trim(p_name),p_last4);end if;
 return item;
end$$;
create function public.student_preview_market_reserve(p_item uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); it public.student_preview_market_items%rowtype; new_order uuid;
begin
 if not student_preview_market_private.active() then raise exception 'Authentication required';end if;
 select * into it from public.student_preview_market_items where id=p_item for update;
 if not found or it.kind<>'digital' or it.seller_id=me then raise exception 'المنتج غير متاح';end if;
 if it.status='reserved' then
  update public.student_preview_market_orders set status='cancelled',resolution='انتهت مهلة الدفع',updated_at=now() where item_id=it.id and status='waiting_payment' and expires_at<now();
  if found then update public.student_preview_market_items set status='active' where id=it.id; it.status:='active';end if;
 end if;
 if it.status<>'active' or not exists(select 1 from public.student_preview_market_verifications where user_id=it.seller_id and status='approved') then raise exception 'المنتج محجوز أو غير متاح';end if;
 insert into public.student_preview_market_orders(item_id,buyer_id,seller_id,price_iqd,title) values(it.id,me,it.seller_id,it.price_iqd,it.title) returning id into new_order;
 update public.student_preview_market_items set status='reserved' where id=it.id;
 return new_order;
end$$;
create function public.student_preview_market_action(p_order uuid,p_action text,p_value text default null) returns void language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); o public.student_preview_market_orders%rowtype; it public.student_preview_market_items%rowtype;
begin
 if not student_preview_market_private.active() then raise exception 'Authentication required';end if;
 select i.* into it from public.student_preview_market_items i join public.student_preview_market_orders r on r.item_id=i.id where r.id=p_order for update of i;
 if not found then raise exception 'الطلب غير متاح';end if;
 select * into o from public.student_preview_market_orders where id=p_order for update;
 if p_action='paid' and me=o.buyer_id and o.status='waiting_payment' and o.expires_at>now() then
  if p_value is null or split_part(p_value,'/',1)<>me::text or not exists(select 1 from storage.objects where bucket_id='student-preview-market-receipts' and name=p_value) then raise exception 'ارفع إيصال الاختبار أولاً';end if;
  update public.student_preview_market_orders set status='paid',receipt_path=p_value,updated_at=now() where id=o.id;
 elsif p_action='cancel' and me in(o.buyer_id,o.seller_id) and o.status='waiting_payment' then
  update public.student_preview_market_orders set status='cancelled',updated_at=now() where id=o.id;
  update public.student_preview_market_items set status='active' where id=it.id;
 elsif p_action='release' and me=o.seller_id and o.status='paid' then
  update public.student_preview_market_orders set status='released',resolution='أكد البائع وصول التحويل',updated_at=now() where id=o.id;
  update public.student_preview_market_items set status='sold' where id=it.id;
 elsif p_action='dispute' and me in(o.buyer_id,o.seller_id) and o.status='paid' then
  if length(trim(coalesce(p_value,'')))<5 then raise exception 'اكتب سبب النزاع';end if;
  update public.student_preview_market_orders set status='disputed',dispute_reason=left(trim(p_value),1000),updated_at=now() where id=o.id;
 elsif p_action in('admin_release','admin_cancel') and o.status='disputed' and me not in(o.buyer_id,o.seller_id) and student_admin_private.is_admin() then
  if length(trim(coalesce(p_value,'')))<5 then raise exception 'اكتب قرار الإدارة';end if;
  update public.student_preview_market_orders set status=case when p_action='admin_release' then 'released' else 'cancelled' end,resolution=left(trim(p_value),1000),reviewed_by=me,updated_at=now() where id=o.id;
  update public.student_preview_market_items set status=case when p_action='admin_release' then 'sold' else 'active' end where id=it.id;
 else raise exception 'إجراء غير مسموح أو حالة الطلب تغيرت';end if;
 if p_action in ('admin_release','admin_cancel') then perform student_preview_admin_private.audit('resolve_dispute','market_order',o.id::text,jsonb_build_object('decision',p_action));end if;
end$$;
create function public.student_preview_market_hide(p_item uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 if not student_preview_market_private.active() then raise exception 'Authentication required';end if;
 update public.student_preview_market_items set status='hidden' where id=p_item and (seller_id=auth.uid() or student_admin_private.is_admin()) and status='active';
 if not found then raise exception 'لا يمكن إخفاء منتج محجوز أو مباع';end if;
 if student_admin_private.is_admin() then perform student_preview_admin_private.audit('hide_listing','market_item',p_item::text);end if;
end$$;
revoke all on function public.student_preview_market_verify(text),public.student_preview_market_review_id(uuid,boolean,text),public.student_preview_market_publish(text,text,text,integer,text,text,text,text,text),public.student_preview_market_reserve(uuid),public.student_preview_market_action(uuid,text,text),public.student_preview_market_hide(uuid) from public,anon;
grant execute on function public.student_preview_market_verify(text),public.student_preview_market_review_id(uuid,boolean,text),public.student_preview_market_publish(text,text,text,integer,text,text,text,text,text),public.student_preview_market_reserve(uuid),public.student_preview_market_action(uuid,text,text),public.student_preview_market_hide(uuid) to authenticated;
alter publication supabase_realtime add table public.student_preview_market_items,public.student_preview_market_orders,public.student_preview_market_verifications;


-- Delivery path is NEVER returned before release, including to a disputing buyer.
create function public.student_preview_market_delivery_info(p_item uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare d public.student_preview_market_delivery%rowtype;allow_file boolean;begin
 if not student_preview_market_private.active() then raise exception 'unauthorized' using errcode='42501';end if;
 select * into d from public.student_preview_market_delivery where item_id=p_item;
 if not found or not (d.seller_id=auth.uid() or student_admin_private.is_admin() or exists(select 1 from public.student_preview_market_orders o where o.item_id=p_item and o.buyer_id=auth.uid() and o.status in ('waiting_payment','paid','disputed','released'))) then raise exception 'unauthorized' using errcode='42501';end if;
 allow_file:=d.seller_id=auth.uid() or exists(select 1 from public.student_preview_market_orders o where o.item_id=p_item and o.buyer_id=auth.uid() and o.status='released');
 return jsonb_build_object('recipient_name',d.recipient_name,'test_card_last4',d.test_card_last4,'file_path',case when allow_file then d.file_path end,'file_name',case when allow_file then d.file_name end);
end$$;
create function public.student_preview_market_sweep() returns integer language plpgsql security definer set search_path='' as $$
declare it record;n int:=0;begin if not student_preview_market_private.active() then raise exception 'unauthorized';end if;
 for it in select i.id from public.student_preview_market_items i join public.student_preview_market_orders o on o.item_id=i.id where i.status='reserved' and o.status='waiting_payment' and o.expires_at<=now() order by o.expires_at limit 50 for update of i skip locked loop
 update public.student_preview_market_orders set status='cancelled',resolution='انتهت مهلة الدفع',updated_at=now() where item_id=it.id and status='waiting_payment' and expires_at<=now();if found then update public.student_preview_market_items set status='active' where id=it.id;n:=n+1;end if;end loop;return n;end$$;
create function public.student_preview_admin_edit_market_item(p_item uuid,p_title text,p_description text,p_price int,p_reason text) returns void language plpgsql security definer set search_path='' as $$begin
 perform student_preview_admin_private.require('market');if coalesce(length(trim(p_title)),0) not between 2 and 100 or coalesce(length(trim(p_description)),0) not between 2 and 1500 or p_price is null or p_price not between 1 and 100000000 or coalesce(length(trim(p_reason)),0) not between 5 and 500 then raise exception 'invalid_listing';end if;
 update public.student_preview_market_items set title=trim(p_title),description=trim(p_description),price_iqd=p_price where id=p_item and status='active';if not found then raise exception 'not_available';end if;perform student_preview_admin_private.audit('edit_market_item','market_item',p_item::text);end$$;
create function public.student_preview_market_metrics() returns jsonb language plpgsql stable security definer set search_path='' as $$begin perform student_preview_admin_private.require('market');return jsonb_build_object('verifications',(select count(*) from public.student_preview_market_verifications where status='pending'),'disputes',(select count(*) from public.student_preview_market_orders where status='disputed'));end$$;
revoke all on function public.student_preview_market_delivery_info(uuid),public.student_preview_market_sweep(),public.student_preview_admin_edit_market_item(uuid,text,text,int,text),public.student_preview_market_metrics() from public,anon;
grant execute on function public.student_preview_market_delivery_info(uuid),public.student_preview_market_sweep(),public.student_preview_admin_edit_market_item(uuid,text,text,int,text),public.student_preview_market_metrics() to authenticated;
update public.student_preview_flags_v1 set state='active',updated_at=now() where feature_key='store' and state='coming_soon' and message='' and launch_at is null;

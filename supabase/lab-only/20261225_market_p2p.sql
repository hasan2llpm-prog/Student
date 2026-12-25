
-- Student Lab only. Payment simulation: no real card data or identity documents.
create table public.lab_market_verifications(
 user_id uuid primary key references auth.users(id) on delete cascade,
 document_path text not null, status text not null default 'pending' check(status in('pending','approved','rejected')),
 submitted_at timestamptz not null default now(), reviewed_at timestamptz, reviewed_by uuid references auth.users(id), reason text
);
create table public.lab_market_items(
 id uuid primary key default gen_random_uuid(), seller_id uuid not null references auth.users(id) on delete cascade,
 kind text not null check(kind in('physical','digital')), title text not null check(length(title) between 2 and 100),
 description text not null check(length(description) between 2 and 1500), price_iqd integer not null check(price_iqd between 1 and 100000000),
 image_path text not null, status text not null default 'active' check(status in('active','reserved','sold','hidden')),
 demo boolean not null default false, created_at timestamptz not null default now()
);
create table public.lab_market_delivery(
 item_id uuid primary key references public.lab_market_items(id) on delete cascade,
 seller_id uuid not null references auth.users(id), file_path text not null, file_name text not null,
 recipient_name text not null check(length(recipient_name) between 2 and 100),
 test_card_last4 text not null check(test_card_last4 ~ '^[0-9]{4}$')
);
create table public.lab_market_orders(
 id uuid primary key default gen_random_uuid(), item_id uuid not null references public.lab_market_items(id),
 buyer_id uuid not null references auth.users(id), seller_id uuid not null references auth.users(id),
 price_iqd integer not null, title text not null, status text not null default 'waiting_payment' check(status in('waiting_payment','paid','disputed','released','cancelled')),
 receipt_path text, dispute_reason text, resolution text, reviewed_by uuid references auth.users(id),
 created_at timestamptz not null default now(), expires_at timestamptz not null default (now()+interval '30 minutes'), updated_at timestamptz not null default now(),
 check(buyer_id<>seller_id)
);
create unique index lab_market_one_active_order on public.lab_market_orders(item_id) where status in('waiting_payment','paid','disputed','released');
create index lab_market_items_status_time on public.lab_market_items(status,created_at desc);
create index lab_market_items_seller on public.lab_market_items(seller_id);
create index lab_market_orders_buyer on public.lab_market_orders(buyer_id,created_at desc);
create index lab_market_orders_seller on public.lab_market_orders(seller_id,created_at desc);
create index lab_market_orders_status on public.lab_market_orders(status,created_at desc);
alter table public.lab_market_verifications enable row level security;
alter table public.lab_market_items enable row level security;
alter table public.lab_market_delivery enable row level security;
alter table public.lab_market_orders enable row level security;
revoke all on public.lab_market_verifications,public.lab_market_items,public.lab_market_delivery,public.lab_market_orders from anon,authenticated;
grant select on public.lab_market_verifications,public.lab_market_items,public.lab_market_delivery,public.lab_market_orders to authenticated;
create policy lab_market_verification_read on public.lab_market_verifications for select to authenticated using(user_id=(select auth.uid()) or (select lab_private.is_admin()));
create policy lab_market_item_read on public.lab_market_items for select to authenticated using(status in('active','reserved','sold') or seller_id=(select auth.uid()) or (select lab_private.is_admin()));
create policy lab_market_order_read on public.lab_market_orders for select to authenticated using(buyer_id=(select auth.uid()) or seller_id=(select auth.uid()) or (select lab_private.is_admin()));
-- Delivery metadata should never include a usable PAN. Only seller or order participants can see it; file bytes are gated separately.
create policy lab_market_delivery_read on public.lab_market_delivery for select to authenticated using(seller_id=(select auth.uid()) or exists(select 1 from public.lab_market_orders o where o.item_id=lab_market_delivery.item_id and o.buyer_id=(select auth.uid()) and o.status in('waiting_payment','paid','disputed','released')) or (select lab_private.is_admin()));
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values
 ('student-lab-market-images','student-lab-market-images',false,5242880,array['image/jpeg','image/png','image/webp']),
 ('student-lab-market-files','student-lab-market-files',false,20971520,array['application/pdf','text/plain','image/jpeg','image/png','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/zip']),
 ('student-lab-market-id','student-lab-market-id',false,5242880,array['image/jpeg','image/png','image/webp']),
 ('student-lab-market-receipts','student-lab-market-receipts',false,5242880,array['image/jpeg','image/png','image/webp','application/pdf']);
create policy lab_market_upload on storage.objects for insert to authenticated with check (
 bucket_id in('student-lab-market-images','student-lab-market-files','student-lab-market-id','student-lab-market-receipts')
 and (storage.foldername(name))[1]=(select auth.uid())::text
 and length(name)<300
 and (bucket_id<>'student-lab-market-files' or exists(select 1 from public.lab_market_verifications v where v.user_id=(select auth.uid()) and v.status='approved'))
);
create policy lab_market_image_read on storage.objects for select to authenticated using(
 bucket_id='student-lab-market-images' and ((storage.foldername(name))[1]=(select auth.uid())::text or exists(select 1 from public.lab_market_items i where i.image_path=storage.objects.name and i.status in('active','reserved','sold')))
);
create policy lab_market_id_read on storage.objects for select to authenticated using(
 bucket_id='student-lab-market-id' and ((storage.foldername(name))[1]=(select auth.uid())::text or ((select lab_private.is_admin()) and exists(select 1 from public.lab_market_verifications v where v.document_path=storage.objects.name)))
);
create policy lab_market_receipt_read on storage.objects for select to authenticated using(
 bucket_id='student-lab-market-receipts' and ((storage.foldername(name))[1]=(select auth.uid())::text or exists(select 1 from public.lab_market_orders o where o.receipt_path=storage.objects.name and (o.seller_id=(select auth.uid()) or (select lab_private.is_admin()))))
);
create policy lab_market_file_read on storage.objects for select to authenticated using(
 bucket_id='student-lab-market-files' and ((storage.foldername(name))[1]=(select auth.uid())::text or exists(select 1 from public.lab_market_delivery d join public.lab_market_orders o on o.item_id=d.item_id where d.file_path=storage.objects.name and o.buyer_id=(select auth.uid()) and o.status='released'))
);
-- All transitions are server-authorized and atomic. A physical listing requires no verification.
create function public.lab_market_verify(p_path text) returns void language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid();
begin
 if me is null then raise exception 'Authentication required'; end if;
 if split_part(p_path,'/',1)<>me::text or not exists(select 1 from storage.objects where bucket_id='student-lab-market-id' and name=p_path) then raise exception 'ارفع مستند الاختبار أولاً'; end if;
 insert into public.lab_market_verifications(user_id,document_path) values(me,p_path)
 on conflict(user_id) do update set document_path=excluded.document_path,status='pending',submitted_at=now(),reviewed_at=null,reviewed_by=null,reason=null
 where public.lab_market_verifications.status='rejected';
 if not found then raise exception 'يوجد طلب توثيق سابق'; end if;
end$$;
create function public.lab_market_review_id(p_user uuid,p_approve boolean,p_reason text) returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not lab_private.is_admin() or auth.uid()=p_user then raise exception 'غير مصرح'; end if;
 update public.lab_market_verifications set status=case when p_approve then 'approved' else 'rejected' end,reviewed_at=now(),reviewed_by=auth.uid(),reason=left(p_reason,500) where user_id=p_user and status='pending';
 if not found then raise exception 'الطلب غير متاح';end if;
end$$;
create function public.lab_market_publish(p_kind text,p_title text,p_description text,p_price integer,p_image text,p_file text default null,p_filename text default null,p_name text default null,p_last4 text default null) returns uuid language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); item uuid;
begin
 if me is null then raise exception 'Authentication required'; end if;
 if p_kind not in('physical','digital') or p_kind is null then raise exception 'نوع غير صالح'; end if;
 if split_part(p_image,'/',1)<>me::text or not exists(select 1 from storage.objects where bucket_id='student-lab-market-images' and name=p_image) then raise exception 'صورة المنتج مطلوبة'; end if;
 if p_kind='digital' then
  if not exists(select 1 from public.lab_market_verifications where user_id=me and status='approved') then raise exception 'يلزم توثيق البائع وموافقة الإدارة';end if;
  if p_file is null or split_part(p_file,'/',1)<>me::text or not exists(select 1 from storage.objects where bucket_id='student-lab-market-files' and name=p_file) then raise exception 'ملف المنتج مطلوب';end if;
  if p_name is null or p_last4 is null or p_last4 !~ '^[0-9]{4}$' or p_filename is null or length(p_filename)>180 then raise exception 'بيانات التحويل التجريبي مطلوبة';end if;
 end if;
 insert into public.lab_market_items(seller_id,kind,title,description,price_iqd,image_path) values(me,p_kind,trim(p_title),trim(p_description),p_price,p_image) returning id into item;
 if p_kind='digital' then insert into public.lab_market_delivery values(item,me,p_file,p_filename,trim(p_name),p_last4);end if;
 return item;
end$$;
create function public.lab_market_reserve(p_item uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); it public.lab_market_items%rowtype; new_order uuid;
begin
 if me is null then raise exception 'Authentication required';end if;
 select * into it from public.lab_market_items where id=p_item for update;
 if not found or it.kind<>'digital' or it.seller_id=me then raise exception 'المنتج غير متاح';end if;
 if it.status='reserved' then
  update public.lab_market_orders set status='cancelled',resolution='انتهت مهلة الدفع',updated_at=now() where item_id=it.id and status='waiting_payment' and expires_at<now();
  if found then update public.lab_market_items set status='active' where id=it.id; it.status:='active';end if;
 end if;
 if it.status<>'active' or not exists(select 1 from public.lab_market_verifications where user_id=it.seller_id and status='approved') then raise exception 'المنتج محجوز أو غير متاح';end if;
 insert into public.lab_market_orders(item_id,buyer_id,seller_id,price_iqd,title) values(it.id,me,it.seller_id,it.price_iqd,it.title) returning id into new_order;
 update public.lab_market_items set status='reserved' where id=it.id;
 return new_order;
end$$;
create function public.lab_market_action(p_order uuid,p_action text,p_value text default null) returns void language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); o public.lab_market_orders%rowtype; it public.lab_market_items%rowtype;
begin
 if me is null then raise exception 'Authentication required';end if;
 select i.* into it from public.lab_market_items i join public.lab_market_orders r on r.item_id=i.id where r.id=p_order for update of i;
 if not found then raise exception 'الطلب غير متاح';end if;
 select * into o from public.lab_market_orders where id=p_order for update;
 if p_action='paid' and me=o.buyer_id and o.status='waiting_payment' and o.expires_at>now() then
  if p_value is null or split_part(p_value,'/',1)<>me::text or not exists(select 1 from storage.objects where bucket_id='student-lab-market-receipts' and name=p_value) then raise exception 'ارفع إيصال الاختبار أولاً';end if;
  update public.lab_market_orders set status='paid',receipt_path=p_value,updated_at=now() where id=o.id;
 elsif p_action='cancel' and me in(o.buyer_id,o.seller_id) and o.status='waiting_payment' then
  update public.lab_market_orders set status='cancelled',updated_at=now() where id=o.id;
  update public.lab_market_items set status='active' where id=it.id;
 elsif p_action='release' and me=o.seller_id and o.status='paid' then
  update public.lab_market_orders set status='released',resolution='أكد البائع وصول التحويل',updated_at=now() where id=o.id;
  update public.lab_market_items set status='sold' where id=it.id;
 elsif p_action='dispute' and me in(o.buyer_id,o.seller_id) and o.status='paid' then
  if length(trim(coalesce(p_value,'')))<5 then raise exception 'اكتب سبب النزاع';end if;
  update public.lab_market_orders set status='disputed',dispute_reason=left(trim(p_value),1000),updated_at=now() where id=o.id;
 elsif p_action in('admin_release','admin_cancel') and o.status='disputed' and me not in(o.buyer_id,o.seller_id) and lab_private.is_admin() then
  if length(trim(coalesce(p_value,'')))<5 then raise exception 'اكتب قرار الإدارة';end if;
  update public.lab_market_orders set status=case when p_action='admin_release' then 'released' else 'cancelled' end,resolution=left(trim(p_value),1000),reviewed_by=me,updated_at=now() where id=o.id;
  update public.lab_market_items set status=case when p_action='admin_release' then 'sold' else 'active' end where id=it.id;
 else raise exception 'إجراء غير مسموح أو حالة الطلب تغيرت';end if;
end$$;
create function public.lab_market_hide(p_item uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null then raise exception 'Authentication required';end if;
 update public.lab_market_items set status='hidden' where id=p_item and (seller_id=auth.uid() or lab_private.is_admin()) and status='active';
 if not found then raise exception 'لا يمكن إخفاء منتج محجوز أو مباع';end if;
end$$;
revoke all on function public.lab_market_verify(text),public.lab_market_review_id(uuid,boolean,text),public.lab_market_publish(text,text,text,integer,text,text,text,text,text),public.lab_market_reserve(uuid),public.lab_market_action(uuid,text,text),public.lab_market_hide(uuid) from public,anon;
grant execute on function public.lab_market_verify(text),public.lab_market_review_id(uuid,boolean,text),public.lab_market_publish(text,text,text,integer,text,text,text,text,text),public.lab_market_reserve(uuid),public.lab_market_action(uuid,text,text),public.lab_market_hide(uuid) to authenticated;
alter publication supabase_realtime add table public.lab_market_items,public.lab_market_orders,public.lab_market_verifications;


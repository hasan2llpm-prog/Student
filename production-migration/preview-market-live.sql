-- Activate manual seller-to-buyer transfers in Preview. Old demonstration rows remain demonstrations.
alter table public.student_preview_market_verifications add column live_consent_at timestamptz;
alter table public.student_preview_market_delivery alter column test_card_last4 drop not null;
alter table public.student_preview_market_delivery add column transfer_service text, add column transfer_reference text;
-- No PAN, CVV, expiry or payment credentials. A local account number, IBAN or wallet phone only.
create function student_preview_market_private.valid_transfer(p text) returns boolean language plpgsql immutable set search_path='' as $$declare v text:=upper(regexp_replace(trim(coalesce(p,'')),'[[:space:]-]','','g')); digit text; remainder int:=0; c text; i int;begin
 if v ~ '^[0-9]{5,12}$' or v ~ '^\+9647[0-9]{9}$' then return true;end if;
 if v !~ '^IQ[0-9]{2}[A-Z]{4}[0-9]{15}$' then return false;end if;
 digit:=substring(v from 5)||substring(v for 4);for i in 1..length(digit) loop c:=substr(digit,i,1);if c between 'A' and 'Z' then remainder:=(remainder*100+ascii(c)-55)%97;else remainder:=(remainder*10+c::int)%97;end if;end loop;return remainder=1;end$$;
revoke all on function student_preview_market_private.valid_transfer(text) from public,anon,authenticated;
create function public.student_preview_market_verify_live(p_path text,p_consent boolean) returns void language plpgsql security definer set search_path='' as $$declare me uuid:=auth.uid();begin
 if not student_preview_market_private.active() or p_consent is distinct from true then raise exception 'يلزم الموافقة على التوثيق';end if;
 if split_part(p_path,'/',1)<>me::text or not exists(select 1 from storage.objects where bucket_id='student-preview-market-id' and name=p_path) then raise exception 'ارفع الهوية أولاً';end if;
 insert into public.student_preview_market_verifications(user_id,document_path,live_consent_at) values(me,p_path,now()) on conflict(user_id) do update set document_path=excluded.document_path,status='pending',submitted_at=now(),reviewed_at=null,reviewed_by=null,reason=null,live_consent_at=now() where student_preview_market_verifications.status='rejected' or student_preview_market_verifications.live_consent_at is null;
 if not found then raise exception 'يوجد طلب توثيق سابق';end if;end$$;
create function public.student_preview_market_review_id_live(p_user uuid,p_approve boolean,p_reason text) returns void language plpgsql security definer set search_path='' as $$begin
 if not student_admin_private.is_admin() or auth.uid()=p_user or p_approve is null then raise exception 'غير مصرح';end if;
 update public.student_preview_market_verifications set status=case when p_approve then 'approved' else 'rejected' end,reviewed_at=now(),reviewed_by=auth.uid(),reason=left(p_reason,500) where user_id=p_user and status='pending' and live_consent_at is not null and (p_approve or length(trim(coalesce(p_reason,'')))>=2);
 if not found then raise exception 'الطلب غير متاح';end if;perform student_preview_admin_private.audit('review_identity','market_verification',p_user::text,jsonb_build_object('approved',p_approve,'live',true));end$$;
create function public.student_preview_market_publish_live(p_kind text,p_title text,p_description text,p_price integer,p_image text,p_file text default null,p_filename text default null,p_name text default null,p_service text default null,p_reference text default null,p_accept boolean default false) returns uuid language plpgsql security definer set search_path='' as $$declare me uuid:=auth.uid();item uuid;begin
 if not student_preview_market_private.active() or p_accept is distinct from true then raise exception 'يجب الموافقة على قواعد البيع';end if;
 if p_kind not in('physical','digital') or p_kind is null then raise exception 'نوع غير صالح';end if;
 if split_part(p_image,'/',1)<>me::text or not exists(select 1 from storage.objects where bucket_id='student-preview-market-images' and name=p_image) then raise exception 'صورة المنتج مطلوبة';end if;
 if p_kind='digital' then
 if not exists(select 1 from public.student_preview_market_verifications where user_id=me and status='approved' and live_consent_at is not null) then raise exception 'يلزم توثيق الهوية وموافقة الإدارة';end if;
 if p_file is null or split_part(p_file,'/',1)<>me::text or not exists(select 1 from storage.objects where bucket_id='student-preview-market-files' and name=p_file) then raise exception 'ملف المنتج مطلوب';end if;
 if coalesce(length(trim(p_name)),0) not between 2 and 100 or coalesce(length(trim(p_service)),0) not between 2 and 60 or not student_preview_market_private.valid_transfer(p_reference) or p_filename is null or length(p_filename)>180 then raise exception 'بيانات حساب التحويل غير صالحة';end if;
 -- Do not accept full payment card details elsewhere in recipient fields.
 if concat(p_name,' ',p_service) ~ '[0-9]{12,}' then raise exception 'لا تدخل رقم بطاقة مصرفية';end if;
 end if;
 insert into public.student_preview_market_items(seller_id,kind,title,description,price_iqd,image_path,demo) values(me,p_kind,trim(p_title),trim(p_description),p_price,p_image,false) returning id into item;
 if p_kind='digital' then insert into public.student_preview_market_delivery(item_id,seller_id,file_path,file_name,recipient_name,test_card_last4,transfer_service,transfer_reference) values(item,me,p_file,p_filename,trim(p_name),null,trim(p_service),upper(regexp_replace(trim(p_reference),'[[:space:]-]','','g')));end if;return item;end$$;
create or replace function public.student_preview_market_verify(p_path text) returns void language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid();
begin
 if not student_preview_market_private.active() then raise exception 'Authentication required'; end if;
 if split_part(p_path,'/',1)<>me::text or not exists(select 1 from storage.objects where bucket_id='student-preview-market-id' and name=p_path) then raise exception 'ارفع مستند الاختبار أولاً'; end if;
 insert into public.student_preview_market_verifications(user_id,document_path) values(me,p_path)
 on conflict(user_id) do update set document_path=excluded.document_path,status='pending',submitted_at=now(),reviewed_at=null,reviewed_by=null,reason=null
 where public.student_preview_market_verifications.status='rejected' and public.student_preview_market_verifications.live_consent_at is null;
 if not found then raise exception 'يوجد طلب توثيق سابق'; end if;
end$$;
create or replace function public.student_preview_market_review_id(p_user uuid,p_approve boolean,p_reason text) returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not student_admin_private.is_admin() or auth.uid()=p_user then raise exception 'غير مصرح'; end if;
 update public.student_preview_market_verifications set status=case when p_approve then 'approved' else 'rejected' end,reviewed_at=now(),reviewed_by=auth.uid(),reason=left(p_reason,500) where user_id=p_user and status='pending' and live_consent_at is null and (p_approve or length(trim(coalesce(p_reason,'')))>=2);
 if not found then raise exception 'الطلب غير متاح';end if;
 perform student_preview_admin_private.audit('review_identity','market_verification',p_user::text,jsonb_build_object('approved',p_approve));
end$$;
create or replace function public.student_preview_market_reserve(p_item uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); it public.student_preview_market_items%rowtype; new_order uuid;
begin
 if not student_preview_market_private.active() then raise exception 'Authentication required';end if;
 select * into it from public.student_preview_market_items where id=p_item for update;
 if not found or not it.demo or it.kind<>'digital' or it.seller_id=me then raise exception 'المنتج غير متاح';end if;
 if it.status='reserved' then
  update public.student_preview_market_orders set status='cancelled',resolution='انتهت مهلة الدفع',updated_at=now() where item_id=it.id and status='waiting_payment' and expires_at<now();
  if found then update public.student_preview_market_items set status='active' where id=it.id; it.status:='active';end if;
 end if;
 if it.status<>'active' or not exists(select 1 from public.student_preview_market_verifications where user_id=it.seller_id and status='approved') then raise exception 'المنتج محجوز أو غير متاح';end if;
 insert into public.student_preview_market_orders(item_id,buyer_id,seller_id,price_iqd,title) values(it.id,me,it.seller_id,it.price_iqd,it.title) returning id into new_order;
 update public.student_preview_market_items set status='reserved' where id=it.id;
 return new_order;
end$$;
create function public.student_preview_market_reserve_live(p_item uuid,p_accept boolean) returns uuid language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); it public.student_preview_market_items%rowtype; new_order uuid;
begin
 if not student_preview_market_private.active() or p_accept is distinct from true then raise exception 'Authentication required';end if;
 select * into it from public.student_preview_market_items where id=p_item for update;
 if not found or it.demo or it.kind<>'digital' or it.seller_id=me then raise exception 'المنتج غير متاح';end if;
 if it.status='reserved' then
  update public.student_preview_market_orders set status='cancelled',resolution='انتهت مهلة الدفع',updated_at=now() where item_id=it.id and status='waiting_payment' and expires_at<now();
  if found then update public.student_preview_market_items set status='active' where id=it.id; it.status:='active';end if;
 end if;
 if it.status<>'active' or not exists(select 1 from public.student_preview_market_verifications where user_id=it.seller_id and status='approved' and live_consent_at is not null) then raise exception 'المنتج محجوز أو غير متاح';end if;
 insert into public.student_preview_market_orders(item_id,buyer_id,seller_id,price_iqd,title) values(it.id,me,it.seller_id,it.price_iqd,it.title) returning id into new_order;
 update public.student_preview_market_items set status='reserved' where id=it.id;
 return new_order;
end$$;
create or replace function public.student_preview_market_action(p_order uuid,p_action text,p_value text default null) returns void language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); o public.student_preview_market_orders%rowtype; it public.student_preview_market_items%rowtype;
begin
 if not student_preview_market_private.active() then raise exception 'Authentication required';end if;
 select i.* into it from public.student_preview_market_items i join public.student_preview_market_orders r on r.item_id=i.id where r.id=p_order for update of i;
 if not found or not it.demo then raise exception 'الطلب غير متاح';end if;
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
create function public.student_preview_market_action_live(p_order uuid,p_action text,p_value text default null) returns void language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); o public.student_preview_market_orders%rowtype; it public.student_preview_market_items%rowtype;
begin
 if not student_preview_market_private.active() then raise exception 'Authentication required';end if;
 select i.* into it from public.student_preview_market_items i join public.student_preview_market_orders r on r.item_id=i.id where r.id=p_order for update of i;
 if not found or it.demo then raise exception 'الطلب غير متاح';end if;
 select * into o from public.student_preview_market_orders where id=p_order for update;
 if p_action='paid' and me=o.buyer_id and o.status='waiting_payment' and o.expires_at>now() then
  if p_value is null or split_part(p_value,'/',1)<>me::text or not exists(select 1 from storage.objects where bucket_id='student-preview-market-receipts' and name=p_value) then raise exception 'ارفع إيصال التحويل أولاً';end if;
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
create or replace function public.student_preview_market_delivery_info(p_item uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare d public.student_preview_market_delivery%rowtype;allow_file boolean;begin
 if not student_preview_market_private.active() then raise exception 'unauthorized' using errcode='42501';end if;
 select * into d from public.student_preview_market_delivery where item_id=p_item;
 if not found or not exists(select 1 from public.student_preview_market_items i where i.id=p_item and i.demo) or not (d.seller_id=auth.uid() or student_admin_private.is_admin() or exists(select 1 from public.student_preview_market_orders o where o.item_id=p_item and o.buyer_id=auth.uid() and o.status in ('waiting_payment','paid','disputed','released'))) then raise exception 'unauthorized' using errcode='42501';end if;
 allow_file:=d.seller_id=auth.uid() or exists(select 1 from public.student_preview_market_orders o where o.item_id=p_item and o.buyer_id=auth.uid() and o.status='released');
 return jsonb_build_object('recipient_name',d.recipient_name,'test_card_last4',d.test_card_last4,'file_path',case when allow_file then d.file_path end,'file_name',case when allow_file then d.file_name end);
end$$;
create function public.student_preview_market_delivery_info_live(p_item uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare d public.student_preview_market_delivery%rowtype;allow_file boolean;begin
 if not student_preview_market_private.active() then raise exception 'unauthorized' using errcode='42501';end if;
 select * into d from public.student_preview_market_delivery where item_id=p_item;
 if not found or not exists(select 1 from public.student_preview_market_items i where i.id=p_item and not i.demo) or not (d.seller_id=auth.uid() or student_admin_private.is_admin() or exists(select 1 from public.student_preview_market_orders o where o.item_id=p_item and o.buyer_id=auth.uid() and o.status in ('waiting_payment','paid','disputed','released'))) then raise exception 'unauthorized' using errcode='42501';end if;
 allow_file:=d.seller_id=auth.uid() or exists(select 1 from public.student_preview_market_orders o where o.item_id=p_item and o.buyer_id=auth.uid() and o.status='released');
 return jsonb_build_object('recipient_name',d.recipient_name,'transfer_service',d.transfer_service,'transfer_reference',d.transfer_reference,'file_path',case when allow_file then d.file_path end,'file_name',case when allow_file then d.file_name end);
end$$;
revoke all on function public.student_preview_market_verify_live(text,boolean),public.student_preview_market_review_id_live(uuid,boolean,text),public.student_preview_market_publish_live(text,text,text,integer,text,text,text,text,text,text,boolean),public.student_preview_market_reserve_live(uuid,boolean),public.student_preview_market_action_live(uuid,text,text),public.student_preview_market_delivery_info_live(uuid) from public,anon;
grant execute on function public.student_preview_market_verify_live(text,boolean),public.student_preview_market_review_id_live(uuid,boolean,text),public.student_preview_market_publish_live(text,text,text,integer,text,text,text,text,text,text,boolean),public.student_preview_market_reserve_live(uuid,boolean),public.student_preview_market_action_live(uuid,text,text),public.student_preview_market_delivery_info_live(uuid) to authenticated;

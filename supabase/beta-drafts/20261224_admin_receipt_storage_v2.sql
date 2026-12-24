-- Apply only after the Admin v2 draft in an isolated database. No public receipt URLs.
begin;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('student-diamond-receipts','student-diamond-receipts',false,5242880,array['image/jpeg','image/png','image/webp'])
 on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
drop policy if exists student_receipt_insert_v2 on storage.objects;
create policy student_receipt_insert_v2 on storage.objects for insert to authenticated
with check(bucket_id='student-diamond-receipts' and (storage.foldername(name))[1]=auth.uid()::text
 and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}[.](jpg|png|webp)$' and public.student_account_allowed_beta());
drop policy if exists student_receipt_read_v2 on storage.objects;
create policy student_receipt_read_v2 on storage.objects for select to authenticated
using(bucket_id='student-diamond-receipts' and public.student_account_allowed_beta()
 and ((storage.foldername(name))[1]=auth.uid()::text or public.current_user_is_admin()));
-- Restrictive guards ensure existing broad storage policies cannot expose receipts.
drop policy if exists student_receipt_anon_guard_v2 on storage.objects;
create policy student_receipt_anon_guard_v2 on storage.objects as restrictive for all to anon using(bucket_id<>'student-diamond-receipts') with check(bucket_id<>'student-diamond-receipts');
drop policy if exists student_receipt_read_guard_v2 on storage.objects;
create policy student_receipt_read_guard_v2 on storage.objects as restrictive for select to authenticated
using(bucket_id<>'student-diamond-receipts' or (auth.uid() is not null and public.student_account_allowed_beta()
 and ((storage.foldername(name))[1]=auth.uid()::text or public.current_user_is_admin())));
drop policy if exists student_receipt_insert_guard_v2 on storage.objects;
create policy student_receipt_insert_guard_v2 on storage.objects as restrictive for insert to authenticated
with check(bucket_id<>'student-diamond-receipts' or (auth.uid() is not null and public.student_account_allowed_beta()
 and (storage.foldername(name))[1]=auth.uid()::text and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}[.](jpg|png|webp) if not exists student_receipt_path_unique_v2 on public.store_diamond_purchase_requests(receipt_path) where receipt_path is not null;
create or replace function public.student_submit_diamond_receipt_v2(p_package_id uuid,p_sender_name text,p_card_last4 text,p_receipt_path text)
returns uuid language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid();rid uuid;
begin
 if uid is null or not public.student_account_allowed_beta() then raise exception 'unauthorized';end if;
 if p_receipt_path is null or p_receipt_path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}[.](jpg|png|webp)$'
 or split_part(p_receipt_path,'/',1)<>uid::text then raise exception 'invalid_receipt';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_receipt_path,0));
 select id into rid from public.store_diamond_purchase_requests where user_id=uid and receipt_path=p_receipt_path;
 if found then return rid;end if;
 if not exists(select 1 from storage.objects where bucket_id='student-diamond-receipts' and name=p_receipt_path) then raise exception 'receipt_missing';end if;
 rid:=public.store_submit_diamond_payment(p_package_id,p_sender_name,p_card_last4);
 update public.store_diamond_purchase_requests set receipt_path=p_receipt_path where id=rid and user_id=uid and status='pending';
 if not found then raise exception 'payment_not_found';end if;
 perform student_admin_v2_private.bump('admin');
 return rid;
end $$;
revoke all on function public.student_submit_diamond_receipt_v2(uuid,text,text,text) from public,anon;
grant execute on function public.student_submit_diamond_receipt_v2(uuid,text,text,text) to authenticated;
commit;
));
drop policy if exists student_receipt_update_guard_v2 on storage.objects;
create policy student_receipt_update_guard_v2 on storage.objects as restrictive for update to authenticated using(bucket_id<>'student-diamond-receipts') with check(bucket_id<>'student-diamond-receipts');
drop policy if exists student_receipt_delete_guard_v2 on storage.objects;
create policy student_receipt_delete_guard_v2 on storage.objects as restrictive for delete to authenticated using(bucket_id<>'student-diamond-receipts');
create unique index if not exists student_receipt_path_unique_v2 on public.store_diamond_purchase_requests(receipt_path) where receipt_path is not null;
create or replace function public.student_submit_diamond_receipt_v2(p_package_id uuid,p_sender_name text,p_card_last4 text,p_receipt_path text)
returns uuid language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid();rid uuid;
begin
 if uid is null or not public.student_account_allowed_beta() then raise exception 'unauthorized';end if;
 if p_receipt_path is null or p_receipt_path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}[.](jpg|png|webp)$'
 or split_part(p_receipt_path,'/',1)<>uid::text then raise exception 'invalid_receipt';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_receipt_path,0));
 select id into rid from public.store_diamond_purchase_requests where user_id=uid and receipt_path=p_receipt_path;
 if found then return rid;end if;
 if not exists(select 1 from storage.objects where bucket_id='student-diamond-receipts' and name=p_receipt_path) then raise exception 'receipt_missing';end if;
 rid:=public.store_submit_diamond_payment(p_package_id,p_sender_name,p_card_last4);
 update public.store_diamond_purchase_requests set receipt_path=p_receipt_path where id=rid and user_id=uid and status='pending';
 if not found then raise exception 'payment_not_found';end if;
 perform student_admin_v2_private.bump('admin');
 return rid;
end $$;
revoke all on function public.student_submit_diamond_receipt_v2(uuid,text,text,text) from public,anon;
grant execute on function public.student_submit_diamond_receipt_v2(uuid,text,text,text) to authenticated;
commit;

alter table public.student_preview_market_orders add column live boolean not null default false;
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
 if it.status<>'active' or not exists(select 1 from public.student_preview_market_verifications where user_id=it.seller_id and status='approved' and live_consent_at is not null) then raise exception 'المنتج محجوز أو غير متاح';end if;
 insert into public.student_preview_market_orders(item_id,buyer_id,seller_id,price_iqd,title,live) values(it.id,me,it.seller_id,it.price_iqd,it.title,true) returning id into new_order;
 update public.student_preview_market_items set status='reserved' where id=it.id;
 return new_order;
end$$;

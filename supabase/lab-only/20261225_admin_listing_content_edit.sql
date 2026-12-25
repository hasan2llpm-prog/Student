
-- Only available listings may be edited by the marketplace administrator; never change a reserved payment or digital file.
create function lab_private.admin_edit_market_item(p_item uuid,p_title text,p_description text,p_price integer,p_reason text) returns void language plpgsql security definer set search_path='' as $$
begin
 if not lab_private.staff_has('market') then raise exception 'غير مصرح';end if;
 if coalesce(length(trim(p_title)),0) not between 2 and 100 or coalesce(length(trim(p_description)),0) not between 2 and 1500 or p_price is null or p_price not between 1 and 100000000 or coalesce(length(trim(p_reason)),0) not between 5 and 500 then raise exception 'البيانات أو سبب التعديل غير صالح';end if;
 update public.lab_market_items set title=trim(p_title),description=trim(p_description),price_iqd=p_price where id=p_item and status='active';
 if not found then raise exception 'السلعة غير متاحة للتعديل أو محجوزة';end if;
 perform lab_private.log_admin('edit_market_item','market_item',p_item::text,jsonb_build_object('reason',trim(p_reason)));
end$$;
create function public.lab_admin_edit_market_item(p_item uuid,p_title text,p_description text,p_price integer,p_reason text) returns void language sql set search_path='' as $$select lab_private.admin_edit_market_item(p_item,p_title,p_description,p_price,p_reason)$$;
create function lab_private.admin_edit_own_post(p_post uuid,p_text text) returns void language plpgsql security definer set search_path='' as $$
begin
 if not lab_private.staff_has('content') or coalesce(length(trim(p_text)),0) not between 2 and 3000 then raise exception 'غير مصرح أو نص غير صالح';end if;
 update public.posts set content=trim(p_text) where id=p_post and user_id=auth.uid() and deleted_at is null;
 if not found then raise exception 'يمكن تعديل المحتوى الذي نشرته فقط؛ للمحتوى الآخر استخدم الإخفاء';end if;
 perform lab_private.log_admin('edit_own_post','post',p_post::text);
end$$;
create function public.lab_admin_edit_own_post(p_post uuid,p_text text) returns void language sql set search_path='' as $$select lab_private.admin_edit_own_post(p_post,p_text)$$;
revoke all on function lab_private.admin_edit_market_item(uuid,text,text,integer,text),public.lab_admin_edit_market_item(uuid,text,text,integer,text),lab_private.admin_edit_own_post(uuid,text),public.lab_admin_edit_own_post(uuid,text) from public,anon;
grant execute on function lab_private.admin_edit_market_item(uuid,text,text,integer,text),public.lab_admin_edit_market_item(uuid,text,text,integer,text),lab_private.admin_edit_own_post(uuid,text),public.lab_admin_edit_own_post(uuid,text) to authenticated;


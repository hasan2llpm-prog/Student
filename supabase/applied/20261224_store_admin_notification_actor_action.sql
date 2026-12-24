-- Existing store request admin notifications: prepend trusted account identity, retain
-- all existing request details/metadata/recipients, no new sources, wallet or fee changes.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
CREATE OR REPLACE FUNCTION public.student_notify_admin_on_store_request()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare j jsonb := to_jsonb(new); v_kind text; v_title text; v_body text; v_link text := 'admin/store'; v_account uuid; v_name text; v_username text; v_label text;
begin
  v_kind := case tg_table_name
    when 'store_orders' then 'store_order'
    when 'store_diamond_purchase_requests' then 'diamond_request'
    when 'store_agency_applications' then 'agency_request'
    when 'store_agent_stock_requests' then 'agent_stock_request'
    else 'admin_request' end;
  v_title := case tg_table_name
    when 'store_orders' then 'طلب متجر جديد'
    when 'store_diamond_purchase_requests' then 'طلب شحن ألماس جديد'
    when 'store_agency_applications' then 'طلب وكالة جديد'
    when 'store_agent_stock_requests' then 'طلب مخزون وكيل جديد'
    else 'طلب جديد' end;
  v_body := case tg_table_name
    when 'store_orders' then coalesce(j->>'product_name','لديك طلب متجر جديد')
    when 'store_diamond_purchase_requests' then coalesce(j->>'diamonds','0')||' ألماسة'
    when 'store_agency_applications' then coalesce(j->>'full_name','مستخدم')||' — '||coalesce(j->>'province','')
    else 'يوجد طلب جديد بانتظار المراجعة' end;

  -- stock agent_id is a verified FK to store_agents(user_id), other requests have user_id.
  v_account:=case when tg_table_name='store_agent_stock_requests' then nullif(j->>'agent_id','')::uuid
    else nullif(j->>'user_id','')::uuid end;
  select coalesce(nullif(btrim(p.full_name),''),nullif(btrim(p.display_name),'')),nullif(btrim(p.username),'')
    into v_name,v_username from public.profiles p where p.id=v_account;
  v_name:=nullif(left(regexp_replace(coalesce(v_name,''),'[[:cntrl:]]',' ','g'),80),'');
  v_username:=nullif(left(regexp_replace(coalesce(v_username,''),'[[:cntrl:]]',' ','g'),40),'');
  v_label:=coalesce(v_name,case when v_username is not null then '@'||trim(both '@' from v_username) end,'الاسم غير متاح');
  if v_name is not null and v_username is not null and lower(v_name)<>lower(v_username) then
   v_label:=v_label||' (@'||trim(both '@' from v_username)||')';
  end if;
  v_body:='الحساب: '||v_label||E'\n'||v_body;
  insert into public.notifications(user_id,actor_id,title,body,kind,link,audience,is_broadcast,is_read,metadata)
  values(null, v_account, v_title, v_body, v_kind, v_link, 'admin', true, false,
         jsonb_build_object('request_id',j->>'id','source_table',tg_table_name,'user_id',j->>'user_id',
           'account_id',v_account,'account_name',coalesce(v_name,v_username),'actor_name',coalesce(v_name,v_username),
           'action_type',v_kind,'action_label',v_title));
  return new;
end; $function$
;
CREATE OR REPLACE FUNCTION public.student_notify_admin_diamond_request()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  v_full_name text;
  v_username text;
  v_body text;
begin
  select
    coalesce(nullif(btrim(full_name),''),nullif(btrim(display_name),''),nullif(btrim(username),'')),
    nullif(trim(username),'')
  into
    v_full_name,
    v_username
  from public.profiles
  where id = new.user_id
  limit 1;

  v_full_name:=nullif(left(regexp_replace(coalesce(v_full_name,''),'[[:cntrl:]]',' ','g'),80),'');
  v_username:=nullif(left(regexp_replace(coalesce(v_username,''),'[[:cntrl:]]',' ','g'),40),'');
  v_body :=
    'الحساب: ' || coalesce(v_full_name,'الاسم غير متاح')
    || case
         when v_username is not null and lower(coalesce(v_full_name,''))<>lower(v_username)
           then ' (@' || trim(both '@' from v_username) || ')'
         else ''
       end
    || E'\nالألماس: ' || to_char(new.diamonds, 'FM999G999G999G999')
    || E'\nالمبلغ: ' || to_char(new.amount_iqd, 'FM999G999G999G999') || ' د.ع'
    || case
         when nullif(trim(coalesce(new.payment_reference,'')),'') is not null
           then E'\nمرجع الدفع: ' || trim(new.payment_reference)
         else E'\nمرجع الدفع: غير مضاف'
       end;

  insert into public.notifications(
    user_id,
    title,
    body,
    kind,
    icon,
    actor_id,
    metadata,
    is_read,
    created_at
  )
  select
    p.id,
    'طلب شحن ألماس جديد',
    v_body,
    'diamond_recharge_request',
    '💎',
    new.user_id,
    jsonb_build_object(
      'request_id', new.id,
      'requester_id', new.user_id,
      'requester_name', v_full_name,
      'requester_username', v_username,
      'account_id', new.user_id, 'account_name', v_full_name, 'actor_name', v_full_name,
      'action_type', 'diamond_recharge_request', 'action_label', 'طلب شحن ألماس جديد',
      'diamonds', new.diamonds,
      'amount_iqd', new.amount_iqd,
      'payment_reference', new.payment_reference,
      'status', new.status
    ),
    false,
    now()
  from public.profiles p
  where lower(coalesce(p.role,''))='admin';

  return new;
end;
$function$
;
commit;

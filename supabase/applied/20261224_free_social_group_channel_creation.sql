-- Social chat group/channel creation: all eligible registered accounts may create
-- when the administrator's configured price is zero. Future nonzero fees retain
-- the existing verified/admin entitlement and v3 exact-price protection.
-- This migration does not update prices, wallets, existing chats, or voice/study rooms.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
create or replace function public.student_create_social_room(
 p_kind text,p_name text,p_description text default '',p_public boolean default true)
returns uuid language plpgsql security definer set search_path=pg_catalog as $group$
declare uid uuid:=auth.uid(); verified boolean; admin_ok boolean; price integer; bal integer; rid uuid;
 kind_value text:=lower(trim(coalesce(p_kind,''))); name_value text:=trim(coalesce(p_name,''));
begin
 if uid is null then raise exception 'unauthorized' using errcode='42501'; end if;
 if not public.student_beta_chat_account_allowed() then raise exception 'account_blocked' using errcode='42501'; end if;
 if kind_value not in ('group','channel') then raise exception 'room_kind_invalid'; end if;
 if char_length(name_value) not between 2 and 100 then raise exception 'room_name_required'; end if;
 select coalesce(p.is_verified,false),coalesce(p.role='admin',false)
 into verified,admin_ok from public.profiles p where p.id=uid for share;
 if not found then raise exception 'unauthorized' using errcode='42501'; end if;
 select case when kind_value='channel' then s.channel_price_diamonds else s.group_price_diamonds end
 into price from public.student_social_room_settings s where s.id=1 for share;
 if not found or price is null or price<0 then raise exception 'room_price_unavailable'; end if;
 if not admin_ok and price>0 then
  if not verified then raise exception 'verification_required_to_create_room'; end if;
  insert into public.store_user_diamonds(user_id,balance) values(uid,0) on conflict(user_id) do nothing;
  select balance into bal from public.store_user_diamonds where user_id=uid for update;
  if bal is null or bal<price then raise exception 'insufficient_diamonds'; end if;
  update public.store_user_diamonds set balance=balance-price where user_id=uid;
 end if;
 -- Free or admin creation never creates a wallet row and never charges a balance.
 insert into public.student_social_rooms(owner_id,kind,name,description,is_public,members_can_text,members_can_media,members_can_files)
 values(uid,kind_value,name_value,left(coalesce(p_description,''),1000),coalesce(p_public,true),kind_value='group',kind_value='group',kind_value='group')
 returning id into rid;
 insert into public.student_social_room_members(room_id,user_id,member_role) values(rid,uid,'owner');
 return rid;
end $group$;
revoke all on function public.student_create_social_room(text,text,text,boolean) from public,anon;
grant execute on function public.student_create_social_room(text,text,text,boolean) to authenticated;

create or replace function public.student_create_social_room_beta_v3(
 p_kind text,p_name text,p_description text,p_public boolean,p_expected_price integer)
returns uuid language plpgsql security definer set search_path=pg_catalog as $quote$
declare uid uuid:=auth.uid(); verified boolean; admin_ok boolean;
 quoted_price integer; group_price integer; channel_price integer;
 kind_value text:=lower(trim(coalesce(p_kind,''))); name_value text:=trim(coalesce(p_name,''));
begin
 if uid is null then raise exception 'unauthorized' using errcode='42501'; end if;
 if not public.student_beta_chat_account_allowed() then raise exception 'account_blocked' using errcode='42501'; end if;
 if kind_value not in ('group','channel') then raise exception 'room_kind_invalid'; end if;
 if char_length(name_value) not between 2 and 100 then raise exception 'room_name_required'; end if;
 if p_expected_price is null or p_expected_price<0 then raise exception 'expected_price_required'; end if;
 select coalesce(p.is_verified,false),coalesce(p.role='admin',false)
 into verified,admin_ok from public.profiles p where p.id=uid for share;
 if not found then raise exception 'unauthorized' using errcode='42501'; end if;
 select s.group_price_diamonds,s.channel_price_diamonds into group_price,channel_price
 from public.student_social_room_settings s where s.id=1 for share;
 if not found then raise exception 'room_price_unavailable'; end if;
 quoted_price:=case when admin_ok then 0 when kind_value='group' then group_price else channel_price end;
 if quoted_price is null or quoted_price<0 then raise exception 'room_price_unavailable'; end if;
 if p_expected_price<>quoted_price then raise exception 'room_price_changed' using errcode='22023'; end if;
 if quoted_price>0 and not verified and not admin_ok then raise exception 'verification_required_to_create_room'; end if;
 -- Exactly one authoritative call; same shared locks prevent fee/role changes
 -- before the insert and (only for verified paid creation) wallet debit.
 return public.student_create_social_room(kind_value,name_value,left(trim(coalesce(p_description,'')),1000),coalesce(p_public,true));
end $quote$;
revoke all on function public.student_create_social_room_beta_v3(text,text,text,boolean,integer) from public,anon;
grant execute on function public.student_create_social_room_beta_v3(text,text,text,boolean,integer) to authenticated;
commit;

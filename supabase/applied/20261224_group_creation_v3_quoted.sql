-- Production activation guard: never silently debit old clients advertising free creation.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
revoke execute on function public.student_create_social_room_beta_v2(text,text,text,boolean) from public,anon,authenticated;

create or replace function public.student_create_social_room_beta_v3(
 p_kind text,p_name text,p_description text,p_public boolean,p_expected_price integer)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare uid uuid:=auth.uid(); rid uuid; verified boolean; admin_ok boolean;
 quoted_price integer; group_price integer; channel_price integer;
 kind_value text:=lower(trim(coalesce(p_kind,''))); name_value text:=trim(coalesce(p_name,''));
begin
 if uid is null then raise exception 'unauthorized' using errcode='42501'; end if;
 if not public.student_beta_chat_account_allowed() then raise exception 'account_blocked' using errcode='42501'; end if;
 if kind_value not in ('group','channel') then raise exception 'room_kind_invalid'; end if;
 if char_length(name_value) not between 2 and 100 then raise exception 'room_name_required'; end if;
 if p_expected_price is null or p_expected_price<0 then raise exception 'expected_price_required'; end if;
 -- Stabilize the exact eligibility and fee rows used by the existing charging RPC.
 -- FOR SHARE conflicts with changes to these rows, including non-key UPDATEs.
 select coalesce(p.is_verified,false),p.role='admin' into verified,admin_ok
 from public.profiles p where p.id=uid for share;
 if not found then raise exception 'unauthorized' using errcode='42501'; end if;
 if not verified and not admin_ok then raise exception 'verification_required_to_create_room'; end if;
 select s.group_price_diamonds,s.channel_price_diamonds into group_price,channel_price
 from public.student_social_room_settings s where s.id=1 for share;
 if not found then raise exception 'room_price_unavailable'; end if;
 quoted_price:=case when admin_ok then 0 when kind_value='group' then group_price else channel_price end;
 if quoted_price is null or quoted_price<0 then raise exception 'room_price_unavailable'; end if;
 if p_expected_price<>quoted_price then raise exception 'room_price_changed' using errcode='22023'; end if;
 -- Debit and create once via the existing legacy RPC and only after exact quote match.
 -- Any exception (including permissions update) rolls back the entire call.
 rid:=public.student_create_social_room(kind_value,name_value,left(trim(coalesce(p_description,'')),1000),coalesce(p_public,true));
 update public.student_social_rooms set members_can_text=kind_value='group',
  members_can_media=kind_value='group',members_can_files=kind_value='group'
 where id=rid and owner_id=uid;
 if not found then raise exception 'room_creation_failed'; end if;
 return rid;
end $$;
revoke all on function public.student_create_social_room_beta_v3(text,text,text,boolean,integer) from public,anon;
grant execute on function public.student_create_social_room_beta_v3(text,text,text,boolean,integer) to authenticated;
commit;

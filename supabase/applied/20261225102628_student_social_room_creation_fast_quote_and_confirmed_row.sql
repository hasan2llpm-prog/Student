-- Read-only caller-scoped quote; keep creation/fee validation in the existing v3 RPC.
create or replace function public.student_social_room_creation_quote_v1()
returns jsonb language plpgsql stable security invoker set search_path=pg_catalog as $$
declare q jsonb;
begin
 if auth.uid() is null or not public.student_beta_chat_account_allowed() then
   raise exception 'account_blocked' using errcode='42501';
 end if;
 select jsonb_build_object('id',p.id,'role',p.role,'is_verified',coalesce(p.is_verified,false),
   'group_price_diamonds',s.group_price_diamonds,'channel_price_diamonds',s.channel_price_diamonds,'max_members',s.max_members)
 into q from public.profiles p cross join public.student_social_room_settings s
 where p.id=auth.uid() and s.id=1 and s.group_price_diamonds>=0 and s.channel_price_diamonds>=0 and s.max_members>0;
 if q is null then raise exception 'room_price_unavailable';end if;
 return q;
end $$;
revoke all on function public.student_social_room_creation_quote_v1() from public,anon;
grant execute on function public.student_social_room_creation_quote_v1() to authenticated;
-- Return the authoritative created row in the same transaction; existing v3 remains supported.
create or replace function public.student_create_social_room_v4(p_kind text,p_name text,p_description text,p_public boolean,p_expected_price integer)
returns jsonb language plpgsql security invoker set search_path=pg_catalog as $$
declare rid uuid; result jsonb;
begin
 rid:=public.student_create_social_room_beta_v3(p_kind,p_name,p_description,p_public,p_expected_price);
 select jsonb_build_object('id',r.id,'owner_id',r.owner_id,'kind',r.kind,'name',r.name,'description',r.description,
 'avatar_url',r.avatar_url,'username',r.username,'is_public',r.is_public,'member_role','owner','created_at',r.created_at,
 'members_can_text',r.members_can_text,'members_can_media',r.members_can_media,'members_can_files',r.members_can_files)
 into result from public.student_social_rooms r where r.id=rid and r.owner_id=auth.uid();
 if result is null then raise exception 'room_creation_unconfirmed';end if;
 return result;
end $$;
revoke all on function public.student_create_social_room_v4(text,text,text,boolean,integer) from public,anon;
grant execute on function public.student_create_social_room_v4(text,text,text,boolean,integer) to authenticated;

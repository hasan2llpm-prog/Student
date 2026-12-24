-- Repair NULL guard in social-chat member-role management, not voice rooms.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
CREATE OR REPLACE FUNCTION public.student_set_social_room_member_role(p_room uuid, p_username text, p_role text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare target uuid; caller_role text;
begin
 select member_role into caller_role from public.student_social_room_members where room_id=p_room and user_id=auth.uid() for share;
 if caller_role is null or caller_role not in ('owner','admin') or not public.student_beta_chat_account_allowed() then raise exception 'room_admin_required' using errcode='42501'; end if;
 if coalesce(lower(p_role),'') not in ('admin','member') then raise exception 'role_invalid'; end if;
 select id into target from public.profiles where lower(username)=lower(trim(both '@' from trim(p_username))) limit 1;
 if target is null then raise exception 'user_not_found'; end if;
 if exists(select 1 from public.student_social_room_members where room_id=p_room and user_id=target and member_role='owner') then raise exception 'owner_role_locked'; end if;
 update public.student_social_room_members set member_role=lower(p_role) where room_id=p_room and user_id=target and member_role<>'owner';
 if not found then
  if exists(select 1 from public.student_social_room_members where room_id=p_room and user_id=target and member_role='owner') then raise exception 'owner_role_locked'; end if;
  raise exception 'user_not_room_member';
 end if;
end; $function$
;
revoke all on function public.student_set_social_room_member_role(uuid,text,text) from public,anon;
grant execute on function public.student_set_social_room_member_role(uuid,text,text) to authenticated;
commit;

-- Retire only the disused messages table, not active chat tables.
set local lock_timeout='5s';
set local statement_timeout='35s';
lock table public.messages in access exclusive mode;
do $$begin
 if (select count(*) from public.messages)<>3 then raise exception 'legacy_message_count_changed_review_required';end if;
end$$;
create or replace function public.student_set_message_reaction_v181(p_message uuid,p_emoji text)
returns void language plpgsql security definer set search_path=pg_catalog as $$
declare uid uuid:=auth.uid(); thread uuid;
begin
 select conversation_id into thread from public.chat_messages where id=p_message and deleted_at is null;
 if uid is null or thread is null or not public.student_beta_chat_can_interact(thread) then raise exception 'message_not_available' using errcode='42501';end if;
 delete from public.student_message_reactions where message_id=p_message and user_id=uid;
 if nullif(trim(coalesce(p_emoji,'')),'') is not null then
 insert into public.student_message_reactions(message_id,user_id,emoji) values(p_message,uid,left(trim(p_emoji),16)) on conflict(message_id,user_id) do update set emoji=excluded.emoji,created_at=now();
 end if;
end$$;
create or replace function public.student_set_room_message_reaction_v181(p_message uuid,p_emoji text)
returns void language plpgsql security definer set search_path=pg_catalog as $$
declare uid uuid:=auth.uid(); thread uuid;
begin
 select room_id into thread from public.student_social_room_messages where id=p_message and deleted_at is null;
 if uid is null or thread is null or not public.student_beta_chat_account_allowed() or not public.student_is_social_room_member(thread) then raise exception 'message_not_available' using errcode='42501';end if;
 delete from public.student_room_message_reactions where message_id=p_message and user_id=uid;
 if nullif(trim(coalesce(p_emoji,'')),'') is not null then
 insert into public.student_room_message_reactions(message_id,user_id,emoji) values(p_message,uid,left(trim(p_emoji),16)) on conflict(message_id,user_id) do update set emoji=excluded.emoji,created_at=now();
 end if;
end$$;
create or replace function public.student_room_admin_required(p_room uuid)
returns boolean language sql stable security definer set search_path=pg_catalog as $$
 select public.student_beta_chat_account_allowed() and exists(select 1 from public.student_social_room_members where room_id=p_room and user_id=auth.uid() and member_role in ('owner','admin'))
$$;
create or replace function public.student_is_social_room_member(p_room uuid)
returns boolean language sql stable security definer set search_path=pg_catalog as $$
 select public.student_beta_chat_account_allowed() and exists(select 1 from public.student_social_room_members where room_id=p_room and user_id=auth.uid())
$$;
create or replace function public.student_add_social_room_member(p_room uuid,p_username text)
returns void language plpgsql security definer set search_path=pg_catalog as $$
declare target uuid; cap integer; uid uuid:=auth.uid();
begin
 if not public.student_room_admin_required(p_room) then raise exception 'room_admin_required' using errcode='42501';end if;
 perform 1 from public.student_social_rooms where id=p_room for update;
 if not found then raise exception 'room_not_found';end if;
 if not public.student_room_admin_required(p_room) then raise exception 'room_admin_required' using errcode='42501';end if;
 select p.id into target from public.profiles p join auth.users u on u.id=p.id where lower(p.username)=lower(trim(both '@' from trim(p_username))) and (u.banned_until is null or u.banned_until<=now()) limit 1;
 if target is null or (target<>uid and public.student_is_blocked_with(target)) then raise exception 'user_not_available' using errcode='42501';end if;
 if exists(select 1 from public.student_social_room_members where room_id=p_room and user_id=target) then return;end if;
 select max_members into cap from public.student_social_room_settings where id=1;
 if cap is null or (select count(*) from public.student_social_room_members where room_id=p_room)>=cap then raise exception 'room_capacity_reached';end if;
 insert into public.student_social_room_members(room_id,user_id,member_role) values(p_room,target,'member') on conflict do nothing;
end$$;
create or replace function public.student_remove_social_room_member(p_room uuid,p_username text)
returns void language plpgsql security definer set search_path=pg_catalog as $$
declare target uuid; caller_role text; target_role text;
begin
 if not public.student_room_admin_required(p_room) then raise exception 'room_admin_required' using errcode='42501';end if;
 perform 1 from public.student_social_rooms where id=p_room for update;
 select member_role into caller_role from public.student_social_room_members where room_id=p_room and user_id=auth.uid();
 if caller_role is null or caller_role not in ('owner','admin') then raise exception 'room_admin_required' using errcode='42501';end if;
 select id into target from public.profiles where lower(username)=lower(trim(both '@' from trim(p_username))) limit 1;
 select member_role into target_role from public.student_social_room_members where room_id=p_room and user_id=target;
 if target_role is null then raise exception 'user_not_room_member';end if;
 if target=auth.uid() or target_role='owner' or (caller_role='admin' and target_role='admin') then raise exception 'member_role_locked' using errcode='42501';end if;
 delete from public.student_social_room_members where room_id=p_room and user_id=target;
end$$;
CREATE OR REPLACE FUNCTION public.student_set_social_room_member_role(p_room uuid, p_username text, p_role text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare target uuid; caller_role text;
begin
 select member_role into caller_role from public.student_social_room_members where room_id=p_room and user_id=auth.uid() for share;
 if caller_role is null or caller_role <> 'owner' or not public.student_beta_chat_account_allowed() then raise exception 'room_admin_required' using errcode='42501'; end if;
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
CREATE OR REPLACE FUNCTION public.student_transfer_social_room_ownership(p_room uuid, p_username text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare target uuid; old_owner uuid:=auth.uid();
begin
 if not public.student_beta_chat_account_allowed() then raise exception 'account_blocked' using errcode='42501'; end if;
 perform 1 from public.student_social_rooms where id=p_room and owner_id=old_owner for update;
 if not found then raise exception 'room_owner_required'; end if;
 select id into target from public.profiles where lower(username)=lower(trim(both '@' from trim(p_username))) limit 1;
 if target is null or target=old_owner or public.student_is_blocked_with(target) then raise exception 'user_not_found'; end if;
 if not exists(select 1 from public.student_social_room_members where room_id=p_room and user_id=target) then raise exception 'target_must_be_member'; end if;
 update public.student_social_room_members set member_role='member' where room_id=p_room and user_id=old_owner;
 update public.student_social_room_members set member_role='owner' where room_id=p_room and user_id=target;
 update public.student_social_rooms set owner_id=target,updated_at=now() where id=p_room;
end; $function$
;
-- Free creation is a server policy, never a client-only label.
alter table public.student_social_room_settings add constraint student_social_chat_creation_always_free check(group_price_diamonds=0 and channel_price_diamonds=0);
create or replace function public.student_admin_set_social_room_prices(p_group integer,p_channel integer,p_max_members integer default 500)
returns void language plpgsql security definer set search_path=pg_catalog as $$
begin
 perform public.student_assert_admin();
 if coalesce(p_group,0)<>0 or coalesce(p_channel,0)<>0 then raise exception 'social_chat_creation_is_free';end if;
 update public.student_social_room_settings set max_members=greatest(coalesce(p_max_members,500),2),updated_at=now() where id=1;
end$$;
alter publication supabase_realtime add table public.student_social_room_messages;
-- Realtime still requires membership RLS; banned accounts also fail the member helper.
delete from public.student_message_reactions r using public.messages m where r.message_id=m.id and not exists(select 1 from public.chat_messages c where c.id=m.id);
drop function public.send_message(uuid,text) restrict;
drop table public.messages restrict;
-- The old hidden-chat trigger referenced a conversation_id absent from the old table.
-- Apply the same behavior to the actual chat_messages table.
create trigger trg_student_restore_hidden_chat_v21 after insert on public.chat_messages for each row execute function public.student_restore_hidden_chat_on_message_v21();
revoke all on function public.student_set_message_reaction_v181(uuid,text),public.student_set_room_message_reaction_v181(uuid,text),public.student_add_social_room_member(uuid,text),public.student_remove_social_room_member(uuid,text),public.student_set_social_room_member_role(uuid,text,text),public.student_transfer_social_room_ownership(uuid,text),public.student_admin_set_social_room_prices(integer,integer,integer) from public,anon;
grant execute on function public.student_set_message_reaction_v181(uuid,text),public.student_set_room_message_reaction_v181(uuid,text),public.student_add_social_room_member(uuid,text),public.student_remove_social_room_member(uuid,text),public.student_set_social_room_member_role(uuid,text,text),public.student_transfer_social_room_ownership(uuid,text),public.student_admin_set_social_room_prices(integer,integer,integer) to authenticated;

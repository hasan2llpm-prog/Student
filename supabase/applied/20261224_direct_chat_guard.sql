-- Direct chat only: current-caller block lookup, safe start, legacy direct-send guard.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
create or replace function public.student_is_blocked_with(p_other_user uuid)
returns boolean language plpgsql stable security definer set search_path=pg_catalog as $is_blocked$
declare uid uuid:=auth.uid();
begin
 if uid is null then raise exception 'unauthorized' using errcode='42501'; end if;
 -- Same boolean for invalid, unavailable, banned or blocked accounts to fail closed.
 if p_other_user is null or uid=p_other_user then return true; end if;
 if not exists(select 1 from auth.users u join public.profiles p on p.id=u.id
    where u.id=uid and (u.banned_until is null or u.banned_until<=now()))
  or not exists(select 1 from auth.users u join public.profiles p on p.id=u.id
    where u.id=p_other_user and (u.banned_until is null or u.banned_until<=now())) then return true; end if;
 return exists(select 1 from public.chat_blocks b
   where (b.blocker_id=uid and b.blocked_id=p_other_user) or (b.blocker_id=p_other_user and b.blocked_id=uid))
  or exists(select 1 from public.blocks b
   where (b.blocker_id=uid and b.blocked_id=p_other_user) or (b.blocker_id=p_other_user and b.blocked_id=uid));
end $is_blocked$;
revoke all on function public.student_is_blocked_with(uuid) from public,anon;
grant execute on function public.student_is_blocked_with(uuid) to authenticated;

create or replace function public.student_start_direct_chat(p_other_user uuid)
returns uuid language plpgsql security definer set search_path=pg_catalog as $start_chat$
declare uid uuid:=auth.uid(); v_id uuid; member_blocked boolean;
begin
 if uid is null or p_other_user is null or p_other_user=uid then raise exception 'INVALID_USER'; end if;
 -- Serialize both orders of the same pair. No global lock or historical merge.
 perform pg_advisory_xact_lock(hashtextextended('student-direct-chat:'||least(uid,p_other_user)::text||':'||greatest(uid,p_other_user)::text,0));
 if public.student_is_blocked_with(p_other_user) then raise exception 'BLOCKED' using errcode='42501'; end if;
 select c.id,(a.is_banned or b.is_banned) into v_id,member_blocked
 from public.chat_conversations c
 join public.chat_members a on a.conversation_id=c.id and a.user_id=uid
 join public.chat_members b on b.conversation_id=c.id and b.user_id=p_other_user
 where c.kind='direct' and (select count(*) from public.chat_members x where x.conversation_id=c.id)=2
 order by (a.is_banned or b.is_banned),c.created_at,c.id limit 1;
 if v_id is not null then
  if member_blocked then raise exception 'BLOCKED' using errcode='42501'; end if;
  return v_id;
 end if;
 insert into public.chat_conversations(kind,created_by) values('direct',uid) returning id into v_id;
 insert into public.chat_members(conversation_id,user_id,role) values(v_id,uid,'member'),(v_id,p_other_user,'member');
 return v_id;
end $start_chat$;
revoke all on function public.student_start_direct_chat(uuid) from public,anon;
grant execute on function public.student_start_direct_chat(uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.student_send_message(p_conversation uuid, p_body text DEFAULT ''::text, p_reply_to uuid DEFAULT NULL::uuid, p_message_type text DEFAULT 'text'::text, p_media_url text DEFAULT NULL::text, p_file_name text DEFAULT NULL::text, p_file_size bigint DEFAULT NULL::bigint)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare c chat_conversations%rowtype; me chat_members%rowtype; v_id uuid;
begin
 select * into c from chat_conversations where id=p_conversation;
 select * into me from chat_members where conversation_id=p_conversation and user_id=auth.uid() and not is_banned;
 if me.user_id is null then raise exception 'NOT_MEMBER'; end if;
 -- Preserve legacy payload/attachments but prevent direct blocked-account bypass.
 if c.kind='direct' and not public.student_beta_chat_can_interact(p_conversation) then raise exception 'BLOCKED' using errcode='42501'; end if;
 if c.kind='channel' and me.role not in ('owner','admin') then raise exception 'ADMINS_ONLY'; end if;
 if p_message_type='text' and nullif(trim(coalesce(p_body,'')),'') is null then raise exception 'EMPTY_MESSAGE'; end if;
 insert into chat_messages(conversation_id,sender_id,body,message_type,media_url,file_name,file_size,reply_to)
 values(p_conversation,auth.uid(),left(coalesce(p_body,''),10000),p_message_type,p_media_url,p_file_name,p_file_size,p_reply_to) returning id into v_id;
 update chat_conversations set updated_at=now() where id=p_conversation;
 return v_id;
end$function$
;
commit;

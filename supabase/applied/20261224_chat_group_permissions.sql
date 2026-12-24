-- Social chat group/channel permissions only. No voice/study-room changes.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
create or replace function public.student_set_social_room_permissions_beta(p_room uuid,p_text boolean,p_media boolean,p_files boolean)
returns void language plpgsql security definer set search_path=pg_catalog as $permissions$
declare uid uuid:=auth.uid(); kind_value text; mrole text;
begin
 if uid is null or not public.student_beta_chat_account_allowed() then raise exception 'room_admin_required' using errcode='42501'; end if;
 if p_room is null or p_text is null or p_media is null or p_files is null then raise exception 'invalid_room_permissions'; end if;
 select m.member_role into mrole from public.student_social_room_members m
 where m.room_id=p_room and m.user_id=uid for share;
 if mrole is null or mrole not in ('owner','admin') then raise exception 'room_admin_required' using errcode='42501'; end if;
 select r.kind into kind_value from public.student_social_rooms r where r.id=p_room for update;
 if not found then raise exception 'room_not_found'; end if;
 if kind_value='channel' and (p_text or p_media or p_files) then raise exception 'channel_post_admin_only'; end if;
 update public.student_social_rooms set members_can_text=p_text,members_can_media=p_media,members_can_files=p_files,updated_at=now() where id=p_room;
end $permissions$;
revoke all on function public.student_set_social_room_permissions_beta(uuid,boolean,boolean,boolean) from public,anon;
grant execute on function public.student_set_social_room_permissions_beta(uuid,boolean,boolean,boolean) to authenticated;

-- Old clients must obey the same group posting permissions. Their public/legacy
-- payload processing remains unchanged for authorized messages.
CREATE OR REPLACE FUNCTION public.student_send_social_room_message(p_room uuid, p_body text, p_type text DEFAULT 'text'::text, p_media_url text DEFAULT NULL::text, p_file_name text DEFAULT NULL::text, p_reply_to uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare uid uuid:=auth.uid(); rid uuid; room_kind text; mrole text; can_text boolean; can_media boolean; can_files boolean; typ text:=lower(coalesce(nullif(p_type,''),'text'));
begin
 select r.kind,m.member_role,coalesce(r.members_can_text,r.kind='group'),coalesce(r.members_can_media,r.kind='group'),coalesce(r.members_can_files,r.kind='group') into room_kind,mrole,can_text,can_media,can_files from public.student_social_rooms r join public.student_social_room_members m on m.room_id=r.id and m.user_id=uid where r.id=p_room;
 if room_kind is null or mrole is null or not public.student_beta_chat_account_allowed() then raise exception 'not_room_member'; end if;
 if room_kind='channel' and mrole not in ('owner','admin') then raise exception 'channel_post_admin_only'; end if;
 -- Classify legacy payload without changing its original stored type or URL.
 if mrole not in ('owner','admin') then
  if typ='text' and (nullif(trim(coalesce(p_media_url,'')),'') is not null or nullif(trim(coalesce(p_file_name,'')),'') is not null) then raise exception 'invalid_text_attachment'; end if;
  if not (case when typ='text' then can_text when typ in ('image','video','audio') then can_media else can_files end) then raise exception 'room_post_permission_denied' using errcode='42501'; end if;
 end if;
 insert into public.student_social_room_messages(room_id,sender_id,body,message_type,media_url,file_name,reply_to)
 values(p_room,uid,left(coalesce(p_body,''),8000),coalesce(nullif(p_type,''),'text'),p_media_url,p_file_name,p_reply_to) returning id into rid;
 return rid;
end; $function$
;
commit;

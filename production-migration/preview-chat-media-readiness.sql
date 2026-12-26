-- Review then apply to the production chat contract only upon release approval.
-- Do not change room logic, storage policies, existing media, or any user data.
-- Remove cross-client decoding capability gate only for the shared chat
-- conversation model. A PRIVATE attachment remains readable only by members
-- under the existing storage ACL; a legacy client that cannot decode the URI
-- must update, never receive a public copy.
begin;
create or replace function public.student_private_chat_media_ready_beta_v1(p_kind text,p_thread uuid)
returns boolean language plpgsql stable security definer set search_path=pg_catalog as $function$
begin
 if p_kind is null or p_thread is null or p_kind not in ('direct','room')
  or not public.student_beta_chat_account_allowed() then return false; end if;
 if not exists(select 1 from student_chat_private.media_decoder_capabilities c where c.user_id=auth.uid()) then return false; end if;
 if p_kind='direct' then
  return public.student_beta_chat_can_interact(p_thread) and exists(
   select 1 from public.chat_conversations c join public.chat_members m on m.conversation_id=c.id
   left join public.student_preview_chat_options o on o.conversation_id=c.id
   where c.id=p_thread and m.user_id=auth.uid() and not m.is_banned
   and (m.muted_until is null or m.muted_until<=now())
   and (c.kind<>'channel' or m.role in ('owner','admin'))
   and (c.kind<>'group' or m.role in ('owner','admin') or
        (coalesce(o.members_can_send,true) and
         (coalesce(o.members_can_media,true) or coalesce(o.members_can_files,true)))));
 else
 -- Original live-room branch retained verbatim; not part of this update.
  return exists(select 1 from public.student_social_rooms r join public.student_social_room_members m on m.room_id=r.id
    where r.id=p_thread and m.user_id=auth.uid()
    and (m.member_role in ('owner','admin') or (r.kind='group' and
       (coalesce(r.members_can_media,true) or coalesce(r.members_can_files,true)))))
    and not exists(select 1 from public.student_social_room_members m join auth.users u on u.id=m.user_id
      where m.room_id=p_thread and (u.banned_until is null or u.banned_until<=now())
      and not exists(select 1 from student_chat_private.media_decoder_capabilities c where c.user_id=m.user_id));
 end if;
end $function$;
-- Existing function OID and grants are preserved. Explicitly retain restricted RPC access.
revoke execute on function public.student_private_chat_media_ready_beta_v1(text,uuid) from public,anon;
grant execute on function public.student_private_chat_media_ready_beta_v1(text,uuid) to authenticated;
commit;

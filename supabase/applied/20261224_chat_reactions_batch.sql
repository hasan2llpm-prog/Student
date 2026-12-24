-- One membership-scoped reaction summary per message page, no per-bubble polling.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
create or replace function public.student_get_chat_reactions_beta_v1(p_kind text,p_thread uuid,p_messages uuid[])
returns table(message_id uuid,my_reaction text,reaction_count bigint)
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 if auth.uid() is null or not public.student_beta_chat_account_allowed() or p_thread is null
    or p_kind is null or p_kind not in ('direct','room')
    or p_messages is null or cardinality(p_messages)>40 then
  raise exception 'invalid_reaction_request' using errcode='22023';
 end if;
 if p_kind='direct' then
  if not student_chat_private.member_of_thread(p_thread) then raise exception 'not_chat_member' using errcode='42501'; end if;
  return query select m.id,max(r.emoji) filter(where r.user_id=auth.uid()),count(r.user_id)
    from public.chat_messages m left join public.student_message_reactions r on r.message_id=m.id
    where m.conversation_id=p_thread and m.id=any(p_messages) and m.deleted_at is null
    group by m.id;
 else
  if not public.student_is_social_room_member(p_thread) then raise exception 'not_room_member' using errcode='42501'; end if;
  return query select m.id,max(r.emoji) filter(where r.user_id=auth.uid()),count(r.user_id)
    from public.student_social_room_messages m left join public.student_room_message_reactions r on r.message_id=m.id
    where m.room_id=p_thread and m.id=any(p_messages) and m.deleted_at is null
    group by m.id;
 end if;
end $$;
revoke all on function public.student_get_chat_reactions_beta_v1(text,uuid,uuid[]) from public,anon;
grant execute on function public.student_get_chat_reactions_beta_v1(text,uuid,uuid[]) to authenticated;
commit;

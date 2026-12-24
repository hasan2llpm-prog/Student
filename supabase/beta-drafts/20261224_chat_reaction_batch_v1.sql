begin;
create or replace function public.student_chat_reaction_summary_beta_v1(p_kind text,p_thread uuid,p_ids uuid[])
returns table(message_id uuid,reaction_count bigint,my_emoji text)
language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=auth.uid();
begin
 if uid is null or not public.student_beta_chat_account_allowed() or coalesce(cardinality(p_ids),0)>200 then raise exception 'not_chat_member' using errcode='42501';end if;
 if p_kind='direct' then
  if not exists(select 1 from public.chat_members where conversation_id=p_thread and user_id=uid and not is_banned) then raise exception 'not_chat_member' using errcode='42501';end if;
  return query select m.id,count(r.user_id),max(r.emoji) filter(where r.user_id=uid)
   from public.chat_messages m left join public.student_message_reactions r on r.message_id=m.id
   where m.conversation_id=p_thread and m.id=any(p_ids) and m.deleted_at is null group by m.id;
 elsif p_kind='room' then
  if not exists(select 1 from public.student_social_room_members where room_id=p_thread and user_id=uid) then raise exception 'not_chat_member' using errcode='42501';end if;
  return query select m.id,count(r.user_id),max(r.emoji) filter(where r.user_id=uid)
   from public.student_social_room_messages m left join public.student_room_message_reactions r on r.message_id=m.id
   where m.room_id=p_thread and m.id=any(p_ids) and m.deleted_at is null group by m.id;
 else raise exception 'invalid_chat_kind';end if;
end $$;
revoke all on function public.student_chat_reaction_summary_beta_v1(text,uuid,uuid[]) from public,anon;
grant execute on function public.student_chat_reaction_summary_beta_v1(text,uuid,uuid[]) to authenticated;
commit;

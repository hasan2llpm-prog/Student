-- Repair recursive direct-chat RLS; scoped only to the chat membership policy.
-- Current caller only. No cross-user membership oracle is introduced.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
create schema if not exists student_chat_private;
revoke all on schema student_chat_private from public,anon;
grant usage on schema student_chat_private to authenticated;
create or replace function student_chat_private.member_of_thread(p_conversation uuid)
returns boolean language sql stable security definer set search_path=pg_catalog as $$
 select auth.uid() is not null and exists(
  select 1 from public.chat_members m
  where m.conversation_id=p_conversation and m.user_id=auth.uid() and not m.is_banned
 );
$$;
revoke all on function student_chat_private.member_of_thread(uuid) from public,anon;
grant execute on function student_chat_private.member_of_thread(uuid) to authenticated;
alter policy chat_members_select on public.chat_members to authenticated
 using(user_id=(select auth.uid()) or student_chat_private.member_of_thread(conversation_id));
commit;

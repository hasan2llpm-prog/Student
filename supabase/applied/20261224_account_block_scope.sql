-- Restore profile/search account-block RPCs using existing own-row RLS.
-- Distinct chat_blocks are intentionally preserved on account unblock.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
create or replace function public.student_block_user(p_user uuid)
returns void language plpgsql security invoker set search_path=pg_catalog as $block$
declare uid uuid:=auth.uid();
begin
 if uid is null or not public.student_beta_chat_account_allowed() then raise exception 'unauthorized' using errcode='42501'; end if;
 if p_user is null or p_user=uid or not exists(select 1 from public.profiles where id=p_user)
   or not exists(select 1 from public.profiles where id=uid) then raise exception 'invalid_user'; end if;
 insert into public.blocks(blocker_id,blocked_id) values(uid,p_user)
 on conflict(blocker_id,blocked_id) do nothing;
end $block$;
revoke all on function public.student_block_user(uuid) from public,anon;
grant execute on function public.student_block_user(uuid) to authenticated;

create or replace function public.student_unblock_user(p_user uuid)
returns void language plpgsql security invoker set search_path=pg_catalog as $unblock$
declare uid uuid:=auth.uid();
begin
 if uid is null or not public.student_beta_chat_account_allowed() then raise exception 'unauthorized' using errcode='42501'; end if;
 if p_user is null or p_user=uid then raise exception 'invalid_user'; end if;
 delete from public.blocks where blocker_id=uid and blocked_id=p_user;
end $unblock$;
revoke all on function public.student_unblock_user(uuid) from public,anon;
grant execute on function public.student_unblock_user(uuid) to authenticated;

create or replace function public.student_my_blocked_users_v1()
returns table(blocked_id uuid,social_blocked boolean,chat_blocked boolean)
language sql stable security invoker set search_path=pg_catalog as $my_blocks$
 select x.blocked_id,bool_or(x.social_blocked),bool_or(x.chat_blocked) from (
  select b.blocked_id,true as social_blocked,false as chat_blocked from public.blocks b where b.blocker_id=auth.uid()
  union all
  select b.blocked_id,false,true from public.chat_blocks b where b.blocker_id=auth.uid()
 ) x where public.student_beta_chat_account_allowed() group by x.blocked_id order by x.blocked_id
$my_blocks$;
revoke all on function public.student_my_blocked_users_v1() from public,anon;
grant execute on function public.student_my_blocked_users_v1() to authenticated;
commit;

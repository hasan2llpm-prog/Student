-- Optional rollback-only verification after installing the global presence migration.
-- Uses existing allowed public direct-chat pair with no live app leases to
-- exercise real JWT membership, without inserting messages or notifications.
begin;
do $$
declare thread_id uuid; viewer uuid; peer uuid; outsider uuid; sid uuid:=gen_random_uuid(); row_result record; started_at timestamptz:=statement_timestamp();
begin
 select c.id,m.user_id,o.user_id into thread_id,viewer,peer
 from public.chat_conversations c
 join public.chat_members m on m.conversation_id=c.id and not m.is_banned
 join public.chat_members o on o.conversation_id=c.id and o.user_id<>m.user_id and not o.is_banned
 join public.profiles p on p.id=o.user_id and p.account_status='public'
 where c.kind='direct' and student_preview_chat_private.active(m.user_id)
 and student_preview_chat_private.active(o.user_id) and not student_preview_chat_private.blocked(m.user_id,o.user_id)
 and not exists(select 1 from student_preview_games_private.presence s where s.user_id=o.user_id and s.expires_at>started_at)
 limit 1;
 if thread_id is null then raise exception 'No currently offline allowed public peer for the rollback test';end if;
 if has_table_privilege('authenticated','student_preview_games_private.app_last_seen','SELECT') then raise exception 'Private presence exposed';end if;
 if has_function_privilege('anon','public.student_preview_chat_app_activity_v1(uuid)','EXECUTE') then raise exception 'Anonymous presence exposed';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',peer,'role','authenticated','session_id',sid)::text,true);
 perform public.student_preview_game_presence_v1(true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',viewer,'role','authenticated','session_id',gen_random_uuid())::text,true);
 select * into row_result from public.student_preview_chat_app_activity_v1(thread_id) a where a.user_id=peer;
 if not found or row_result.seen_at is null or row_result.seen_at<started_at or row_result.online_until<=started_at then
  raise exception 'Foreground heartbeat did not become visible through existing chat without chat tick';
 end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',peer,'role','authenticated','session_id',sid)::text,true);
 perform public.student_preview_game_presence_v1(false);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',viewer,'role','authenticated','session_id',gen_random_uuid())::text,true);
 select * into row_result from public.student_preview_chat_app_activity_v1(thread_id) a where a.user_id=peer;
 if not found or row_result.seen_at is null or row_result.seen_at<started_at or row_result.online_until is not null then
  raise exception 'App exit did not persist last-seen while clearing online lease';
 end if;
 select p.id into outsider from public.profiles p where student_preview_chat_private.active(p.id)
 and not exists(select 1 from public.chat_members m where m.conversation_id=thread_id and m.user_id=p.id) limit 1;
 if outsider is not null then
  perform set_config('request.jwt.claims',jsonb_build_object('sub',outsider,'role','authenticated','session_id',gen_random_uuid())::text,true);
  if exists(select 1 from public.student_preview_chat_app_activity_v1(thread_id)) then raise exception 'Nonmember presence leaked';end if;
 end if;
 raise notice 'Global presence verified: app heartbeat, exit/last seen, member-only query, no anonymous access';
end $$;
rollback;

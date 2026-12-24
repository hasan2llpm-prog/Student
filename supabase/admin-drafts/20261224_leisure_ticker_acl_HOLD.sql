
-- HOLD: private Supabase Realtime topic ACL.
-- MUST be applied only by authorized owner (realtime.messages table owner or a
-- role inheriting ownership / superuser explicitly authorized by project owner).
-- Current connected postgres is NOT owner, NOT superuser, not a member of
-- supabase_realtime_admin. Do not execute under current unverified capability.
-- No changes to existing non-prefixed topics, voice/study rooms, or app history.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
do $$declare owner_name text; privileged boolean;
begin
 select pg_get_userbyid(c.relowner),c.relrowsecurity into owner_name,privileged
 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='realtime' and c.relname='messages';
 if owner_name is null or not privileged then raise exception 'realtime_authorization_table_not_ready';end if;
 if not (pg_has_role(current_user,owner_name,'USAGE') or exists(select 1 from pg_roles where rolname=current_user and rolsuper)) then
 raise exception 'realtime_policy_install_owner_required';
 end if;
 if to_regprocedure('realtime.topic()') is null then raise exception 'realtime_topic_unavailable';end if;
end $$;
drop policy if exists student_leisure_activity_receive_v1 on realtime.messages;
create policy student_leisure_activity_receive_v1 on realtime.messages for select to authenticated using(
 extension='broadcast'
 and topic=(select realtime.topic())
 and (select realtime.topic())='student-leisure-activity:'||(select auth.uid())::text
);
-- Even if later a broad permissive Realtime policy exists, the new topic prefix
-- can only be received by the exact authenticated recipient; no client INSERT.
drop policy if exists student_leisure_activity_receive_guard_v1 on realtime.messages;
create policy student_leisure_activity_receive_guard_v1 on realtime.messages as restrictive for select to authenticated using(
 (coalesce(topic,'') not like 'student-leisure-activity:%' and coalesce((select realtime.topic()),'') not like 'student-leisure-activity:%')
 or (extension='broadcast' and topic=(select realtime.topic()) and (select realtime.topic())='student-leisure-activity:'||(select auth.uid())::text)
);
drop policy if exists student_leisure_activity_no_client_send_v1 on realtime.messages;
create policy student_leisure_activity_no_client_send_v1 on realtime.messages as restrictive for insert to authenticated,anon with check(
 coalesce(topic,'') not like 'student-leisure-activity:%'
 and coalesce((select realtime.topic()),'') not like 'student-leisure-activity:%'
);
drop policy if exists student_leisure_activity_no_anon_receive_v1 on realtime.messages;
create policy student_leisure_activity_no_anon_receive_v1 on realtime.messages as restrictive for select to anon using(
 coalesce(topic,'') not like 'student-leisure-activity:%'
 and coalesce((select realtime.topic()),'') not like 'student-leisure-activity:%'
);
commit;

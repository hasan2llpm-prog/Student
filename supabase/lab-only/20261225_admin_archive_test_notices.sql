
-- Archive only test fixtures; daily vocabulary and administrative notices remain intact.
create or replace function lab_private.notice_visible(n public.notifications) returns boolean language sql stable security definer set search_path='' as $function$
select auth.uid() is not null and coalesce(n.metadata->>'lab_archived','false')<>'true' and (n.user_id=auth.uid() or (n.user_id is null and n.is_broadcast and n.audience in ('all','all_users','everyone'))) and (case when n.reference_type='chat' then n.reference_id is not null and lab_private.is_member(n.reference_id) and (case when lab_private.notice_kind(n)='chat_message' then exists(select 1 from public.chat_messages m where m.conversation_id=n.reference_id and m.id::text=n.metadata->>'message_id' and m.deleted_at is null) else true end) else true end)
$function$;
create function lab_private.admin_archive_test_notices() returns integer language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 if not lab_private.staff_has('audit') then raise exception 'غير مصرح';end if;
 update public.notifications set metadata=coalesce(metadata,'{}'::jsonb)||'{"lab_archived":true}'::jsonb where metadata->>'lab_demo'='true' and coalesce(metadata->>'lab_archived','false')<>'true' and kind='lab_demo';
 get diagnostics n=row_count;
 perform lab_private.log_admin('archive_test_notices','notification','lab_demo',jsonb_build_object('count',n));return n;
end$$;
create function public.lab_admin_archive_test_notices() returns integer language sql set search_path='' as $$select lab_private.admin_archive_test_notices()$$;
revoke all on function lab_private.admin_archive_test_notices(),public.lab_admin_archive_test_notices() from public,anon;
grant execute on function lab_private.admin_archive_test_notices(),public.lab_admin_archive_test_notices() to authenticated;


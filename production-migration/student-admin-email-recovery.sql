create or replace function student_preview_admin_private.account_email(p_user uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid := auth.uid(); result_email text;
begin
  if actor is null or not coalesce(student_admin_private.is_admin(), false) or not exists (
    select 1 from auth.sessions s where s.user_id=actor and s.id::text=auth.jwt()->>'session_id'
    and (s.not_after is null or s.not_after>now())
  ) then raise exception 'admin_required' using errcode='42501'; end if;
  if p_user is null then raise exception 'invalid_user' using errcode='22023'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('student-account-email:'||actor::text,0));
  if (select count(*) from public.student_admin_audit_log_v21 where admin_id=actor and action='account_email_view' and created_at>now()-interval '15 minutes')>=20
  then raise exception 'email_lookup_rate_limit' using errcode='P0001'; end if;
  select u.email into result_email from auth.users u join public.profiles p on p.id=u.id where u.id=p_user;
  if not found then raise exception 'account_not_found' using errcode='P0002'; end if;
  perform student_preview_admin_private.audit('account_email_view','user',p_user::text,jsonb_build_object('purpose','account_recovery'));
  return jsonb_build_object('email',result_email);
end $$;
revoke all on function student_preview_admin_private.account_email(uuid) from public, anon, authenticated;
grant execute on function student_preview_admin_private.account_email(uuid) to authenticated;
create or replace function public.student_admin_account_email_v1(p_user uuid)
returns jsonb language sql security invoker set search_path='' as $$
 select student_preview_admin_private.account_email(p_user)
$$;
revoke all on function public.student_admin_account_email_v1(uuid) from public, anon, authenticated;
grant execute on function public.student_admin_account_email_v1(uuid) to authenticated;

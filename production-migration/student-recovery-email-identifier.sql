-- Extend the existing owner-approved, one-time recovery workflow to incomplete profiles.
-- Preserve original grants, session validation, admin/banned protection, TTL and audit.
create or replace function student_preview_admin_private.issue_recovery(p_user uuid,p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); code text; exp timestamptz;
begin
 if actor is null or not coalesce(student_admin_private.is_admin(),false) or not exists(select 1 from auth.sessions s where s.user_id=actor and s.id::text=auth.jwt()->>'session_id' and (s.not_after is null or s.not_after>now())) then raise exception 'admin_required' using errcode='42501';end if;
 if p_user is null or p_user=actor or coalesce(length(trim(p_reason)),0) not between 5 and 200 or exists(select 1 from public.admin_users a where a.user_id=p_user) or not exists(select 1 from auth.users u join public.profiles p on p.id=u.id where u.id=p_user and (nullif(btrim(p.username),'') is not null or (length(coalesce(u.email,'')) between 3 and 254 and u.email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$')) and (u.banned_until is null or u.banned_until<=now()) and lower(coalesce(p.role,'')) not in ('admin','owner')) then raise exception 'recovery_not_available' using errcode='42501';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('student-recovery-owner:'||actor::text,0));
 if (select count(*) from public.student_admin_audit_log_v21 where admin_id=actor and action='account_recovery_issued' and created_at>now()-interval '1 hour')>=10 then raise exception 'recovery_rate_limit';end if;
 code:=pg_catalog.encode(extensions.gen_random_bytes(16),'hex');exp:=clock_timestamp()+interval '10 minutes';
 insert into student_login_private.recovery_codes(user_id,issued_by,code_hash,expires_at,consumed_at) values(p_user,actor,pg_catalog.encode(extensions.digest(code,'sha256'),'hex'),exp,null)
 on conflict(user_id) do update set issued_by=excluded.issued_by,code_hash=excluded.code_hash,expires_at=excluded.expires_at,consumed_at=null;
 perform student_preview_admin_private.audit('account_recovery_issued','user',p_user::text,jsonb_build_object('purpose','verified_account_owner_recovery'));
 return jsonb_build_object('code',code,'expires_at',exp);
end $$;
revoke all on function student_preview_admin_private.issue_recovery(uuid,text) from public,anon,authenticated;
grant execute on function student_preview_admin_private.issue_recovery(uuid,text) to authenticated;
create or replace function public.student_admin_issue_recovery_code_v1(p_user uuid,p_reason text)
returns jsonb language sql security invoker set search_path='' as $$select student_preview_admin_private.issue_recovery(p_user,p_reason)$$;
revoke all on function public.student_admin_issue_recovery_code_v1(uuid,text) from public,anon,authenticated;
grant execute on function public.student_admin_issue_recovery_code_v1(uuid,text) to authenticated;

create or replace function student_login_private.claim_recovery(p_username text,p_code text)
returns uuid language plpgsql security definer set search_path='' as $$
declare target uuid; issuer uuid;
begin
 if p_username is null or not (p_username ~ '^[a-z0-9_.]{1,64}$' or (length(p_username) between 3 and 254 and p_username ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$')) or p_code is null or p_code !~ '^[0-9a-f]{32}$' then return null;end if;
 update student_login_private.recovery_codes r set consumed_at=clock_timestamp()
 from public.profiles p,auth.users u where p.id=r.user_id and u.id=r.user_id and (lower(p.username)=lower(p_username) or (position('@' in p_username)>0 and lower(u.email)=lower(p_username)))
 and r.code_hash=pg_catalog.encode(extensions.digest(p_code,'sha256'),'hex') and r.consumed_at is null and r.expires_at>clock_timestamp()
 and (u.banned_until is null or u.banned_until<=now()) and lower(coalesce(p.role,'')) not in ('admin','owner')
 and not exists(select 1 from public.admin_users a where a.user_id=r.user_id)
 returning r.user_id,r.issued_by into target,issuer;
 if target is not null then insert into public.student_admin_audit_log_v21(admin_id,action,target_type,target_id,details) values(issuer,'account_recovery_code_claimed','user',target::text,jsonb_build_object('purpose','verified_account_owner_recovery'));end if;
 return target;
end $$;
revoke all on function student_login_private.claim_recovery(text,text) from public,anon,authenticated;
grant execute on function student_login_private.claim_recovery(text,text) to service_role;
create or replace function public.student_claim_recovery_code_v1(p_username text,p_code text)
returns uuid language sql security invoker set search_path='' as $$select student_login_private.claim_recovery(p_username,p_code)$$;
revoke all on function public.student_claim_recovery_code_v1(text,text) from public,anon,authenticated;
grant execute on function public.student_claim_recovery_code_v1(text,text) to service_role;

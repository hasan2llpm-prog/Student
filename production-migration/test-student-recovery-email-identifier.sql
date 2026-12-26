-- Rollback-only test. No real password change, code release, or external notification.
begin;
do $$ declare actor_id uuid; session_id uuid; target_id uuid; target_email text; code_value text; result uuid; begin
 select u.id,s.id into actor_id,session_id from auth.users u join public.admin_users a on a.user_id=u.id join public.profiles p on p.id=u.id join auth.sessions s on s.user_id=u.id where p.role='admin' and (s.not_after is null or s.not_after>now()) order by s.updated_at desc nulls last limit 1;
 select p.id,u.email into target_id,target_email from public.profiles p join auth.users u on u.id=p.id where nullif(btrim(p.username),'') is null and u.email is not null and (u.banned_until is null or u.banned_until<=now()) and lower(coalesce(p.role,'')) not in ('admin','owner') and not exists(select 1 from public.admin_users a where a.user_id=p.id) limit 1;
 if actor_id is null or target_id is null then raise exception 'test fixture unavailable';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',actor_id,'role','authenticated','session_id',session_id)::text,true);
 code_value:=public.student_admin_issue_recovery_code_v1(target_id,'rollback verification of account ownership')->>'code';
 if code_value is null or length(code_value)<>32 then raise exception 'code not generated';end if;
 if student_login_private.claim_recovery('unrelated@example.invalid',code_value) is not null then raise exception 'wrong email accepted';end if;
 result:=student_login_private.claim_recovery(lower(target_email),code_value);if result is distinct from target_id then raise exception 'email recovery failed';end if;
 if student_login_private.claim_recovery(lower(target_email),code_value) is not null then raise exception 'reused code accepted';end if;
end $$;
rollback;
select not has_function_privilege('anon','public.student_admin_issue_recovery_code_v1(uuid,text)','execute') and not has_function_privilege('authenticated','public.student_claim_recovery_code_v1(text,text)','execute') protected,'incomplete account code issuance, exact email match, one-time consumption passed; no password changed' result;

CREATE OR REPLACE FUNCTION public.student_preview_my_profile_v1()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$declare me uuid:=auth.uid();p public.profiles%rowtype;st student_identity_private.identity_state%rowtype;c timestamptz;own boolean;complete boolean;begin
 if me is null then raise exception 'unauthorized' using errcode='42501';end if;select * into p from public.profiles where id=me;if not found then raise exception 'profile_not_found';end if;select * into st from student_identity_private.identity_state where user_id=me;select completed_at into c from student_preview_profile_private.completed where user_id=me;own:=student_admin_private.is_admin();
 complete:=c is not null and student_identity_private.identity_complete(p.full_name,p.username,p.governorate,st.gender,p.requested_role,p.avatar_url) and length(trim(coalesce(p.school_name,'')))>=2;
 return jsonb_build_object('id',p.id,'username',p.username,'full_name',p.full_name,'role',p.role,'governorate',p.governorate,'avatar_url',p.avatar_url,'is_verified',p.is_verified,'verification_color',p.verification_color,'profile_completed_at',p.profile_completed_at,'requested_role',p.requested_role,'gender',st.gender,'school_name',p.school_name,'university_name',p.university_name,'university',p.university,'department',p.department,'stage',p.stage,'lab_details_completed_at',c,'lab_profile_edit_at',case when own then null else st.identity_locked_until end,'requires_setup',not own and not complete,'owner_exempt',own);
end$function$
;
-- Only canonical administrators can list or change verification. Existing role and badge data are retained.
create or replace function public.student_preview_verification_list_v1(p_query text default '', p_limit integer default 30,p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare q text:=pg_catalog.btrim(coalesce(p_query,'')); result jsonb;begin
 perform student_admin_private.require_admin();
 select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into result from (
 select p.id,p.full_name,p.username,p.role,p.is_verified,p.verification_color from public.profiles p
 where q='' or coalesce(p.full_name,'') ilike '%'||q||'%' or coalesce(p.username,'') ilike '%'||pg_catalog.ltrim(q,'@')||'%'
 order by p.created_at desc,p.id limit least(greatest(coalesce(p_limit,30),1),60) offset greatest(coalesce(p_offset,0),0))x;
 return result;end$$;
create or replace function public.student_preview_verification_set_v1(p_user uuid,p_verified boolean) returns void
language plpgsql security definer set search_path='' as $$
declare old_verified boolean;old_color text;new_color text;begin
 perform student_admin_private.require_admin();
 if p_user is null or p_verified is null then raise exception 'invalid_input';end if;
 select is_verified,verification_color into old_verified,old_color from public.profiles where id=p_user for update;if not found then raise exception 'profile_not_found';end if;
 if old_verified is not distinct from p_verified then return;end if;
 -- Original canonical grant method selects orange for admin, red for teachers, blue for other accounts.
 perform public.admin_set_student_verification(p_user,p_verified);
 select verification_color into new_color from public.profiles where id=p_user;
 perform student_preview_admin_private.audit(case when p_verified then 'verification_grant' else 'verification_revoke' end,'profile',p_user::text,jsonb_build_object('old_verified',old_verified,'old_color',old_color,'is_verified',p_verified,'verification_color',new_color));
 end$$;
revoke all on function public.student_preview_verification_list_v1(text,integer,integer),public.student_preview_verification_set_v1(uuid,boolean) from public,anon,authenticated;
grant execute on function public.student_preview_verification_list_v1(text,integer,integer),public.student_preview_verification_set_v1(uuid,boolean) to authenticated;
insert into public.student_preview_flags_v1(feature_key,name,state) values ('verification_badges','علامات توثيق الحسابات','active') on conflict(feature_key) do nothing;


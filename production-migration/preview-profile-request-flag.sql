create or replace function public.student_preview_request_profile_edit_v1(p_reason text) returns uuid language plpgsql security definer set search_path='' as $$declare me uuid:=auth.uid();id uuid;locked timestamptz;begin
 if me is null then raise exception 'unauthorized' using errcode='42501';end if;
 if not exists(select 1 from public.student_preview_flags_v1 where feature_key='profile_edit_requests' and (state='active' or (state='scheduled' and launch_at<=statement_timestamp()))) then raise exception 'طلبات التعديل المبكر غير متاحة حالياً';end if;
 perform 1 from public.profiles where public.profiles.id=me for update;select identity_locked_until into locked from student_identity_private.identity_state where user_id=me;
 if student_admin_private.is_admin() or locked is null or locked<=statement_timestamp() then raise exception 'يمكنك تعديل بياناتك مباشرة';end if;
 if coalesce(length(trim(p_reason)),0) not between 5 and 1000 then raise exception 'اكتب سبباً واضحاً للطلب';end if;
 if exists(select 1 from public.student_preview_profile_requests_v1 where user_id=me and status in ('pending','approved')) then raise exception 'لديك طلب قائم بالفعل';end if;
 insert into public.student_preview_profile_requests_v1(user_id,reason) values(me,trim(p_reason)) returning student_preview_profile_requests_v1.id into id;return id;
end$$;

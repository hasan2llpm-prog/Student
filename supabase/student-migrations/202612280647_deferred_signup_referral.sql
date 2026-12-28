-- Student: defer required referral until verified account completes profile.
-- Old v1 clients retain referral-at-signup, and the original Google intent flow still works.
CREATE OR REPLACE FUNCTION student_google_signup_private.capture()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
declare c text; provider text:=coalesce(new.raw_app_meta_data->>'provider','');
begin
 if new.raw_app_meta_data->>'student_bot_slot' ~ '^([1-9]|[1-4][0-9]|50)$' then return new; end if;
 if provider='google' then
  if new.email is null or not (public.student_google_signup_ready_v1() or public.student_google_signup_test_ready_v1(new.email)) then
   raise exception 'student_google_signup_closed';
  end if;
  delete from student_google_signup_private.intents
  where email_hash=pg_catalog.sha256(pg_catalog.convert_to(lower(trim(new.email)),'UTF8'))
   and expires_at>statement_timestamp() returning code into c;
  if c is not null and student_preview_referral_private.inviter(c) is null then c:=null;end if;
  -- Scoped test retains its pre-authorized intent requirement.
  if not public.student_google_signup_ready_v1() and c is null then raise exception 'student_google_referral_required';end if;
  insert into student_google_signup_private.pending(user_id,proposed_code) values(new.id,coalesce(c,''));
 elsif provider='email' and public.student_referral_signup_enabled_v1()
  and coalesce(new.raw_user_meta_data->>'student_referral_policy','')<>'v1' then
  -- New email accounts cannot bypass required invitation by omitting client metadata.
  -- The existing v1 trigger validates and captures older-client referrals independently.
  insert into student_google_signup_private.pending(user_id,proposed_code) values(new.id,'');
 end if;
 return new;
end $$;

CREATE OR REPLACE FUNCTION public.student_google_referral_confirm_v1(p_code text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
declare me uuid:=auth.uid(); c text:=trim(coalesce(p_code,'')); who uuid;
begin
 if me is null then raise exception 'unauthorized' using errcode='42501';end if;
 perform 1 from student_google_signup_private.pending where user_id=me and confirmed_at is null for update;
 if not found then return false;end if;
 if not exists(select 1 from auth.users where id=me and email_confirmed_at is not null and (banned_until is null or banned_until<=statement_timestamp())) then return false;end if;
 if c!~'^[1-9]([0-9]{0,4}|[0-9]{6,18})$' then return false;end if;
 who:=student_preview_referral_private.inviter(c);
 if who is null or who=me or exists(select 1 from student_google_signup_private.pending p where p.user_id=who and not exists(select 1 from student_preview_profile_private.completed k where k.user_id=who)) then return false;end if;
 insert into student_preview_referral_private.attributions(referred_user,inviter_user,code_at_signup) values(me,who,c) on conflict(referred_user) do nothing;
 if not exists(select 1 from student_preview_referral_private.attributions where referred_user=me and inviter_user=who and code_at_signup=c) then return false;end if;
 update student_google_signup_private.pending set confirmed_at=statement_timestamp() where user_id=me;
 return true;
end $$;
REVOKE ALL ON FUNCTION public.student_google_referral_confirm_v1(text) FROM public,anon;
GRANT EXECUTE ON FUNCTION public.student_google_referral_confirm_v1(text) TO authenticated;

-- Prevent setting canonical profile completion while an invitation is outstanding,
-- including clients that call older identity endpoints directly.
CREATE OR REPLACE FUNCTION student_google_signup_private.guard_canonical_completion()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
begin
 if new.profile_completed_at is not null and new.profile_completed_at is distinct from old.profile_completed_at
 and exists(select 1 from student_google_signup_private.pending where user_id=new.id and confirmed_at is null)
 then raise exception 'رمز الإحالة مطلوب لإكمال التسجيل' using errcode='42501';end if;
 return new;
end $$;
REVOKE ALL ON FUNCTION student_google_signup_private.guard_canonical_completion() FROM public,anon,authenticated;
DROP TRIGGER IF EXISTS student_deferred_referral_completion_guard ON public.profiles;
CREATE TRIGGER student_deferred_referral_completion_guard BEFORE UPDATE OF profile_completed_at ON public.profiles FOR EACH ROW EXECUTE FUNCTION student_google_signup_private.guard_canonical_completion();

CREATE OR REPLACE FUNCTION public.student_preview_my_profile_v2()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path TO '' AS $$
declare p jsonb; required boolean;
begin
 p:=public.student_preview_my_profile_v1();
 required:=public.student_google_referral_pending_v1();
 return p||jsonb_build_object('referral_required',required,'requires_setup',coalesce((p->>'requires_setup')::boolean,false) or (required and not coalesce((p->>'owner_exempt')::boolean,false)));
end $$;
REVOKE ALL ON FUNCTION public.student_preview_my_profile_v2() FROM public,anon;
GRANT EXECUTE ON FUNCTION public.student_preview_my_profile_v2() TO authenticated;

-- One transaction: referral claim and canonical 14-day profile lock succeed together.
-- Existing profile RPC's authorization and all field validation still apply.
CREATE OR REPLACE FUNCTION public.student_preview_save_profile_with_referral_v2(
 p_name text,p_username text,p_province text,p_gender text,p_school text,p_university text,p_department text,p_stage text,p_role text,p_avatar text,p_referral text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path TO '' AS $$
begin
 if auth.uid() is null then raise exception 'unauthorized' using errcode='42501';end if;
 if public.student_google_referral_pending_v1() and not public.student_google_referral_confirm_v1(p_referral) then
  raise exception 'رمز الإحالة غير صالح. تحقق من الرمز وحاول مجدداً.' using errcode='22023';
 end if;
 perform public.student_preview_save_profile_v1(p_name,p_username,p_province,p_gender,p_school,p_university,p_department,p_stage,p_role,p_avatar);
end $$;
REVOKE ALL ON FUNCTION public.student_preview_save_profile_with_referral_v2(text,text,text,text,text,text,text,text,text,text,text) FROM public,anon;
GRANT EXECUTE ON FUNCTION public.student_preview_save_profile_with_referral_v2(text,text,text,text,text,text,text,text,text,text,text) TO authenticated;

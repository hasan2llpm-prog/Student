-- Review uses the original queue. Only an explicit reviewed tap advances the due date;
-- saved items and the original vocabulary/verb progress remain untouched.
create function public.student_preview_review_done_v1(p_word_key text,p_expected_due timestamptz) returns timestamptz language plpgsql security invoker set search_path='' as $$
declare k text:=lower(trim(coalesce(p_word_key,''))); result timestamptz;begin
 if auth.uid() is null then raise exception 'auth_required' using errcode='42501';end if;
 if length(k) not between 1 and 150 or p_expected_due is null then raise exception 'invalid_review';end if;
 update public.english_review_queue set next_review_at=statement_timestamp()+interval '1 day',updated_at=statement_timestamp()
 where user_id=auth.uid() and word_key=k and next_review_at=p_expected_due and next_review_at<=statement_timestamp()
 returning next_review_at into result;
 if not found then select next_review_at into result from public.english_review_queue where user_id=auth.uid() and word_key=k;end if;
 if result is null then raise exception 'review_not_found';end if;return result;
end$$;
revoke all on function public.student_preview_review_done_v1(text,timestamptz) from public,anon;
grant execute on function public.student_preview_review_done_v1(text,timestamptz) to authenticated;

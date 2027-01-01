-- Only independently validated public dictionary vocabulary is added automatically.
-- Existing explicit opt-outs remain effective; newly eligible students need no extra prompt.
-- Public rows use day granularity to avoid exposing individual translation activity times.
create or replace function student_shared_vocab_private.consented(p_user uuid)
returns boolean language sql stable set search_path='' as $$
 select student_earned_verification_private.flag_enabled('shared_student_vocabulary')
 and exists(select 1 from auth.users u where u.id=p_user and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now()))
 and not exists(select 1 from public.student_shared_vocab_preferences_v1 p where p.user_id=p_user and not p.enabled)
$$;
alter table public.student_shared_vocab_words_v1 alter column created_at set default (date_trunc('day',timezone('UTC',now())) at time zone 'UTC');
update public.student_preview_flags_v1 set description='قائمة مشتركة للمفردات القاموسية الجديدة، تضاف تلقائياً من المترجم والقارئ دون نصوص أو حسابات.' where feature_key='shared_student_vocabulary';
notify pgrst,'reload schema';

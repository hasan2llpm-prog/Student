-- Learning uses the original student_learning_progress_v24 / student_vocabulary_assignment_v210
-- and original v210 RPCs. No migration of (or write to) student progress is required.
-- Only activate the previously unavailable Preview verbs route. Preserve custom admin scheduling.
update public.student_preview_flags_v1 set state='active',updated_at=now()
where feature_key='verbs' and state='coming_soon' and message='' and launch_at is null;

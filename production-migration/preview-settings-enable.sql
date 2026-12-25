-- Release the Preview user settings menu after signed OTA publication.
update public.student_preview_flags_v1 set state='active',updated_at=now() where feature_key='settings' and state='coming_soon' and coalesce(message,'')='' and launch_at is null;

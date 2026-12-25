-- Enable the reader only for the default unreleased Preview flag.
update public.student_preview_flags_v1
set state='active',updated_at=now()
where feature_key='file_reader' and state='coming_soon' and coalesce(message,'')='' and launch_at is null;

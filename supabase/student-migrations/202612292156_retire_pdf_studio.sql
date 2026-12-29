-- Retire the local PDF editor; preserve existing user documents and the file reader.
-- Retain a hidden marker so older OTA bundles hide the former entry on refresh.
update public.student_preview_flags_v1 set state='hidden',updated_at=now() where feature_key='pdf_studio';

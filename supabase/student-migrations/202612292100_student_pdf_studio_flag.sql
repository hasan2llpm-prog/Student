-- The PDF studio is local-only. Server-side administration controls visibility;
-- no document, design, saved file or content is uploaded to Supabase.
insert into public.student_preview_flags_v1(feature_key,name,description,state,message)
values('pdf_studio','محرر PDF','محرر مستندات A4 محلي بتصميم وقوالب وخطوط عربية وخرائط ذهنية، يعمل دون رفع الملفات للخادم','active','سيتوفر قريباً')
on conflict(feature_key) do nothing;

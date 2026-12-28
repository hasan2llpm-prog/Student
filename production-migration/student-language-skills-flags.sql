-- Add independent controls without enabling the parent until the matching OTA
-- is installed. The existing skills flag remains unchanged in this migration.
insert into public.student_preview_flags_v1(feature_key,name,description,state) values
 ('skills_reading','مهارات اللغة · القراءة','دروس القراءة الأصلية وقياس إنجازها','active'),
 ('skills_listening','مهارات اللغة · الاستماع','دروس الاستماع الأصلية باللغتين','active'),
 ('skills_writing','مهارات اللغة · الكتابة','تمارين الكتابة والمراجعة الذاتية','active'),
 ('skills_speaking','مهارات اللغة · التحدث','تمارين التحدث والتعرف على الكلام','active')
on conflict(feature_key) do nothing;

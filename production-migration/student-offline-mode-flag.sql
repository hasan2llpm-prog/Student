insert into public.student_preview_flags_v1(feature_key,name,description,state) values
 ('offline_mode','وضع التعلم دون إنترنت','إتاحة مركز التعلم المحلي عند فقد الاتصال، مع حفظ تقدم الحساب وعدم تشغيل المزايا المقيدة أو إرسال النشاط إلى الخادم حتى يعود الاتصال.','active')
on conflict(feature_key) do nothing;

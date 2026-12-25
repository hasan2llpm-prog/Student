-- Preview settings route is enabled only after its signed OTA is available.
insert into public.student_preview_flags_v1(feature_key,name,description,state,message)
values ('settings','الإعدادات','إعدادات الحساب والخصوصية والمظهر والإشعارات','coming_soon','')
on conflict(feature_key) do nothing;

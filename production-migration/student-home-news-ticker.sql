-- The existing audited, RBAC-checked admin flag writer and realtime flag
-- reader already own this content. Description holds one headline per line.
-- Blank content intentionally hides the ticker until an administrator writes news.
insert into public.student_preview_flags_v1(feature_key,name,description,state)
values ('home_news_ticker','شريط أخبار الرئيسية','','active')
on conflict(feature_key) do nothing;

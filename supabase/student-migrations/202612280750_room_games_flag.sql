insert into public.student_preview_flags_v1(feature_key,name,description,state)
values('room_games','الألعاب داخل الغرف','السماح بتحديات وتسلية تعليمية مع استمرار اتصال صوت الغرفة.','active')
on conflict(feature_key) do nothing;

-- Local educational listening practice. Admin can show/hide/schedule it.
-- No server score, rewards, XP, wallet or game headline is written.
insert into public.student_preview_flags_v1(feature_key,name,description,state)
values('game_listen_guess','اسمع وخمّن المعنى','استمع إلى الكلمة خمس مرات، واختر معناها الصحيح من ثلاثة خيارات','active')
on conflict(feature_key) do nothing;

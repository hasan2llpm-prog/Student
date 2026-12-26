-- Add a control for the new Student search screen without altering any existing flags.
insert into public.student_preview_flags_v1(feature_key,name,description,state)
values('search','البحث','البحث عن الحسابات والمفردات والمواد الدراسية','active')
on conflict(feature_key) do nothing;

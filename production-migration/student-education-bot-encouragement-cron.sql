-- Owner-authorized activation. Existing educational lesson and dictionary jobs unchanged.
begin;
select cron.schedule('student-education-bot-encouragement','*/2 * * * *','select student_education_bots_private.run_encouragement()');
update public.student_preview_flags_v1 set state='active' where feature_key in('education_bot_encouragement','education_bot_comment_heart');
commit;
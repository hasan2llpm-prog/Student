-- Existing job replaced, not duplicated. Times are 08:15 and 20:15 in Baghdad.
-- Run once manually when first published, then cron owns future batches.
begin;
select cron.schedule('student-education-bots-daily','15 5,17 * * *','select student_education_bots_private.run_daily()');
commit;

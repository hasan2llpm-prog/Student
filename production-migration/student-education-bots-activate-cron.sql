-- DO NOT apply silently. After owner approval, provisioning, migration review,
-- and a staging test, install the scheduled job. Flags remain hidden; the
-- existing Admin > إدارة الميزات controls actual activation.
begin;
create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('student-education-bots-daily','15 5 * * *','select student_education_bots_private.run_daily()');
commit;

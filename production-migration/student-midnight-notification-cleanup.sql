insert into public.student_preview_flags_v1(feature_key,name,description,state) values ('daily_notification_cleanup','حذف الإشعارات يومياً','حذف نهائي لسجلات الإشعارات السابقة عند منتصف الليل بتوقيت بغداد','active') on conflict(feature_key) do nothing;
create or replace function public.student_cleanup_notifications_v261() returns integer language plpgsql security definer set search_path='' as $$
declare cutoff timestamptz:=date_trunc('day',now() at time zone 'Asia/Baghdad') at time zone 'Asia/Baghdad'; deleted_count integer:=0;
begin
if not exists(select 1 from public.student_preview_flags_v1 where feature_key='daily_notification_cleanup' and (state='active' or (state='scheduled' and launch_at<=now()))) then return 0;end if;
perform pg_advisory_xact_lock(2140261);
delete from public.student_push_delivery_log l where exists(select 1 from public.notifications n where n.id=l.notification_id and n.created_at<cutoff) or (l.created_at<cutoff and not exists(select 1 from public.notifications n where n.id=l.notification_id));
delete from public.notifications where created_at<cutoff;
get diagnostics deleted_count=row_count;
return deleted_count;
end $$;
revoke all on function public.student_cleanup_notifications_v261() from public,anon,authenticated;
grant execute on function public.student_cleanup_notifications_v261() to service_role;
select cron.alter_job(16,schedule:='0 21 * * *',active:=true);
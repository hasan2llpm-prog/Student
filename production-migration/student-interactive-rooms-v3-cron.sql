-- Run only after the reconciler Edge Function is deployed.
-- Idempotently schedule independent room v3 cleanup + LiveKit reconciliation.
do $$ begin
 if not exists(select 1 from cron.job where jobname='student-rooms-v3-reconcile') then
  perform cron.schedule('student-rooms-v3-reconcile','* * * * *','select student_rooms_v3_private.schedule_reconcile()');
 end if;
end $$;

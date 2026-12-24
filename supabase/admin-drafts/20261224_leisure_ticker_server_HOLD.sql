
-- HOLD: server origin for six-second leisure start presence; never wins/diamonds.
-- Deploy only AFTER separately authorized realtime ACL and actual private-channel
-- end-to-end testing; previous leaderboard readiness is false by default.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
do $$begin
 if to_regprocedure('public.student_leisure_leaderboard_v1()') is null
 or to_regprocedure('student_admin_private.leisure_visible_between(uuid,uuid)') is null
 or to_regprocedure('realtime.send(jsonb,text,text,boolean)') is null then raise exception 'leisure_leaderboard_or_realtime_missing';end if;
 if not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='realtime' and c.relname='messages' and c.relrowsecurity) then raise exception 'realtime_rls_required';end if;
 if (select count(*) from pg_policies where schemaname='realtime' and tablename='messages'
    and ((policyname='student_leisure_activity_receive_v1' and cmd='SELECT' and permissive='PERMISSIVE' and roles @> array['authenticated']::name[] and qual like '%student-leisure-activity:%')
     or (policyname='student_leisure_activity_receive_guard_v1' and cmd='SELECT' and permissive='RESTRICTIVE' and roles @> array['authenticated']::name[] and qual like '%student-leisure-activity:%')
     or (policyname='student_leisure_activity_no_client_send_v1' and cmd='INSERT' and permissive='RESTRICTIVE' and roles @> array['authenticated','anon']::name[] and with_check like '%student-leisure-activity:%')
     or (policyname='student_leisure_activity_no_anon_receive_v1' and cmd='SELECT' and permissive='RESTRICTIVE' and roles @> array['anon']::name[] and qual like '%student-leisure-activity:%')))<>4 then
   raise exception 'verified_private_realtime_acl_required';
 end if;
end $$;
-- Only one most recent rate-limit timestamp per sender; no payload, recipient,
-- score, activity-history table, or game-result record. Old gate timestamps
-- automatically expire; actual Broadcast transport manages its own transient rows.
create table if not exists student_admin_private.leisure_activity_rate_v1(
 user_id uuid primary key references auth.users(id) on delete cascade,
 last_attempt_at timestamptz not null
);
alter table student_admin_private.leisure_activity_rate_v1 enable row level security;
revoke all on student_admin_private.leisure_activity_rate_v1 from public,anon,authenticated;
-- This readiness stays false through initial rollout. It can be armed ONLY
-- after actual authenticated private channel receive/send-denial tests.
create table if not exists student_admin_private.leisure_activity_readiness_v1(
 id boolean primary key default true check(id),
 authorized_private_transport_tested boolean not null default false
);
alter table student_admin_private.leisure_activity_readiness_v1 enable row level security;
revoke all on student_admin_private.leisure_activity_readiness_v1 from public,anon,authenticated;
insert into student_admin_private.leisure_activity_readiness_v1(id) values(true) on conflict do nothing;

create or replace function student_admin_private.leisure_activity_acl_intact() returns boolean
language sql stable security definer set search_path=pg_catalog as $$
 select exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='realtime' and c.relname='messages' and c.relrowsecurity)
 and (select count(*) from pg_policies where schemaname='realtime' and tablename='messages'
    and ((policyname='student_leisure_activity_receive_v1' and cmd='SELECT' and permissive='PERMISSIVE' and roles @> array['authenticated']::name[] and qual like '%student-leisure-activity:%')
     or (policyname='student_leisure_activity_receive_guard_v1' and cmd='SELECT' and permissive='RESTRICTIVE' and roles @> array['authenticated']::name[] and qual like '%student-leisure-activity:%')
     or (policyname='student_leisure_activity_no_client_send_v1' and cmd='INSERT' and permissive='RESTRICTIVE' and roles @> array['authenticated','anon']::name[] and with_check like '%student-leisure-activity:%')
     or (policyname='student_leisure_activity_no_anon_receive_v1' and cmd='SELECT' and permissive='RESTRICTIVE' and roles @> array['anon']::name[] and qual like '%student-leisure-activity:%')))=4
$$;
revoke all on function student_admin_private.leisure_activity_acl_intact() from public,anon,authenticated;
create or replace function public.student_leisure_activity_ready_v1()
returns boolean language sql stable security definer set search_path=pg_catalog as $$
 select auth.uid() is not null
 and student_admin_private.leisure_feature_active('leisure_hub')
 and student_admin_private.leisure_visible_between(auth.uid(),auth.uid())
 and student_admin_private.leisure_activity_acl_intact()
 and exists(select 1 from student_admin_private.leisure_activity_readiness_v1 where id and authorized_private_transport_tested)
$$;
revoke all on function public.student_leisure_activity_ready_v1() from public,anon;
grant execute on function public.student_leisure_activity_ready_v1() to authenticated;
create or replace function public.student_leisure_activity_start_v1(p_mode text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare uid uuid:=auth.uid(); ts timestamptz:=clock_timestamp(); prev timestamptz; name_value text; event_id uuid; target record; attempted int:=0; payload jsonb;
begin
 if uid is null then raise exception 'unauthorized' using errcode='42501';end if;
 if p_mode is null or p_mode not in ('odd_one_out','word_wheel','speed_true_false') then raise exception 'invalid_leisure_mode';end if;
 if not public.student_leisure_activity_ready_v1() or not student_admin_private.leisure_feature_active(p_mode) then return jsonb_build_object('accepted',false);end if;
 perform pg_advisory_xact_lock(hashtextextended('student-leisure-activity:'||uid::text,0));
 select last_attempt_at into prev from student_admin_private.leisure_activity_rate_v1 where user_id=uid;
 if prev is not null and prev>ts-interval '30 seconds' then return jsonb_build_object('accepted',false);end if;
 insert into student_admin_private.leisure_activity_rate_v1(user_id,last_attempt_at) values(uid,ts)
 on conflict(user_id) do update set last_attempt_at=excluded.last_attempt_at;
 delete from student_admin_private.leisure_activity_rate_v1 where last_attempt_at<ts-interval '10 minutes';
 -- Names derived exclusively from actual current public profile, no client text.
 select left(regexp_replace(coalesce(nullif(trim(p.display_name),''),nullif(trim(p.full_name),''),nullif(trim(p.username),'')),'[[:cntrl:]]','','g'),80)
 into name_value from public.profiles p where p.id=uid;
 if nullif(trim(name_value),'') is null then return jsonb_build_object('accepted',false);end if;
 event_id:=gen_random_uuid();
 payload:=jsonb_build_object('id',event_id,'mode',p_mode,'action','started','user_id',uid,'display_name',name_value,'created_at',ts,'expires_at',ts+interval '6 seconds');
 -- Per-viewer private fanout, bounded for the current small community. Check
 -- current block status and bans at emit time, not just cached channel join.
 for target in
   select p.id from public.profiles p
   where p.id<>uid and student_admin_private.leisure_visible_between(p.id,p.id)
     and student_admin_private.leisure_visible_between(p.id,uid)
   order by p.last_active_at desc nulls last,p.id limit 50
 loop
   perform realtime.send(payload,'leisure_activity_v1','student-leisure-activity:'||target.id::text,true);
   attempted:=attempted+1;
 end loop;
 -- Realtime.send can swallow transport errors; accepted only means emission
 -- attempted. UI must render genuine received broadcast, never this response.
 return jsonb_build_object('accepted',attempted>0);
end $$;
revoke all on function public.student_leisure_activity_start_v1(text) from public,anon;
grant execute on function public.student_leisure_activity_start_v1(text) to authenticated;
commit;

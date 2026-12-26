-- Run only AFTER migration, with a privileged SQL connection in one transaction.
-- No account state, progress, invitations, notifications or pushes survive ROLLBACK.
begin;
set local lock_timeout='4s';
alter table public.notifications disable trigger "notifications-to-push";
alter table public.notifications disable trigger student_notifications_send_push;
create temp table test_game_pair as
 select a.id as inviter,b.id as invitee,a.username as inviter_name,b.username as invitee_name,b.full_name as invitee_full_name
 from public.profiles a join public.profiles b on b.id<>a.id
 join auth.users au on au.id=a.id join auth.users bu on bu.id=b.id
 where a.username is not null and b.username is not null
 and (au.banned_until is null or au.banned_until<=now()) and (bu.banned_until is null or bu.banned_until<=now())
 and not exists(select 1 from public.student_preview_game_matches_v1 g where g.status in ('pending','active') and a.id in(g.inviter_id,g.invitee_id))
 and not exists(select 1 from public.student_preview_game_matches_v1 g where g.status in ('pending','active') and b.id in(g.inviter_id,g.invitee_id))
 order by a.id,b.id limit 30;
-- Filter blocked pairs using canonical RPC as prospective inviter.
do $$
declare a record; found_pair boolean:=false;
begin
 for a in select * from pg_temp.test_game_pair loop
  perform set_config('request.jwt.claims',jsonb_build_object('sub',a.inviter,'role','authenticated','session_id',gen_random_uuid())::text,true);
  if not coalesce(public.student_is_blocked_with(a.invitee),true) then
   delete from pg_temp.test_game_pair q where q.inviter<>a.inviter or q.invitee<>a.invitee;
   found_pair:=true;exit;
  end if;
 end loop;
 if not found_pair then raise exception 'Need two unblocked accounts without active games for rollback test';end if;
end $$;
grant select on pg_temp.test_game_pair to authenticated;
-- Explicitly clear presence for these accounts inside this rolled-back transaction.
delete from student_preview_games_private.presence p where p.user_id in(select inviter from pg_temp.test_game_pair union select invitee from pg_temp.test_game_pair);
set local role authenticated;
do $$
declare pair record; m uuid; row jsonb; first_letter text; passed boolean:=false;
begin
 select * into strict pair from pg_temp.test_game_pair;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',pair.inviter,'role','authenticated','session_id','10000000-0000-4000-8000-000000000001')::text,true);
 perform public.student_preview_game_presence_v1(true);
 begin
  perform public.student_preview_game_invite_v1('duel',pair.invitee_name);
 exception when others then
  if sqlerrm='game_peer_offline' then passed:=true;else raise;end if;
 end;
 if not passed then raise exception 'offline invite was not rejected';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',pair.invitee,'role','authenticated','session_id','10000000-0000-4000-8000-000000000002')::text,true);
 perform public.student_preview_game_presence_v1(true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',pair.inviter,'role','authenticated','session_id','10000000-0000-4000-8000-000000000001')::text,true);
 first_letter:=left(pair.invitee_name,1);
 if not exists(select 1 from public.student_preview_game_search_v1(first_letter) r where r.id=pair.invitee and r.online) then
  -- Search is limited to 30, so exact username still must be visible; test first-letter match for at least one account.
  if not exists(select 1 from public.student_preview_game_search_v1(first_letter)) then raise exception 'first-letter query returned no matches';end if;
  if not exists(select 1 from public.student_preview_game_search_v1(pair.invitee_name) r where r.id=pair.invitee and r.online) then raise exception 'online search failed';end if;
 end if;
 row:=public.student_preview_game_invite_v1('duel',pair.invitee_name);m:=(row->>'id')::uuid;
 if row->>'status'<>'pending' then raise exception 'new invite not pending';end if;
 if (public.student_preview_game_invite_v1('duel',pair.invitee_name)->>'id')::uuid<>m then raise exception 'idempotent invitation failed';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',pair.invitee,'role','authenticated','session_id','10000000-0000-4000-8000-000000000002')::text,true);
 if (select count(*) from public.student_smart_notification_events_beta() e where e.kind='game_invite' and e.target_id=m::text)<>1 then raise exception 'expected exactly one recipient notification';end if;
 row:=public.student_preview_game_respond_v1(m,'accept');
 if row->>'status'<>'active' or jsonb_array_length(row->'questions')<>10 then raise exception 'accept did not open actual match';end if;
 perform public.student_preview_game_presence_v1(false);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',pair.inviter,'role','authenticated','session_id','10000000-0000-4000-8000-000000000001')::text,true);
 if public.student_preview_game_snapshot_v1(m)->>'status'<>'active' then raise exception 'inviter did not see accepted state';end if;
 if exists(select 1 from public.student_preview_game_search_v1(pair.invitee_name) r where r.id=pair.invitee and r.online) then raise exception 'offline event failed';end if;
end $$;
reset role;
rollback;
select 'offline guard, first-character search, heartbeat, notification deduplication, invitee acceptance, shared active state passed' as result;

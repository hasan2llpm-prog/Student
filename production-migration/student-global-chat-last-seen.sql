-- The same foreground app heartbeat already used by games now records durable
-- app-wide last-seen. Do not update profiles: that fires legacy admin activity
-- notices and would turn every heartbeat into another notification.
create table if not exists student_preview_games_private.app_last_seen (
 user_id uuid primary key references auth.users(id) on delete cascade,
 last_seen_at timestamptz not null
);
alter table student_preview_games_private.app_last_seen enable row level security;
revoke all on student_preview_games_private.app_last_seen from public,anon,authenticated;

insert into public.student_preview_flags_v1(feature_key,name,description,state)
values('chat_global_presence','آخر ظهور في التطبيق','إظهار آخر نشاط عام للتطبيق في المحادثات الخاصة المسموح بها، لا آخر فتح للمحادثة.','active')
on conflict(feature_key) do nothing;

create or replace function public.student_preview_game_presence_v1(p_online boolean) returns void
 language plpgsql security definer set search_path='' as $$
declare m uuid:=student_preview_games_private.me(); sid uuid; stamp timestamptz:=statement_timestamp(); was_live boolean;
begin
 if p_online is null then raise exception 'game_presence_invalid';end if;
 sid:=(auth.jwt()->>'session_id')::uuid;
 if sid is null then raise exception 'game_auth_required' using errcode='42501';end if;
 -- A successful foreground ping is real app usage; a close notification only
 -- advances last-seen if this session had a live lease. A late background /
 -- sign-out call after a network interruption does not fake app activity.
 select exists(select 1 from student_preview_games_private.presence
 where user_id=m and session_id=sid and expires_at>stamp) into was_live;
 delete from student_preview_games_private.presence where user_id=m and expires_at<=stamp;
 if p_online then
  insert into student_preview_games_private.presence(user_id,session_id,expires_at)
  values(m,sid,stamp+interval '32 seconds')
  on conflict(user_id,session_id) do update set expires_at=excluded.expires_at;
 else
  delete from student_preview_games_private.presence where user_id=m and session_id=sid;
 end if;
 if p_online or was_live then
  insert into student_preview_games_private.app_last_seen(user_id,last_seen_at)
  values(m,stamp)
  on conflict(user_id) do update set last_seen_at=greatest(student_preview_games_private.app_last_seen.last_seen_at,excluded.last_seen_at);
 end if;
end $$;
revoke all on function public.student_preview_game_presence_v1(boolean) from public,anon,authenticated;
grant execute on function public.student_preview_game_presence_v1(boolean) to authenticated;

-- Only a current, allowed conversation member may fetch this projection.
-- Direct presence is not exposed to unrelated users or blocked peers.
-- Private account presence is visible only to accepted followers; typing is
-- conversation-specific and remains visible to allowed members independently.
create or replace function public.student_preview_chat_app_activity_v1(p_thread uuid)
returns table(user_id uuid,typing_until timestamptz,seen_at timestamptz,online_until timestamptz)
language plpgsql stable security definer set search_path='' as $$
declare viewer uuid:=auth.uid(); direct_chat boolean; enabled boolean;
begin
 if viewer is null or not coalesce(public.student_beta_chat_can_interact(p_thread),false)
    or student_preview_chat_private.member_role(p_thread,viewer) is null then
  return;
 end if;
 select c.kind='direct' into direct_chat from public.chat_conversations c where c.id=p_thread;
 if not found then return;end if;
 select exists(select 1 from public.student_preview_flags_v1 f where f.feature_key='chat_global_presence'
  and (f.state='active' or (f.state='scheduled' and f.launch_at<=statement_timestamp()))) into enabled;
 return query
 with peers as (
  select m.user_id id, p.account_status, v.last_seen_at as legacy_last_seen,
    (direct_chat and enabled and (p.account_status='public' or exists(select 1 from public.follows f where f.follower_id=viewer and f.following_id=m.user_id))) as can_see
  from public.chat_members m join public.profiles p on p.id=m.user_id
  left join public.student_user_app_versions v on v.user_id=m.user_id
  where m.conversation_id=p_thread and m.user_id<>viewer and not m.is_banned
  and student_preview_chat_private.active(m.user_id)
  and not student_preview_chat_private.blocked(viewer,m.user_id)
 ), typing as (
  select s.user_id id,s.typing_until until_at from public.student_preview_chat_presence s
   where s.conversation_id=p_thread and s.typing_until>statement_timestamp()
  union all
  select s.user_id id,s.expires_at until_at from public.student_get_chat_typing_beta('direct',p_thread) s
 ), recent_typing as (select t.id,max(t.until_at) until_at from typing t group by t.id)
 select p.id,coalesce(t.until_at,'epoch'::timestamptz),
  case when p.can_see then greatest(
    case when a.last_seen_at<=statement_timestamp() then a.last_seen_at end,
    -- Original app's authenticated activity marker (not a chat timestamp).
    case when p.legacy_last_seen<=statement_timestamp() then p.legacy_last_seen end
  ) end,
  case when p.can_see then live.expires_at end
 from peers p left join recent_typing t on t.id=p.id
 left join student_preview_games_private.app_last_seen a on p.can_see and a.user_id=p.id
 left join lateral (select max(s.expires_at) expires_at from student_preview_games_private.presence s
   where p.can_see and s.user_id=p.id and s.expires_at>statement_timestamp()) live on true
 where direct_chat or t.id is not null
 order by t.until_at desc nulls last,p.id limit 100;
end $$;
revoke all on function public.student_preview_chat_app_activity_v1(uuid) from public,anon,authenticated;
grant execute on function public.student_preview_chat_app_activity_v1(uuid) to authenticated;

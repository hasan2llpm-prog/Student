-- Owner-approved invitations only. No database changes send a notification.
insert into public.student_preview_flags_v1(feature_key,name,description,state)
values('room_invites','دعوات الغرف العامة','دعوة اختيارية للطلاب النشطين بعد بدء المحادثة؛ مرة لكل جلسة وحدود منع الإزعاج.','active')
on conflict(feature_key) do nothing;
alter table public.student_notification_preferences
 add column room_invites boolean not null default true;

create table student_rooms_v3_private.invite_dispatches(
 room_id uuid not null, owner_id uuid not null, owner_identity text not null,
 sent_at timestamptz not null default now(), recipients integer not null check(recipients between 1 and 25),
 primary key(room_id,owner_identity)
);
alter table student_rooms_v3_private.invite_dispatches enable row level security;
revoke all on student_rooms_v3_private.invite_dispatches from public,anon,authenticated;
create index student_room_invite_dispatch_time_idx on student_rooms_v3_private.invite_dispatches(sent_at desc);
create index student_room_invite_dispatch_owner_idx on student_rooms_v3_private.invite_dispatches(owner_id,sent_at desc);

-- Only the authenticated edge function can call this service-role-only RPC.
-- It supplies identities freshly verified from the actual LiveKit session;
-- never accept speaker identities or recipients from an app client.
create function public.student_rooms_v3_send_invites(
 p_room_id uuid,p_actor_id uuid,p_owner_identity text,p_live_mics text[]
) returns jsonb
language plpgsql security definer set search_path to ''
as $function$
declare
 r public.student_rooms_v3%rowtype;
 owner_name text;
 delivered integer;
begin
 if not student_rooms_v3_private.enabled()
   or not exists(select 1 from public.student_preview_flags_v1 where feature_key='room_invites' and (state='active' or (state='scheduled' and launch_at<=now())))
   or not student_rooms_v3_private.eligible(p_actor_id) then
   return jsonb_build_object('status','unavailable','count',0);
 end if;
 -- Globally serialize actual dispatches. No hypothetical notifications while checking.
 perform pg_catalog.pg_advisory_xact_lock(99332179);
 select * into r from public.student_rooms_v3 where id=p_room_id for update;
 if not found or r.is_private or r.created_by<>p_actor_id or exists(select 1 from student_rooms_v3_private.passwords p where p.room_id=r.id) then
  return jsonb_build_object('status','not_public_owner','count',0);
 end if;
 select m.display_name into owner_name
 from public.student_rooms_v3_members m where m.room_id=r.id and m.user_id=p_actor_id
 and m.audio_identity=p_owner_identity and m.is_owner and m.expires_at>now();
 if not found then return jsonb_build_object('status','not_public_owner','count',0); end if;
 if coalesce(cardinality(p_live_mics),0)>25 or
  (select count(distinct m.user_id) from public.student_rooms_v3_members m where m.room_id=r.id
   and m.expires_at>now() and m.seat is not null and not m.muted and m.audio_identity=any(p_live_mics))<3 then
  return jsonb_build_object('status','not_enough_speakers','count',0);
 end if;
 if exists(select 1 from student_rooms_v3_private.invite_dispatches d where d.room_id=r.id and d.owner_identity=p_owner_identity)
 or exists(select 1 from student_rooms_v3_private.invite_dispatches d where d.owner_id=p_actor_id and d.sent_at>now()-interval '2 hours')
 or exists(select 1 from student_rooms_v3_private.invite_dispatches d where d.sent_at>now()-interval '30 minutes') then
  return jsonb_build_object('status','cooldown','count',0);
 end if;
 -- Personal notices only, not a broadcast: recent active completed student accounts,
 -- not blocked in either direction, not currently in any room, not opted out.
 -- The existing push dispatcher handles device registrations/preferences.
 insert into public.notifications(user_id,actor_id,type,kind,title,body,reference_type,reference_id,audience,is_broadcast,icon,link,metadata)
 select p.id,p_actor_id,'general','room_invite','دعوة إلى غرفة إنجليزية',
  left(coalesce(owner_name,'Student'),100)||' يدعوك إلى غرفة «'||left(r.name,80)||'» لممارسة المحادثة بالإنجليزية.',
  'room',r.id,'user',false,'🎙','rooms/'||r.id::text,
  jsonb_build_object('target_type','room','target_id',r.id::text,'actor_name',left(coalesce(owner_name,'Student'),100))
 from public.profiles p
 left join public.student_notification_preferences pref on pref.user_id=p.id
 where p.id<>p_actor_id and p.role='student' and p.profile_completed_at is not null
 and p.last_active_at>now()-interval '24 hours' and student_rooms_v3_private.eligible(p.id)
 and coalesce(pref.room_invites,true)
 and not exists(select 1 from public.student_rooms_v3_members m where m.user_id=p.id and m.expires_at>now())
 and not exists(select 1 from public.blocks b where (b.blocker_id=p.id and b.blocked_id=p_actor_id) or (b.blocker_id=p_actor_id and b.blocked_id=p.id))
 and not exists(select 1 from public.chat_blocks b where (b.blocker_id=p.id and b.blocked_id=p_actor_id) or (b.blocker_id=p_actor_id and b.blocked_id=p.id))
 order by p.last_active_at desc,p.id limit 25;
 get diagnostics delivered=row_count;
 if delivered=0 then return jsonb_build_object('status','no_recipients','count',0);end if;
 insert into student_rooms_v3_private.invite_dispatches(room_id,owner_id,owner_identity,recipients)
 values(r.id,p_actor_id,p_owner_identity,delivered);
 return jsonb_build_object('status','sent','count',delivered);
end $function$;
revoke all on function public.student_rooms_v3_send_invites(uuid,uuid,text,text[]) from public,anon,authenticated;
grant execute on function public.student_rooms_v3_send_invites(uuid,uuid,text,text[]) to service_role;

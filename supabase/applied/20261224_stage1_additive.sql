-- Production additive stage 1 (reviewed from beta-next 2026-12-24 drafts).
-- Deploy only with approved backup and after rehearsal on isolated schema.
-- No changes to old feature_flags/student_feature_controls, auth users, old RPCs,
-- messages/content, notifications/cron, old storage buckets, or identity.
-- Existing verified/paid group creation and general diamonds entitlement remain; paid guessing hidden.
-- Study rooms coming soon until dedicated audio service is validated.
-- Private attachments not installed: text only on new APIs; legacy URLs remain.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '90s';

-- Beta-only dynamic feature control. REVIEW and apply to an isolated Beta database
-- after authorization; this draft does not modify the existing Stable flags.

create table if not exists public.student_beta_feature_controls_v1 (
    feature_key text primary key check (feature_key in (
      'stories','reels','posts','chats','rooms','store','diamonds','file_reader','speech','education','game_hub','guess_game','word_duel','context_run','listen_spell','guess_game_diamonds')),
    scope text not null default 'beta' check (scope = 'beta'),
    availability text not null check (availability in ('ACTIVE','HIDDEN','COMING_SOON','SCHEDULED')),
    custom_message text not null default '' check (char_length(custom_message) <= 500),
    launch_at timestamptz,
    updated_at timestamptz not null default clock_timestamp(),
    check ((availability = 'SCHEDULED') = (launch_at is not null))
);

-- Add newly registered controls safely if an earlier isolated draft was applied.
alter table public.student_beta_feature_controls_v1 drop constraint if exists student_beta_feature_controls_v1_feature_key_check;
alter table public.student_beta_feature_controls_v1 add constraint student_beta_feature_controls_v1_feature_key_check
check (feature_key in ('stories','reels','posts','chats','rooms','store','diamonds','file_reader','speech','education','game_hub','guess_game','word_duel','context_run','listen_spell','guess_game_diamonds'));

-- Defaults intentionally preserve the current Beta rollout. Never overwrite an
-- administrator's earlier choice when reapplying the draft.
insert into public.student_beta_feature_controls_v1(feature_key, availability) values
 ('stories','HIDDEN'), ('reels','ACTIVE'), ('posts','ACTIVE'), ('chats','ACTIVE'),
 ('rooms','COMING_SOON'), ('store','COMING_SOON'), ('diamonds','ACTIVE'),
 ('file_reader','ACTIVE'), ('speech','ACTIVE'), ('education','COMING_SOON'),
 ('game_hub','ACTIVE'), ('guess_game','ACTIVE'), ('word_duel','ACTIVE'), ('context_run','ACTIVE'), ('listen_spell','ACTIVE'),
 ('guess_game_diamonds','HIDDEN')
on conflict(feature_key) do nothing;

alter table public.student_beta_feature_controls_v1 enable row level security;
revoke all on public.student_beta_feature_controls_v1 from public, anon, authenticated;
grant select on public.student_beta_feature_controls_v1 to authenticated;

drop policy if exists beta_feature_controls_authenticated_read on public.student_beta_feature_controls_v1;
create policy beta_feature_controls_authenticated_read on public.student_beta_feature_controls_v1
    for select to authenticated using ((select auth.uid()) is not null and scope = 'beta');

-- Snapshot gives the client a trusted UTC clock and all configuration rows
-- in one request, including after a missed Realtime event.
create or replace function public.student_beta_feature_snapshot_v1()
returns jsonb language sql stable security invoker set search_path = '' as $$
    select jsonb_build_object(
        'server_now', statement_timestamp(),
        'controls', coalesce(jsonb_agg(to_jsonb(c) order by c.feature_key), '[]'::jsonb)
    )
    from public.student_beta_feature_controls_v1 c
    where auth.uid() is not null and c.scope = 'beta'
$$;
revoke all on function public.student_beta_feature_snapshot_v1() from public, anon;
grant execute on function public.student_beta_feature_snapshot_v1() to authenticated;

-- The only authenticated write path. The current_user_is_admin() check is made
-- on the database, not inferred from a client role. Optimistic concurrency
-- avoids silently overwriting a newer setting made by another administrator.
create or replace function public.student_beta_feature_save_v1(
    p_feature_key text, p_availability text, p_custom_message text,
    p_launch_at timestamptz, p_expected_updated_at timestamptz
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    saved public.student_beta_feature_controls_v1%rowtype;
    requested_status text := upper(trim(coalesce(p_availability, '')));
begin
    if auth.uid() is null or not coalesce(public.current_user_is_admin(),false) then
        raise exception 'forbidden' using errcode = '42501';
    end if;
    if p_feature_key is null or p_feature_key not in
        ('stories','reels','posts','chats','rooms','store','diamonds','file_reader','speech','education','game_hub','guess_game','word_duel','context_run','listen_spell','guess_game_diamonds') then
        raise exception 'invalid_feature';
    end if;
    if requested_status not in ('ACTIVE','HIDDEN','COMING_SOON','SCHEDULED') then
        raise exception 'invalid_status';
    end if;
    if char_length(coalesce(p_custom_message,'')) > 500 then
        raise exception 'message_too_long';
    end if;
    if requested_status = 'SCHEDULED' then
        if p_launch_at is null or p_launch_at <= statement_timestamp() then
            raise exception 'launch_must_be_in_future';
        end if;
    elsif p_launch_at is not null then
        raise exception 'launch_requires_scheduled_status';
    end if;
    if p_expected_updated_at is null then raise exception 'refresh_required'; end if;

    update public.student_beta_feature_controls_v1 c
       set availability = requested_status, custom_message = trim(coalesce(p_custom_message,'')),
           launch_at = p_launch_at, updated_at = clock_timestamp()
     where c.feature_key = p_feature_key and c.scope = 'beta'
       and c.updated_at = p_expected_updated_at returning c.* into saved;
    if not found then raise exception 'feature_changed_refresh_required' using errcode = '40001'; end if;
    return jsonb_build_object('server_now', statement_timestamp(), 'control', to_jsonb(saved));
end $$;
revoke all on function public.student_beta_feature_save_v1(text,text,text,timestamptz,timestamptz) from public, anon;
grant execute on function public.student_beta_feature_save_v1(text,text,text,timestamptz,timestamptz) to authenticated;

-- Realtime can stream the same RLS-readable Beta config rows. Existing Stable
-- tables and their publication settings are not changed.
do $$
begin
    if exists (select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime')
       and not exists (select 1 from pg_catalog.pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public'
                        and tablename = 'student_beta_feature_controls_v1') then
        alter publication supabase_realtime add table public.student_beta_feature_controls_v1;
    end if;
end $$;


-- Beta-only RPCs. Apply only to an explicitly authorized database. Does not
-- replace the Stable app's paid/verified student_create_social_room contract.

-- Safe on the legacy schema or after social_admin adds NOT NULL permission columns.
alter table public.student_social_rooms
 add column if not exists members_can_text boolean,
 add column if not exists members_can_media boolean,
 add column if not exists members_can_files boolean;
create or replace function public.student_create_social_room_beta_v2(
  p_kind text,p_name text,p_description text default '',p_public boolean default true)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid:=auth.uid(); rid uuid; kind_value text:=lower(trim(coalesce(p_kind,''))); name_value text:=trim(coalesce(p_name,''));
begin
  if uid is null or not exists(select 1 from public.profiles where id=uid) then
    raise exception 'unauthorized' using errcode='42501';
  end if;
  if not exists(select 1 from auth.users where id=uid and (banned_until is null or banned_until<=now())) then
    raise exception 'account_blocked' using errcode='42501';
  end if;
  if kind_value not in ('group','channel') then raise exception 'room_kind_invalid'; end if;
  if char_length(name_value) not between 2 and 100 then raise exception 'room_name_required'; end if;
  -- The existing RPC is the sole authority for verification, configured price,
  -- admin exemption, balance locking/debit and owner membership; invoke exactly once.
  rid:=public.student_create_social_room(kind_value,name_value,left(trim(coalesce(p_description,'')),1000),coalesce(p_public,true));
  update public.student_social_rooms set members_can_text=kind_value='group',
    members_can_media=kind_value='group',members_can_files=kind_value='group'
    where id=rid and owner_id=uid;
  if not found then raise exception 'room_creation_failed'; end if;
  return rid;
end $$;
revoke all on function public.student_create_social_room_beta_v2(text,text,text,boolean) from public,anon;
grant execute on function public.student_create_social_room_beta_v2(text,text,text,boolean) to authenticated;

-- Beta-only account and interaction gates; no changes to older RPCs.
-- Historical messages remain readable to existing members unless the account itself is banned.
create or replace function public.student_beta_chat_account_allowed()
returns boolean language sql stable security definer set search_path=pg_catalog as $$
 select exists(select 1 from auth.users where id=auth.uid() and (banned_until is null or banned_until<=now()))
$$;
revoke all on function public.student_beta_chat_account_allowed() from public,anon;
grant execute on function public.student_beta_chat_account_allowed() to authenticated;
create or replace function public.student_beta_chat_can_interact(p_thread uuid)
returns boolean language sql stable security definer set search_path=pg_catalog as $$
 select public.student_beta_chat_account_allowed()
  and public.student_is_chat_member(p_thread,auth.uid())
  and not exists(select 1 from public.chat_conversations c
    join public.chat_members peer on peer.conversation_id=c.id and peer.user_id<>auth.uid()
    join auth.users u on u.id=peer.user_id
    where c.id=p_thread and c.kind='direct'
      and (peer.is_banned or u.banned_until>now()
       or exists(select 1 from public.chat_blocks b where (b.blocker_id=auth.uid() and b.blocked_id=peer.user_id) or (b.blocker_id=peer.user_id and b.blocked_id=auth.uid()))
       or exists(select 1 from public.blocks b where (b.blocker_id=auth.uid() and b.blocked_id=peer.user_id) or (b.blocker_id=peer.user_id and b.blocked_id=auth.uid()))))
$$;
revoke all on function public.student_beta_chat_can_interact(uuid) from public,anon;
grant execute on function public.student_beta_chat_can_interact(uuid) to authenticated;

-- Exact tuple cursor prevents losing messages that share the same timestamp.
create or replace function public.student_get_messages_beta_v2(
 p_conversation uuid,p_before timestamp with time zone default null,p_before_id uuid default null,p_limit integer default 20)
returns table(id uuid,conversation_id uuid,sender_id uuid,body text,message_type text,
 media_url text,file_name text,file_size bigint,reply_to uuid,reply_body text,
 edited_at timestamptz,deleted_at timestamptz,created_at timestamptz,sender_name text,
 sender_username text,read_count bigint)
language sql stable security definer set search_path=public,pg_temp as $$
 select m.id,m.conversation_id,m.sender_id,m.body,m.message_type,m.media_url,m.file_name,m.file_size,m.reply_to,
  case when r.deleted_at is null then r.body else null end,m.edited_at,m.deleted_at,m.created_at,p.full_name,p.username,
  (select count(*) from public.chat_members cm where cm.conversation_id=m.conversation_id and cm.user_id<>m.sender_id and cm.last_read_at>=m.created_at)
 from public.chat_messages m join public.profiles p on p.id=m.sender_id
 left join public.chat_messages r on r.id=m.reply_to and r.conversation_id=m.conversation_id
 where m.conversation_id=p_conversation and public.student_beta_chat_account_allowed() and public.student_is_chat_member(p_conversation,auth.uid())
 and (p_before is null or m.created_at<p_before or (m.created_at=p_before and p_before_id is not null and m.id<p_before_id))
 order by m.created_at desc,m.id desc limit greatest(1,least(coalesce(p_limit,20),100))
$$;
revoke all on function public.student_get_messages_beta_v2(uuid,timestamptz,uuid,integer) from public,anon;
grant execute on function public.student_get_messages_beta_v2(uuid,timestamptz,uuid,integer) to authenticated;

-- Actual direct peer id and last-message delivery metadata, absent in legacy feed RPC.
create or replace function public.student_get_conversations_beta_v2()
returns table(conversation_id uuid,kind text,title text,avatar_url text,last_message text,last_message_at timestamptz,
 unread_count bigint,my_role text,other_user_id uuid,last_sender_id uuid,last_read_count bigint,pinned_message_id uuid)
language sql stable security definer set search_path=public,pg_temp as $$
 select c.id,c.kind,case when c.kind='direct' then coalesce(p.full_name,p.username,'مستخدم') else c.title end,
 case when c.kind='direct' then p.avatar_url else c.avatar_url end,
 coalesce(case when lm.deleted_at is not null then 'تم حذف الرسالة' when lm.message_type='text' then lm.body else coalesce(lm.file_name,'📎 مرفق') end,''),
 lm.created_at,
 (select count(*) from public.chat_messages um where um.conversation_id=c.id and um.sender_id<>auth.uid() and um.deleted_at is null and um.created_at>coalesce(me.last_read_at,'epoch'::timestamptz)),
 me.role,p.id,lm.sender_id,
 (select count(*) from public.chat_members cm where cm.conversation_id=c.id and cm.user_id<>lm.sender_id and cm.last_read_at>=lm.created_at),
 case when pm.conversation_id=c.id and pm.deleted_at is null then pm.id else null end
 from public.chat_members me join public.chat_conversations c on c.id=me.conversation_id
 left join lateral(select m.* from public.chat_messages m where m.conversation_id=c.id order by m.created_at desc,m.id desc limit 1) lm on true
 left join lateral(select pr.id,pr.full_name,pr.username,pr.avatar_url from public.chat_members om join public.profiles pr on pr.id=om.user_id
 where om.conversation_id=c.id and om.user_id<>auth.uid() and not om.is_banned limit 1) p on c.kind='direct'
 left join public.chat_messages pm on pm.id=c.pinned_message_id
 where me.user_id=auth.uid() and not me.is_banned and public.student_beta_chat_account_allowed()
 order by coalesce(lm.created_at,c.updated_at) desc,c.id
$$;
revoke all on function public.student_get_conversations_beta_v2() from public,anon;
grant execute on function public.student_get_conversations_beta_v2() to authenticated;
-- Beta room read receipts and one shared pin; no changes to Stable RPC contracts.
create table if not exists public.student_social_room_beta_reads (
 room_id uuid not null, user_id uuid not null, last_read_at timestamptz not null,
 last_read_id uuid not null,
 primary key(room_id,user_id),
 foreign key(room_id,user_id) references public.student_social_room_members(room_id,user_id) on delete cascade
);
alter table public.student_social_room_beta_reads enable row level security;
revoke all on public.student_social_room_beta_reads from public,anon,authenticated;
create table if not exists public.student_social_room_beta_pins (
 room_id uuid primary key references public.student_social_rooms(id) on delete cascade,
 message_id uuid not null references public.student_social_room_messages(id) on delete cascade
);
alter table public.student_social_room_beta_pins enable row level security;
revoke all on public.student_social_room_beta_pins from public,anon,authenticated;
alter table public.student_social_room_messages add column if not exists file_size bigint;
create index if not exists student_beta_room_msg_cursor on public.student_social_room_messages(room_id,created_at desc,id desc);
create index if not exists student_beta_chat_msg_cursor on public.chat_messages(conversation_id,created_at desc,id desc);

create or replace function public.student_mark_room_read_beta(p_room uuid,p_message uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare stamp timestamptz;
begin
 if not public.student_beta_chat_account_allowed() or not public.student_is_social_room_member(p_room) then raise exception 'not_room_member' using errcode='42501'; end if;
 select created_at into stamp from public.student_social_room_messages where room_id=p_room and id=p_message;
 if stamp is null then raise exception 'message_not_found'; end if;
 insert into public.student_social_room_beta_reads(room_id,user_id,last_read_at,last_read_id) values(p_room,auth.uid(),stamp,p_message)
 on conflict(room_id,user_id) do update set last_read_at=excluded.last_read_at,last_read_id=excluded.last_read_id
 where (student_social_room_beta_reads.last_read_at,student_social_room_beta_reads.last_read_id)<(excluded.last_read_at,excluded.last_read_id);
end $$;
revoke all on function public.student_mark_room_read_beta(uuid,uuid) from public,anon;
grant execute on function public.student_mark_room_read_beta(uuid,uuid) to authenticated;

create or replace function public.student_pin_chat_beta(p_kind text,p_thread uuid,p_message uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if not public.student_beta_chat_account_allowed() then raise exception 'unauthorized' using errcode='42501'; end if;
 if p_kind='room' then
   if not exists(select 1 from public.student_social_room_members where room_id=p_thread and user_id=auth.uid() and member_role in ('owner','admin')) then raise exception 'ADMIN_ONLY' using errcode='42501'; end if;
   if p_message is null then delete from public.student_social_room_beta_pins where room_id=p_thread; return; end if;
   if not exists(select 1 from public.student_social_room_messages where room_id=p_thread and id=p_message and deleted_at is null) then raise exception 'message_not_found'; end if;
   insert into public.student_social_room_beta_pins(room_id,message_id) values(p_thread,p_message) on conflict(room_id) do update set message_id=excluded.message_id;
 elsif p_kind='direct' then
   if not public.student_beta_chat_can_interact(p_thread) then raise exception 'not_chat_member' using errcode='42501'; end if;
   if not exists(select 1 from public.chat_members m join public.chat_conversations c on c.id=m.conversation_id
     join auth.users u on u.id=m.user_id where m.conversation_id=p_thread and m.user_id=auth.uid() and not m.is_banned
       and (u.banned_until is null or u.banned_until<=now()) and (c.kind='direct' or m.role in ('owner','admin')))
   then raise exception 'not_chat_member' using errcode='42501'; end if;
   if p_message is not null and not exists(select 1 from public.chat_messages where conversation_id=p_thread and id=p_message and deleted_at is null) then raise exception 'message_not_found'; end if;
   update public.chat_conversations set pinned_message_id=p_message where id=p_thread;
 else raise exception 'invalid_chat_kind'; end if;
end $$;
revoke all on function public.student_pin_chat_beta(text,uuid,uuid) from public,anon;
grant execute on function public.student_pin_chat_beta(text,uuid,uuid) to authenticated;

create or replace function public.student_social_rooms_beta_v2()
returns table(id uuid,owner_id uuid,kind text,name text,description text,avatar_url text,username text,is_public boolean,member_role text,created_at timestamptz,
 members_can_text boolean,members_can_media boolean,members_can_files boolean,last_message text,last_message_at timestamptz,unread_count bigint,
 last_sender_id uuid,last_read_count bigint,pinned_message_id uuid,pinned_body text,pinned_media_url text,pinned_message_type text,pinned_file_name text)
language sql stable security definer set search_path=public,pg_temp as $$
 select r.id,r.owner_id,r.kind,r.name,r.description,r.avatar_url,r.username,r.is_public,me.member_role,r.created_at,
 coalesce((to_jsonb(r)->>'members_can_text')::boolean,r.kind='group'),
 coalesce((to_jsonb(r)->>'members_can_media')::boolean,r.kind='group'),
 coalesce((to_jsonb(r)->>'members_can_files')::boolean,r.kind='group'),
 coalesce(case when lm.message_type='text' then lm.body else coalesce(lm.file_name,'📎 مرفق') end,''),lm.created_at,
 (select count(*) from public.student_social_room_messages m where m.room_id=r.id and m.sender_id<>auth.uid() and m.deleted_at is null
   and (case when mine.last_read_at is null then m.created_at>me.joined_at else (m.created_at,m.id)>(mine.last_read_at,mine.last_read_id) end)),
 lm.sender_id,
 (select count(*) from public.student_social_room_beta_reads rr where rr.room_id=r.id and rr.user_id<>lm.sender_id and (rr.last_read_at,rr.last_read_id)>=(lm.created_at,lm.id)),
 pm.id,pm.body,pm.media_url,pm.message_type,pm.file_name
 from public.student_social_room_members me join public.student_social_rooms r on r.id=me.room_id
 left join public.student_social_room_beta_reads mine on mine.room_id=r.id and mine.user_id=me.user_id
 left join lateral(select m.* from public.student_social_room_messages m where room_id=r.id and deleted_at is null order by created_at desc,id desc limit 1) lm on true
 left join public.student_social_room_beta_pins pin on pin.room_id=r.id
 left join public.student_social_room_messages pm on pm.id=pin.message_id and pm.room_id=r.id and pm.deleted_at is null
 where me.user_id=auth.uid() and public.student_beta_chat_account_allowed()
 order by coalesce(lm.created_at,r.updated_at) desc,r.id
$$;
revoke all on function public.student_social_rooms_beta_v2() from public,anon;
grant execute on function public.student_social_rooms_beta_v2() to authenticated;

create or replace function public.student_get_room_messages_beta_v2(p_room uuid,p_before timestamptz default null,p_before_id uuid default null,p_limit int default 20)
returns table(id uuid,room_id uuid,sender_id uuid,body text,message_type text,media_url text,file_name text,file_size bigint,reply_to uuid,reply_body text,created_at timestamptz,read_count bigint)
language sql stable security definer set search_path=public,pg_temp as $$
 select m.id,m.room_id,m.sender_id,m.body,m.message_type,m.media_url,m.file_name,m.file_size,m.reply_to,
 case when replied.deleted_at is null then coalesce(nullif(replied.body,''),replied.file_name) else null end,m.created_at,
 (select count(*) from public.student_social_room_beta_reads rr where rr.room_id=m.room_id and rr.user_id<>m.sender_id and (rr.last_read_at,rr.last_read_id)>=(m.created_at,m.id))
 from public.student_social_room_messages m
 left join public.student_social_room_messages replied on replied.id=m.reply_to and replied.room_id=m.room_id
 where m.room_id=p_room and m.deleted_at is null and public.student_beta_chat_account_allowed() and public.student_is_social_room_member(p_room)
   and (p_before is null or m.created_at<p_before or (m.created_at=p_before and p_before_id is not null and m.id<p_before_id))
 order by m.created_at desc,m.id desc limit greatest(1,least(coalesce(p_limit,20),100))
$$;
revoke all on function public.student_get_room_messages_beta_v2(uuid,timestamptz,uuid,int) from public,anon;
grant execute on function public.student_get_room_messages_beta_v2(uuid,timestamptz,uuid,int) to authenticated;

create or replace function public.student_send_room_message_beta_v2(
 p_room uuid,p_body text,p_type text default 'text',p_media_url text default null,p_file_name text default null,p_reply_to uuid default null,p_file_size bigint default null)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid:=auth.uid(); rid uuid; member_role_value text; room_data jsonb; typ text:=lower(coalesce(nullif(p_type,''),'text')); permitted boolean;
begin
 select me.member_role,to_jsonb(r) into member_role_value,room_data from public.student_social_room_members me join public.student_social_rooms r on r.id=me.room_id where me.room_id=p_room and me.user_id=uid;
 if not public.student_beta_chat_account_allowed() or member_role_value is null then raise exception 'not_room_member' using errcode='42501'; end if;
 if typ not in ('text','image','video','audio','file') then raise exception 'invalid_message_type'; end if;
 permitted:=case when typ='text' then coalesce((room_data->>'members_can_text')::boolean,room_data->>'kind'='group') when typ in ('image','video','audio') then coalesce((room_data->>'members_can_media')::boolean,room_data->>'kind'='group') else coalesce((room_data->>'members_can_files')::boolean,room_data->>'kind'='group') end;
 if member_role_value not in ('owner','admin') and (room_data->>'kind'='channel' or not permitted) then raise exception 'room_post_permission_denied' using errcode='42501'; end if;
 if typ='text' and trim(coalesce(p_body,''))='' then raise exception 'empty_message'; end if;
 if typ<>'text' then raise exception 'private_attachment_required'; end if;
 if p_media_url is not null or p_file_name is not null or p_file_size is not null then raise exception 'invalid_text_attachment'; end if;
 if p_file_size is not null and p_file_size not between 1 and 104857600 then raise exception 'invalid_file_size'; end if;
 if p_reply_to is not null and not exists(select 1 from public.student_social_room_messages where id=p_reply_to and room_id=p_room and deleted_at is null) then raise exception 'invalid_reply'; end if;
 insert into public.student_social_room_messages(room_id,sender_id,body,message_type,media_url,file_name,reply_to,file_size)
 values(p_room,uid,left(coalesce(p_body,''),8000),typ,p_media_url,p_file_name,p_reply_to,p_file_size) returning id into rid;
 update public.student_social_rooms set updated_at=now() where id=p_room;
 return rid;
end $$;
revoke all on function public.student_send_room_message_beta_v2(uuid,text,text,text,text,uuid,bigint) from public,anon;
grant execute on function public.student_send_room_message_beta_v2(uuid,text,text,text,text,uuid,bigint) to authenticated;

-- Ephemeral, authenticated typing state; only members can read/emit. Expired rows are ignored.
create table if not exists public.student_chat_typing_beta(
 thread_kind text not null check(thread_kind in ('direct','room')), thread_id uuid not null,
 user_id uuid not null references auth.users(id) on delete cascade,
 expires_at timestamptz not null,
 primary key(thread_kind,thread_id,user_id)
);
alter table public.student_chat_typing_beta enable row level security;
revoke all on public.student_chat_typing_beta from public,anon,authenticated;
grant select on public.student_chat_typing_beta to authenticated;
drop policy if exists beta_typing_member_select on public.student_chat_typing_beta;
create policy beta_typing_member_select on public.student_chat_typing_beta for select to authenticated using (
 expires_at>now() and public.student_beta_chat_account_allowed() and ((thread_kind='direct' and public.student_beta_chat_can_interact(thread_id)) or
 (thread_kind='room' and public.student_is_social_room_member(thread_id)))
);
create index if not exists student_beta_typing_user_expiry on public.student_chat_typing_beta(user_id,expires_at);
create or replace function public.student_set_chat_typing_beta(p_kind text,p_thread uuid,p_typing boolean)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid:=auth.uid();
begin
 if not public.student_beta_chat_account_allowed() or not coalesce((p_kind='direct' and public.student_beta_chat_can_interact(p_thread)) or (p_kind='room' and public.student_is_social_room_member(p_thread)),false) then raise exception 'not_chat_member' using errcode='42501'; end if;
 delete from public.student_chat_typing_beta where user_id=uid and expires_at<=now();
 if p_typing then
  insert into public.student_chat_typing_beta(thread_kind,thread_id,user_id,expires_at) values(p_kind,p_thread,uid,now()+interval '8 seconds')
  on conflict(thread_kind,thread_id,user_id) do update set expires_at=excluded.expires_at;
 else delete from public.student_chat_typing_beta where thread_kind=p_kind and thread_id=p_thread and user_id=uid; end if;
end $$;
revoke all on function public.student_set_chat_typing_beta(text,uuid,boolean) from public,anon;
grant execute on function public.student_set_chat_typing_beta(text,uuid,boolean) to authenticated;
create or replace function public.student_get_chat_typing_beta(p_kind text,p_thread uuid)
returns table(user_id uuid,full_name text,expires_at timestamptz) language sql stable security definer set search_path=public,pg_temp as $$
 select t.user_id,p.full_name,t.expires_at from public.student_chat_typing_beta t join public.profiles p on p.id=t.user_id
 where t.thread_kind=p_kind and t.thread_id=p_thread and t.user_id<>auth.uid() and t.expires_at>now()
 and public.student_beta_chat_account_allowed()
 and ((p_kind='direct' and public.student_beta_chat_can_interact(p_thread)) or (p_kind='room' and public.student_is_social_room_member(p_thread)))
 order by t.expires_at desc,t.user_id limit 10
$$;
revoke all on function public.student_get_chat_typing_beta(text,uuid) from public,anon;
grant execute on function public.student_get_chat_typing_beta(text,uuid) to authenticated;
do $$ begin
 if exists(select 1 from pg_publication where pubname='supabase_realtime') and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='student_chat_typing_beta') then
  alter publication supabase_realtime add table public.student_chat_typing_beta;
 end if;
end $$;

-- Reply validation for Beta direct text; the old Stable send RPC did not verify reply boundaries.
create or replace function public.student_send_text_chat_beta_v1(p_conversation uuid,p_body text,p_reply_to uuid default null)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $reply$
begin
 if not public.student_beta_chat_can_interact(p_conversation) then raise exception 'not_chat_member' using errcode='42501'; end if;
 if p_reply_to is not null and not exists(select 1 from public.chat_messages where conversation_id=p_conversation and id=p_reply_to and deleted_at is null) then raise exception 'invalid_reply'; end if;
 return public.student_send_message(p_conversation,p_body,p_reply_to,'text',null,null,null);
end $reply$;
revoke all on function public.student_send_text_chat_beta_v1(uuid,text,uuid) from public,anon;
grant execute on function public.student_send_text_chat_beta_v1(uuid,text,uuid) to authenticated;


-- Free live Word Duel for an isolated Beta database. No wagers, diamond
-- transfers, paid entry or simulated opponent IDs. Review before deployment.
-- Prerequisite: feature-controls v1 draft with game_hub and word_duel keys.

create schema if not exists student_duel_private;
revoke all on schema student_duel_private from public,anon,authenticated;

create table if not exists public.student_word_duels_beta_v1 (
 id uuid primary key default gen_random_uuid(),
 inviter_id uuid not null references public.profiles(id) on delete cascade,
 invitee_id uuid not null references public.profiles(id) on delete cascade,
 status text not null default 'pending' check(status in ('pending','active','finished','declined','cancelled','expired')),
 inviter_score int not null default 0 check(inviter_score between 0 and 40),
 invitee_score int not null default 0 check(invitee_score between 0 and 40),
 created_at timestamptz not null default statement_timestamp(),
 invite_expires_at timestamptz not null default (statement_timestamp()+interval '2 minutes'),
 starts_at timestamptz, ends_at timestamptz,
 updated_at timestamptz not null default clock_timestamp(),
 check(inviter_id<>invitee_id),
 check((starts_at is null and ends_at is null) or (starts_at is not null and ends_at=starts_at+interval '60 seconds'))
);
create index if not exists student_word_duels_inviter_idx on public.student_word_duels_beta_v1(inviter_id,status,created_at desc);
create index if not exists student_word_duels_invitee_idx on public.student_word_duels_beta_v1(invitee_id,status,created_at desc);
alter table public.student_word_duels_beta_v1 enable row level security;
revoke all on public.student_word_duels_beta_v1 from public,anon,authenticated;
grant select on public.student_word_duels_beta_v1 to authenticated;
drop policy if exists word_duel_participants_read_beta on public.student_word_duels_beta_v1;
create policy word_duel_participants_read_beta on public.student_word_duels_beta_v1
 for select to authenticated using(auth.uid() in (inviter_id,invitee_id));

-- Correct answers and queued questions are never exposed by the public match table.
create table if not exists student_duel_private.questions(
 duel_id uuid not null references public.student_word_duels_beta_v1(id) on delete cascade,
 position int not null check(position between 1 and 40),
 prompt text not null,
 choices text[] not null check(cardinality(choices)=4),
 correct_index int not null check(correct_index between 0 and 3),
 primary key(duel_id,position)
);
create table if not exists student_duel_private.answers(
 duel_id uuid not null,
 position int not null,
 player_id uuid not null references public.profiles(id) on delete cascade,
 selected_index int not null check(selected_index between 0 and 3),
 correct boolean not null,
 answered_at timestamptz not null default clock_timestamp(),
 primary key(duel_id,player_id,position),
 foreign key(duel_id,position) references student_duel_private.questions(duel_id,position) on delete cascade
);
alter table student_duel_private.questions enable row level security;
alter table student_duel_private.answers enable row level security;
revoke all on all tables in schema student_duel_private from public,anon,authenticated;

-- Feature controls are authoritative on the game server, not just a client gate.
-- Both keys must exist and be ACTIVE or past the scheduled launch timestamp.
create or replace function student_duel_private.feature_enabled()
returns boolean language sql stable security definer set search_path=pg_catalog as $$
 select count(*)=2 and coalesce(bool_and(availability='ACTIVE' or
    (availability='SCHEDULED' and launch_at<=statement_timestamp())),false)
 from public.student_beta_feature_controls_v1 where scope='beta' and feature_key in ('game_hub','word_duel')
$$;
revoke all on function student_duel_private.feature_enabled() from public,anon,authenticated;

-- Serialize scoring/invitations against admin changes. Every mutating RPC takes
-- this shared lock before a duel-row lock; administrative status edits wait.
create or replace function student_duel_private.feature_lock_enabled()
returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare entry record; n int:=0; enabled boolean:=true;
begin
 for entry in select availability,launch_at from public.student_beta_feature_controls_v1
    where scope='beta' and feature_key in ('game_hub','word_duel') order by feature_key for share loop
   n:=n+1;
   enabled:=enabled and (entry.availability='ACTIVE' or
       (entry.availability='SCHEDULED' and coalesce(entry.launch_at<=clock_timestamp(),false)));
 end loop;
 return n=2 and enabled;
end $$;
revoke all on function student_duel_private.feature_lock_enabled() from public,anon,authenticated;

-- Student's friend relationship is mutual following. Blocked or banned accounts
-- cannot invite, accept or score, even with an old client token.
create or replace function student_duel_private.pair_allowed(a uuid,b uuid)
returns boolean language sql stable security definer set search_path=pg_catalog as $$
 select a is not null and b is not null and a<>b
 and exists(select 1 from auth.users where id=a and (banned_until is null or banned_until<=now()))
 and exists(select 1 from auth.users where id=b and (banned_until is null or banned_until<=now()))
 and exists(select 1 from public.follows where follower_id=a and following_id=b)
 and exists(select 1 from public.follows where follower_id=b and following_id=a)
 and not exists(select 1 from public.blocks where (blocker_id=a and blocked_id=b) or (blocker_id=b and blocked_id=a))
 and not exists(select 1 from public.chat_blocks where (blocker_id=a and blocked_id=b) or (blocker_id=b and blocked_id=a))
$$;
revoke all on function student_duel_private.pair_allowed(uuid,uuid) from public,anon,authenticated;

-- No client-provided answer key. The question bank comes from the existing,
-- approved 5,000 translated Oxford entries. Exclude other translations of the
-- same headword from distractors, and choose four unique Arabic choices.
create or replace function student_duel_private.create_questions(p_duel uuid)
returns void language plpgsql security definer set search_path=pg_catalog as $$
declare n int;
begin
 with source_bank as materialized (
   select id, lower(trim(word)) word_key, trim(word) prompt, trim(meaning_ar) meaning, source_rank
   from public.english_vocabulary
   where is_active and source in ('oxford3000_user_pdf','oxford5000_additional_user_pdf')
     and nullif(trim(word),'') is not null and nullif(trim(meaning_ar),'') is not null
 ), bank as materialized (
   select distinct on(word_key) * from source_bank
   order by word_key,source_rank nulls last,id
 ), targets as materialized (
   select *,random() draw from bank order by draw limit 40
 )
 insert into student_duel_private.questions(duel_id,position,prompt,choices,correct_index)
 select p_duel,row_number() over(order by t.draw,t.id)::int,t.prompt,opts.choices,
        array_position(opts.choices,t.meaning)-1
 from targets t
 cross join lateral (
   select array_agg(choice order by shuffle) choices from (
     select t.meaning choice,random() shuffle
     union all
     select d.meaning,random() from (
       select x.meaning from (
         select distinct s.meaning from source_bank s
         where s.word_key<>t.word_key and not exists(
           select 1 from source_bank a where a.word_key=t.word_key and a.meaning=s.meaning
         )
       ) x order by random() limit 3
     ) d
   ) shuffled
 ) opts
 where cardinality(opts.choices)=4;
 get diagnostics n=row_count;
 if n<>40 then raise exception 'duel_word_bank_unavailable'; end if;
end $$;
revoke all on function student_duel_private.create_questions(uuid) from public,anon,authenticated;

-- Advance only the requesting player's relevant timed states. No rewards.
create or replace function student_duel_private.expire_for(uid uuid)
returns void language plpgsql security definer set search_path=pg_catalog as $$
begin
 if not student_duel_private.feature_enabled() then
   update public.student_word_duels_beta_v1 set status='cancelled',updated_at=clock_timestamp()
   where uid in (inviter_id,invitee_id) and status in ('pending','active');
   return;
 end if;
 update public.student_word_duels_beta_v1
 set status=case when status='pending' then 'expired' else 'finished' end,updated_at=clock_timestamp()
 where uid in (inviter_id,invitee_id) and
   ((status='pending' and invite_expires_at<=clock_timestamp()) or
    (status='active' and ends_at<=clock_timestamp()));
end $$;
revoke all on function student_duel_private.expire_for(uuid) from public,anon,authenticated;

create or replace function student_duel_private.state(p_duel uuid,uid uuid,include_question boolean,p_last_correct boolean default null)
returns jsonb language sql stable security definer set search_path=pg_catalog as $$
 select jsonb_build_object(
 'id',d.id,'status',d.status,'inviter_id',d.inviter_id,'invitee_id',d.invitee_id,
 'inviter_name',coalesce(i.full_name,i.username,''),'invitee_name',coalesce(e.full_name,e.username,''),
 'inviter_username',coalesce(i.username,''),'invitee_username',coalesce(e.username,''),
 'inviter_score',d.inviter_score,'invitee_score',d.invitee_score,'server_now',statement_timestamp(),
 'my_answered',(select count(*) from student_duel_private.answers a where a.duel_id=d.id and a.player_id=uid),
 'starts_at',d.starts_at,'ends_at',d.ends_at,'invite_expires_at',d.invite_expires_at,
 'last_correct',p_last_correct,
 'question',case when include_question and student_duel_private.feature_enabled() and d.status='active' and statement_timestamp()>=d.starts_at and statement_timestamp()<d.ends_at
    then (select jsonb_build_object('position',q.position,'prompt',q.prompt,'choices',q.choices)
      from student_duel_private.questions q where q.duel_id=d.id
      and q.position=1+(select count(*) from student_duel_private.answers a where a.duel_id=d.id and a.player_id=uid)) else null end
 )
 from public.student_word_duels_beta_v1 d
 join public.profiles i on i.id=d.inviter_id join public.profiles e on e.id=d.invitee_id
 where d.id=p_duel and uid is not null and uid in (d.inviter_id,d.invitee_id)
$$;
revoke all on function student_duel_private.state(uuid,uuid,boolean,boolean) from public,anon,authenticated;

create or replace function public.student_duel_invite_beta_v1(p_username text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare uid uuid:=auth.uid(); peer uuid; rid uuid; target_count int;
uname text:=lower(trim(both '@' from trim(coalesce(p_username,''))));
begin
 if uid is null or uname !~ '^[a-z0-9_]{3,30}$' then raise exception 'duel_invalid_friend'; end if;
 select count(*)::int into target_count from public.profiles where lower(username)=uname;
 if target_count<>1 then raise exception 'duel_friend_unavailable'; end if;
 select id into peer from public.profiles where lower(username)=uname;
 if not student_duel_private.pair_allowed(uid,peer) then raise exception 'duel_friend_unavailable'; end if;
 if not student_duel_private.feature_lock_enabled() then raise exception 'duel_feature_disabled'; end if;
 -- Serialize invitations involving either account in consistent UUID order.
 perform pg_advisory_xact_lock(hashtextextended(least(uid,peer)::text,0));
 perform pg_advisory_xact_lock(hashtextextended(greatest(uid,peer)::text,0));
 perform student_duel_private.expire_for(uid);
 perform student_duel_private.expire_for(peer);
 select id into rid from public.student_word_duels_beta_v1 where
   ((inviter_id=uid and invitee_id=peer) or (inviter_id=peer and invitee_id=uid)) and status in ('pending','active') limit 1;
 if rid is not null then return student_duel_private.state(rid,uid,true); end if;
 if exists(select 1 from public.student_word_duels_beta_v1
   where status in ('pending','active') and (uid in (inviter_id,invitee_id) or peer in (inviter_id,invitee_id))) then
   raise exception 'duel_friend_busy';
 end if;
 insert into public.student_word_duels_beta_v1(inviter_id,invitee_id) values(uid,peer) returning id into rid;
 return student_duel_private.state(rid,uid,false);
end $$;

create or replace function public.student_duel_lobby_beta_v1()
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare uid uuid:=auth.uid();
begin
 if uid is null then raise exception 'unauthorized' using errcode='42501'; end if;
 perform student_duel_private.expire_for(uid);
 return coalesce((select jsonb_agg(student_duel_private.state(x.id,uid,false) order by x.created_at desc)
    from (select id,created_at from public.student_word_duels_beta_v1 where uid in (inviter_id,invitee_id)
    and (status in ('pending','active') or (status='finished' and ends_at>now()-interval '1 hour'))
    order by created_at desc limit 20) x),'[]'::jsonb);
end $$;

create or replace function public.student_duel_snapshot_beta_v1(p_duel uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare uid uuid:=auth.uid(); d public.student_word_duels_beta_v1%rowtype;
begin
 select * into d from public.student_word_duels_beta_v1 where id=p_duel and uid in (inviter_id,invitee_id) for update;
 if not found then raise exception 'duel_not_participant' using errcode='42501'; end if;
 perform student_duel_private.expire_for(uid);
 if d.status in ('pending','active') and not student_duel_private.pair_allowed(d.inviter_id,d.invitee_id) then
   update public.student_word_duels_beta_v1 set status='cancelled',updated_at=clock_timestamp()
   where id=p_duel and status in ('pending','active');
 end if;
 return student_duel_private.state(p_duel,uid,true);
end $$;

-- Only invitee accepts/declines; only inviter cancels an unanswered challenge.
create or replace function public.student_duel_respond_beta_v1(p_duel uuid,p_action text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare uid uuid:=auth.uid(); d public.student_word_duels_beta_v1%rowtype; start_time timestamptz; enabled boolean:=true;
begin
 if p_action='accept' then enabled:=student_duel_private.feature_lock_enabled(); end if;
 select * into d from public.student_word_duels_beta_v1 where id=p_duel and uid in (inviter_id,invitee_id) for update;
 if not found then raise exception 'duel_not_participant' using errcode='42501'; end if;
 if p_action in ('accept','decline') and uid<>d.invitee_id then raise exception 'duel_not_invitee'; end if;
 if p_action='cancel' and uid<>d.inviter_id then raise exception 'duel_not_inviter'; end if;
 if p_action not in ('accept','decline','cancel') or p_action is null then raise exception 'duel_invalid_action'; end if;
 if d.status<>'pending' then return student_duel_private.state(p_duel,uid,true); end if;
 if d.invite_expires_at<=clock_timestamp() then
    update public.student_word_duels_beta_v1 set status='expired',updated_at=clock_timestamp() where id=p_duel;
 elsif p_action='accept' and not enabled then
    update public.student_word_duels_beta_v1 set status='cancelled',updated_at=clock_timestamp() where id=p_duel;
 elsif p_action='accept' then
    if not student_duel_private.pair_allowed(d.inviter_id,d.invitee_id) then raise exception 'duel_friend_unavailable'; end if;
    perform student_duel_private.create_questions(p_duel);
    start_time:=clock_timestamp()+interval '4 seconds';
    update public.student_word_duels_beta_v1 set status='active',starts_at=start_time,
      ends_at=start_time+interval '60 seconds',updated_at=clock_timestamp() where id=p_duel;
 else
    update public.student_word_duels_beta_v1 set status=case p_action when 'decline' then 'declined' else 'cancelled' end,
      updated_at=clock_timestamp() where id=p_duel;
 end if;
 return student_duel_private.state(p_duel,uid,true);
end $$;

-- Position is monotonic; one stored answer per player/question. Score comes
-- exclusively from the server's private answer key, never a client total.
create or replace function public.student_duel_answer_beta_v1(p_duel uuid,p_position int,p_option_index int)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare uid uuid:=auth.uid(); d public.student_word_duels_beta_v1%rowtype;
expected int; correct_choice int; was_correct boolean; previous student_duel_private.answers%rowtype; enabled boolean;
begin
 if p_position is null or p_position not between 1 and 40 or p_option_index is null or p_option_index not between 0 and 3 then
    raise exception 'duel_invalid_answer'; end if;
 if uid is null then raise exception 'unauthorized' using errcode='42501'; end if;
 enabled:=student_duel_private.feature_lock_enabled();
 select * into d from public.student_word_duels_beta_v1 where id=p_duel and uid in (inviter_id,invitee_id) for update;
 if not found then raise exception 'duel_not_participant' using errcode='42501'; end if;
 if not enabled then
   update public.student_word_duels_beta_v1 set status='cancelled',updated_at=clock_timestamp()
   where id=p_duel and status in ('pending','active');
   return student_duel_private.state(p_duel,uid,false);
 end if;
 select * into previous from student_duel_private.answers where duel_id=p_duel and player_id=uid and position=p_position;
 if found then
   if previous.selected_index<>p_option_index then raise exception 'duel_answer_already_recorded'; end if;
   perform student_duel_private.expire_for(uid);
   return student_duel_private.state(p_duel,uid,true,previous.correct);
 end if;
 if d.status<>'active' then raise exception 'duel_not_active'; end if;
 if clock_timestamp()>=d.ends_at then
   update public.student_word_duels_beta_v1 set status='finished',updated_at=clock_timestamp() where id=p_duel;
   return student_duel_private.state(p_duel,uid,false);
 end if;
 if clock_timestamp()<d.starts_at then raise exception 'duel_not_started'; end if;
 if not student_duel_private.pair_allowed(d.inviter_id,d.invitee_id) then
   update public.student_word_duels_beta_v1 set status='cancelled',updated_at=clock_timestamp() where id=p_duel;
   return student_duel_private.state(p_duel,uid,false);
 end if;
 select 1+count(*)::int into expected from student_duel_private.answers where duel_id=p_duel and player_id=uid;
 if p_position<>expected then raise exception 'duel_wrong_question_position'; end if;
 select correct_index into correct_choice from student_duel_private.questions where duel_id=p_duel and position=p_position;
 if correct_choice is null then raise exception 'duel_question_missing'; end if;
 was_correct:=correct_choice=p_option_index;
 insert into student_duel_private.answers(duel_id,position,player_id,selected_index,correct)
 values(p_duel,p_position,uid,p_option_index,was_correct);
 update public.student_word_duels_beta_v1 set
   inviter_score=inviter_score+case when uid=inviter_id and was_correct then 1 else 0 end,
   invitee_score=invitee_score+case when uid=invitee_id and was_correct then 1 else 0 end,
   updated_at=clock_timestamp() where id=p_duel;
 return student_duel_private.state(p_duel,uid,true,was_correct);
end $$;

revoke all on function public.student_duel_invite_beta_v1(text),public.student_duel_lobby_beta_v1(),
 public.student_duel_snapshot_beta_v1(uuid),public.student_duel_respond_beta_v1(uuid,text),
 public.student_duel_answer_beta_v1(uuid,int,int) from public,anon;
grant execute on function public.student_duel_invite_beta_v1(text),public.student_duel_lobby_beta_v1(),
 public.student_duel_snapshot_beta_v1(uuid),public.student_duel_respond_beta_v1(uuid,text),
 public.student_duel_answer_beta_v1(uuid,int,int) to authenticated;

-- Realtime is only a participant-scoped invalidation; correct answers are private.
do $$
begin
 if exists(select 1 from pg_catalog.pg_publication where pubname='supabase_realtime')
 and not exists(select 1 from pg_catalog.pg_publication_tables where pubname='supabase_realtime'
 and schemaname='public' and tablename='student_word_duels_beta_v1') then
  alter publication supabase_realtime add table public.student_word_duels_beta_v1;
 end if;
end $$;


commit;

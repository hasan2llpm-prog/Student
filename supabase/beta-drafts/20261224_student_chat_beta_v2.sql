-- Beta-only RPCs. Apply only to an explicitly authorized database. Does not
-- replace the Stable app's paid/verified student_create_social_room contract.
begin;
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
  insert into public.student_social_rooms(owner_id,kind,name,description,is_public,members_can_text,members_can_media,members_can_files)
    values(uid,kind_value,name_value,left(trim(coalesce(p_description,'')),1000),coalesce(p_public,true),kind_value='group',kind_value='group',kind_value='group')
    returning id into rid;
  insert into public.student_social_room_members(room_id,user_id,member_role)
    values(rid,uid,'owner');
  return rid;
end $$;
revoke all on function public.student_create_social_room_beta_v2(text,text,text,boolean) from public,anon;
grant execute on function public.student_create_social_room_beta_v2(text,text,text,boolean) to authenticated;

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
 where m.conversation_id=p_conversation and auth.uid() is not null and public.student_is_chat_member(p_conversation,auth.uid())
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
 where me.user_id=auth.uid() and not me.is_banned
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
 if auth.uid() is null or not public.student_is_social_room_member(p_room) then raise exception 'not_room_member' using errcode='42501'; end if;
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
 if auth.uid() is null then raise exception 'unauthorized' using errcode='42501'; end if;
 if p_kind='room' then
   if not exists(select 1 from public.student_social_room_members where room_id=p_thread and user_id=auth.uid() and member_role in ('owner','admin')) then raise exception 'ADMIN_ONLY' using errcode='42501'; end if;
   if p_message is null then delete from public.student_social_room_beta_pins where room_id=p_thread; return; end if;
   if not exists(select 1 from public.student_social_room_messages where room_id=p_thread and id=p_message and deleted_at is null) then raise exception 'message_not_found'; end if;
   insert into public.student_social_room_beta_pins(room_id,message_id) values(p_thread,p_message) on conflict(room_id) do update set message_id=excluded.message_id;
 elsif p_kind='direct' then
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
 where me.user_id=auth.uid()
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
 where m.room_id=p_room and m.deleted_at is null and auth.uid() is not null and public.student_is_social_room_member(p_room)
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
 if uid is null or member_role_value is null then raise exception 'not_room_member' using errcode='42501'; end if;
 if typ not in ('text','image','video','audio','file') then raise exception 'invalid_message_type'; end if;
 permitted:=case when typ='text' then coalesce((room_data->>'members_can_text')::boolean,room_data->>'kind'='group') when typ in ('image','video','audio') then coalesce((room_data->>'members_can_media')::boolean,room_data->>'kind'='group') else coalesce((room_data->>'members_can_files')::boolean,room_data->>'kind'='group') end;
 if member_role_value not in ('owner','admin') and not permitted then raise exception 'room_post_permission_denied' using errcode='42501'; end if;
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
 expires_at>now() and ((thread_kind='direct' and public.student_is_chat_member(thread_id,auth.uid())) or
 (thread_kind='room' and public.student_is_social_room_member(thread_id)))
);
create index if not exists student_beta_typing_user_expiry on public.student_chat_typing_beta(user_id,expires_at);
create or replace function public.student_set_chat_typing_beta(p_kind text,p_thread uuid,p_typing boolean)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid:=auth.uid();
begin
 if uid is null or not coalesce((p_kind='direct' and public.student_is_chat_member(p_thread,uid)) or (p_kind='room' and public.student_is_social_room_member(p_thread)),false) then raise exception 'not_chat_member' using errcode='42501'; end if;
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
 and auth.uid() is not null
 and ((p_kind='direct' and public.student_is_chat_member(p_thread,auth.uid())) or (p_kind='room' and public.student_is_social_room_member(p_thread)))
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
 if auth.uid() is null or not public.student_is_chat_member(p_conversation,auth.uid()) then raise exception 'not_chat_member' using errcode='42501'; end if;
 if p_reply_to is not null and not exists(select 1 from public.chat_messages where conversation_id=p_conversation and id=p_reply_to and deleted_at is null) then raise exception 'invalid_reply'; end if;
 return public.student_send_message(p_conversation,p_body,p_reply_to,'text',null,null,null);
end $reply$;
revoke all on function public.student_send_text_chat_beta_v1(uuid,text,uuid) from public,anon;
grant execute on function public.student_send_text_chat_beta_v1(uuid,text,uuid) to authenticated;

commit;

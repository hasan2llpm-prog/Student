-- BETA ONLY: apply after 20261224_student_chat_beta_v2.sql, on an explicitly approved isolated/test backend first.
-- Legacy public chat-media and all of its URLs/policies remain untouched.
-- The new bucket's 20 MiB limit matches the verified legacy project bucket; no 100 MB claim.
begin;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('student-beta-chat-private-v1','student-beta-chat-private-v1',false,20971520,
 array['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm','audio/mp4','audio/mpeg','audio/ogg','audio/webm',
 'application/pdf','text/plain','application/msword','application/vnd.ms-powerpoint',
 'application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.presentationml.presentation'])
 on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
create index if not exists beta_chat_private_direct_ref_idx on public.chat_messages(conversation_id,sender_id,media_url) where media_url like 'beta-chat-private://%';
create index if not exists beta_chat_private_room_ref_idx on public.student_social_room_messages(room_id,sender_id,media_url) where media_url like 'beta-chat-private://%';

-- Readiness is scoped to the actual thread and authenticated members.
create schema if not exists student_chat_media_private;
revoke all on schema student_chat_media_private from public,anon,authenticated;
create table if not exists student_chat_media_private.capabilities(
 kind text not null check(kind in ('direct','room')),thread_id uuid not null,user_id uuid not null references auth.users(id) on delete cascade,
 seen_at timestamptz not null default now(),primary key(kind,thread_id,user_id)
);
alter table student_chat_media_private.capabilities enable row level security;
create or replace function student_chat_media_private.ready(p_kind text,p_thread uuid)
returns boolean language sql stable security definer set search_path='' as $
 select auth.uid() is not null and public.student_beta_chat_account_allowed() and
 exists(select 1 from public.student_beta_feature_controls_v1 where scope='beta' and feature_key='chats'
   and (availability='ACTIVE' or (availability='SCHEDULED' and launch_at<=now()))) and
 case when p_kind='direct' then
   exists(select 1 from public.chat_members where conversation_id=p_thread and user_id=auth.uid() and not is_banned)
   and public.student_beta_chat_can_interact(p_thread)
   and not exists(select 1 from public.chat_members m where m.conversation_id=p_thread and not m.is_banned
    and not exists(select 1 from student_chat_media_private.capabilities c where c.kind=p_kind and c.thread_id=p_thread and c.user_id=m.user_id and c.seen_at>now()-interval '30 days'))
 when p_kind='room' then
   exists(select 1 from public.student_social_room_members where room_id=p_thread and user_id=auth.uid())
   and not exists(select 1 from public.student_social_room_members m where m.room_id=p_thread
    and not exists(select 1 from student_chat_media_private.capabilities c where c.kind=p_kind and c.thread_id=p_thread and c.user_id=m.user_id and c.seen_at>now()-interval '30 days'))
 else false end
$;
revoke all on function student_chat_media_private.ready(text,uuid) from public,anon,authenticated;
create or replace function public.student_chat_media_ready_beta_v1(p_kind text,p_thread uuid)
returns boolean language plpgsql security definer set search_path='' as $
declare uid uuid:=auth.uid();
begin
 if uid is null or not public.student_beta_chat_account_allowed() or p_thread is null then return false;end if;
 if p_kind='direct' then
  if not exists(select 1 from public.chat_members where conversation_id=p_thread and user_id=uid and not is_banned) then return false;end if;
 elsif p_kind='room' then
  if not exists(select 1 from public.student_social_room_members where room_id=p_thread and user_id=uid) then return false;end if;
 else return false;end if;
 insert into student_chat_media_private.capabilities(kind,thread_id,user_id) values(p_kind,p_thread,uid)
 on conflict(kind,thread_id,user_id) do update set seen_at=now()
 where student_chat_media_private.capabilities.seen_at<now()-interval '5 minutes';
 return student_chat_media_private.ready(p_kind,p_thread);
end $;
revoke all on function public.student_chat_media_ready_beta_v1(text,uuid) from public,anon;
grant execute on function public.student_chat_media_ready_beta_v1(text,uuid) to authenticated;

-- Object path: direct|room / thread UUID / uploader UUID / random UUID.extension.
-- Display names and content URLs are never used as storage paths.
create or replace function public.student_beta_chat_private_acl(p_path text,p_mode text)
returns boolean language plpgsql stable security definer set search_path=public,pg_temp as $acl$
declare uid uuid:=auth.uid(); parts text[]; thread_id uuid; uploader uuid; kind_value text;
 ref text; is_member boolean:=false; has_reference boolean:=false; has_live_reference boolean:=false;
begin
 if uid is null or p_mode is null or p_mode not in ('read','write','delete') then return false; end if;
 if p_path is null or p_path !~ '^(direct|room)/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.][a-z0-9]{1,8}$' then return false; end if;
 parts:=string_to_array(p_path,'/');kind_value:=parts[1];thread_id:=parts[2]::uuid;uploader:=parts[3]::uuid;
 if not exists(select 1 from auth.users where id=uid and (banned_until is null or banned_until<=now())) then return false; end if;
 ref:='beta-chat-private://'||p_path;
 if kind_value='direct' then
  is_member:=exists(select 1 from public.chat_members where conversation_id=thread_id and user_id=uid and not is_banned);
  if p_mode='write' then
   return uploader=uid and is_member and student_chat_media_private.ready(kind_value,thread_id) and exists(select 1 from public.chat_conversations c join public.chat_members m on m.conversation_id=c.id and m.user_id=uid where c.id=thread_id and not m.is_banned and (c.kind<>'channel' or m.role in ('owner','admin')));
  end if;
  select exists(select 1 from public.chat_messages where conversation_id=thread_id and sender_id=uploader and media_url like 'beta-chat-private://%' and media_url=ref),
         exists(select 1 from public.chat_messages where conversation_id=thread_id and sender_id=uploader and media_url like 'beta-chat-private://%' and media_url=ref and deleted_at is null)
  into has_reference,has_live_reference;
 else
  is_member:=exists(select 1 from public.student_social_room_members where room_id=thread_id and user_id=uid);
  if p_mode='write' then
   return uploader=uid and is_member and student_chat_media_private.ready(kind_value,thread_id) and exists(select 1 from public.student_social_rooms r join public.student_social_room_members m on m.room_id=r.id and m.user_id=uid where r.id=thread_id
    and (m.member_role in ('owner','admin') or (r.kind='group' and (coalesce(r.members_can_media,true) or coalesce(r.members_can_files,true)))));
  end if;
  select exists(select 1 from public.student_social_room_messages where room_id=thread_id and sender_id=uploader and media_url like 'beta-chat-private://%' and media_url=ref),
         exists(select 1 from public.student_social_room_messages where room_id=thread_id and sender_id=uploader and media_url like 'beta-chat-private://%' and media_url=ref and deleted_at is null)
  into has_reference,has_live_reference;
 end if;
 -- Unattached objects can be read/deleted only by their own uploader for retry cleanup.
 -- A live reference must be in this exact thread and by the path's original sender.
 if p_mode='delete' then return uploader=uid and not has_reference; end if;
 return (is_member and has_live_reference) or (uploader=uid and not has_reference);
end $acl$;
revoke all on function public.student_beta_chat_private_acl(text,text) from public,anon;
grant execute on function public.student_beta_chat_private_acl(text,text) to authenticated;

drop policy if exists beta_chat_private_insert on storage.objects;
create policy beta_chat_private_insert on storage.objects for insert to authenticated
 with check(bucket_id='student-beta-chat-private-v1' and owner_id=auth.uid()::text and public.student_beta_chat_private_acl(name,'write'));
drop policy if exists beta_chat_private_read on storage.objects;
create policy beta_chat_private_read on storage.objects for select to authenticated
 using(bucket_id='student-beta-chat-private-v1' and public.student_beta_chat_private_acl(name,'read'));
drop policy if exists beta_chat_private_delete on storage.objects;
create policy beta_chat_private_delete on storage.objects for delete to authenticated
 using(bucket_id='student-beta-chat-private-v1' and owner_id=auth.uid()::text and public.student_beta_chat_private_acl(name,'delete'));
-- Restrictive guards also prevent future broad permissive storage policies from bypassing this bucket.
drop policy if exists beta_chat_private_read_guard on storage.objects;
create policy beta_chat_private_read_guard on storage.objects as restrictive for select to authenticated
 using(bucket_id<>'student-beta-chat-private-v1' or public.student_beta_chat_private_acl(name,'read'));
drop policy if exists beta_chat_private_insert_guard on storage.objects;
create policy beta_chat_private_insert_guard on storage.objects as restrictive for insert to authenticated
 with check(bucket_id<>'student-beta-chat-private-v1' or (owner_id=auth.uid()::text and public.student_beta_chat_private_acl(name,'write')));
drop policy if exists beta_chat_private_delete_guard on storage.objects;
create policy beta_chat_private_delete_guard on storage.objects as restrictive for delete to authenticated
 using(bucket_id<>'student-beta-chat-private-v1' or (owner_id=auth.uid()::text and public.student_beta_chat_private_acl(name,'delete')));
drop policy if exists beta_chat_private_no_update on storage.objects;
create policy beta_chat_private_no_update on storage.objects as restrictive for update to authenticated
 using(bucket_id<>'student-beta-chat-private-v1') with check(bucket_id<>'student-beta-chat-private-v1');
drop policy if exists beta_chat_private_no_anon on storage.objects;
create policy beta_chat_private_no_anon on storage.objects as restrictive for all to anon
 using(bucket_id<>'student-beta-chat-private-v1') with check(bucket_id<>'student-beta-chat-private-v1');

-- Atomically attach one owned object. The actual stored object metadata, not client-provided
-- size or URL, is the authority. No cross-thread reply or foreign object reference can be attached.
create or replace function public.student_send_private_chat_media_beta_v1(
 p_kind text,p_thread uuid,p_object text,p_type text,p_file_name text,p_file_size bigint,p_reply_to uuid default null)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $send$
declare uid uuid:=auth.uid(); object_data jsonb; object_owner text; actual_size bigint; actual_mime text; ref text; rid uuid;
 typ text:=lower(coalesce(p_type,'')); permitted boolean; member_role_value text; room_data jsonb;
begin
 if uid is null or p_kind is null or p_kind not in ('direct','room') or p_thread is null or p_object is null
  or not public.student_beta_chat_private_acl(p_object,'write')
  or split_part(p_object,'/',1)<>p_kind or split_part(p_object,'/',2)<>p_thread::text or split_part(p_object,'/',3)<>uid::text
 then raise exception 'private_attachment_denied' using errcode='42501'; end if;
 if typ not in ('image','video','audio','file') then raise exception 'invalid_message_type'; end if;
 if trim(coalesce(p_file_name,''))='' or char_length(p_file_name)>255 then raise exception 'invalid_file_name'; end if;
 select metadata,owner_id into object_data,object_owner from storage.objects where bucket_id='student-beta-chat-private-v1' and name=p_object;
 if object_owner is distinct from uid::text or object_data is null or coalesce(object_data->>'size','') !~ '^[0-9]{1,9}$' then
  raise exception 'private_attachment_denied' using errcode='42501'; end if;
 actual_size:=(object_data->>'size')::bigint;actual_mime:=lower(split_part(coalesce(object_data->>'mimetype',''),';',1));
 if actual_size not between 1 and 20971520 or p_file_size is distinct from actual_size then raise exception 'invalid_file_size'; end if;
 if (typ='image' and actual_mime not like 'image/%') or (typ='video' and actual_mime not like 'video/%')
  or (typ='audio' and actual_mime not like 'audio/%') or (typ='file' and actual_mime not in (
  'application/pdf','text/plain','application/msword','application/vnd.ms-powerpoint','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.presentationml.presentation'))
 then raise exception 'invalid_file_type'; end if;
 ref:='beta-chat-private://'||p_object;
 -- serialize same object attachment so a retry cannot attach twice.
 perform pg_advisory_xact_lock(hashtextextended(ref,0));
 if p_kind='direct' then
   if p_reply_to is not null and not exists(select 1 from public.chat_messages where conversation_id=p_thread and id=p_reply_to and deleted_at is null) then raise exception 'invalid_reply'; end if;
   select id into rid from public.chat_messages where conversation_id=p_thread and sender_id=uid and media_url like 'beta-chat-private://%' and media_url=ref and deleted_at is null limit 1;
   if rid is not null then return rid; end if;
   return public.student_send_message(p_thread,'',p_reply_to,typ,ref,p_file_name,actual_size);
 else
   select m.member_role,to_jsonb(r) into member_role_value,room_data from public.student_social_room_members m join public.student_social_rooms r on r.id=m.room_id where m.room_id=p_thread and m.user_id=uid;
   permitted:=case when typ in ('image','video','audio') then coalesce((room_data->>'members_can_media')::boolean,room_data->>'kind'='group')
       else coalesce((room_data->>'members_can_files')::boolean,room_data->>'kind'='group') end;
   if member_role_value is null or (member_role_value not in ('owner','admin') and (room_data->>'kind'='channel' or not coalesce(permitted,false))) then raise exception 'room_post_permission_denied' using errcode='42501'; end if;
   if p_reply_to is not null and not exists(select 1 from public.student_social_room_messages where id=p_reply_to and room_id=p_thread and deleted_at is null) then raise exception 'invalid_reply'; end if;
   select id into rid from public.student_social_room_messages where room_id=p_thread and sender_id=uid and media_url like 'beta-chat-private://%' and media_url=ref and deleted_at is null limit 1;
   if rid is not null then return rid; end if;
   insert into public.student_social_room_messages(room_id,sender_id,body,message_type,media_url,file_name,file_size,reply_to)
     values(p_thread,uid,'',typ,ref,p_file_name,actual_size,p_reply_to) returning id into rid;
   update public.student_social_rooms set updated_at=now() where id=p_thread;
   return rid;
 end if;
end $send$;
revoke all on function public.student_send_private_chat_media_beta_v1(text,uuid,text,text,text,bigint,uuid) from public,anon;
grant execute on function public.student_send_private_chat_media_beta_v1(text,uuid,text,text,text,bigint,uuid) to authenticated;
commit;

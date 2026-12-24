-- Beta-only RPCs. Apply only to an explicitly authorized database. Does not
-- replace the Stable app's paid/verified student_create_social_room contract.
begin;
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
  insert into public.student_social_rooms(owner_id,kind,name,description,is_public)
    values(uid,kind_value,name_value,left(trim(coalesce(p_description,'')),1000),coalesce(p_public,true))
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
commit;

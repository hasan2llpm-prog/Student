create table if not exists student_preview_chat_private.reopened_direct (
 conversation_id uuid not null references public.chat_conversations(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 opened_at timestamptz not null default clock_timestamp(),
 primary key(conversation_id,user_id)
);
alter table student_preview_chat_private.reopened_direct enable row level security;
revoke all on table student_preview_chat_private.reopened_direct from public,anon,authenticated;

-- Only the person who explicitly starts a direct chat sees the empty thread again. The clear marker and deleted messages remain intact.
create or replace function public.student_preview_chat_start_direct_v1(p_other_user uuid)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare uid uuid:=auth.uid(); thread_id uuid;
begin
 if uid is null or not student_preview_chat_private.active(uid) or p_other_user is null or p_other_user=uid then raise exception 'INVALID_USER' using errcode='42501';end if;
 thread_id:=public.student_start_direct_chat(p_other_user);
 if not exists(select 1 from public.chat_members m where m.conversation_id=thread_id and m.user_id=uid and not m.is_banned) then raise exception 'not_direct_member' using errcode='42501';end if;
 insert into student_preview_chat_private.reopened_direct(conversation_id,user_id,opened_at) values(thread_id,uid,clock_timestamp())
 on conflict(conversation_id,user_id) do update set opened_at=excluded.opened_at;
 return thread_id;
end $$;
revoke all on function public.student_preview_chat_start_direct_v1(uuid) from public,anon,authenticated;
grant execute on function public.student_preview_chat_start_direct_v1(uuid) to authenticated;

create or replace function public.student_preview_chat_threads() returns table(id uuid,kind text,title text,created_by uuid,avatar_url text,pinned_message_id uuid,last_body text,last_type text,last_file_name text,last_at timestamptz,last_sender_id uuid,unread_count bigint,other_user_id uuid,my_role text,member_count bigint,read_by_other boolean,can_send boolean) language sql stable security definer set search_path=pg_catalog as $$
 select c.id,c.kind,case when c.kind='direct' then coalesce(p.full_name,p.username,'مستخدم Student') else c.title end,c.created_by,
 case when c.kind='direct' then p.avatar_url else c.avatar_url end,
 case when pin.deleted_at is null then pin.id else null end,lm.body,lm.message_type,lm.file_name,coalesce(lm.created_at,c.updated_at),lm.sender_id,
 (select count(*) from public.chat_messages um where um.conversation_id=c.id and um.deleted_at is null and um.sender_id<>auth.uid() and um.created_at>coalesce(me.last_read_at,'epoch'::timestamptz)),p.id,me.role,
 (select count(*) from public.chat_members m where m.conversation_id=c.id and not m.is_banned),
 exists(select 1 from public.chat_members m where m.conversation_id=c.id and m.user_id<>lm.sender_id and not m.is_banned and m.last_read_at>=lm.created_at),
 (coalesce(me.muted_until,'epoch'::timestamptz)<=statement_timestamp() and (me.role in ('owner','admin') or (c.kind<>'channel' and coalesce(o.members_can_send,true))) and (c.kind<>'direct' or not exists(select 1 from public.chat_members dm where dm.conversation_id=c.id and dm.user_id<>auth.uid() and (dm.is_banned or not student_preview_chat_private.active(dm.user_id) or student_preview_chat_private.blocked(auth.uid(),dm.user_id)))))
 from public.chat_members me join public.chat_conversations c on c.id=me.conversation_id
 left join public.student_preview_chat_options o on o.conversation_id=c.id left join public.student_preview_chat_cleared cleared on cleared.conversation_id=c.id
 left join student_preview_chat_private.reopened_direct reopened on reopened.conversation_id=c.id and reopened.user_id=me.user_id
 left join lateral(select m.* from public.chat_messages m where m.conversation_id=c.id and m.deleted_at is null order by m.created_at desc,m.id desc limit 1) lm on true
 left join lateral(select pr.id,pr.full_name,pr.username,pr.avatar_url from public.chat_members om join public.profiles pr on pr.id=om.user_id where om.conversation_id=c.id and om.user_id<>auth.uid() and not om.is_banned limit 1)p on c.kind='direct'
 left join public.chat_messages pin on pin.id=c.pinned_message_id and pin.conversation_id=c.id
 where me.user_id=auth.uid() and not me.is_banned and student_preview_chat_private.active(auth.uid())
 and (cleared.cleared_at is null or lm.created_at>cleared.cleared_at or (c.kind='direct' and reopened.opened_at>cleared.cleared_at))
 order by greatest(coalesce(lm.created_at,c.updated_at),reopened.opened_at) desc,c.id limit 300
$$;

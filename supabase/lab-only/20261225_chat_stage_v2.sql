-- Student Lab ONLY (qscypxckybvnrtvaogkf). Never apply to production.
-- Reuses existing chat rows, membership, and private storage. No audio room changes.
create index if not exists lab_messages_thread_cursor on public.chat_messages(conversation_id,created_at desc,id desc) where deleted_at is null;
create index if not exists lab_chat_members_user on public.chat_members(user_id,conversation_id) where not is_banned;

create or replace function lab_private.direct_allowed(a uuid,b uuid) returns boolean language sql stable security definer set search_path='' as $$
 select a is not null and b is not null and a<>b and exists(select 1 from auth.users u join public.profiles p on p.id=u.id where u.id=a and p.profile_completed_at is not null and coalesce(u.banned_until,'-infinity'::timestamptz)<=now()) and exists(select 1 from auth.users u join public.profiles p on p.id=u.id where u.id=b and p.profile_completed_at is not null and coalesce(u.banned_until,'-infinity'::timestamptz)<=now()) and not exists(select 1 from public.chat_blocks t where (t.blocker_id=a and t.blocked_id=b) or (t.blocker_id=b and t.blocked_id=a)) and not exists(select 1 from public.blocks t where (t.blocker_id=a and t.blocked_id=b) or (t.blocker_id=b and t.blocked_id=a));
$$;
revoke all on function lab_private.direct_allowed(uuid,uuid) from public,anon,authenticated;
create or replace function lab_private.can_publish(thread uuid) returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and exists(select 1 from public.chat_members m join public.chat_conversations c on c.id=m.conversation_id join auth.users u on u.id=m.user_id where m.conversation_id=thread and m.user_id=auth.uid() and not m.is_banned and coalesce(u.banned_until,'-infinity'::timestamptz)<=now() and (m.muted_until is null or m.muted_until<=now()) and (c.kind<>'channel' or m.role in ('owner','admin')) and (c.kind<>'direct' or exists(select 1 from public.chat_members other where other.conversation_id=thread and other.user_id<>auth.uid() and not other.is_banned and lab_private.direct_allowed(auth.uid(),other.user_id))));
$$;
create or replace function lab_private.create_thread(thread_kind text,thread_title text,peer uuid default null) returns uuid language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); thread uuid;
begin
 if me is null or not exists(select 1 from public.profiles p join auth.users u on u.id=p.id where p.id=me and p.profile_completed_at is not null and coalesce(u.banned_until,'-infinity'::timestamptz)<=now()) then raise exception 'Authentication required';end if;
 if thread_kind not in ('direct','group','channel') then raise exception 'Invalid conversation kind';end if;
 if thread_kind='direct' then
   if not lab_private.direct_allowed(me,peer) then raise exception 'Invalid or blocked recipient';end if;
   perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('student-lab-direct:'||least(me,peer)::text||':'||greatest(me,peer)::text,0));
   select c.id into thread from public.chat_conversations c join public.chat_members a on a.conversation_id=c.id and a.user_id=me and not a.is_banned join public.chat_members b on b.conversation_id=c.id and b.user_id=peer and not b.is_banned where c.kind='direct' and (select count(*) from public.chat_members x where x.conversation_id=c.id)=2 order by c.created_at,c.id limit 1;
   if thread is not null then return thread;end if;
 elsif thread_title is null or length(btrim(thread_title)) not between 1 and 80 then raise exception 'Invalid conversation name';end if;
 insert into public.chat_conversations(kind,title,created_by) values(thread_kind,case when thread_kind='direct' then null else btrim(thread_title) end,me) returning id into thread;
 insert into public.chat_members(conversation_id,user_id,role) values(thread,me,'owner');
 if thread_kind='direct' then insert into public.chat_members(conversation_id,user_id,role) values(thread,peer,'member');end if;
 return thread;
end;$$;

-- Validate legacy direct inserts too; sender, timestamps and quoted messages cannot be forged.
create or replace function lab_private.chat_insert_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or new.sender_id<>auth.uid() or not lab_private.can_publish(new.conversation_id) then raise exception 'Cannot send to this conversation' using errcode='42501';end if;
 if new.message_type not in ('text','image','video','audio','file') or length(new.body)>20000 or (length(btrim(new.body))=0 and new.media_url is null) then raise exception 'Invalid message';end if;
 if new.reply_to is not null and not exists(select 1 from public.chat_messages m where m.id=new.reply_to and m.conversation_id=new.conversation_id and m.deleted_at is null) then raise exception 'Invalid reply';end if;
 if new.forwarded_from is not null then raise exception 'Use the forwarding service';end if;
 if new.media_url is null then
  if new.message_type<>'text' or new.file_name is not null or new.file_size is not null then raise exception 'Missing attachment';end if;
 else
  if new.message_type='text' or new.file_size is null or new.file_size not between 1 and 20971520 or new.file_name is null or length(new.file_name)>255 or split_part(new.media_url,'/',1)<>new.conversation_id::text or split_part(new.media_url,'/',2)<>auth.uid()::text or not exists(select 1 from storage.objects where bucket_id='student-lab-chat' and name=new.media_url) then raise exception 'Invalid private attachment';end if;
 end if;
 new.created_at:=clock_timestamp();new.deleted_at:=null;new.edited_at:=null;
 return new;
end;$$;
revoke all on function lab_private.chat_insert_guard() from public,anon,authenticated;
create trigger lab_chat_insert_guard before insert on public.chat_messages for each row execute function lab_private.chat_insert_guard();
create or replace function lab_private.chat_touch() returns trigger language plpgsql security definer set search_path='' as $$
begin update public.chat_conversations set updated_at=greatest(updated_at,new.created_at) where id=new.conversation_id;return new;end;$$;
revoke all on function lab_private.chat_touch() from public,anon,authenticated;
create trigger lab_chat_touch after insert on public.chat_messages for each row execute function lab_private.chat_touch();

create or replace function lab_private.thread_list() returns table(id uuid,kind text,title text,created_by uuid,avatar_url text,pinned_message_id uuid,last_body text,last_type text,last_file_name text,last_at timestamptz,last_sender_id uuid,unread_count bigint,other_user_id uuid,my_role text,member_count bigint,read_by_other boolean,can_send boolean) language sql stable security definer set search_path='' as $$
 select c.id,c.kind,c.title,c.created_by,c.avatar_url,c.pinned_message_id,m.body,m.message_type,m.file_name,coalesce(m.created_at,c.created_at),m.sender_id,(select count(*) from public.chat_messages u where u.conversation_id=c.id and u.sender_id<>auth.uid() and u.deleted_at is null and u.created_at>coalesce(mine.last_read_at,'-infinity'::timestamptz)),case when c.kind='direct' then (select o.user_id from public.chat_members o where o.conversation_id=c.id and o.user_id<>auth.uid() and not o.is_banned limit 1) else null end,mine.role,(select count(*) from public.chat_members o where o.conversation_id=c.id and not o.is_banned),coalesce(exists(select 1 from public.chat_members o where o.conversation_id=c.id and o.user_id<>auth.uid() and not o.is_banned and o.last_read_at>=m.created_at),false),lab_private.can_publish(c.id)
 from public.chat_members mine join public.chat_conversations c on c.id=mine.conversation_id left join lateral(select x.* from public.chat_messages x where x.conversation_id=c.id and x.deleted_at is null order by x.created_at desc,x.id desc limit 1)m on true where mine.user_id=auth.uid() and not mine.is_banned order by coalesce(m.created_at,c.created_at) desc,c.id limit 150;
$$;
create or replace function public.lab_chat_threads() returns table(id uuid,kind text,title text,created_by uuid,avatar_url text,pinned_message_id uuid,last_body text,last_type text,last_file_name text,last_at timestamptz,last_sender_id uuid,unread_count bigint,other_user_id uuid,my_role text,member_count bigint,read_by_other boolean,can_send boolean) language sql stable set search_path='' as $$select * from lab_private.thread_list()$$;

create or replace function lab_private.mark_read(thread uuid,through_message uuid) returns void language plpgsql security definer set search_path='' as $$declare observed timestamptz;begin
 if not lab_private.is_member(thread) then raise exception 'Not a member' using errcode='42501';end if;
 select created_at into observed from public.chat_messages where id=through_message and conversation_id=thread and deleted_at is null;
 if observed is null then return;end if;
 update public.chat_members set last_read_at=observed where conversation_id=thread and user_id=auth.uid() and (last_read_at is null or last_read_at<observed);
end;$$;
create or replace function public.lab_chat_mark_read(thread uuid,through_message uuid) returns void language sql set search_path='' as $$select lab_private.mark_read(thread,through_message)$$;
create or replace function lab_private.manage_message(message uuid,operation text,new_body text default null) returns void language plpgsql security definer set search_path='' as $$declare msg public.chat_messages%rowtype; mod_ok boolean;begin
 select * into msg from public.chat_messages where id=message;
 if msg.id is null or msg.deleted_at is not null or not lab_private.is_member(msg.conversation_id) then raise exception 'Message unavailable' using errcode='42501';end if;
 select exists(select 1 from public.chat_members m join public.chat_conversations c on c.id=m.conversation_id where m.conversation_id=msg.conversation_id and m.user_id=auth.uid() and not m.is_banned and m.role in ('owner','admin') and c.kind<>'direct') into mod_ok;
 if operation='edit' and msg.sender_id=auth.uid() and msg.message_type='text' and lab_private.can_publish(msg.conversation_id) and length(btrim(new_body)) between 1 and 20000 then update public.chat_messages set body=btrim(new_body),edited_at=clock_timestamp() where id=message;
 elsif operation='delete' and (msg.sender_id=auth.uid() or mod_ok) then update public.chat_messages set deleted_at=clock_timestamp(),body='',media_url=null,file_name=null,file_size=null where id=message;update public.chat_conversations set pinned_message_id=null where id=msg.conversation_id and pinned_message_id=message;
 else raise exception 'Permission denied' using errcode='42501';end if;
end;$$;
create or replace function public.lab_chat_manage_message(message uuid,operation text,new_body text default null) returns void language sql set search_path='' as $$select lab_private.manage_message(message,operation,new_body)$$;
create or replace function lab_private.pin_message(thread uuid,message uuid) returns void language plpgsql security definer set search_path='' as $$begin
 if not lab_private.is_member(thread) or not exists(select 1 from public.chat_members m join public.chat_conversations c on c.id=m.conversation_id where m.conversation_id=thread and m.user_id=auth.uid() and not m.is_banned and (c.kind='direct' or m.role in ('owner','admin'))) then raise exception 'Permission denied' using errcode='42501';end if;
 if message is not null and not exists(select 1 from public.chat_messages m where m.id=message and m.conversation_id=thread and m.deleted_at is null) then raise exception 'Invalid message';end if;
 update public.chat_conversations set pinned_message_id=message where id=thread;
end;$$;
create or replace function public.lab_chat_pin(thread uuid,message uuid default null) returns void language sql set search_path='' as $$select lab_private.pin_message(thread,message)$$;

-- Typing is short-lived and readable only by current members. No background global broadcast.
create table public.lab_chat_activity(conversation_id uuid not null,user_id uuid not null,typing_until timestamptz not null default '-infinity',seen_at timestamptz not null default now(),primary key(conversation_id,user_id),foreign key(conversation_id,user_id) references public.chat_members(conversation_id,user_id) on delete cascade);
alter table public.lab_chat_activity enable row level security;
revoke all on public.lab_chat_activity from public,anon,authenticated;
grant select on public.lab_chat_activity to authenticated;
create policy lab_activity_member_read on public.lab_chat_activity for select to authenticated using(lab_private.is_member(conversation_id));
create or replace function lab_private.chat_activity(thread uuid,typing boolean) returns void language plpgsql security definer set search_path='' as $$begin
 if not lab_private.is_member(thread) then raise exception 'Not a member' using errcode='42501';end if;
 insert into public.lab_chat_activity(conversation_id,user_id,typing_until,seen_at) values(thread,auth.uid(),case when typing and lab_private.can_publish(thread) then now()+interval '6 seconds' else now() end,now()) on conflict(conversation_id,user_id) do update set typing_until=excluded.typing_until,seen_at=excluded.seen_at;
end;$$;
create or replace function public.lab_chat_activity_tick(thread uuid,typing boolean) returns void language sql set search_path='' as $$select lab_private.chat_activity(thread,typing)$$;
alter publication supabase_realtime add table public.lab_chat_activity;

revoke all on function lab_private.thread_list(),lab_private.mark_read(uuid,uuid),lab_private.manage_message(uuid,text,text),lab_private.pin_message(uuid,uuid),lab_private.chat_activity(uuid,boolean) from public,anon;
grant execute on function lab_private.thread_list(),lab_private.mark_read(uuid,uuid),lab_private.manage_message(uuid,text,text),lab_private.pin_message(uuid,uuid),lab_private.chat_activity(uuid,boolean) to authenticated;
revoke all on function public.lab_chat_threads(),public.lab_chat_mark_read(uuid,uuid),public.lab_chat_manage_message(uuid,text,text),public.lab_chat_pin(uuid,uuid),public.lab_chat_activity_tick(uuid,boolean) from public,anon;
grant execute on function public.lab_chat_threads(),public.lab_chat_mark_read(uuid,uuid),public.lab_chat_manage_message(uuid,text,text),public.lab_chat_pin(uuid,uuid),public.lab_chat_activity_tick(uuid,boolean) to authenticated;

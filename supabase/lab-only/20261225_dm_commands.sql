-- Student Lab only: expanded reactions, message reports and bilateral direct-chat clearing.
alter table public.lab_chat_reactions drop constraint lab_chat_reactions_reaction_check;
alter table public.lab_chat_reactions add constraint lab_chat_reactions_reaction_check check(reaction in ('❤️','👍','😂','🔥','👏','😮','😢','😡','😍','🥳','🙏','💯','🤔','✨'));
create or replace function lab_private.toggle_reaction(message uuid,emoji text) returns void language plpgsql security definer set search_path='' as $$begin
 if emoji not in ('❤️','👍','😂','🔥','👏','😮','😢','😡','😍','🥳','🙏','💯','🤔','✨') or not exists(select 1 from public.chat_messages m where m.id=message and m.deleted_at is null and lab_private.is_member(m.conversation_id)) then raise exception 'Reaction unavailable' using errcode='42501';end if;
 if exists(select 1 from public.lab_chat_reactions where message_id=message and user_id=auth.uid() and reaction=emoji) then delete from public.lab_chat_reactions where message_id=message and user_id=auth.uid();else insert into public.lab_chat_reactions(message_id,user_id,reaction) values(message,auth.uid(),emoji) on conflict(message_id,user_id) do update set reaction=excluded.reaction,created_at=now();end if;
end;$$;

create table public.lab_chat_reports(id uuid primary key default gen_random_uuid(),message_id uuid references public.chat_messages(id) on delete set null,reporter_id uuid references auth.users(id) on delete set null,reported_id uuid references auth.users(id) on delete set null,reason text not null check(reason in ('spam','harassment','inappropriate','other')),excerpt text not null,status text not null default 'pending' check(status in ('pending','reviewed')),created_at timestamptz not null default now(),reviewed_at timestamptz,unique(message_id,reporter_id));
alter table public.lab_chat_reports enable row level security;
revoke all on public.lab_chat_reports from public,anon,authenticated;
grant select on public.lab_chat_reports to authenticated;
create policy lab_chat_report_admin_read on public.lab_chat_reports for select to authenticated using(lab_private.is_admin());
create or replace function lab_private.report_chat_message(message uuid,why text) returns void language plpgsql security definer set search_path='' as $$declare m public.chat_messages%rowtype;begin
 select * into m from public.chat_messages where id=message and deleted_at is null;
 if m.id is null or m.sender_id=auth.uid() or not lab_private.is_member(m.conversation_id) or why not in ('spam','harassment','inappropriate','other') then raise exception 'Report unavailable' using errcode='42501';end if;
 insert into public.lab_chat_reports(message_id,reporter_id,reported_id,reason,excerpt) values(m.id,auth.uid(),m.sender_id,why,left(coalesce(nullif(m.body,''),m.file_name,'مرفق'),1000)) on conflict(message_id,reporter_id) do nothing;
end;$$;
create or replace function public.lab_chat_report(message uuid,why text) returns void language sql set search_path='' as $$select lab_private.report_chat_message(message,why)$$;
create or replace function lab_private.review_report(report uuid) returns void language plpgsql security definer set search_path='' as $$begin if not lab_private.is_admin() then raise exception 'Admin only' using errcode='42501';end if;update public.lab_chat_reports set status='reviewed',reviewed_at=now() where id=report;end;$$;
create or replace function public.lab_chat_review_report(report uuid) returns void language sql set search_path='' as $$select lab_private.review_report(report)$$;
revoke all on function lab_private.report_chat_message(uuid,text),lab_private.review_report(uuid),public.lab_chat_report(uuid,text),public.lab_chat_review_report(uuid) from public,anon;
grant execute on function lab_private.report_chat_message(uuid,text),lab_private.review_report(uuid),public.lab_chat_report(uuid,text),public.lab_chat_review_report(uuid) to authenticated;

create table public.lab_chat_cleared(conversation_id uuid primary key references public.chat_conversations(id) on delete cascade,cleared_at timestamptz not null);
alter table public.lab_chat_cleared enable row level security;
revoke all on public.lab_chat_cleared from public,anon,authenticated;
grant select on public.lab_chat_cleared to authenticated;
create policy lab_chat_cleared_members on public.lab_chat_cleared for select to authenticated using(lab_private.is_member(conversation_id));
alter publication supabase_realtime add table public.lab_chat_cleared;
create or replace function lab_private.clear_direct_chat(thread uuid) returns void language plpgsql security definer set search_path='' as $$declare cleared timestamptz;begin
 if not lab_private.is_member(thread) or not exists(select 1 from public.chat_conversations c where c.id=thread and c.kind='direct') or (select count(*) from public.chat_members m where m.conversation_id=thread)<>2 then raise exception 'Direct participants only' using errcode='42501';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('student-lab-clear:'||thread::text,0));cleared:=clock_timestamp();
 update public.chat_messages set deleted_at=cleared,body='',media_url=null,file_name=null,file_size=null where conversation_id=thread and deleted_at is null;
 update public.chat_members set last_read_at=cleared where conversation_id=thread;
 update public.chat_conversations set pinned_message_id=null,updated_at=cleared where id=thread;
 insert into public.lab_chat_cleared(conversation_id,cleared_at) values(thread,cleared) on conflict(conversation_id) do update set cleared_at=excluded.cleared_at;
end;$$;
create or replace function public.lab_chat_clear_both(thread uuid) returns void language sql set search_path='' as $$select lab_private.clear_direct_chat(thread)$$;
revoke all on function lab_private.clear_direct_chat(uuid),public.lab_chat_clear_both(uuid) from public,anon;
grant execute on function lab_private.clear_direct_chat(uuid),public.lab_chat_clear_both(uuid) to authenticated;
create or replace function lab_private.lock_direct_insert() returns trigger language plpgsql security definer set search_path='' as $$begin if exists(select 1 from public.chat_conversations where id=new.conversation_id and kind='direct') then perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('student-lab-clear:'||new.conversation_id::text,0));end if;return new;end;$$;
revoke all on function lab_private.lock_direct_insert() from public,anon,authenticated;
create trigger lab_chat_clear_lock before insert on public.chat_messages for each row execute function lab_private.lock_direct_insert();
create or replace function lab_private.thread_list() returns table(id uuid,kind text,title text,created_by uuid,avatar_url text,pinned_message_id uuid,last_body text,last_type text,last_file_name text,last_at timestamptz,last_sender_id uuid,unread_count bigint,other_user_id uuid,my_role text,member_count bigint,read_by_other boolean,can_send boolean) language sql stable security definer set search_path='' as $$
 select c.id,c.kind,c.title,c.created_by,c.avatar_url,c.pinned_message_id,m.body,m.message_type,m.file_name,coalesce(m.created_at,c.created_at),m.sender_id,(select count(*) from public.chat_messages u where u.conversation_id=c.id and u.sender_id<>auth.uid() and u.deleted_at is null and u.created_at>coalesce(mine.last_read_at,'-infinity'::timestamptz)),case when c.kind='direct' then (select o.user_id from public.chat_members o where o.conversation_id=c.id and o.user_id<>auth.uid() and not o.is_banned limit 1) else null end,mine.role,(select count(*) from public.chat_members o where o.conversation_id=c.id and not o.is_banned),coalesce(exists(select 1 from public.chat_members o where o.conversation_id=c.id and o.user_id<>auth.uid() and not o.is_banned and o.last_read_at>=m.created_at),false),lab_private.can_publish(c.id)
 from public.chat_members mine join public.chat_conversations c on c.id=mine.conversation_id left join public.lab_chat_cleared x on x.conversation_id=c.id left join lateral(select z.* from public.chat_messages z where z.conversation_id=c.id and z.deleted_at is null order by z.created_at desc,z.id desc limit 1)m on true where mine.user_id=auth.uid() and not mine.is_banned and (x.cleared_at is null or m.created_at>x.cleared_at) order by coalesce(m.created_at,c.created_at) desc,c.id limit 150;
$$;
-- Explicitly starting a cleared direct chat again reveals an empty conversation, never old content.
create or replace function lab_private.create_thread(thread_kind text,thread_title text,peer uuid default null) returns uuid language plpgsql security definer set search_path='' as $$declare me uuid:=auth.uid(); thread uuid;begin
 if me is null or not exists(select 1 from public.profiles p join auth.users u on u.id=p.id where p.id=me and p.profile_completed_at is not null and coalesce(u.banned_until,'-infinity'::timestamptz)<=now()) then raise exception 'Authentication required';end if;
 if thread_kind not in ('direct','group','channel') then raise exception 'Invalid conversation kind';end if;
 if thread_kind='direct' then
   if not lab_private.direct_allowed(me,peer) then raise exception 'Invalid or blocked recipient';end if;
   perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('student-lab-direct:'||least(me,peer)::text||':'||greatest(me,peer)::text,0));
   select c.id into thread from public.chat_conversations c join public.chat_members a on a.conversation_id=c.id and a.user_id=me and not a.is_banned join public.chat_members b on b.conversation_id=c.id and b.user_id=peer and not b.is_banned where c.kind='direct' and (select count(*) from public.chat_members x where x.conversation_id=c.id)=2 order by c.created_at,c.id limit 1;
   if thread is not null then perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('student-lab-clear:'||thread::text,0));delete from public.lab_chat_cleared where conversation_id=thread;return thread;end if;
 elsif thread_title is null or length(btrim(thread_title)) not between 1 and 80 then raise exception 'Invalid conversation name';end if;
 insert into public.chat_conversations(kind,title,created_by) values(thread_kind,case when thread_kind='direct' then null else btrim(thread_title) end,me) returning id into thread;
 insert into public.chat_members(conversation_id,user_id,role) values(thread,me,'owner');
 if thread_kind='direct' then insert into public.chat_members(conversation_id,user_id,role) values(thread,peer,'member');end if;
 return thread;
end;$$;
-- A cleared or deleted message must not issue new signed attachment URLs. Existing short-lived URLs expire normally.
drop policy lab_chat_storage_read on storage.objects;
create policy lab_chat_storage_read on storage.objects for select to authenticated using(bucket_id='student-lab-chat' and exists(select 1 from public.chat_messages m where m.media_url=storage.objects.name and m.deleted_at is null and lab_private.is_member(m.conversation_id)));
-- Only a group/channel owner can delete it or transfer ownership. No direct-chat or study-room deletion here.
create or replace function lab_private.owner_finish_thread(thread uuid,operation text,new_owner uuid default null) returns void language plpgsql security definer set search_path='' as $$declare caller uuid:=auth.uid();kind_now text;begin
 select c.kind into kind_now from public.chat_conversations c join public.chat_members m on m.conversation_id=c.id where c.id=thread and m.user_id=caller and m.role='owner' and not m.is_banned and c.kind in ('group','channel') for update of c;
 if kind_now is null then raise exception 'Owner only' using errcode='42501';end if;
 if operation='delete' then delete from public.chat_conversations where id=thread;
 elsif operation='transfer' and new_owner<>caller and exists(select 1 from public.chat_members where conversation_id=thread and user_id=new_owner and not is_banned) then
 update public.chat_members set role='admin' where conversation_id=thread and user_id=caller;
 update public.chat_members set role='owner',muted_until=null where conversation_id=thread and user_id=new_owner;
 update public.chat_conversations set created_by=new_owner where id=thread;
 else raise exception 'Invalid owner action';end if;
end;$$;
create or replace function public.lab_chat_owner_finish(thread uuid,operation text,new_owner uuid default null) returns void language sql set search_path='' as $$select lab_private.owner_finish_thread(thread,operation,new_owner)$$;
revoke all on function lab_private.owner_finish_thread(uuid,text,uuid),public.lab_chat_owner_finish(uuid,text,uuid) from public,anon;
grant execute on function lab_private.owner_finish_thread(uuid,text,uuid),public.lab_chat_owner_finish(uuid,text,uuid) to authenticated;

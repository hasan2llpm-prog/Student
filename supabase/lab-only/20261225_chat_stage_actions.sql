-- Student Lab only: message reactions, text forwarding and group/channel member controls.
create table public.lab_chat_reactions(message_id uuid not null references public.chat_messages(id) on delete cascade,user_id uuid not null references auth.users(id) on delete cascade,reaction text not null check(reaction in ('❤️','👍','😂','🔥','👏')),created_at timestamptz not null default now(),primary key(message_id,user_id));
alter table public.lab_chat_reactions enable row level security;
revoke all on public.lab_chat_reactions from public,anon,authenticated;
grant select on public.lab_chat_reactions to authenticated;
create policy lab_reaction_members_read on public.lab_chat_reactions for select to authenticated using(exists(select 1 from public.chat_messages m where m.id=message_id and m.deleted_at is null and lab_private.is_member(m.conversation_id)));
create or replace function lab_private.toggle_reaction(message uuid, emoji text) returns void language plpgsql security definer set search_path='' as $$begin
 if emoji not in ('❤️','👍','😂','🔥','👏') or not exists(select 1 from public.chat_messages m where m.id=message and m.deleted_at is null and lab_private.is_member(m.conversation_id)) then raise exception 'Reaction unavailable' using errcode='42501';end if;
 if exists(select 1 from public.lab_chat_reactions where message_id=message and user_id=auth.uid() and reaction=emoji) then delete from public.lab_chat_reactions where message_id=message and user_id=auth.uid();else insert into public.lab_chat_reactions(message_id,user_id,reaction) values(message,auth.uid(),emoji) on conflict(message_id,user_id) do update set reaction=excluded.reaction,created_at=now();end if;
end;$$;
create or replace function public.lab_chat_react(message uuid,emoji text) returns void language sql set search_path='' as $$select lab_private.toggle_reaction(message,emoji)$$;
alter publication supabase_realtime add table public.lab_chat_reactions;

create or replace function lab_private.forward_text_guarded(source_message uuid,destination uuid) returns uuid language plpgsql security definer set search_path='' as $$declare original public.chat_messages%rowtype;result uuid;begin
 select * into original from public.chat_messages where id=source_message and deleted_at is null;
 if original.id is null or original.message_type<>'text' or not lab_private.is_member(original.conversation_id) or not lab_private.can_publish(destination) then raise exception 'Forwarding unavailable' using errcode='42501';end if;
 insert into public.chat_messages(conversation_id,sender_id,body,message_type,forwarded_from) values(destination,auth.uid(),original.body,'text',original.id) returning id into result;return result;
end;$$;
create or replace function public.lab_chat_forward(source_message uuid,destination uuid) returns uuid language sql set search_path='' as $$select lab_private.forward_text_guarded(source_message,destination)$$;
create or replace function lab_private.chat_insert_guard() returns trigger language plpgsql security definer set search_path='' as $$begin
 if auth.uid() is null or new.sender_id<>auth.uid() or not lab_private.can_publish(new.conversation_id) then raise exception 'Cannot send to this conversation' using errcode='42501';end if;
 if new.message_type not in ('text','image','video','audio','file') or length(new.body)>20000 or (length(btrim(new.body))=0 and new.media_url is null) then raise exception 'Invalid message';end if;
 if new.reply_to is not null and not exists(select 1 from public.chat_messages m where m.id=new.reply_to and m.conversation_id=new.conversation_id and m.deleted_at is null) then raise exception 'Invalid reply';end if;
 if new.forwarded_from is not null and not exists(select 1 from public.chat_messages m where m.id=new.forwarded_from and m.deleted_at is null and m.message_type='text' and new.message_type='text' and m.body=new.body and lab_private.is_member(m.conversation_id)) then raise exception 'Invalid forward' using errcode='42501';end if;
 if new.media_url is null then if new.message_type<>'text' or new.file_name is not null or new.file_size is not null then raise exception 'Missing attachment';end if;
 else if new.message_type='text' or new.file_size is null or new.file_size not between 1 and 20971520 or new.file_name is null or length(new.file_name)>255 or split_part(new.media_url,'/',1)<>new.conversation_id::text or split_part(new.media_url,'/',2)<>auth.uid()::text or not exists(select 1 from storage.objects where bucket_id='student-lab-chat' and name=new.media_url) then raise exception 'Invalid private attachment';end if;end if;
 new.created_at:=clock_timestamp();new.deleted_at:=null;new.edited_at:=null;return new;
end;$$;
revoke all on function lab_private.chat_insert_guard() from public,anon,authenticated;

create or replace function lab_private.manage_thread(thread uuid,operation text,new_title text default null,target_member uuid default null) returns void language plpgsql security definer set search_path='' as $$declare me uuid:=auth.uid();mine text;k text;target_role text;begin
 select m.role,c.kind into mine,k from public.chat_members m join public.chat_conversations c on c.id=m.conversation_id where c.id=thread and m.user_id=me and not m.is_banned;
 if mine is null or k='direct' then raise exception 'Permission denied' using errcode='42501';end if;
 if operation='rename' and mine in ('owner','admin') and length(btrim(new_title)) between 1 and 80 then update public.chat_conversations set title=btrim(new_title) where id=thread;
 elsif operation='leave' and mine<>'owner' then delete from public.chat_members where conversation_id=thread and user_id=me;
 elsif operation='remove' and mine in ('owner','admin') and target_member<>me then select role into target_role from public.chat_members where conversation_id=thread and user_id=target_member; if target_role is null or target_role='owner' or (target_role='admin' and mine<>'owner') then raise exception 'Cannot remove this member';end if;delete from public.chat_members where conversation_id=thread and user_id=target_member;
 else raise exception 'Permission denied' using errcode='42501';end if;
end;$$;
create or replace function public.lab_chat_manage_thread(thread uuid,operation text,new_title text default null,target_member uuid default null) returns void language sql set search_path='' as $$select lab_private.manage_thread(thread,operation,new_title,target_member)$$;
revoke all on function lab_private.toggle_reaction(uuid,text),lab_private.forward_text_guarded(uuid,uuid),lab_private.manage_thread(uuid,text,text,uuid) from public,anon;
grant execute on function lab_private.toggle_reaction(uuid,text),lab_private.forward_text_guarded(uuid,uuid),lab_private.manage_thread(uuid,text,text,uuid) to authenticated;
revoke all on function public.lab_chat_react(uuid,text),public.lab_chat_forward(uuid,uuid),public.lab_chat_manage_thread(uuid,text,text,uuid) from public,anon;
grant execute on function public.lab_chat_react(uuid,text),public.lab_chat_forward(uuid,uuid),public.lab_chat_manage_thread(uuid,text,text,uuid) to authenticated;

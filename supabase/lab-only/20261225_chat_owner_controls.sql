-- Student Lab only: group/channel-owner controls; no voice/study rooms.
create table public.lab_chat_options(conversation_id uuid primary key references public.chat_conversations(id) on delete cascade,members_can_send boolean not null default true,members_can_media boolean not null default true,members_can_files boolean not null default true);
alter table public.lab_chat_options enable row level security;
revoke all on public.lab_chat_options from public,anon,authenticated;
grant select on public.lab_chat_options to authenticated;
create policy lab_chat_options_read on public.lab_chat_options for select to authenticated using(lab_private.is_member(conversation_id));
alter publication supabase_realtime add table public.lab_chat_options;

create or replace function lab_private.can_publish(thread uuid) returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and exists(select 1 from public.chat_members m join public.chat_conversations c on c.id=m.conversation_id join auth.users u on u.id=m.user_id left join public.lab_chat_options o on o.conversation_id=c.id where m.conversation_id=thread and m.user_id=auth.uid() and not m.is_banned and coalesce(u.banned_until,'-infinity'::timestamptz)<=now() and (m.muted_until is null or m.muted_until<=now()) and (c.kind<>'channel' or m.role in ('owner','admin')) and (c.kind<>'group' or m.role in ('owner','admin') or coalesce(o.members_can_send,true)) and (c.kind<>'direct' or exists(select 1 from public.chat_members other where other.conversation_id=thread and other.user_id<>auth.uid() and not other.is_banned and lab_private.direct_allowed(auth.uid(),other.user_id))));
$$;
create or replace function lab_private.chat_media_policy() returns trigger language plpgsql security definer set search_path='' as $$declare allowed boolean;begin
 if new.message_type<>'text' then
 select (c.kind<>'group' or m.role in ('owner','admin') or (case when new.message_type='file' then coalesce(o.members_can_files,true) else coalesce(o.members_can_media,true) end)) into allowed from public.chat_members m join public.chat_conversations c on c.id=m.conversation_id left join public.lab_chat_options o on o.conversation_id=c.id where m.conversation_id=new.conversation_id and m.user_id=auth.uid() and not m.is_banned;
 if not coalesce(allowed,false) then raise exception 'Attachments disabled by group owner' using errcode='42501';end if;
 end if;return new;
end;$$;
revoke all on function lab_private.chat_media_policy() from public,anon,authenticated;
create trigger lab_chat_media_policy before insert on public.chat_messages for each row execute function lab_private.chat_media_policy();

create or replace function lab_private.owner_settings(thread uuid,new_title text,new_description text,new_avatar text,members_send boolean,members_media boolean,members_files boolean) returns void language plpgsql security definer set search_path='' as $$declare owner_id uuid:=auth.uid();begin
 if owner_id is null or not exists(select 1 from public.chat_members m join public.chat_conversations c on c.id=m.conversation_id where m.conversation_id=thread and m.user_id=owner_id and m.role='owner' and not m.is_banned and c.kind in ('group','channel')) then raise exception 'Owner only' using errcode='42501';end if;
 if new_title is null or length(btrim(new_title)) not between 1 and 80 or length(coalesce(new_description,''))>500 then raise exception 'Invalid title or description';end if;
 if new_avatar is not null and (split_part(new_avatar,'/',1)<>owner_id::text or not exists(select 1 from storage.objects where bucket_id='student-lab-avatars' and name=new_avatar)) then raise exception 'Invalid avatar';end if;
 update public.chat_conversations set title=btrim(new_title),description=coalesce(new_description,''),avatar_url=coalesce(new_avatar,avatar_url) where id=thread;
 insert into public.lab_chat_options(conversation_id,members_can_send,members_can_media,members_can_files) values(thread,members_send,members_media,members_files) on conflict(conversation_id) do update set members_can_send=excluded.members_can_send,members_can_media=excluded.members_can_media,members_can_files=excluded.members_can_files;
end;$$;
create or replace function public.lab_chat_owner_settings(thread uuid,new_title text,new_description text,new_avatar text,members_send boolean,members_media boolean,members_files boolean) returns void language sql set search_path='' as $$select lab_private.owner_settings(thread,new_title,new_description,new_avatar,members_send,members_media,members_files)$$;

create or replace function lab_private.moderate_member(thread uuid,target_member uuid,operation text) returns void language plpgsql security definer set search_path='' as $$declare caller uuid:=auth.uid();mine text;target_role text;k text;begin
 select m.role,c.kind into mine,k from public.chat_members m join public.chat_conversations c on c.id=m.conversation_id where c.id=thread and m.user_id=caller and not m.is_banned;
 select role into target_role from public.chat_members where conversation_id=thread and user_id=target_member;
 if mine is null or mine not in ('owner','admin') or k='direct' or target_role is null or target_role='owner' or target_member=caller or (mine='admin' and target_role='admin') then raise exception 'Permission denied' using errcode='42501';end if;
 if operation='promote' and mine='owner' then update public.chat_members set role='admin',is_banned=false,muted_until=null where conversation_id=thread and user_id=target_member;
 elsif operation='demote' and mine='owner' then update public.chat_members set role=case when k='channel' then 'subscriber' else 'member' end where conversation_id=thread and user_id=target_member;
 elsif operation='mute' then update public.chat_members set muted_until=now()+interval '1 hour' where conversation_id=thread and user_id=target_member;
 elsif operation='unmute' then update public.chat_members set muted_until=null where conversation_id=thread and user_id=target_member;
 elsif operation='ban' then update public.chat_members set is_banned=true where conversation_id=thread and user_id=target_member;
 elsif operation='unban' then update public.chat_members set is_banned=false where conversation_id=thread and user_id=target_member;
 else raise exception 'Permission denied' using errcode='42501';end if;
end;$$;
create or replace function public.lab_chat_moderate_member(thread uuid,target_member uuid,operation text) returns void language sql set search_path='' as $$select lab_private.moderate_member(thread,target_member,operation)$$;
revoke all on function lab_private.owner_settings(uuid,text,text,text,boolean,boolean,boolean),lab_private.moderate_member(uuid,uuid,text) from public,anon;
grant execute on function lab_private.owner_settings(uuid,text,text,text,boolean,boolean,boolean),lab_private.moderate_member(uuid,uuid,text) to authenticated;
revoke all on function public.lab_chat_owner_settings(uuid,text,text,text,boolean,boolean,boolean),public.lab_chat_moderate_member(uuid,uuid,text) from public,anon;
grant execute on function public.lab_chat_owner_settings(uuid,text,text,text,boolean,boolean,boolean),public.lab_chat_moderate_member(uuid,uuid,text) to authenticated;

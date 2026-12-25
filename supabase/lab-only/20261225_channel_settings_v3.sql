-- Student Lab only. Chat group/channel settings, public discovery, and moderation history.
alter table public.lab_chat_options add column if not exists reactions_enabled boolean not null default true;
create or replace function lab_private.save_chat_settings(thread uuid,new_title text,new_description text,new_avatar text,members_send boolean,members_media boolean,members_files boolean,make_public boolean,reactions boolean) returns void language plpgsql security definer set search_path='' as $$begin
 perform lab_private.owner_settings(thread,new_title,new_description,new_avatar,members_send,members_media,members_files);
 update public.chat_conversations set is_public=make_public where id=thread;
 update public.lab_chat_options set reactions_enabled=reactions where conversation_id=thread;
end;$$;
create or replace function public.lab_chat_save_settings(thread uuid,new_title text,new_description text,new_avatar text,members_send boolean,members_media boolean,members_files boolean,make_public boolean,reactions boolean) returns void language sql set search_path='' as $$select lab_private.save_chat_settings(thread,new_title,new_description,new_avatar,members_send,members_media,members_files,make_public,reactions)$$;
revoke all on function lab_private.save_chat_settings(uuid,text,text,text,boolean,boolean,boolean,boolean,boolean),public.lab_chat_save_settings(uuid,text,text,text,boolean,boolean,boolean,boolean,boolean) from public,anon;
grant execute on function lab_private.save_chat_settings(uuid,text,text,text,boolean,boolean,boolean,boolean,boolean),public.lab_chat_save_settings(uuid,text,text,text,boolean,boolean,boolean,boolean,boolean) to authenticated;
create or replace function lab_private.check_reaction_setting() returns trigger language plpgsql security definer set search_path='' as $$begin
 if exists(select 1 from public.chat_messages m join public.chat_conversations c on c.id=m.conversation_id join public.lab_chat_options o on o.conversation_id=c.id where m.id=new.message_id and c.kind in ('group','channel') and not o.reactions_enabled) then raise exception 'Reactions disabled by owner' using errcode='42501';end if;return new;
end;$$;
revoke all on function lab_private.check_reaction_setting() from public,anon,authenticated;
create trigger lab_chat_reaction_preference before insert or update on public.lab_chat_reactions for each row execute function lab_private.check_reaction_setting();

create or replace function lab_private.discover_public_chat(query text) returns table(id uuid,kind text,title text,description text,avatar_url text,member_count bigint) language sql stable security definer set search_path='' as $$
 select c.id,c.kind,c.title,c.description,c.avatar_url,(select count(*) from public.chat_members m where m.conversation_id=c.id and not m.is_banned) from public.chat_conversations c where auth.uid() is not null and length(btrim(query)) between 2 and 80 and c.kind in ('group','channel') and c.is_public and position(lower(btrim(query)) in lower(coalesce(c.title,'')))>0 and not exists(select 1 from public.chat_members m where m.conversation_id=c.id and m.user_id=auth.uid()) order by c.title,c.id limit 30;
$$;
create or replace function public.lab_chat_discover(query text) returns table(id uuid,kind text,title text,description text,avatar_url text,member_count bigint) language sql stable set search_path='' as $$select * from lab_private.discover_public_chat(query)$$;
create or replace function lab_private.join_public_chat(thread uuid) returns uuid language plpgsql security definer set search_path='' as $$declare me uuid:=auth.uid();k text;begin
 if me is null or not exists(select 1 from public.profiles p join auth.users u on u.id=p.id where p.id=me and p.profile_completed_at is not null and coalesce(u.banned_until,'-infinity'::timestamptz)<=now()) then raise exception 'Authentication required';end if;
 select kind into k from public.chat_conversations where id=thread and is_public and kind in ('group','channel') for share;
 if k is null or exists(select 1 from public.chat_members where conversation_id=thread and user_id=me and is_banned) then raise exception 'Conversation unavailable' using errcode='42501';end if;
 insert into public.chat_members(conversation_id,user_id,role) values(thread,me,case when k='channel' then 'subscriber' else 'member' end) on conflict do nothing;return thread;
end;$$;
create or replace function public.lab_chat_join_public(thread uuid) returns uuid language sql set search_path='' as $$select lab_private.join_public_chat(thread)$$;
revoke all on function lab_private.discover_public_chat(text),public.lab_chat_discover(text),lab_private.join_public_chat(uuid),public.lab_chat_join_public(uuid) from public,anon;
grant execute on function lab_private.discover_public_chat(text),public.lab_chat_discover(text),lab_private.join_public_chat(uuid),public.lab_chat_join_public(uuid) to authenticated;

create table public.lab_chat_audit(id bigint generated always as identity primary key,conversation_id uuid not null references public.chat_conversations(id) on delete cascade,actor_id uuid,target_id uuid,action text not null,created_at timestamptz not null default now());
create index lab_chat_audit_recent on public.lab_chat_audit(conversation_id,created_at desc,id desc);
alter table public.lab_chat_audit enable row level security;
revoke all on public.lab_chat_audit from public,anon,authenticated;
grant select on public.lab_chat_audit to authenticated;
create policy lab_chat_audit_moderator_read on public.lab_chat_audit for select to authenticated using(lab_private.is_member(conversation_id) and exists(select 1 from public.chat_members m where m.conversation_id=lab_chat_audit.conversation_id and m.user_id=auth.uid() and m.role in ('owner','admin') and not m.is_banned));
create or replace function lab_private.audit_chat_member() returns trigger language plpgsql security definer set search_path='' as $$declare thread uuid;target uuid;event text;begin
 if tg_op='DELETE' then thread:=old.conversation_id;target:=old.user_id;event:='member_removed';elsif tg_op='INSERT' then thread:=new.conversation_id;target:=new.user_id;event:='member_joined';else thread:=new.conversation_id;target:=new.user_id;if old.role is distinct from new.role then event:='role_changed';elsif old.is_banned is distinct from new.is_banned then event:=case when new.is_banned then 'member_banned' else 'member_unbanned' end;elsif old.muted_until is distinct from new.muted_until then event:=case when new.muted_until is not null then 'member_muted' else 'member_unmuted' end;end if;end if;
 if event is not null and auth.uid() is not null and exists(select 1 from public.chat_conversations c where c.id=thread and c.kind in ('group','channel')) then insert into public.lab_chat_audit(conversation_id,actor_id,target_id,action) values(thread,auth.uid(),target,event);end if;
 if tg_op='DELETE' then return old;else return new;end if;
end;$$;
revoke all on function lab_private.audit_chat_member() from public,anon,authenticated;
create trigger lab_audit_chat_members after insert or update or delete on public.chat_members for each row execute function lab_private.audit_chat_member();
create or replace function lab_private.audit_chat_settings() returns trigger language plpgsql security definer set search_path='' as $$begin
 if auth.uid() is not null and new.kind in ('group','channel') and (new.title is distinct from old.title or new.description is distinct from old.description or new.avatar_url is distinct from old.avatar_url or new.is_public is distinct from old.is_public or new.created_by is distinct from old.created_by) then insert into public.lab_chat_audit(conversation_id,actor_id,action) values(new.id,auth.uid(),'settings_changed');end if;return new;end;$$;
revoke all on function lab_private.audit_chat_settings() from public,anon,authenticated;
create trigger lab_audit_chat_settings after update on public.chat_conversations for each row execute function lab_private.audit_chat_settings();
create or replace function lab_private.audit_chat_options() returns trigger language plpgsql security definer set search_path='' as $$begin
 if auth.uid() is not null then if tg_op='INSERT' then insert into public.lab_chat_audit(conversation_id,actor_id,action) values(new.conversation_id,auth.uid(),'permissions_changed');elsif old is distinct from new then insert into public.lab_chat_audit(conversation_id,actor_id,action) values(new.conversation_id,auth.uid(),'permissions_changed');end if;end if;return new;end;$$;
revoke all on function lab_private.audit_chat_options() from public,anon,authenticated;
create trigger lab_audit_chat_options after insert or update on public.lab_chat_options for each row execute function lab_private.audit_chat_options();

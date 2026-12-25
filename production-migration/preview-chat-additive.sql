-- REVIEW DRAFT: additive chat-only contracts. DO NOT apply before review.
-- No legacy RPC replacement, room tables, notification triggers, user migration, or global RLS changes.
create schema if not exists student_preview_chat_private;
revoke all on schema student_preview_chat_private from public,anon,authenticated;
create table if not exists public.student_preview_chat_options(
 conversation_id uuid primary key references public.chat_conversations(id) on delete cascade,
 members_can_send boolean not null default true,members_can_media boolean not null default true,
 members_can_files boolean not null default true,reactions_enabled boolean not null default true
);
alter table public.student_preview_chat_options enable row level security;
revoke all on public.student_preview_chat_options from public,anon,authenticated;
grant select on public.student_preview_chat_options to authenticated;
create policy preview_chat_options_members on public.student_preview_chat_options for select to authenticated using(exists(select 1 from public.chat_members m where m.conversation_id=student_preview_chat_options.conversation_id and m.user_id=auth.uid() and not m.is_banned));
create table public.student_preview_chat_cleared(
 conversation_id uuid primary key references public.chat_conversations(id) on delete cascade,
 cleared_at timestamptz not null default statement_timestamp()
);
alter table public.student_preview_chat_cleared enable row level security;
revoke all on public.student_preview_chat_cleared from public,anon,authenticated;
grant select on public.student_preview_chat_cleared to authenticated;
create policy preview_chat_cleared_members on public.student_preview_chat_cleared for select to authenticated using(exists(select 1 from public.chat_members m where m.conversation_id=student_preview_chat_cleared.conversation_id and m.user_id=auth.uid() and not m.is_banned));
create table student_preview_chat_private.audit(
 id bigint generated always as identity primary key,conversation_id uuid not null,actor_id uuid not null,target_id uuid,action text not null,created_at timestamptz not null default statement_timestamp()
);
alter table student_preview_chat_private.audit enable row level security;
revoke all on student_preview_chat_private.audit from public,anon,authenticated;
create index preview_chat_audit_thread on student_preview_chat_private.audit(conversation_id,created_at desc);
create function student_preview_chat_private.active(p_uid uuid) returns boolean language sql stable security definer set search_path=pg_catalog as $$
 select p_uid is not null and exists(select 1 from auth.users u where u.id=p_uid and (u.banned_until is null or u.banned_until<=statement_timestamp()))
$$;
create function student_preview_chat_private.member_role(p_thread uuid,p_user uuid) returns text language sql stable security definer set search_path=pg_catalog as $$
 select m.role from public.chat_members m where m.conversation_id=p_thread and m.user_id=p_user and not m.is_banned and student_preview_chat_private.active(p_user)
$$;
create function student_preview_chat_private.blocked(p_a uuid,p_b uuid) returns boolean language sql stable security definer set search_path=pg_catalog as $$
 select exists(select 1 from public.chat_blocks b where (b.blocker_id=p_a and b.blocked_id=p_b) or (b.blocker_id=p_b and b.blocked_id=p_a))
 or exists(select 1 from public.blocks b where (b.blocker_id=p_a and b.blocked_id=p_b) or (b.blocker_id=p_b and b.blocked_id=p_a))
$$;
create function student_preview_chat_private.log(p_thread uuid,p_action text,p_target uuid default null) returns void language sql security definer set search_path=pg_catalog as $$
 insert into student_preview_chat_private.audit(conversation_id,actor_id,target_id,action) values(p_thread,auth.uid(),p_target,p_action)
$$;
create function student_preview_chat_private.lock_thread(p_thread uuid) returns text language plpgsql security definer set search_path=pg_catalog as $$
 declare k text;begin select c.kind into k from public.chat_conversations c where c.id=p_thread for update;
 if k is null then raise exception 'conversation_unavailable' using errcode='42501';end if;return k;end
$$;
create function public.student_preview_chat_capabilities() returns boolean language sql stable set search_path=pg_catalog as $$select auth.uid() is not null$$;
create function public.student_preview_chat_create(p_kind text,p_title text,p_peer uuid default null) returns uuid language plpgsql security definer set search_path=pg_catalog as $$
 declare uid uuid:=auth.uid(); tid uuid;title text:=trim(coalesce(p_title,''));begin
 if not student_preview_chat_private.active(uid) or p_kind not in ('group','channel') or length(title) not between 2 and 100 then raise exception 'invalid_group';end if;
 if p_peer is not null and (p_peer=uid or not student_preview_chat_private.active(p_peer) or student_preview_chat_private.blocked(uid,p_peer)) then raise exception 'member_unavailable';end if;
 insert into public.chat_conversations(kind,title,created_by,is_public) values(p_kind,title,uid,false) returning id into tid;
 insert into public.chat_members(conversation_id,user_id,role) values(tid,uid,'owner');
 insert into public.student_preview_chat_options(conversation_id) values(tid);
 if p_peer is not null then insert into public.chat_members(conversation_id,user_id,role) values(tid,p_peer,case when p_kind='channel' then 'subscriber' else 'member' end);end if;
 perform student_preview_chat_private.log(tid,'created');return tid;end
$$;
create function public.student_preview_chat_member(p_thread uuid,p_target uuid,p_operation text) returns void language plpgsql security definer set search_path=pg_catalog as $$
 declare uid uuid:=auth.uid(); k text;mine text;target_role text;target_banned boolean;ordinary text;begin
 k:=student_preview_chat_private.lock_thread(p_thread);mine:=student_preview_chat_private.member_role(p_thread,uid);
 if k not in ('group','channel') or mine not in ('owner','admin') or mine is null or p_target is null or p_target=uid then raise exception 'admin_only' using errcode='42501';end if;
 ordinary:=case when k='channel' then 'subscriber' else 'member' end;
 select m.role,m.is_banned into target_role,target_banned from public.chat_members m where m.conversation_id=p_thread and m.user_id=p_target for update;
 if target_role='owner' or (target_role='admin' and mine<>'owner') then raise exception 'protected_member' using errcode='42501';end if;
 case p_operation
 when 'invite' then
   if not student_preview_chat_private.active(p_target) or student_preview_chat_private.blocked(uid,p_target) or coalesce(target_banned,false) then raise exception 'member_unavailable';end if;
   insert into public.chat_members(conversation_id,user_id,role) values(p_thread,p_target,ordinary) on conflict do nothing;
 when 'remove' then if target_role is null then raise exception 'member_unavailable';end if;delete from public.chat_members where conversation_id=p_thread and user_id=p_target;
 when 'promote' then if mine<>'owner' or target_role is null or target_banned then raise exception 'owner_only' using errcode='42501';end if;update public.chat_members set role='admin' where conversation_id=p_thread and user_id=p_target;
 when 'demote' then if mine<>'owner' or target_role is null or target_role<>'admin' then raise exception 'owner_only' using errcode='42501';end if;update public.chat_members set role=ordinary where conversation_id=p_thread and user_id=p_target;
 when 'mute' then if target_role is null or target_banned then raise exception 'member_unavailable';end if;update public.chat_members set muted_until=statement_timestamp()+interval '1 day' where conversation_id=p_thread and user_id=p_target;
 when 'unmute' then if target_role is null then raise exception 'member_unavailable';end if;update public.chat_members set muted_until=null where conversation_id=p_thread and user_id=p_target;
 when 'ban' then if target_role is null then raise exception 'member_unavailable';end if;update public.chat_members set is_banned=true where conversation_id=p_thread and user_id=p_target;
 when 'unban' then if target_role is null then raise exception 'member_unavailable';end if;update public.chat_members set is_banned=false,muted_until=null where conversation_id=p_thread and user_id=p_target;
 else raise exception 'invalid_operation';end case;
 perform student_preview_chat_private.log(p_thread,p_operation,p_target);end
$$;
create function public.student_preview_chat_rename(p_thread uuid,p_title text) returns void language plpgsql security definer set search_path=pg_catalog as $$
 declare k text;mine text;clean_title text:=trim(coalesce(p_title,''));begin
 k:=student_preview_chat_private.lock_thread(p_thread);mine:=student_preview_chat_private.member_role(p_thread,auth.uid());
 if k not in ('group','channel') or mine is null or mine not in ('owner','admin') or length(clean_title) not between 2 and 100 then raise exception 'admin_only' using errcode='42501';end if;
 update public.chat_conversations set title=clean_title,updated_at=statement_timestamp() where id=p_thread;perform student_preview_chat_private.log(p_thread,'settings_changed');end
$$;
create function public.student_preview_chat_options(p_thread uuid) returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
 declare result jsonb;begin
 if student_preview_chat_private.member_role(p_thread,auth.uid()) is null then raise exception 'not_chat_member' using errcode='42501';end if;
 select jsonb_build_object('members_can_send',o.members_can_send,'members_can_media',o.members_can_media,'members_can_files',o.members_can_files,'reactions_enabled',o.reactions_enabled) into result from public.student_preview_chat_options o where o.conversation_id=p_thread;
 return coalesce(result,'{"members_can_send":true,"members_can_media":true,"members_can_files":true,"reactions_enabled":true}'::jsonb);end
$$;
create function public.student_preview_chat_settings(p_thread uuid,p_title text,p_description text,p_avatar text,p_public boolean,p_send boolean,p_media boolean,p_files boolean,p_reactions boolean) returns void language plpgsql security definer set search_path=pg_catalog as $$
 declare uid uuid:=auth.uid();k text;mine text;clean_title text:=trim(coalesce(p_title,''));begin
 k:=student_preview_chat_private.lock_thread(p_thread);mine:=student_preview_chat_private.member_role(p_thread,uid);
 if k not in ('group','channel') or mine is null or mine not in ('owner','admin') or length(clean_title) not between 2 and 100 or length(coalesce(p_description,''))>1000 or p_public is null or p_send is null or p_media is null or p_files is null or p_reactions is null then raise exception 'settings_denied' using errcode='42501';end if;
 if p_avatar is not null and p_avatar !~ ('^https://mlcbixsyizsuxxfjwrym[.]supabase[.]co/storage/v1/object/public/avatars/'||uid::text||'/[a-zA-Z0-9_.-]{1,128}$') then raise exception 'invalid_avatar';end if;
 update public.chat_conversations c set title=clean_title,description=trim(coalesce(p_description,'')),avatar_url=coalesce(p_avatar,c.avatar_url),is_public=p_public,updated_at=statement_timestamp() where c.id=p_thread;
 insert into public.student_preview_chat_options(conversation_id,members_can_send,members_can_media,members_can_files,reactions_enabled) values(p_thread,p_send,p_media,p_files,p_reactions) on conflict(conversation_id) do update set members_can_send=excluded.members_can_send,members_can_media=excluded.members_can_media,members_can_files=excluded.members_can_files,reactions_enabled=excluded.reactions_enabled;
 perform student_preview_chat_private.log(p_thread,'settings_changed');end
$$;
create function public.student_preview_chat_finish(p_thread uuid,p_operation text,p_target uuid default null) returns void language plpgsql security definer set search_path=pg_catalog as $$
 declare uid uuid:=auth.uid();k text;target_role text;begin
 k:=student_preview_chat_private.lock_thread(p_thread);
 if k not in ('group','channel') or student_preview_chat_private.member_role(p_thread,uid) is distinct from 'owner' then raise exception 'owner_only' using errcode='42501';end if;
 if p_operation='delete' then perform student_preview_chat_private.log(p_thread,'deleted');delete from public.chat_conversations where id=p_thread;
 elsif p_operation='transfer' then
  target_role:=student_preview_chat_private.member_role(p_thread,p_target);
  if p_target=uid or target_role is null then raise exception 'member_unavailable';end if;
  update public.chat_members set role='admin' where conversation_id=p_thread and user_id=uid;
  update public.chat_members set role='owner' where conversation_id=p_thread and user_id=p_target;
  update public.chat_conversations set created_by=p_target,updated_at=statement_timestamp() where id=p_thread;
  perform student_preview_chat_private.log(p_thread,'owner_transferred',p_target);
 else raise exception 'invalid_operation';end if;end
$$;
create function public.student_preview_chat_clear_both(p_thread uuid) returns void language plpgsql security definer set search_path=pg_catalog as $$
 declare uid uuid:=auth.uid();k text;t timestamptz:=clock_timestamp();begin
 k:=student_preview_chat_private.lock_thread(p_thread);
 if k<>'direct' or student_preview_chat_private.member_role(p_thread,uid) is null or (select count(*) from public.chat_members where conversation_id=p_thread)<>2 then raise exception 'not_direct_member' using errcode='42501';end if;
 update public.chat_messages set deleted_at=t where conversation_id=p_thread and deleted_at is null;
 update public.chat_conversations set pinned_message_id=null,updated_at=t where id=p_thread;
 update public.chat_members set last_read_at=t where conversation_id=p_thread;
 insert into public.student_preview_chat_cleared(conversation_id,cleared_at) values(p_thread,t) on conflict(conversation_id) do update set cleared_at=excluded.cleared_at;
 perform student_preview_chat_private.log(p_thread,'clear_both');end
$$;
create function public.student_preview_chat_discover(p_query text) returns table(id uuid,kind text,title text,description text,avatar_url text,member_count bigint) language sql stable security definer set search_path=pg_catalog as $$
 select c.id,c.kind,c.title,c.description,c.avatar_url,(select count(*) from public.chat_members m where m.conversation_id=c.id and not m.is_banned) from public.chat_conversations c
 where student_preview_chat_private.active(auth.uid()) and c.kind in ('group','channel') and c.is_public and length(trim(coalesce(p_query,''))) between 2 and 100 and position(lower(trim(p_query)) in lower(coalesce(c.title,'')))>0 and not exists(select 1 from public.chat_members m where m.conversation_id=c.id and m.user_id=auth.uid()) order by c.updated_at desc limit 30
$$;
create function public.student_preview_chat_join(p_thread uuid) returns uuid language plpgsql security definer set search_path=pg_catalog as $$
 declare uid uuid:=auth.uid();k text;begin
 k:=student_preview_chat_private.lock_thread(p_thread);
 if not student_preview_chat_private.active(uid) or k not in ('group','channel') or not exists(select 1 from public.chat_conversations c where c.id=p_thread and c.is_public) or exists(select 1 from public.chat_members m where m.conversation_id=p_thread and m.user_id=uid and m.is_banned) then raise exception 'join_denied' using errcode='42501';end if;
 insert into public.chat_members(conversation_id,user_id,role) values(p_thread,uid,case when k='channel' then 'subscriber' else 'member' end) on conflict do nothing;perform student_preview_chat_private.log(p_thread,'member_joined',uid);return p_thread;end
$$;
create function public.student_preview_chat_forward(p_message uuid,p_destination uuid) returns uuid language plpgsql security definer set search_path=pg_catalog as $$
 declare uid uuid:=auth.uid();m public.chat_messages%rowtype;k text;mine text;rid uuid;begin
 select * into m from public.chat_messages where id=p_message and deleted_at is null;
 if not found or student_preview_chat_private.member_role(m.conversation_id,uid) is null or m.media_url is not null or m.message_type<>'text' then raise exception 'source_unavailable' using errcode='42501';end if;
 k:=student_preview_chat_private.lock_thread(p_destination);mine:=student_preview_chat_private.member_role(p_destination,uid);
 if mine is null or (k='channel' and mine not in ('owner','admin')) or exists(select 1 from public.chat_members where conversation_id=p_destination and user_id=uid and muted_until>statement_timestamp()) or (k='direct' and exists(select 1 from public.chat_members x where x.conversation_id=p_destination and x.user_id<>uid and (x.is_banned or not student_preview_chat_private.active(x.user_id) or student_preview_chat_private.blocked(uid,x.user_id)))) then raise exception 'send_denied' using errcode='42501';end if;
 insert into public.chat_messages(conversation_id,sender_id,body,message_type,forwarded_from) values(p_destination,uid,left(m.body,10000),'text',m.id) returning id into rid;update public.chat_conversations set updated_at=statement_timestamp() where id=p_destination;return rid;end
$$;
create function public.student_preview_chat_audit(p_thread uuid) returns table(id bigint,actor_id uuid,target_id uuid,action text,created_at timestamptz) language plpgsql stable security definer set search_path=pg_catalog as $$
 begin if coalesce(student_preview_chat_private.member_role(p_thread,auth.uid()),'') not in ('owner','admin') then raise exception 'admin_only' using errcode='42501';end if;
 return query select a.id,a.actor_id,a.target_id,a.action,a.created_at from student_preview_chat_private.audit a where a.conversation_id=p_thread order by a.created_at desc,a.id desc limit 60;end
$$;

-- The preview uses a bounded, exact projection of the same legacy conversations.
create function public.student_preview_chat_threads() returns table(id uuid,kind text,title text,created_by uuid,avatar_url text,pinned_message_id uuid,last_body text,last_type text,last_file_name text,last_at timestamptz,last_sender_id uuid,unread_count bigint,other_user_id uuid,my_role text,member_count bigint,read_by_other boolean,can_send boolean) language sql stable security definer set search_path=pg_catalog as $$
 select c.id,c.kind,case when c.kind='direct' then coalesce(p.full_name,p.username,'مستخدم Student') else c.title end,c.created_by,
 case when c.kind='direct' then p.avatar_url else c.avatar_url end,
 case when pin.deleted_at is null then pin.id else null end,lm.body,lm.message_type,lm.file_name,coalesce(lm.created_at,c.updated_at),lm.sender_id,
 (select count(*) from public.chat_messages um where um.conversation_id=c.id and um.deleted_at is null and um.sender_id<>auth.uid() and um.created_at>coalesce(me.last_read_at,'epoch'::timestamptz)),p.id,me.role,
 (select count(*) from public.chat_members m where m.conversation_id=c.id and not m.is_banned),
 exists(select 1 from public.chat_members m where m.conversation_id=c.id and m.user_id<>lm.sender_id and not m.is_banned and m.last_read_at>=lm.created_at),
 (coalesce(me.muted_until,'epoch'::timestamptz)<=statement_timestamp() and (me.role in ('owner','admin') or (c.kind<>'channel' and coalesce(o.members_can_send,true))) and (c.kind<>'direct' or not exists(select 1 from public.chat_members dm where dm.conversation_id=c.id and dm.user_id<>auth.uid() and (dm.is_banned or not student_preview_chat_private.active(dm.user_id) or student_preview_chat_private.blocked(auth.uid(),dm.user_id)))))
 from public.chat_members me join public.chat_conversations c on c.id=me.conversation_id
 left join public.student_preview_chat_options o on o.conversation_id=c.id left join public.student_preview_chat_cleared cleared on cleared.conversation_id=c.id
 left join lateral(select m.* from public.chat_messages m where m.conversation_id=c.id and m.deleted_at is null order by m.created_at desc,m.id desc limit 1) lm on true
 left join lateral(select pr.id,pr.full_name,pr.username,pr.avatar_url from public.chat_members om join public.profiles pr on pr.id=om.user_id where om.conversation_id=c.id and om.user_id<>auth.uid() and not om.is_banned limit 1)p on c.kind='direct'
 left join public.chat_messages pin on pin.id=c.pinned_message_id and pin.conversation_id=c.id
 where me.user_id=auth.uid() and not me.is_banned and student_preview_chat_private.active(auth.uid())
 and (cleared.cleared_at is null or lm.created_at>cleared.cleared_at)
 order by coalesce(lm.created_at,c.updated_at) desc,c.id limit 300
$$;
create function public.student_preview_chat_history(p_thread uuid,p_before timestamptz default null,p_before_id uuid default null,p_limit integer default 20) returns setof public.chat_messages language sql stable security definer set search_path=pg_catalog as $$
 select m.* from public.chat_messages m where m.conversation_id=p_thread and m.deleted_at is null and student_preview_chat_private.member_role(p_thread,auth.uid()) is not null and (p_before is null or m.created_at<p_before or (m.created_at=p_before and p_before_id is not null and m.id<p_before_id)) order by m.created_at desc,m.id desc limit greatest(1,least(coalesce(p_limit,20),20))
$$;
create table public.student_preview_chat_presence(
 conversation_id uuid not null references public.chat_conversations(id) on delete cascade,user_id uuid not null references auth.users(id) on delete cascade,typing_until timestamptz not null default 'epoch',seen_at timestamptz not null default statement_timestamp(),primary key(conversation_id,user_id)
);
alter table public.student_preview_chat_presence enable row level security;
revoke all on public.student_preview_chat_presence from public,anon,authenticated;
grant select on public.student_preview_chat_presence to authenticated;
create policy preview_presence_members on public.student_preview_chat_presence for select to authenticated using(exists(select 1 from public.chat_members m where m.conversation_id=student_preview_chat_presence.conversation_id and m.user_id=auth.uid() and not m.is_banned));
create function public.student_preview_chat_tick(p_thread uuid,p_typing boolean) returns void language plpgsql security definer set search_path=pg_catalog as $$
 begin if student_preview_chat_private.member_role(p_thread,auth.uid()) is null then raise exception 'not_chat_member' using errcode='42501';end if;
 insert into public.student_preview_chat_presence(conversation_id,user_id,typing_until,seen_at) values(p_thread,auth.uid(),case when p_typing then statement_timestamp()+interval '8 seconds' else 'epoch'::timestamptz end,statement_timestamp()) on conflict(conversation_id,user_id) do update set typing_until=excluded.typing_until,seen_at=excluded.seen_at;
 end
$$;
-- Only chats with an explicit new options row are affected; all untouched legacy chats pass unchanged.
create function student_preview_chat_private.insert_guard() returns trigger language plpgsql security definer set search_path=pg_catalog as $$
 declare o public.student_preview_chat_options%rowtype;k text;r text;mute timestamptz;begin
 select * into o from public.student_preview_chat_options where conversation_id=new.conversation_id;if not found then return new;end if;
 select c.kind,m.role,m.muted_until into k,r,mute from public.chat_conversations c join public.chat_members m on m.conversation_id=c.id and m.user_id=new.sender_id and not m.is_banned where c.id=new.conversation_id;
 if r is null or not student_preview_chat_private.active(new.sender_id) or (mute is not null and mute>statement_timestamp()) then raise exception 'send_denied' using errcode='42501';end if;
 if r not in ('owner','admin') and (k='channel' or not o.members_can_send or (new.message_type in ('image','video','audio') and not o.members_can_media) or (new.message_type='file' and not o.members_can_files)) then raise exception 'send_denied' using errcode='42501';end if;return new;end
$$;
create trigger student_preview_chat_insert_guard before insert on public.chat_messages for each row execute function student_preview_chat_private.insert_guard();
create function student_preview_chat_private.reaction_guard() returns trigger language plpgsql security definer set search_path=pg_catalog as $$
 begin if exists(select 1 from public.student_preview_chat_options o join public.chat_messages m on m.conversation_id=o.conversation_id where m.id=new.message_id and not o.reactions_enabled) then raise exception 'reactions_disabled' using errcode='42501';end if;return new;end
$$;
do $$begin if to_regclass('public.student_message_reactions') is not null then execute 'create trigger student_preview_chat_reaction_guard before insert or update on public.student_message_reactions for each row execute function student_preview_chat_private.reaction_guard()';end if;end$$;
revoke all on all functions in schema student_preview_chat_private from public,anon,authenticated;
do $$declare f record;begin for f in select p.oid::regprocedure::text sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'student_preview_chat_%' loop execute 'revoke all on function '||f.sig||' from public,anon,authenticated';execute 'grant execute on function '||f.sig||' to authenticated';end loop;end$$;
-- Publish only new, membership-protected tables. Existing publications are unchanged.
do $$declare t text;begin
 if exists(select 1 from pg_publication where pubname='supabase_realtime' and not puballtables) then
  foreach t in array array['student_preview_chat_options','student_preview_chat_cleared','student_preview_chat_presence'] loop
   if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t) then execute format('alter publication supabase_realtime add table public.%I',t);end if;
  end loop;
 end if;
end$$;

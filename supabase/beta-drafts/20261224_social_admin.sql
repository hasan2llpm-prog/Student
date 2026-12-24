-- BETA ONLY: review and test on an isolated database before promotion.
-- Do not run against production until approved.
begin;
alter table public.student_social_rooms
  add column if not exists members_can_text boolean,
  add column if not exists members_can_media boolean,
  add column if not exists members_can_files boolean;
update public.student_social_rooms set
  members_can_text=coalesce(members_can_text,kind='group'),
  members_can_media=coalesce(members_can_media,kind='group'),
  members_can_files=coalesce(members_can_files,kind='group')
where members_can_text is null or members_can_media is null or members_can_files is null;
alter table public.student_social_rooms
  alter column members_can_text set not null,
  alter column members_can_media set not null,
  alter column members_can_files set not null;

create or replace function public.student_create_social_room(p_kind text,p_name text,p_description text default '',p_public boolean default true)
returns uuid language plpgsql security definer set search_path=public as $$
declare uid uuid:=auth.uid(); rid uuid; group_room boolean:=lower(p_kind)='group';
begin
  if uid is null or not exists(select 1 from public.profiles where id=uid) then raise exception 'unauthorized' using errcode='42501'; end if;
  if p_kind is null or lower(p_kind) not in ('group','channel') then raise exception 'room_kind_invalid'; end if;
  if length(trim(coalesce(p_name,'')))<2 then raise exception 'room_name_required'; end if;
  insert into public.student_social_rooms(owner_id,kind,name,description,is_public,members_can_text,members_can_media,members_can_files)
  values(uid,lower(p_kind),left(trim(p_name),100),left(coalesce(p_description,''),1000),coalesce(p_public,true),group_room,group_room,group_room)
  returning id into rid;
  insert into public.student_social_room_members(room_id,user_id,member_role) values(rid,uid,'owner');
  return rid;
end $$;

create or replace function public.student_set_social_room_permissions_beta(p_room uuid,p_text boolean,p_media boolean,p_files boolean)
returns void language plpgsql security definer set search_path=public as $$
begin
  if not exists(select 1 from public.student_social_room_members where room_id=p_room and user_id=auth.uid() and member_role in ('owner','admin')) then
    raise exception 'room_admin_required' using errcode='42501';
  end if;
  update public.student_social_rooms set members_can_text=coalesce(p_text,false), members_can_media=coalesce(p_media,false),
    members_can_files=coalesce(p_files,false),updated_at=now() where id=p_room;
end $$;
revoke all on function public.student_set_social_room_permissions_beta(uuid,boolean,boolean,boolean) from public,anon;
grant execute on function public.student_set_social_room_permissions_beta(uuid,boolean,boolean,boolean) to authenticated;

create or replace function public.student_send_social_room_message(p_room uuid,p_body text,p_type text default 'text',p_media_url text default null,p_file_name text default null,p_reply_to uuid default null)
returns uuid language plpgsql security definer set search_path=public as $$
declare uid uuid:=auth.uid(); rid uuid; mrole text; allow_text boolean; allow_media boolean; allow_files boolean; typ text:=lower(coalesce(nullif(p_type,''),'text'));
begin
  select m.member_role,r.members_can_text,r.members_can_media,r.members_can_files into mrole,allow_text,allow_media,allow_files
  from public.student_social_rooms r join public.student_social_room_members m on m.room_id=r.id and m.user_id=uid where r.id=p_room;
  if mrole is null then raise exception 'not_room_member' using errcode='42501'; end if;
  if typ not in ('text','image','video','audio','file') then raise exception 'invalid_message_type'; end if;
  if mrole not in ('owner','admin') and not (case when typ='text' then allow_text when typ in ('image','video','audio') then allow_media else allow_files end) then
    raise exception 'room_post_permission_denied' using errcode='42501';
  end if;
  if typ='text' and length(trim(coalesce(p_body,'')))=0 then raise exception 'empty_message'; end if;
  if typ<>'text' and nullif(trim(coalesce(p_media_url,'')),'') is null then raise exception 'missing_attachment'; end if;
  if p_reply_to is not null and not exists(select 1 from public.student_social_room_messages where id=p_reply_to and room_id=p_room) then
    raise exception 'invalid_reply';
  end if;
  insert into public.student_social_room_messages(room_id,sender_id,body,message_type,media_url,file_name,reply_to)
  values(p_room,uid,left(coalesce(p_body,''),8000),typ,p_media_url,p_file_name,p_reply_to) returning id into rid;
  return rid;
end $$;

create or replace function public.student_admin_users_page_beta(p_limit integer default 100,p_offset integer default 0,p_query text default '')
returns table(id uuid,full_name text,username text,email text,role text,created_at timestamptz,is_verified boolean,verification_color text,banned boolean)
language plpgsql security definer set search_path=public as $$
declare q text:=trim(both '@' from trim(coalesce(p_query,'')));
begin
  perform public.student_assert_admin();
  return query select p.id,p.full_name,p.username,p.email,p.role,p.created_at,coalesce(p.is_verified,false),p.verification_color,coalesce(u.banned_until>now(),false)
  from public.profiles p left join auth.users u on u.id=p.id
  where q='' or strpos(lower(coalesce(p.full_name,'')),lower(q))>0 or strpos(lower(coalesce(p.username,'')),lower(q))>0 or strpos(lower(coalesce(p.email,'')),lower(q))>0
  order by p.created_at desc nulls last,p.id
  limit greatest(1,least(coalesce(p_limit,100),100)) offset greatest(0,coalesce(p_offset,0));
end $$;
revoke all on function public.student_admin_users_page_beta(integer,integer,text) from public,anon;
grant execute on function public.student_admin_users_page_beta(integer,integer,text) to authenticated;

do $$ begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime')
    and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='student_social_room_messages') then
    alter publication supabase_realtime add table public.student_social_room_messages;
  end if;
end $$;
commit;

-- Beta only. No changes to existing stable or paid endpoints/wallets.
begin;
create schema if not exists student_room_create_private;
revoke all on schema student_room_create_private from public,anon,authenticated;
create table if not exists student_room_create_private.requests(
 owner_id uuid not null references auth.users(id) on delete cascade,
 request_id uuid not null, room_id uuid not null, payload jsonb not null,
 created_at timestamptz not null default now(), primary key(owner_id,request_id)
);
alter table student_room_create_private.requests enable row level security;
create index if not exists room_create_rate_idx on student_room_create_private.requests(owner_id,created_at desc);
create or replace function public.student_create_free_social_room_beta_v4(p_request uuid,p_kind text,p_name text,p_description text,p_public boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); rid uuid; prior record; out_row jsonb;
 kind_value text:=lower(trim(coalesce(p_kind,''))); name_value text:=trim(coalesce(p_name,''));
 descr text:=left(trim(coalesce(p_description,'')),1000); payload jsonb;
begin
 if uid is null or not public.student_beta_chat_account_allowed() or not exists(select 1 from public.profiles where id=uid) then
  raise exception 'account_blocked' using errcode='42501';
 end if;
 if not exists(select 1 from public.student_beta_feature_controls_v1 where scope='beta' and feature_key='chats'
  and (availability='ACTIVE' or (availability='SCHEDULED' and launch_at<=now()))) then raise exception 'chat_feature_disabled';end if;
 if p_request is null or kind_value not in ('group','channel') or char_length(name_value) not between 2 and 100 or p_public is null then raise exception 'room_name_required';end if;
 payload:=jsonb_build_object('kind',kind_value,'name',name_value,'description',descr,'is_public',p_public);
 -- Serialize per user so retries and rate checks are atomic.
 perform pg_advisory_xact_lock(hashtextextended('student-room-create:'||uid::text,0));
 select q.room_id,q.payload into prior from student_room_create_private.requests q where q.owner_id=uid and q.request_id=p_request;
 if found then
  if prior.payload is distinct from payload then raise exception 'room_request_conflict';end if;
  rid:=prior.room_id;
 else
  if (select count(*) from student_room_create_private.requests q where q.owner_id=uid and q.created_at>now()-interval '1 hour')>=10 then
   raise exception 'room_creation_rate_limited';
  end if;
  insert into public.student_social_rooms(owner_id,kind,name,description,is_public,members_can_text,members_can_media,members_can_files)
   values(uid,kind_value,name_value,descr,p_public,kind_value='group',kind_value='group',kind_value='group') returning id into rid;
  insert into public.student_social_room_members(room_id,user_id,member_role) values(rid,uid,'owner');
  insert into student_room_create_private.requests(owner_id,request_id,room_id,payload) values(uid,p_request,rid,payload);
 end if;
 select to_jsonb(r)||jsonb_build_object('member_role',m.member_role) into out_row
 from public.student_social_rooms r join public.student_social_room_members m on m.room_id=r.id
 where r.id=rid and r.owner_id=uid and m.user_id=uid and m.member_role='owner';
 if out_row is null then raise exception 'room_request_conflict';end if;
 return out_row;
end $$;
revoke all on function public.student_create_free_social_room_beta_v4(uuid,text,text,text,boolean) from public,anon;
grant execute on function public.student_create_free_social_room_beta_v4(uuid,text,text,text,boolean) to authenticated;
commit;

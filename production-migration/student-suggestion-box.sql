-- The suggestion box is private to the sender and authorized owners.
-- Rollout flag initially hidden until the matching Android/web UI is signed.
begin;
create schema if not exists student_suggestion_private;
revoke all on schema student_suggestion_private from public,anon,authenticated;
grant usage on schema student_suggestion_private to authenticated;
create table if not exists student_suggestion_private.suggestions(
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 request_id uuid not null,
 category text not null check(category in ('issue','feature','section','other')),
 body text not null check(char_length(body) between 5 and 1000),
 created_at timestamptz not null default clock_timestamp(),
 reply text check(reply is null or char_length(reply) between 2 and 500),
 replied_at timestamptz,
 replied_by uuid references auth.users(id) on delete set null,
 unique(user_id,request_id),
 check((reply is null)=(replied_at is null))
);
alter table student_suggestion_private.suggestions enable row level security;
revoke all on student_suggestion_private.suggestions from public,anon,authenticated;
create index if not exists suggestion_sender_time_idx on student_suggestion_private.suggestions(user_id,created_at desc,id desc);
create index if not exists suggestion_inbox_time_idx on student_suggestion_private.suggestions((reply is null),created_at desc,id desc);
insert into public.student_preview_flags_v1(feature_key,name,description,state,message)
values('suggestions','صندوق الاقتراحات','صندوق خاص للمقترحات، إصلاح المشاكل والميزات والأقسام.','hidden','صندوق الاقتراحات غير متاح حالياً.')
on conflict(feature_key) do nothing;

create or replace function student_suggestion_private.require_user() returns uuid
language plpgsql stable security definer set search_path='' as $$
declare u uuid:=auth.uid();
begin
 if u is null or not exists(select 1 from auth.users a join public.profiles p on p.id=a.id where a.id=u and (a.banned_until is null or a.banned_until<=now())) then
  raise exception 'suggestion_auth_required' using errcode='42501';
 end if;
 return u;
end $$;
create or replace function student_suggestion_private.enabled() returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.student_preview_flags_v1 f where f.feature_key='suggestions' and (f.state='active' or (f.state='scheduled' and f.launch_at<=now())))
$$;
create or replace function student_suggestion_private.submit(p_request uuid,p_category text,p_body text) returns uuid
language plpgsql security definer set search_path='' as $$
declare u uuid:=student_suggestion_private.require_user(); clean text:=btrim(coalesce(p_body,'')); old_row student_suggestion_private.suggestions%rowtype; v uuid; a record;
begin
 if p_request is null or p_category is null or p_category not in ('issue','feature','section','other') or char_length(clean) not between 5 and 1000 then
  raise exception 'suggestion_invalid';
 end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('student-suggestion:'||u::text,0));
 -- A retried request returns its first receipt; no duplicate notice or quota use.
 select * into old_row from student_suggestion_private.suggestions s where s.user_id=u and s.request_id=p_request;
 if found then
  if old_row.category<>p_category or old_row.body<>clean then raise exception 'suggestion_retry_conflict'; end if;
  return old_row.id;
 end if;
 if not student_suggestion_private.enabled() then raise exception 'suggestion_disabled'; end if;
 if (select count(*) from student_suggestion_private.suggestions s where s.user_id=u and s.created_at>now()-interval '24 hours')>=5 then
  raise exception 'suggestion_rate_limit';
 end if;
 insert into student_suggestion_private.suggestions(user_id,request_id,category,body) values(u,p_request,p_category,clean) returning id into v;
 -- No suggestion content is sent in push; owner opens the private inbox.
 for a in select distinct adm.user_id from public.admin_users adm where student_request_notice_private.owner(adm.user_id) loop
  perform student_request_notice_private.emit('student_suggestion_private.suggestions',v,'v1','pending',a.user_id,u,'اقتراح جديد','وصل اقتراح جديد في صندوق الاقتراحات. افتح الصندوق للاطلاع عليه.','admin/suggestions');
 end loop;
 return v;
end $$;
create or replace function student_suggestion_private.mine(p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare u uuid:=student_suggestion_private.require_user(); out_rows jsonb;
begin
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc,x.id desc),'[]'::jsonb) into out_rows
 from(select id,category,body,created_at,reply,replied_at from student_suggestion_private.suggestions where user_id=u
 order by created_at desc,id desc limit 20 offset greatest(0,least(coalesce(p_offset,0),10000)))x;
 return out_rows;
end $$;
create or replace function student_suggestion_private.inbox(p_status text default 'pending',p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare u uuid:=student_suggestion_private.require_user(); out_rows jsonb; pending_count bigint;
begin
 if not student_request_notice_private.owner(u) then raise exception 'admin_required' using errcode='42501'; end if;
 if p_status is null or p_status not in ('pending','replied') then raise exception 'suggestion_invalid';end if;
 select count(*) into pending_count from student_suggestion_private.suggestions where reply is null;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc,x.id desc),'[]'::jsonb) into out_rows
 from(select s.id,s.user_id,s.category,s.body,s.created_at,s.reply,s.replied_at,p.username,p.full_name
 from student_suggestion_private.suggestions s left join public.profiles p on p.id=s.user_id
 where (p_status='pending' and s.reply is null) or (p_status='replied' and s.reply is not null)
 order by s.created_at desc,s.id desc limit 20 offset greatest(0,least(coalesce(p_offset,0),10000)))x;
 return jsonb_build_object('rows',out_rows,'pending_count',pending_count);
end $$;
create or replace function student_suggestion_private.reply(p_id uuid,p_reply text) returns boolean
language plpgsql security definer set search_path='' as $$
declare u uuid:=student_suggestion_private.require_user(); clean text:=btrim(coalesce(p_reply,'')); item student_suggestion_private.suggestions%rowtype;
begin
 if not student_request_notice_private.owner(u) then raise exception 'admin_required' using errcode='42501'; end if;
 if p_id is null or char_length(clean) not between 2 and 500 then raise exception 'suggestion_invalid';end if;
 select * into item from student_suggestion_private.suggestions where id=p_id for update;
 if not found then raise exception 'suggestion_missing'; end if;
 if item.reply is not null then
  if item.reply=clean and item.replied_by=u then return true; end if;
  raise exception 'suggestion_already_replied';
 end if;
 update student_suggestion_private.suggestions set reply=clean,replied_at=clock_timestamp(),replied_by=u where id=p_id;
 -- Keep the private response in the inbox, not in an external push preview.
 perform student_request_notice_private.emit('student_suggestion_private.suggestions',p_id,'v1','replied',item.user_id,u,'رد الإدارة على اقتراحك','تم الرد على اقتراحك. افتح صندوق الاقتراحات للاطلاع على الرد.','suggestions');
 perform student_preview_admin_private.audit('suggestion_reply','suggestion',p_id::text);
 return true;
end $$;

-- Only invoker wrappers are exposed in public; privileged functions live in the private schema.
create or replace function public.student_suggestion_submit_v1(p_request uuid,p_category text,p_body text) returns uuid
language sql set search_path='' as $$select student_suggestion_private.submit(p_request,p_category,p_body)$$;
create or replace function public.student_suggestion_mine_v1(p_offset integer default 0) returns jsonb
language sql stable set search_path='' as $$select student_suggestion_private.mine(p_offset)$$;
create or replace function public.student_suggestion_admin_inbox_v1(p_status text default 'pending',p_offset integer default 0) returns jsonb
language sql stable set search_path='' as $$select student_suggestion_private.inbox(p_status,p_offset)$$;
create or replace function public.student_suggestion_admin_reply_v1(p_id uuid,p_reply text) returns boolean
language sql set search_path='' as $$select student_suggestion_private.reply(p_id,p_reply)$$;
revoke all on all functions in schema student_suggestion_private from public,anon,authenticated;
grant execute on function student_suggestion_private.submit(uuid,text,text),student_suggestion_private.mine(integer),student_suggestion_private.inbox(text,integer),student_suggestion_private.reply(uuid,text) to authenticated;
revoke all on function public.student_suggestion_submit_v1(uuid,text,text),public.student_suggestion_mine_v1(integer),public.student_suggestion_admin_inbox_v1(text,integer),public.student_suggestion_admin_reply_v1(uuid,text) from public,anon,authenticated;
grant execute on function public.student_suggestion_submit_v1(uuid,text,text),public.student_suggestion_mine_v1(integer),public.student_suggestion_admin_inbox_v1(text,integer),public.student_suggestion_admin_reply_v1(uuid,text) to authenticated;
commit;

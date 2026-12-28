-- Additive, private reel comment store. No legacy posts/comments changed.
begin;
insert into public.student_preview_flags_v1(feature_key,name,state,description,message)
values ('educational_reels_comments','تعليقات الريلز','hidden','التعليقات والردود والإعجاب بالتعليقات في الريلز التعليمية','قريباً')
on conflict(feature_key) do nothing;

create table if not exists student_reels_v2_private.comments (
 id uuid primary key default gen_random_uuid(),
 reel_id uuid not null references student_reels_v2_private.reels(id),
 user_id uuid not null references public.profiles(id),
 request_id uuid not null,
 parent_id uuid,
 root_id uuid,
 content text not null check(char_length(content) between 1 and 1500),
 created_at timestamptz not null default now(),
 deleted_at timestamptz,
 unique(id,reel_id),
 unique(user_id,request_id),
 foreign key(parent_id,reel_id) references student_reels_v2_private.comments(id,reel_id),
 foreign key(root_id,reel_id) references student_reels_v2_private.comments(id,reel_id),
 check ((parent_id is null and root_id is null) or (parent_id is not null and root_id is not null)),
 check(id is distinct from parent_id and id is distinct from root_id)
);
create index if not exists student_reel_comment_roots_idx on student_reels_v2_private.comments(reel_id,created_at desc,id desc) where deleted_at is null and root_id is null;
create index if not exists student_reel_comment_replies_idx on student_reels_v2_private.comments(reel_id,root_id,created_at desc,id desc) where deleted_at is null and root_id is not null;
create index if not exists student_reel_comment_sender_idx on student_reels_v2_private.comments(user_id,created_at desc);
create index if not exists student_reel_comment_parent_idx on student_reels_v2_private.comments(parent_id,reel_id) where parent_id is not null;

create table if not exists student_reels_v2_private.comment_likes(
 comment_id uuid not null references student_reels_v2_private.comments(id),
 user_id uuid not null references public.profiles(id),created_at timestamptz not null default now(),
 primary key(comment_id,user_id));
create index if not exists student_reel_comment_liker_idx on student_reels_v2_private.comment_likes(user_id,created_at desc);
create table if not exists student_reels_v2_private.comment_reports(
 id uuid primary key default gen_random_uuid(), comment_id uuid not null references student_reels_v2_private.comments(id),
 reporter_id uuid not null references public.profiles(id),reason text not null check(char_length(reason) between 2 and 500),
 status text not null default 'open' check(status in ('open','closed','removed')),created_at timestamptz not null default now(),
 unique(comment_id,reporter_id));
create index if not exists student_reel_comment_reports_open_idx on student_reels_v2_private.comment_reports(created_at desc) where status='open';
create index if not exists student_reel_comment_reporter_idx on student_reels_v2_private.comment_reports(reporter_id,created_at desc);
alter table student_reels_v2_private.comments enable row level security;
alter table student_reels_v2_private.comment_likes enable row level security;
alter table student_reels_v2_private.comment_reports enable row level security;
revoke all on student_reels_v2_private.comments,student_reels_v2_private.comment_likes,student_reels_v2_private.comment_reports from public,anon,authenticated;

create or replace function student_reels_v2_private.comments_enabled() returns boolean language sql stable security definer set search_path='' as $$
select student_reels_v2_private.enabled() and exists(select 1 from public.student_preview_flags_v1 where feature_key='educational_reels_comments' and (state='active' or (state='scheduled' and launch_at<=now())))
$$;
create or replace function student_reels_v2_private.comment_reel_visible(u uuid,rid uuid) returns boolean language sql stable security definer set search_path='' as $$
select student_reels_v2_private.comments_enabled() and exists(select 1 from student_reels_v2_private.reels where id=rid and state='ready' and student_reels_v2_private.visible(u,user_id))
$$;
-- Private-profile authors can publicly comment on a public reel, but suspended
-- and blocked users are filtered; a blocked commenter's identity is never returned.
create or replace function student_reels_v2_private.comment_author_visible(u uuid,a uuid) returns boolean language sql stable security definer set search_path='' as $$
select u is not null and student_reels_v2_private.eligible(a) and not exists(select 1 from public.blocks b where (b.blocker_id=u and b.blocked_id=a) or (b.blocker_id=a and b.blocked_id=u))
$$;
create or replace function student_reels_v2_private.comment_row_visible(u uuid,c student_reels_v2_private.comments) returns boolean language sql stable security definer set search_path='' as $$
select c.deleted_at is null and student_reels_v2_private.comment_author_visible(u,c.user_id) and
(c.root_id is null or exists(select 1 from student_reels_v2_private.comments r where r.id=c.root_id and r.reel_id=c.reel_id and r.root_id is null and r.deleted_at is null and student_reels_v2_private.comment_author_visible(u,r.user_id)))
$$;
create or replace function student_reels_v2_private.comment_json(u uuid,c student_reels_v2_private.comments) returns jsonb language sql stable security definer set search_path='' as $$
select jsonb_build_object('id',c.id,'reel_id',c.reel_id,'parent_id',c.parent_id,'root_id',c.root_id,'user_id',c.user_id,
'content',c.content,'created_at',c.created_at,'display_name',coalesce(nullif(p.display_name,''),nullif(p.full_name,''),p.username,'Student'),'avatar_url',p.avatar_url,
'parent_name',(select coalesce(nullif(pp.display_name,''),nullif(pp.full_name,''),pp.username,'Student') from student_reels_v2_private.comments pc join public.profiles pp on pp.id=pc.user_id where pc.id=c.parent_id and pc.reel_id=c.reel_id and student_reels_v2_private.comment_row_visible(u,pc)),
'likes_count',(select count(*) from student_reels_v2_private.comment_likes l where l.comment_id=c.id and student_reels_v2_private.comment_author_visible(u,l.user_id)),
'liked',exists(select 1 from student_reels_v2_private.comment_likes l where l.comment_id=c.id and l.user_id=u),
'replies_count',case when c.root_id is null then (select count(*) from student_reels_v2_private.comments r where r.reel_id=c.reel_id and r.root_id=c.id and student_reels_v2_private.comment_row_visible(u,r)) else 0 end)
from public.profiles p where p.id=c.user_id
$$;
create or replace function public.student_reel_v2_comment_page(p_reel uuid,p_root uuid default null,p_before uuid default null,p_limit int default 20) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare u uuid:=auth.uid();anchor student_reels_v2_private.comments%rowtype;rows jsonb;total bigint;lim int:=greatest(1,least(coalesce(p_limit,20),40));
begin
 if not student_reels_v2_private.comment_reel_visible(u,p_reel) then raise exception 'reel_comment_unavailable' using errcode='42501';end if;
 if p_root is not null and not exists(select 1 from student_reels_v2_private.comments c where c.id=p_root and c.reel_id=p_reel and c.root_id is null and student_reels_v2_private.comment_row_visible(u,c)) then raise exception 'reel_comment_unavailable' using errcode='42501';end if;
 if p_before is not null then
  select * into anchor from student_reels_v2_private.comments c where c.id=p_before and c.reel_id=p_reel and c.root_id is not distinct from p_root and student_reels_v2_private.comment_row_visible(u,c);
  if not found then raise exception 'reel_comment_cursor';end if;
 end if;
 select coalesce(jsonb_agg(student_reels_v2_private.comment_json(u,q) order by q.created_at desc,q.id desc),'[]'::jsonb) into rows
 from (select c.* from student_reels_v2_private.comments c where c.reel_id=p_reel and c.root_id is not distinct from p_root and student_reels_v2_private.comment_row_visible(u,c)
 and (p_before is null or (c.created_at,c.id)<(anchor.created_at,anchor.id)) order by c.created_at desc,c.id desc limit lim) q;
 -- Count all visible comments/replies for the reel, only on the requested overlay/page.
 select count(*) into total from student_reels_v2_private.comments c where c.reel_id=p_reel and student_reels_v2_private.comment_row_visible(u,c);
 return jsonb_build_object('rows',rows,'total',total,'has_more',jsonb_array_length(rows)=lim);
end $$;

create or replace function public.student_reel_v2_comment_create(p_reel uuid,p_content text,p_request_id uuid,p_parent uuid default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();c student_reels_v2_private.comments%rowtype;p student_reels_v2_private.comments%rowtype;root uuid;body text:=btrim(coalesce(p_content,''));
begin
 if not student_reels_v2_private.comment_reel_visible(u,p_reel) then raise exception 'reel_comment_unavailable' using errcode='42501';end if;
 if char_length(body) not between 1 and 1500 or p_request_id is null then raise exception 'reel_comment_invalid';end if;
 perform pg_advisory_xact_lock(hashtextextended('reel-comment-'||u::text,0));
 -- Lock the ready reel to prevent publishing a comment concurrently with deletion.
 perform 1 from student_reels_v2_private.reels where id=p_reel and state='ready' for share;
 if not found then raise exception 'reel_comment_unavailable';end if;
 select * into c from student_reels_v2_private.comments where user_id=u and request_id=p_request_id;
 if found then
  if c.reel_id<>p_reel or c.content<>body or c.parent_id is distinct from p_parent or not student_reels_v2_private.comment_row_visible(u,c) then raise exception 'reel_comment_request_conflict';end if;
  return student_reels_v2_private.comment_json(u,c);
 end if;
 if (select count(*) from student_reels_v2_private.comments where user_id=u and created_at>now()-interval '24 hours')>=100 then raise exception 'reel_comment_limit';end if;
 if p_parent is not null then
  select * into p from student_reels_v2_private.comments x where x.id=p_parent and x.reel_id=p_reel and student_reels_v2_private.comment_row_visible(u,x) for share;
  if not found then raise exception 'reel_comment_parent_invalid';end if;
  root:=coalesce(p.root_id,p.id);
  perform 1 from student_reels_v2_private.comments x where x.id=root and x.reel_id=p_reel and x.root_id is null and student_reels_v2_private.comment_row_visible(u,x) for share;
  if not found then raise exception 'reel_comment_parent_invalid';end if;
 end if;
 insert into student_reels_v2_private.comments(reel_id,user_id,request_id,parent_id,root_id,content) values(p_reel,u,p_request_id,p_parent,root,body) returning * into c;
 return student_reels_v2_private.comment_json(u,c);
end $$;
create or replace function public.student_reel_v2_comment_like(p_reel uuid,p_comment uuid,p_liked boolean) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();c student_reels_v2_private.comments%rowtype;
begin
 if p_liked is null or not student_reels_v2_private.comment_reel_visible(u,p_reel) then raise exception 'reel_comment_unavailable';end if;
 select * into c from student_reels_v2_private.comments x where x.id=p_comment and x.reel_id=p_reel and student_reels_v2_private.comment_row_visible(u,x) for update;
 if not found then raise exception 'reel_comment_unavailable';end if;
 if p_liked then insert into student_reels_v2_private.comment_likes(comment_id,user_id) values(c.id,u) on conflict do nothing;
 else delete from student_reels_v2_private.comment_likes where comment_id=c.id and user_id=u;end if;
 return student_reels_v2_private.comment_json(u,c);
end $$;
create or replace function public.student_reel_v2_comment_delete(p_reel uuid,p_comment uuid) returns boolean language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();
begin
 if not student_reels_v2_private.comment_reel_visible(u,p_reel) then raise exception 'reel_comment_unavailable';end if;
 update student_reels_v2_private.comments set deleted_at=now() where id=p_comment and reel_id=p_reel and user_id=u and deleted_at is null;
 if not found then raise exception 'reel_comment_forbidden' using errcode='42501';end if;
 return true;
end $$;
create or replace function public.student_reel_v2_comment_report(p_reel uuid,p_comment uuid,p_reason text) returns boolean language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();body text:=btrim(coalesce(p_reason,''));
begin
 if char_length(body) not between 2 and 500 or not student_reels_v2_private.comment_reel_visible(u,p_reel) or not exists(select 1 from student_reels_v2_private.comments c where c.id=p_comment and c.reel_id=p_reel and c.user_id<>u and student_reels_v2_private.comment_row_visible(u,c)) then raise exception 'reel_comment_invalid';end if;
 perform pg_advisory_xact_lock(hashtextextended('reel-comment-report-'||u::text,0));
 if (select count(*) from student_reels_v2_private.comment_reports where reporter_id=u and created_at>now()-interval '24 hours')>=10 then raise exception 'reel_comment_limit';end if;
 insert into student_reels_v2_private.comment_reports(comment_id,reporter_id,reason) values(p_comment,u,body) on conflict do nothing;
 return true;
end $$;

create or replace function public.student_reel_v2_comment_admin_list() returns jsonb language plpgsql security definer set search_path='' as $$
begin perform student_preview_admin_private.require('content');
 return coalesce((select jsonb_agg(to_jsonb(q) order by q.created_at desc) from (select c.id,c.reel_id,c.parent_id,c.content,c.created_at,r.title,p.username from student_reels_v2_private.comments c join student_reels_v2_private.reels r on r.id=c.reel_id join public.profiles p on p.id=c.user_id where c.deleted_at is null order by c.created_at desc limit 100) q),'[]'::jsonb);
end $$;
create or replace function public.student_reel_v2_comment_admin_remove(p_id uuid) returns boolean language plpgsql security definer set search_path='' as $$
begin perform student_preview_admin_private.require('content');
 update student_reels_v2_private.comments set deleted_at=now() where id=p_id and deleted_at is null;
 if not found then raise exception 'reel_comment_unavailable';end if;
 update student_reels_v2_private.comment_reports set status='removed' where comment_id=p_id and status='open';
 perform student_preview_admin_private.audit('moderate_remove','educational_reel_comment',p_id::text);
 return true;
end $$;
create or replace function public.student_reel_v2_comment_admin_reports() returns jsonb language plpgsql security definer set search_path='' as $$
begin perform student_preview_admin_private.require('reports');
 return coalesce((select jsonb_agg(to_jsonb(q) order by q.created_at desc) from (select a.id,a.comment_id,c.reel_id,c.content,r.title,a.reason,a.created_at from student_reels_v2_private.comment_reports a join student_reels_v2_private.comments c on c.id=a.comment_id join student_reels_v2_private.reels r on r.id=c.reel_id where a.status='open' order by a.created_at desc limit 100)q),'[]'::jsonb);
end $$;
create or replace function public.student_reel_v2_comment_admin_resolve(p_report uuid,p_action text) returns boolean language plpgsql security definer set search_path='' as $$
declare a student_reels_v2_private.comment_reports%rowtype;
begin perform student_preview_admin_private.require('reports');
 if p_action is null or p_action not in ('close','remove') then raise exception 'invalid_action';end if;
 select * into a from student_reels_v2_private.comment_reports where id=p_report and status='open' for update;
 if not found then raise exception 'report_not_found';end if;
 if p_action='remove' then
  update student_reels_v2_private.comments set deleted_at=coalesce(deleted_at,now()) where id=a.comment_id;
  update student_reels_v2_private.comment_reports set status='removed' where comment_id=a.comment_id and status='open';
 else update student_reels_v2_private.comment_reports set status='closed' where id=a.id;end if;
 perform student_preview_admin_private.audit('moderate_'||p_action,'educational_reel_comment',a.comment_id::text,jsonb_build_object('report_id',a.id));
 return true;
end $$;

revoke all on function student_reels_v2_private.comments_enabled(),student_reels_v2_private.comment_reel_visible(uuid,uuid),student_reels_v2_private.comment_author_visible(uuid,uuid),student_reels_v2_private.comment_row_visible(uuid,student_reels_v2_private.comments),student_reels_v2_private.comment_json(uuid,student_reels_v2_private.comments) from public,anon,authenticated;
revoke all on function public.student_reel_v2_comment_page(uuid,uuid,uuid,int),public.student_reel_v2_comment_create(uuid,text,uuid,uuid),public.student_reel_v2_comment_like(uuid,uuid,boolean),public.student_reel_v2_comment_delete(uuid,uuid),public.student_reel_v2_comment_report(uuid,uuid,text),public.student_reel_v2_comment_admin_list(),public.student_reel_v2_comment_admin_remove(uuid),public.student_reel_v2_comment_admin_reports(),public.student_reel_v2_comment_admin_resolve(uuid,text) from public,anon,authenticated;
grant execute on function public.student_reel_v2_comment_page(uuid,uuid,uuid,int),public.student_reel_v2_comment_create(uuid,text,uuid,uuid),public.student_reel_v2_comment_like(uuid,uuid,boolean),public.student_reel_v2_comment_delete(uuid,uuid),public.student_reel_v2_comment_report(uuid,uuid,text),public.student_reel_v2_comment_admin_list(),public.student_reel_v2_comment_admin_remove(uuid),public.student_reel_v2_comment_admin_reports(),public.student_reel_v2_comment_admin_resolve(uuid,text) to authenticated;
commit;

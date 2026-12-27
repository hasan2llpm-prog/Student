-- Independent from legacy public.reels, uploads private and immutable after verification.
create schema if not exists student_reels_v2_private;
revoke all on schema student_reels_v2_private from public,anon,authenticated;
create table if not exists student_reels_v2_private.reels (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references public.profiles(id),
 request_id uuid not null,
 title text not null check(char_length(title) between 1 and 100),
 description text not null check(char_length(description)<=500),
 mime text not null check(mime in ('video/mp4','video/webm')),
 video_bytes bigint not null check(video_bytes between 1 and 20971520),
 thumbnail_bytes bigint not null check(thumbnail_bytes between 1 and 524288),
 video_key text not null unique,thumbnail_key text not null unique,
 final_video_key text not null unique,final_thumbnail_key text not null unique,
 state text not null default 'pending' check(state in ('pending','verifying','ready','deleted')),
 created_at timestamptz not null default now(), expires_at timestamptz not null default now()+interval '10 minutes',
 published_at timestamptz,duration_seconds numeric,width integer,height integer,
 staging_cleaned boolean not null default false,all_cleaned boolean not null default false,
 likes_count integer not null default 0 check(likes_count>=0),
 unique(user_id,request_id)
);
create index if not exists student_reel_v2_feed_idx on student_reels_v2_private.reels(published_at desc,id desc) where state='ready';
create index if not exists student_reel_v2_owner_idx on student_reels_v2_private.reels(user_id,created_at desc);
create index if not exists student_reel_v2_cleanup_idx on student_reels_v2_private.reels(expires_at) where not all_cleaned;
create table if not exists student_reels_v2_private.likes(
 reel_id uuid not null references student_reels_v2_private.reels(id),
 user_id uuid not null references public.profiles(id),
 created_at timestamptz not null default now(),primary key(reel_id,user_id));
create table if not exists student_reels_v2_private.reports(
 id uuid primary key default gen_random_uuid(), reel_id uuid not null references student_reels_v2_private.reels(id),
 reporter_id uuid not null references public.profiles(id),reason text not null check(char_length(reason) between 2 and 500),
 status text not null default 'open' check(status in ('open','closed','removed')),created_at timestamptz not null default now(),
 unique(reel_id,reporter_id));
alter table student_reels_v2_private.reels enable row level security;
alter table student_reels_v2_private.likes enable row level security;
alter table student_reels_v2_private.reports enable row level security;
revoke all on all tables in schema student_reels_v2_private from public,anon,authenticated;
insert into public.student_preview_flags_v1(feature_key,name,state,description,message) values ('educational_reels','الريلز التعليمية','hidden','ريلز تعليمية مستقلة بتخزين آمن','قريباً') on conflict(feature_key) do nothing;
create or replace function student_reels_v2_private.enabled() returns boolean language sql stable security definer set search_path='' as $$
select exists(select 1 from public.student_preview_flags_v1 where feature_key='educational_reels' and (state='active' or (state='scheduled' and launch_at<=now())))
$$;
create or replace function student_reels_v2_private.eligible(u uuid) returns boolean language sql stable security definer set search_path='' as $$
select u is not null and exists(select 1 from auth.users a join public.profiles p on p.id=a.id where a.id=u and (a.banned_until is null or a.banned_until<=now()) and p.account_status in ('public','private'))
$$;
create or replace function student_reels_v2_private.visible(u uuid,owner uuid) returns boolean language sql stable security definer set search_path='' as $$
select student_reels_v2_private.enabled() and student_reels_v2_private.eligible(u)
and student_reels_v2_private.eligible(owner)
and (u=owner or exists(select 1 from public.profiles p where p.id=owner and p.account_status='public'))
and not exists(select 1 from public.blocks b where (b.blocker_id=u and b.blocked_id=owner) or (b.blocker_id=owner and b.blocked_id=u))
$$;
create or replace function student_reels_v2_private.upload_json(r student_reels_v2_private.reels) returns jsonb language sql immutable set search_path='' as $$
select jsonb_build_object('id',r.id,'state',r.state,'video_key',r.video_key,'thumbnail_key',r.thumbnail_key,'final_video_key',r.final_video_key,'final_thumbnail_key',r.final_thumbnail_key,'expires_at',r.expires_at,'video_bytes',r.video_bytes,'thumbnail_bytes',r.thumbnail_bytes,'mime',r.mime)
$$;
create or replace function public.student_reel_v2_reserve(p_user_id uuid,p_request_id uuid,p_title text,p_description text,p_mime text,p_video_bytes bigint,p_thumbnail_bytes bigint) returns jsonb language plpgsql security definer set search_path='' as $$
declare r student_reels_v2_private.reels%rowtype;i uuid:=gen_random_uuid();prefix text;ext text;used bigint;
begin
 if not student_reels_v2_private.enabled() or not student_reels_v2_private.eligible(p_user_id) or p_request_id is null then raise exception 'reel_unavailable';end if;
 if coalesce(char_length(btrim(p_title)),0) not between 1 and 100 or char_length(coalesce(p_description,''))>500 or p_mime is null or p_mime not in ('video/mp4','video/webm') or coalesce(p_video_bytes,0) not between 1 and 20971520 or coalesce(p_thumbnail_bytes,0) not between 1 and 524288 then raise exception 'reel_invalid';end if;
 if not exists(select 1 from public.profiles where id=p_user_id and account_status='public') then raise exception 'reel_public_profile_required';end if;
 perform pg_advisory_xact_lock(117298723);
 select * into r from student_reels_v2_private.reels where user_id=p_user_id and request_id=p_request_id;
 if found then
 if r.title<>btrim(p_title) or r.description<>coalesce(p_description,'') or r.mime<>p_mime or r.video_bytes<>p_video_bytes or r.thumbnail_bytes<>p_thumbnail_bytes then raise exception 'reel_request_conflict';end if;
 if r.state='deleted' or (r.state in ('pending','verifying') and r.expires_at<=now()) then raise exception 'reel_expired';end if;
 return student_reels_v2_private.upload_json(r);end if;
 if (select count(*) from student_reels_v2_private.reels where user_id=p_user_id and created_at>now()-interval '24h')>=3 or (select count(*) from student_reels_v2_private.reels where created_at>now()-interval '24h')>=100 then raise exception 'reel_daily_limit';end if;
 select coalesce(sum((video_bytes+thumbnail_bytes)*case when staging_cleaned then 1 else 2 end),0) into used from student_reels_v2_private.reels where not all_cleaned;
 if used+2*(p_video_bytes+p_thumbnail_bytes)>6000000000 then raise exception 'reel_storage_full';end if;
 prefix:='student-reels-v2/'||i::text||'/';ext:=case p_mime when 'video/mp4' then '.mp4' else '.webm' end;
 insert into student_reels_v2_private.reels(id,user_id,request_id,title,description,mime,video_bytes,thumbnail_bytes,video_key,thumbnail_key,final_video_key,final_thumbnail_key)
 values(i,p_user_id,p_request_id,btrim(p_title),coalesce(p_description,''),p_mime,p_video_bytes,p_thumbnail_bytes,prefix||'staging-video'||ext,prefix||'staging-thumb.jpg',prefix||'video'||ext,prefix||'thumb.jpg') returning * into r;
 return student_reels_v2_private.upload_json(r);
end $$;
create or replace function public.student_reel_v2_upload_info(p_user_id uuid,p_id uuid) returns jsonb language sql stable security definer set search_path='' as $$
select student_reels_v2_private.upload_json(r) from student_reels_v2_private.reels r where r.id=p_id and r.user_id=p_user_id and student_reels_v2_private.eligible(p_user_id) and student_reels_v2_private.enabled() and (r.state='ready' or (r.state in ('pending','verifying') and r.expires_at>now()))
$$;
create or replace function public.student_reel_v2_finalize(p_user_id uuid,p_id uuid,p_duration_seconds numeric,p_width int,p_height int,p_video_bytes bigint,p_thumbnail_bytes bigint) returns jsonb language plpgsql security definer set search_path='' as $$
declare r student_reels_v2_private.reels%rowtype;
begin
 if not student_reels_v2_private.enabled() or not student_reels_v2_private.eligible(p_user_id) then raise exception 'reel_unavailable';end if;
 select * into r from student_reels_v2_private.reels where id=p_id and user_id=p_user_id for update;
 if not found then raise exception 'reel_not_found';end if;
 if r.state='ready' then return jsonb_build_object('id',r.id,'state',r.state);end if;
 if r.state<>'verifying' or r.expires_at<=now() then raise exception 'reel_expired';end if;
 if p_duration_seconds is null or p_duration_seconds<=0 or p_duration_seconds>60 or coalesce(p_width,0)<1 or coalesce(p_height,0)<1 or least(p_width,p_height)>720 or greatest(p_width,p_height)>1280 or p_video_bytes is distinct from r.video_bytes or p_thumbnail_bytes is distinct from r.thumbnail_bytes then raise exception 'reel_invalid_media';end if;
 update student_reels_v2_private.reels set state='ready',published_at=now(),duration_seconds=p_duration_seconds,width=p_width,height=p_height where id=p_id;
 return jsonb_build_object('id',r.id,'state','ready');
end $$;
create or replace function public.student_reel_v2_read_info(p_user_id uuid,p_id uuid) returns jsonb language sql stable security definer set search_path='' as $$
select jsonb_build_object('id',id,'final_video_key',final_video_key,'final_thumbnail_key',final_thumbnail_key) from student_reels_v2_private.reels where id=p_id and state='ready' and student_reels_v2_private.visible(p_user_id,user_id)
$$;
create or replace function public.student_reel_v2_remove(p_user_id uuid,p_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if not student_reels_v2_private.eligible(p_user_id) then raise exception 'reel_forbidden';end if;
 update student_reels_v2_private.reels set state='deleted' where id=p_id and user_id=p_user_id;
 if not found then raise exception 'reel_not_found';end if;return jsonb_build_object('id',p_id,'deleted',true);
end $$;
create or replace function public.student_reel_v2_cleanup_candidates(p_limit int default 30) returns jsonb language sql stable security definer set search_path='' as $$
select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'video_key',r.video_key,'thumbnail_key',r.thumbnail_key,'final_video_key',case when r.state<>'ready' then r.final_video_key end,'final_thumbnail_key',case when r.state<>'ready' then r.final_thumbnail_key end,'cleanup_kind',case when r.state='ready' then 'staging' else 'all' end)),'[]'::jsonb)
from (select * from student_reels_v2_private.reels where not all_cleaned and expires_at<now()-interval '10 minutes' and (state<>'ready' or not staging_cleaned) order by expires_at limit greatest(1,least(coalesce(p_limit,30),100))) r
$$;
create or replace function public.student_reel_v2_cleanup_done(p_id uuid,p_kind text) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if p_kind not in ('all','staging') then return false;end if;
 update student_reels_v2_private.reels set staging_cleaned=true,all_cleaned=(p_kind='all'),state=case when p_kind='all' then 'deleted' else state end
 where id=p_id and expires_at<now()-interval '10 minutes' and not all_cleaned and (p_kind='staging' or state<>'ready');
 return found;
end $$;
create or replace function public.student_reel_v2_feed(p_before_id uuid default null,p_limit int default 10) returns jsonb language sql stable security definer set search_path='' as $$
select coalesce(jsonb_agg(to_jsonb(q) order by q.created_at desc,q.id desc),'[]'::jsonb) from (
 select r.id,r.title,r.description,r.user_id,coalesce(nullif(p.display_name,''),nullif(p.full_name,''),p.username,'Student') display_name,p.avatar_url,r.published_at created_at,r.likes_count,r.duration_seconds,r.width,r.height,exists(select 1 from student_reels_v2_private.likes l where l.reel_id=r.id and l.user_id=auth.uid()) liked
 from student_reels_v2_private.reels r join public.profiles p on p.id=r.user_id
 where r.state='ready' and student_reels_v2_private.visible(auth.uid(),r.user_id)
 and (p_before_id is null or (r.published_at,r.id)<(select x.published_at,x.id from student_reels_v2_private.reels x where x.id=p_before_id and x.state='ready'))
 order by r.published_at desc,r.id desc limit greatest(1,least(coalesce(p_limit,10),20))
) q
$$;
create or replace function public.student_reel_v2_like(p_id uuid,p_liked boolean) returns jsonb language plpgsql security definer set search_path='' as $$
declare r student_reels_v2_private.reels%rowtype;n int;u uuid:=auth.uid();
begin
 select * into r from student_reels_v2_private.reels where id=p_id and state='ready' and student_reels_v2_private.visible(u,user_id) for update;
 if not found or p_liked is null then raise exception 'reel_not_found';end if;
 if p_liked then insert into student_reels_v2_private.likes values(p_id,u,now()) on conflict do nothing; get diagnostics n=row_count; else delete from student_reels_v2_private.likes where reel_id=p_id and user_id=u;get diagnostics n=row_count;n:=-n;end if;
 update student_reels_v2_private.reels set likes_count=likes_count+n where id=p_id returning * into r;
 return jsonb_build_object('liked',p_liked,'likes_count',r.likes_count);
end $$;
create or replace function public.student_reel_v2_report(p_id uuid,p_reason text) returns boolean language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();
begin
 if coalesce(char_length(btrim(p_reason)),0) not between 2 and 500 or not exists(select 1 from student_reels_v2_private.reels where id=p_id and state='ready' and user_id<>u and student_reels_v2_private.visible(u,user_id)) then raise exception 'reel_report_invalid';end if;
 if (select count(*) from student_reels_v2_private.reports where reporter_id=u and created_at>now()-interval '24 hours')>=10 then raise exception 'reel_report_limit';end if;
 insert into student_reels_v2_private.reports(reel_id,reporter_id,reason) values(p_id,u,btrim(p_reason)) on conflict do nothing;return true;
end $$;
create or replace function public.student_reel_v2_admin_reports() returns jsonb language plpgsql security definer set search_path='' as $$
begin perform student_preview_admin_private.require('reports');
return coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (select a.id,a.reel_id,a.reason,a.created_at,a.status,r.title,r.description,r.user_id from student_reels_v2_private.reports a join student_reels_v2_private.reels r on r.id=a.reel_id where a.status='open' order by a.created_at desc limit 100) x),'[]'::jsonb);
end $$;
create or replace function public.student_reel_v2_admin_resolve(p_report_id uuid,p_action text) returns boolean language plpgsql security definer set search_path='' as $$
declare a student_reels_v2_private.reports%rowtype;
begin perform student_preview_admin_private.require('reports');
 if p_action not in ('close','remove') then raise exception 'invalid_action';end if;
 select * into a from student_reels_v2_private.reports where id=p_report_id and status='open' for update;
 if not found then raise exception 'report_not_found';end if;
 if p_action='remove' then update student_reels_v2_private.reels set state='deleted' where id=a.reel_id;end if;
 update student_reels_v2_private.reports set status=case when p_action='remove' then 'removed' else 'closed' end where id=a.id;
 perform student_preview_admin_private.audit('moderate_'||p_action,'educational_reel',a.reel_id::text,jsonb_build_object('report_id',a.id));return true;
end $$;
revoke all on all functions in schema student_reels_v2_private from public,anon,authenticated;
do $$ declare f record;begin
 for f in select p.oid::regprocedure sig,p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'student_reel_v2_%' loop
 execute format('revoke all on function %s from public,anon,authenticated',f.sig);
 if f.proname in ('student_reel_v2_feed','student_reel_v2_like','student_reel_v2_report','student_reel_v2_admin_reports','student_reel_v2_admin_resolve') then execute format('grant execute on function %s to authenticated',f.sig);
 else execute format('grant execute on function %s to service_role',f.sig);end if;
 end loop;
end $$;
create or replace function public.student_reel_v2_get(p_id uuid) returns jsonb language sql stable security definer set search_path='' as $$
select to_jsonb(q) from (
 select r.id,r.title,r.description,r.user_id,coalesce(nullif(p.display_name,''),nullif(p.full_name,''),p.username,'Student') display_name,p.avatar_url,r.published_at created_at,r.likes_count,r.duration_seconds,r.width,r.height,exists(select 1 from student_reels_v2_private.likes l where l.reel_id=r.id and l.user_id=auth.uid()) liked
 from student_reels_v2_private.reels r join public.profiles p on p.id=r.user_id
 where r.id=p_id and r.state='ready' and student_reels_v2_private.visible(auth.uid(),r.user_id)
 ) q
$$;
revoke all on function public.student_reel_v2_get(uuid) from public,anon,authenticated;
grant execute on function public.student_reel_v2_get(uuid) to authenticated;
-- A single verification attempt per reservation. No lease takeover may overwrite immutable publication.
create or replace function public.student_reel_v2_claim_finish(p_user_id uuid,p_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare r student_reels_v2_private.reels%rowtype;
begin
 if not student_reels_v2_private.enabled() or not student_reels_v2_private.eligible(p_user_id) then raise exception 'reel_unavailable';end if;
 select * into r from student_reels_v2_private.reels where id=p_id and user_id=p_user_id for update;
 if not found then raise exception 'reel_not_found';end if;
 if r.state='ready' then return student_reels_v2_private.upload_json(r);end if;
 if r.state='verifying' then raise exception 'reel_verifying';end if;
 if r.state<>'pending' or r.expires_at<=now() then raise exception 'reel_expired';end if;
 update student_reels_v2_private.reels set state='verifying' where id=p_id returning * into r;
 return student_reels_v2_private.upload_json(r);
end $$;
revoke all on function public.student_reel_v2_claim_finish(uuid,uuid) from public,anon,authenticated;
grant execute on function public.student_reel_v2_claim_finish(uuid,uuid) to service_role;

create table if not exists student_reels_v2_private.read_quota(
 day date not null,user_id uuid not null,count integer not null default 0,primary key(day,user_id)
);
alter table student_reels_v2_private.read_quota enable row level security;
revoke all on student_reels_v2_private.read_quota from public,anon,authenticated;
create or replace function public.student_reel_v2_read_info(p_user_id uuid,p_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare r student_reels_v2_private.reels%rowtype;d date:=(now() at time zone 'UTC')::date;n integer;
begin
 select * into r from student_reels_v2_private.reels where id=p_id and state='ready' and student_reels_v2_private.visible(p_user_id,user_id);
 if not found then return null;end if;
 perform pg_advisory_xact_lock(117298724);
 if (select coalesce(sum(count),0) from student_reels_v2_private.read_quota where day=d)>=30000 then raise exception 'reel_read_limit';end if;
 insert into student_reels_v2_private.read_quota(day,user_id,count) values(d,p_user_id,1) on conflict(day,user_id) do update set count=read_quota.count+1 where read_quota.count<300 returning count into n;
 if not found then raise exception 'reel_read_limit';end if;
 delete from student_reels_v2_private.read_quota where day<d-2;
 return jsonb_build_object('id',r.id,'final_video_key',r.final_video_key,'final_thumbnail_key',r.final_thumbnail_key);
end $$;
revoke all on function public.student_reel_v2_read_info(uuid,uuid) from public,anon,authenticated;
grant execute on function public.student_reel_v2_read_info(uuid,uuid) to service_role;
create or replace function public.student_reel_v2_admin_list() returns jsonb language plpgsql security definer set search_path='' as $$
begin perform student_preview_admin_private.require('content');
return coalesce((select jsonb_agg(to_jsonb(q) order by q.created_at desc) from (select r.id,r.title,r.description,r.state,r.user_id,r.created_at,r.likes_count,r.video_bytes,r.thumbnail_bytes,r.duration_seconds,r.all_cleaned,p.username from student_reels_v2_private.reels r join public.profiles p on p.id=r.user_id order by r.created_at desc limit 100) q),'[]'::jsonb);end $$;
create or replace function public.student_reel_v2_admin_remove(p_id uuid) returns boolean language plpgsql security definer set search_path='' as $$
begin perform student_preview_admin_private.require('content');
update student_reels_v2_private.reels set state='deleted' where id=p_id and state<>'deleted';
if not found then raise exception 'reel_not_found';end if;
perform student_preview_admin_private.audit('moderate_remove','educational_reel',p_id::text);return true;
end $$;
revoke all on function public.student_reel_v2_admin_list(),public.student_reel_v2_admin_remove(uuid) from public,anon,authenticated;
grant execute on function public.student_reel_v2_admin_list(),public.student_reel_v2_admin_remove(uuid) to authenticated;
create table if not exists student_reels_v2_private.worker_secret(id boolean primary key default true check(id),secret bytea not null);
alter table student_reels_v2_private.worker_secret enable row level security;
revoke all on student_reels_v2_private.worker_secret from public,anon,authenticated;
insert into student_reels_v2_private.worker_secret values(true,extensions.gen_random_bytes(32)) on conflict(id) do nothing;
create or replace function public.student_reel_v2_worker_authorize(p_ts bigint,p_signature text) returns boolean language sql stable security definer set search_path='' as $$
select abs(extract(epoch from now())::bigint-p_ts)<=90 and length(p_signature)=64 and exists(select 1 from student_reels_v2_private.worker_secret where encode(extensions.hmac(convert_to(p_ts::text,'UTF8'),secret,'sha256'),'hex')=p_signature)
$$;
revoke all on function public.student_reel_v2_worker_authorize(bigint,text) from public,anon,authenticated;
grant execute on function public.student_reel_v2_worker_authorize(bigint,text) to service_role;
create or replace function student_reels_v2_private.schedule_cleanup() returns void language plpgsql security definer set search_path='' as $$
declare ts bigint:=extract(epoch from now())::bigint;sig text;
begin
 if not exists(select 1 from student_reels_v2_private.reels where not all_cleaned and expires_at<now()-interval '10 min' and (state<>'ready' or not staging_cleaned)) then return;end if;
 select encode(extensions.hmac(convert_to(ts::text,'UTF8'),secret,'sha256'),'hex') into sig from student_reels_v2_private.worker_secret;
 perform net.http_post(url:='https://mlcbixsyizsuxxfjwrym.supabase.co/functions/v1/student-reels-r2',headers:=jsonb_build_object('Content-Type','application/json','x-reels-timestamp',ts::text,'x-reels-signature',sig),body:='{"action":"cleanup"}'::jsonb,timeout_milliseconds:=10000);
end $$;
revoke all on function student_reels_v2_private.schedule_cleanup() from public,anon,authenticated;
-- Schedule only after R2 health/credentials confirmed:
-- select cron.schedule('student-reels-v2-cleanup','*/10 * * * *','select student_reels_v2_private.schedule_cleanup()');

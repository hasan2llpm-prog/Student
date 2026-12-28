begin;
insert into public.student_preview_flags_v1(feature_key,name,state,description,message)
values ('educational_reels_smart_order','الترتيب الذكي للريلز','hidden','عرض أحدث الريلز غير المشاهدة أولاً، ثم الريلز المشاهدة بترتيب متجدد','قريباً')
on conflict(feature_key) do nothing;
create table if not exists student_reels_v2_private.views(
 user_id uuid not null references public.profiles(id) on delete cascade,
 reel_id uuid not null references student_reels_v2_private.reels(id) on delete cascade,
 first_seen_at timestamptz not null default now(),
 primary key(user_id,reel_id));
create index if not exists student_reels_views_reel_idx on student_reels_v2_private.views(reel_id);
alter table student_reels_v2_private.views enable row level security;
revoke all on table student_reels_v2_private.views from public,anon,authenticated;
create or replace function student_reels_v2_private.smart_order_enabled() returns boolean language sql stable security definer set search_path='' as $$
 select student_reels_v2_private.enabled() and exists(select 1 from public.student_preview_flags_v1 where feature_key='educational_reels_smart_order' and (state='active' or (state='scheduled' and launch_at<=now())))
$$;
revoke all on function student_reels_v2_private.smart_order_enabled() from public,anon,authenticated;
create or replace function public.student_reel_v3_seen(p_reel uuid) returns boolean language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();
begin
 if not student_reels_v2_private.smart_order_enabled() or not exists(select 1 from student_reels_v2_private.reels r where r.id=p_reel and r.state='ready' and student_reels_v2_private.visible(u,r.user_id)) then return false;end if;
 insert into student_reels_v2_private.views(user_id,reel_id) values(u,p_reel) on conflict(user_id,reel_id) do nothing;
 return true;
end $$;
create or replace function public.student_reel_v3_feed(p_seed uuid,p_snapshot timestamptz default null,p_before_id uuid default null,p_limit int default 10) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare u uuid:=auth.uid();cutoff timestamptz:=least(coalesce(p_snapshot,now()),now());lim int:=greatest(1,least(coalesce(p_limit,10),20));rows jsonb;
begin
 if p_seed is null or not student_reels_v2_private.smart_order_enabled() or not student_reels_v2_private.eligible(u) then raise exception 'reel_unavailable' using errcode='42501';end if;
 -- Snapshot prevents views during this feed session or newly published reels from
 -- changing existing pagination. The next visit starts a new snapshot and seed.
 with ranked as (
  select r.id,r.title,r.description,r.user_id,coalesce(nullif(p.display_name,''),nullif(p.full_name,''),p.username,'Student') display_name,p.avatar_url,
  coalesce(r.published_at,r.created_at) created_at,r.likes_count,r.duration_seconds,r.width,r.height,
  exists(select 1 from student_reels_v2_private.likes l where l.reel_id=r.id and l.user_id=u) liked,
  row_number() over(order by (v.reel_id is not null) asc,
    case when v.reel_id is null then coalesce(r.published_at,r.created_at) end desc nulls last,
    case when v.reel_id is not null then md5(p_seed::text||r.id::text) end asc nulls last,r.id desc) as feed_rank
  from student_reels_v2_private.reels r join public.profiles p on p.id=r.user_id
  left join student_reels_v2_private.views v on v.reel_id=r.id and v.user_id=u and v.first_seen_at<=cutoff
  where r.state='ready' and coalesce(r.published_at,r.created_at)<=cutoff and student_reels_v2_private.visible(u,r.user_id)
 )
 select coalesce(jsonb_agg(to_jsonb(q)-'feed_rank' order by q.feed_rank),'[]'::jsonb) into rows
 from (select * from ranked where p_before_id is null or feed_rank>(select feed_rank from ranked where id=p_before_id) order by feed_rank limit lim) q;
 return jsonb_build_object('rows',rows,'snapshot',cutoff);
end $$;
revoke all on function public.student_reel_v3_feed(uuid,timestamptz,uuid,int),public.student_reel_v3_seen(uuid) from public,anon,authenticated;
grant execute on function public.student_reel_v3_feed(uuid,timestamptz,uuid,int),public.student_reel_v3_seen(uuid) to authenticated;
commit;

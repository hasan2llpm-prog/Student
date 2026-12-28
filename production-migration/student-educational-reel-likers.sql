-- Read-only likes directory: never changes a like or exposes private table rows.
begin;
create index if not exists student_reel_v2_likers_page_idx on student_reels_v2_private.likes(reel_id,created_at desc,user_id desc);
create index if not exists student_reel_comment_likers_page_idx on student_reels_v2_private.comment_likes(comment_id,created_at desc,user_id desc);

create or replace function public.student_reel_v2_likers_page(
 p_reel uuid,p_comment uuid default null,p_before_at timestamptz default null,p_before_user uuid default null,p_limit int default 30
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare u uuid:=auth.uid();lim int:=greatest(1,least(coalesce(p_limit,30),50));page jsonb;more boolean;next_at timestamptz;next_user uuid;
begin
 if u is null or not exists(select 1 from student_reels_v2_private.reels r where r.id=p_reel and r.state='ready' and student_reels_v2_private.visible(u,r.user_id)) then raise exception 'reel_likers_unavailable' using errcode='42501';end if;
 if (p_before_at is null)<> (p_before_user is null) then raise exception 'reel_likers_cursor';end if;
 if p_comment is not null and (
  not student_reels_v2_private.comment_reel_visible(u,p_reel) or
  not exists(select 1 from student_reels_v2_private.comments c where c.id=p_comment and c.reel_id=p_reel and student_reels_v2_private.comment_row_visible(u,c))
 ) then raise exception 'reel_likers_unavailable' using errcode='42501';end if;
 -- A private profile is shown only to itself; blocked, banned and unavailable
 -- accounts are not enumerated. Follow the same strict visibility rule as the reel feed.
 with likes as (
  select l.user_id,l.created_at from student_reels_v2_private.likes l where p_comment is null and l.reel_id=p_reel
  union all
  select l.user_id,l.created_at from student_reels_v2_private.comment_likes l where p_comment is not null and l.comment_id=p_comment
 ), eligible as (
  select l.user_id,l.created_at,coalesce(nullif(p.display_name,''),nullif(p.full_name,''),p.username,'Student') display_name,p.avatar_url
  from likes l join public.profiles p on p.id=l.user_id
  where student_reels_v2_private.visible(u,l.user_id)
  and (p_before_at is null or (l.created_at,l.user_id)<(p_before_at,p_before_user))
  order by l.created_at desc,l.user_id desc limit lim+1
 ), rows as (
  select * from eligible order by created_at desc,user_id desc limit lim
 )
 select
  coalesce((select jsonb_agg(jsonb_build_object('user_id',r.user_id,'display_name',r.display_name,'avatar_url',r.avatar_url) order by r.created_at desc,r.user_id desc) from rows r),'[]'::jsonb),
  (select count(*)>lim from eligible),
  (select created_at from rows order by created_at asc,user_id asc limit 1),
  (select user_id from rows order by created_at asc,user_id asc limit 1)
 into page,more,next_at,next_user;
 return jsonb_build_object('rows',page,'has_more',more,'next_at',case when more then next_at end,'next_user',case when more then next_user end);
end $$;
revoke all on function public.student_reel_v2_likers_page(uuid,uuid,timestamptz,uuid,int) from public,anon,authenticated;
grant execute on function public.student_reel_v2_likers_page(uuid,uuid,timestamptz,uuid,int) to authenticated;
commit;

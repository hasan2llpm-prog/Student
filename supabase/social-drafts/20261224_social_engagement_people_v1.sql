-- NEXT RELEASE candidate only: privacy-scoped actual liker list, no synthetic people,
-- no changes to likes, post/reel content, counters, source RLS or voice rooms.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
create or replace function public.student_post_likers_v1(
 p_post_id uuid,p_limit integer default 30,p_before timestamptz default null,p_before_user uuid default null)
returns table(user_id uuid,username text,full_name text,avatar_url text,liked_at timestamptz)
language sql stable security invoker set search_path=pg_catalog as $post_likers$
 select pr.id,pr.username,coalesce(nullif(btrim(pr.full_name),''),nullif(btrim(pr.display_name),''),pr.username),pr.avatar_url,l.created_at
 from public.posts po
 join public.post_likes l on l.post_id=po.id
 join public.profiles pr on pr.id=l.user_id
 where auth.uid() is not null and public.student_beta_chat_account_allowed()
  and po.id=p_post_id and po.deleted_at is null and po.moderation_status='approved'
  and public.student_can_view_owner_content_v27(po.user_id)
  and (po.user_id=auth.uid() or not public.student_is_blocked_with(po.user_id))
  and public.student_can_view_owner_content_v27(pr.id)
  and (pr.id=auth.uid() or not public.student_is_blocked_with(pr.id))
  and (p_before is null or (l.created_at,l.user_id)<(p_before,coalesce(p_before_user,'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
 order by l.created_at desc,l.user_id desc limit greatest(1,least(coalesce(p_limit,30),50))
$post_likers$;
revoke all on function public.student_post_likers_v1(uuid,integer,timestamptz,uuid) from public,anon;
grant execute on function public.student_post_likers_v1(uuid,integer,timestamptz,uuid) to authenticated;

create or replace function public.student_reel_likers_v1(
 p_reel_id bigint,p_limit integer default 30,p_before timestamptz default null,p_before_user uuid default null)
returns table(user_id uuid,username text,full_name text,avatar_url text,liked_at timestamptz)
language sql stable security invoker set search_path=pg_catalog as $reel_likers$
 select pr.id,pr.username,coalesce(nullif(btrim(pr.full_name),''),nullif(btrim(pr.display_name),''),pr.username),pr.avatar_url,l.created_at
 from public.reels re
 join public.reel_likes l on l.reel_id=re.id
 join public.profiles pr on pr.id=l.user_id
 where auth.uid() is not null and public.student_beta_chat_account_allowed()
  and re.id=p_reel_id and re.moderation_status='approved'
  and (re.visibility='public' or re.user_id=auth.uid()) and public.student_can_view_owner_content_v27(re.user_id)
  and (re.user_id=auth.uid() or not public.student_is_blocked_with(re.user_id))
  and public.student_can_view_owner_content_v27(pr.id)
  and (pr.id=auth.uid() or not public.student_is_blocked_with(pr.id))
  and (p_before is null or (l.created_at,l.user_id)<(p_before,coalesce(p_before_user,'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
 order by l.created_at desc,l.user_id desc limit greatest(1,least(coalesce(p_limit,30),50))
$reel_likers$;
revoke all on function public.student_reel_likers_v1(bigint,integer,timestamptz,uuid) from public,anon;
grant execute on function public.student_reel_likers_v1(bigint,integer,timestamptz,uuid) to authenticated;
-- Existing app's actual post/reel comment reaction tables (not obsolete reel_comment_likes).
create or replace function public.student_post_comment_reactors_v1(
 p_comment_id uuid,p_limit integer default 30,p_before timestamptz default null,p_before_user uuid default null)
returns table(user_id uuid,username text,full_name text,avatar_url text,emoji text,reacted_at timestamptz)
language sql stable security invoker set search_path=pg_catalog as $comment_reactors$
 select pr.id,pr.username,coalesce(nullif(btrim(pr.full_name),''),nullif(btrim(pr.display_name),''),pr.username),pr.avatar_url,r.emoji,r.created_at
 from public.comments c
 join public.posts po on po.id=c.post_id
 join public.student_comment_reactions r on r.comment_id=c.id
 join public.profiles pr on pr.id=r.user_id
 where auth.uid() is not null and public.student_beta_chat_account_allowed()
  and c.id=p_comment_id and c.deleted_at is null and po.deleted_at is null and po.moderation_status='approved'
  and public.student_can_view_owner_content_v27(po.user_id)
  and (po.user_id=auth.uid() or not public.student_is_blocked_with(po.user_id))
  and public.student_can_view_owner_content_v27(c.user_id)
  and (c.user_id=auth.uid() or not public.student_is_blocked_with(c.user_id))
  and public.student_can_view_owner_content_v27(pr.id)
  and (pr.id=auth.uid() or not public.student_is_blocked_with(pr.id))
  and (p_before is null or (r.created_at,r.user_id)<(p_before,coalesce(p_before_user,'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
 order by r.created_at desc,r.user_id desc limit greatest(1,least(coalesce(p_limit,30),50))
$comment_reactors$;
revoke all on function public.student_post_comment_reactors_v1(uuid,integer,timestamptz,uuid) from public,anon;
grant execute on function public.student_post_comment_reactors_v1(uuid,integer,timestamptz,uuid) to authenticated;

create or replace function public.student_reel_comment_reactors_v1(
 p_comment_id uuid,p_limit integer default 30,p_before timestamptz default null,p_before_user uuid default null)
returns table(user_id uuid,username text,full_name text,avatar_url text,emoji text,reacted_at timestamptz)
language sql stable security invoker set search_path=pg_catalog as $reel_comment_reactors$
 select pr.id,pr.username,coalesce(nullif(btrim(pr.full_name),''),nullif(btrim(pr.display_name),''),pr.username),pr.avatar_url,r.emoji,r.created_at
 from public.reel_comments c
 join public.reels re on re.id=c.reel_id
 join public.reel_comment_reactions r on r.comment_id=c.id
 join public.profiles pr on pr.id=r.user_id
 where auth.uid() is not null and public.student_beta_chat_account_allowed()
  and c.id=p_comment_id and c.deleted_at is null and re.moderation_status='approved'
  and (re.visibility='public' or re.user_id=auth.uid()) and public.student_can_view_owner_content_v27(re.user_id)
  and (re.user_id=auth.uid() or not public.student_is_blocked_with(re.user_id))
  and public.student_can_view_owner_content_v27(c.user_id)
  and (c.user_id=auth.uid() or not public.student_is_blocked_with(c.user_id))
  and public.student_can_view_owner_content_v27(pr.id)
  and (pr.id=auth.uid() or not public.student_is_blocked_with(pr.id))
  and (p_before is null or (r.created_at,r.user_id)<(p_before,coalesce(p_before_user,'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
 order by r.created_at desc,r.user_id desc limit greatest(1,least(coalesce(p_limit,30),50))
$reel_comment_reactors$;
revoke all on function public.student_reel_comment_reactors_v1(uuid,integer,timestamptz,uuid) from public,anon;
grant execute on function public.student_reel_comment_reactors_v1(uuid,integer,timestamptz,uuid) to authenticated;

commit;

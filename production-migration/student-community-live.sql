-- Additive, Preview-only access to the canonical social tables. No copied users/posts.
create or replace function public.student_preview_community_available_v1() returns boolean
language sql stable security invoker set search_path='' as $$
 select auth.uid() is not null and public.student_beta_chat_account_allowed()
 and (select count(*) from public.student_preview_flags_v1 f where f.feature_key in ('community','posts') and (f.state='active' or (f.state='scheduled' and f.launch_at<=now())))=2;
$$;
create or replace function public.student_preview_community_visible_v1(p_user uuid) returns boolean
language sql stable security invoker set search_path='' as $$
 select auth.uid() is not null and public.student_can_view_owner_content_v27(p_user)
 and (p_user=auth.uid() or not coalesce(public.student_is_blocked_with(p_user),true));
$$;
create or replace function public.student_preview_community_feed_v1(p_limit integer default 20,p_before timestamptz default null,p_before_id uuid default null,p_post uuid default null)
returns jsonb language sql stable security invoker set search_path='' as $$
 with page as (
  select p.id,p.user_id,p.content,p.media_url,p.media_low_url,p.media_mime,p.post_type,p.media_type,p.created_at,p.updated_at
  from public.posts p where public.student_preview_community_available_v1()
    and p.deleted_at is null and p.moderation_status='approved' and public.student_preview_community_visible_v1(p.user_id)
    and (p_post is null or p.id=p_post)
    and (p_before is null or (p.created_at,p.id)<(p_before,coalesce(p_before_id,'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
  order by p.created_at desc,p.id desc limit least(greatest(coalesce(p_limit,20),1),50)
 )
 select coalesce(jsonb_agg(to_jsonb(p)||jsonb_build_object(
  'author',jsonb_build_object('id',u.id,'full_name',u.full_name,'username',u.username,'avatar_url',u.avatar_url,'is_verified',u.is_verified,'verification_color',u.verification_color,'role',u.role),
  'likers',(select count(*) from public.post_likes l where l.post_id=p.id and public.student_preview_community_visible_v1(l.user_id)),
  'liked',exists(select 1 from public.post_likes l where l.post_id=p.id and l.user_id=auth.uid()),
  'comments',(select count(*) from public.comments c where c.post_id=p.id and c.deleted_at is null and public.student_preview_community_visible_v1(c.user_id))
 ) order by p.created_at desc,p.id desc),'[]'::jsonb)
 from page p join public.profiles u on u.id=p.user_id;
$$;
create or replace function public.student_preview_community_comments_v1(p_post uuid,p_limit integer default 50,p_after timestamptz default null,p_after_id uuid default null,p_comment uuid default null)
returns jsonb language sql stable security invoker set search_path='' as $$
 with page as (
  select c.id,c.post_id,c.user_id,c.content,c.parent_id,c.created_at,c.edited_at
  from public.comments c join public.posts p on p.id=c.post_id
  where public.student_preview_community_available_v1() and p.id=p_post and p.deleted_at is null and p.moderation_status='approved'
    and public.student_preview_community_visible_v1(p.user_id) and public.student_preview_community_visible_v1(c.user_id)
    and c.deleted_at is null and (p_comment is null or c.id=p_comment)
    and (p_after is null or (c.created_at,c.id)>(p_after,coalesce(p_after_id,'00000000-0000-0000-0000-000000000000'::uuid)))
  order by c.created_at,c.id limit least(greatest(coalesce(p_limit,50),1),100)
 )
 select coalesce(jsonb_agg(to_jsonb(c)||jsonb_build_object(
  'author',jsonb_build_object('id',u.id,'full_name',u.full_name,'username',u.username,'avatar_url',u.avatar_url,'is_verified',u.is_verified,'verification_color',u.verification_color,'role',u.role),
  'reactions',(select count(*) from public.student_comment_reactions r where r.comment_id=c.id and public.student_preview_community_visible_v1(r.user_id)),
  'liked',exists(select 1 from public.student_comment_reactions r where r.comment_id=c.id and r.user_id=auth.uid())
 ) order by c.created_at,c.id),'[]'::jsonb)
 from page c join public.profiles u on u.id=c.user_id;
$$;
-- Writes operate as the signed-in user (existing RLS policies remain mandatory).
create or replace function public.student_preview_community_write_v1(p_action text,p_post uuid default null,p_comment uuid default null,p_parent uuid default null,p_content text default null,p_media_url text default null,p_media_mime text default null,p_react boolean default null)
returns uuid language plpgsql security invoker set search_path='' as $$
declare m uuid:=auth.uid(); post_row public.posts%rowtype; comment_row public.comments%rowtype; body text:=btrim(coalesce(p_content,'')); media_kind text; result_id uuid;
begin
 if not public.student_preview_community_available_v1() then raise exception 'community_disabled' using errcode='42501';end if;
 if p_action='post_create' then
   if length(body)>3000 or (body='' and p_media_url is null) then raise exception 'invalid_post';end if;
   if p_media_url is not null then
     if p_media_url !~ ('^https://mlcbixsyizsuxxfjwrym[.]supabase[.]co/storage/v1/object/public/post-media/'||m::text||'/[0-9a-f-]{36}[.](jpg|png|webp|mp4|webm)$') then raise exception 'invalid_media';end if;
     if p_media_mime not in ('image/jpeg','image/png','image/webp','video/mp4','video/webm') or p_media_mime is null then raise exception 'invalid_media';end if;
     media_kind:=case when p_media_mime like 'video/%' then 'video' else 'image' end;
   else media_kind:='text';end if;
   insert into public.posts(user_id,content,media_url,media_mime,post_type,media_type,moderation_status)
   values(m,body,p_media_url,p_media_mime,media_kind,case when media_kind='text' then 'none' else media_kind end,'approved') returning id into result_id;
   return result_id;
 end if;
 select * into post_row from public.posts p where p.id=p_post and p.deleted_at is null and p.moderation_status='approved' and public.student_preview_community_visible_v1(p.user_id);
 if not found then raise exception 'post_unavailable' using errcode='42501';end if;
 if p_action in ('post_edit','post_delete') then
   if post_row.user_id<>m then raise exception 'not_owner' using errcode='42501';end if;
   if p_action='post_edit' then
    if length(body)>3000 or (body='' and post_row.media_url is null) then raise exception 'invalid_post';end if;
    update public.posts set content=body,updated_at=now() where id=p_post and user_id=m;
   else update public.posts set deleted_at=now(),updated_at=now() where id=p_post and user_id=m;end if;
   return p_post;
 elsif p_action='post_like' then
   if p_react is null then raise exception 'invalid_reaction';end if;
   if p_react then insert into public.post_likes(post_id,user_id) values(p_post,m) on conflict do nothing;
   else delete from public.post_likes where post_id=p_post and user_id=m;end if;
   return p_post;
 elsif p_action='comment_create' then
   if length(body) not between 1 and 1500 then raise exception 'invalid_comment';end if;
   if p_parent is not null and not exists(select 1 from public.comments c where c.id=p_parent and c.post_id=p_post and c.deleted_at is null and public.student_preview_community_visible_v1(c.user_id)) then raise exception 'invalid_parent';end if;
   insert into public.comments(post_id,user_id,content,parent_id) values(p_post,m,body,p_parent) returning id into result_id;
   return result_id;
 end if;
 select * into comment_row from public.comments c where c.id=p_comment and c.post_id=p_post and c.deleted_at is null and public.student_preview_community_visible_v1(c.user_id);
 if not found then raise exception 'comment_unavailable' using errcode='42501';end if;
 if p_action in ('comment_edit','comment_delete') then
   if comment_row.user_id<>m then raise exception 'not_owner' using errcode='42501';end if;
   if p_action='comment_edit' then
     if length(body) not between 1 and 1500 then raise exception 'invalid_comment';end if;
     update public.comments set content=body,updated_at=now(),edited_at=now() where id=p_comment and user_id=m;
   else update public.comments set deleted_at=now(),updated_at=now() where id=p_comment and user_id=m;end if;
 elsif p_action='comment_like' then
   if p_react is null then raise exception 'invalid_reaction';end if;
   if p_react then insert into public.student_comment_reactions(comment_id,user_id,emoji) values(p_comment,m,'❤️') on conflict(comment_id,user_id) do update set emoji=excluded.emoji;
   else delete from public.student_comment_reactions where comment_id=p_comment and user_id=m;end if;
 else raise exception 'invalid_action';
 end if;
 return p_comment;
end $$;
revoke all on function public.student_preview_community_available_v1(),public.student_preview_community_visible_v1(uuid),public.student_preview_community_feed_v1(integer,timestamptz,uuid,uuid),public.student_preview_community_comments_v1(uuid,integer,timestamptz,uuid,uuid),public.student_preview_community_write_v1(text,uuid,uuid,uuid,text,text,text,boolean) from public,anon,authenticated;
grant execute on function public.student_preview_community_available_v1(),public.student_preview_community_visible_v1(uuid),public.student_preview_community_feed_v1(integer,timestamptz,uuid,uuid),public.student_preview_community_comments_v1(uuid,integer,timestamptz,uuid,uuid),public.student_preview_community_write_v1(text,uuid,uuid,uuid,text,text,text,boolean) to authenticated;

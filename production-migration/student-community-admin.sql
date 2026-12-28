-- Additive moderation endpoints. Existing legacy tables and users remain intact.
-- Privileged reads/writes live in the existing non-exposed admin schema.
create or replace function student_preview_admin_private.community_list(p_query text,p_status text,p_limit integer,p_offset integer,p_post uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare q text:=lower(trim(coalesce(p_query,''))); r jsonb;
begin
 perform student_preview_admin_private.require('content');
 if p_status not in ('all','approved','hidden','deleted') then raise exception 'invalid_status';end if;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc,x.id desc),'[]'::jsonb) into r from (
 select p.id,p.user_id,p.content,p.media_url,p.media_type,p.post_type,p.moderation_status,p.deleted_at,p.created_at,
 pr.full_name,pr.username,pr.avatar_url,pr.is_verified,pr.verification_color,
 (select count(*) from public.post_likes l where l.post_id=p.id) likes,
 (select count(*) from public.comments c where c.post_id=p.id and c.deleted_at is null) comments
 from public.posts p left join public.profiles pr on pr.id=p.user_id
 where (p_post is null or p.id=p_post) and
 (p_status='all' or p_status='approved' and p.deleted_at is null and p.moderation_status='approved'
 or p_status='hidden' and p.deleted_at is null and p.moderation_status is distinct from 'approved'
 or p_status='deleted' and p.deleted_at is not null)
 and (q='' or position(q in lower(coalesce(p.content,'')))>0 or position(ltrim(q,'@') in lower(coalesce(pr.username,'')))>0 or position(q in lower(coalesce(pr.full_name,'')))>0 or p.id::text=q)
 order by p.created_at desc,p.id desc limit greatest(1,least(coalesce(p_limit,20),50)) offset greatest(0,coalesce(p_offset,0))
 )x; return r;
end $$;
create or replace function student_preview_admin_private.community_comments(p_post uuid,p_limit integer,p_offset integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r jsonb;
begin
 perform student_preview_admin_private.require('content');
 if p_post is null or not exists(select 1 from public.posts where id=p_post) then raise exception 'not_found';end if;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc,x.id desc),'[]'::jsonb) into r from (
 select c.id,c.post_id,c.user_id,c.parent_id,c.content,c.deleted_at,c.created_at,pr.full_name,pr.username,pr.avatar_url,pr.is_verified,pr.verification_color
 from public.comments c left join public.profiles pr on pr.id=c.user_id where c.post_id=p_post
 order by c.created_at desc,c.id desc limit greatest(1,least(coalesce(p_limit,20),50)) offset greatest(0,coalesce(p_offset,0))
 )x; return r;
end $$;
create or replace function student_preview_admin_private.community_moderate(p_post uuid,p_comment uuid,p_action text,p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare old_status text;old_deleted timestamptz; reason text:=trim(coalesce(p_reason,''));
begin
 perform student_preview_admin_private.require('content');
 if coalesce(student_preview_admin_private.role(),'') not in ('owner','moderator') then raise exception 'admin_required' using errcode='42501';end if;
 if length(reason) not between 2 and 500 then raise exception 'invalid_reason';end if;
 if p_comment is null then
   if p_action not in ('hide','approve','remove') or p_action is null then raise exception 'invalid_action';end if;
   select moderation_status,deleted_at into old_status,old_deleted from public.posts where id=p_post for update;
   if not found or old_deleted is not null then raise exception 'not_found';end if;
   if p_action='hide' and old_status='rejected' or p_action='approve' and old_status='approved' then return jsonb_build_object('changed',false); end if;
   update public.posts set moderation_status=case when p_action='approve' then 'approved' else 'rejected' end,
     deleted_at=case when p_action='remove' then clock_timestamp() else null end,updated_at=clock_timestamp() where id=p_post;
   perform student_preview_admin_private.audit('community_'||p_action,'post',p_post::text,jsonb_build_object('reason',reason,'previous_status',old_status));
 else
   if p_action is distinct from 'remove' then raise exception 'invalid_action';end if;
   select deleted_at into old_deleted from public.comments where id=p_comment and post_id=p_post for update;
   if not found or old_deleted is not null then raise exception 'not_found';end if;
   update public.comments set deleted_at=clock_timestamp(),updated_at=clock_timestamp() where id=p_comment and post_id=p_post;
   perform student_preview_admin_private.audit('community_remove','comment',p_comment::text,jsonb_build_object('reason',reason,'post_id',p_post));
 end if;
 return jsonb_build_object('changed',true);
end $$;
create or replace function public.student_preview_community_admin_list_v1(p_query text default '',p_status text default 'all',p_limit integer default 20,p_offset integer default 0,p_post uuid default null)
returns jsonb language sql stable set search_path='' as $$select student_preview_admin_private.community_list(p_query,p_status,p_limit,p_offset,p_post)$$;
create or replace function public.student_preview_community_admin_comments_v1(p_post uuid,p_limit integer default 20,p_offset integer default 0)
returns jsonb language sql stable set search_path='' as $$select student_preview_admin_private.community_comments(p_post,p_limit,p_offset)$$;
create or replace function public.student_preview_community_admin_moderate_v1(p_post uuid,p_comment uuid,p_action text,p_reason text)
returns jsonb language sql set search_path='' as $$select student_preview_admin_private.community_moderate(p_post,p_comment,p_action,p_reason)$$;
-- Restrict RPCs to authenticated, in addition to the existing role gates.
revoke all on function student_preview_admin_private.community_list(text,text,integer,integer,uuid),student_preview_admin_private.community_comments(uuid,integer,integer),student_preview_admin_private.community_moderate(uuid,uuid,text,text),public.student_preview_community_admin_list_v1(text,text,integer,integer,uuid),public.student_preview_community_admin_comments_v1(uuid,integer,integer),public.student_preview_community_admin_moderate_v1(uuid,uuid,text,text) from public,anon;
grant execute on function student_preview_admin_private.community_list(text,text,integer,integer,uuid),student_preview_admin_private.community_comments(uuid,integer,integer),student_preview_admin_private.community_moderate(uuid,uuid,text,text),public.student_preview_community_admin_list_v1(text,text,integer,integer,uuid),public.student_preview_community_admin_comments_v1(uuid,integer,integer),public.student_preview_community_admin_moderate_v1(uuid,uuid,text,text) to authenticated;

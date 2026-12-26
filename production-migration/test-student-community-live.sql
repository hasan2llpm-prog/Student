-- All fixture content and generated notification records are rolled back.
begin;
set local lock_timeout='3s';
update public.student_preview_flags_v1 set state='active',launch_at=null where feature_key in ('community','posts');
create temp table community_test_actor as select 
 (select p.id from public.profiles p join public.admin_users a on a.user_id=p.id where p.role='admin' and a.role='admin' limit 1) as owner_id,
 (select p.id from public.profiles p join auth.users a on a.id=p.id where p.account_status='public' and coalesce(p.role,'')<>'admin' and not exists(select 1 from public.admin_users ad where ad.user_id=p.id) and (a.banned_until is null or a.banned_until<=now()) limit 1) as peer_id;
grant select on community_test_actor to authenticated;
set local role authenticated;
do $$ declare o uuid;u uuid;pid uuid;cid uuid;rid uuid;v jsonb; rejected boolean:=false;
begin
select owner_id,peer_id into o,u from pg_temp.community_test_actor;
if o is null or u is null then raise exception 'test actors missing';end if;
perform set_config('request.jwt.claim.sub',u::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
if not public.student_preview_community_available_v1() then raise exception 'community unavailable';end if;
pid:=public.student_preview_community_write_v1('post_create',p_content=>'Temporary community rollback test');
v:=public.student_preview_community_feed_v1(p_post=>pid);if jsonb_array_length(v)<>1 then raise exception 'new post missing';end if;
perform set_config('request.jwt.claim.sub',o::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',o,'role','authenticated')::text,true);
v:=public.student_preview_community_feed_v1(p_post=>pid);if jsonb_array_length(v)<>1 then raise exception 'peer post missing';end if;
perform public.student_preview_community_write_v1('post_like',p_post=>pid,p_react=>true);
perform public.student_preview_community_write_v1('post_like',p_post=>pid,p_react=>true);
v:=public.student_preview_community_feed_v1(p_post=>pid);if (v->0->>'likers')::int is distinct from 1 or (v->0->>'liked')::boolean is distinct from true then raise exception 'like failed';end if;
cid:=public.student_preview_community_write_v1('comment_create',p_post=>pid,p_content=>'Test comment');
rid:=public.student_preview_community_write_v1('comment_create',p_post=>pid,p_parent=>cid,p_content=>'Test reply');
perform public.student_preview_community_write_v1('comment_like',p_post=>pid,p_comment=>cid,p_react=>true);
perform public.student_preview_community_write_v1('comment_edit',p_post=>pid,p_comment=>cid,p_content=>'Test edited');
v:=public.student_preview_community_comments_v1(pid);if jsonb_array_length(v)<>2 or not exists(select 1 from jsonb_array_elements(v) c where c->>'id'=cid::text and c->>'content'='Test edited') then raise exception 'comments failed';end if;
begin perform public.student_preview_community_write_v1('post_edit',p_post=>pid,p_content=>'Not owner');exception when insufficient_privilege then rejected:=true;end;
if not rejected then raise exception 'nonowner edit accepted';end if;
perform public.student_preview_community_write_v1('comment_delete',p_post=>pid,p_comment=>rid);
perform public.student_preview_community_write_v1('post_like',p_post=>pid,p_react=>false);
perform set_config('request.jwt.claim.sub',u::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
perform public.student_preview_community_write_v1('post_edit',p_post=>pid,p_content=>'Owner edit');
perform public.student_preview_community_write_v1('post_delete',p_post=>pid);
v:=public.student_preview_community_feed_v1(p_post=>pid);if jsonb_array_length(v)<>0 then raise exception 'deleted post visible';end if;
v:=public.student_preview_community_comments_v1(pid);if jsonb_array_length(v)<>0 then raise exception 'deleted post comment visible';end if;
end $$;
reset role; rollback;
select 'community post/edit/delete/like/unlike/comments/reply/reaction/permissions passed; rollback' as result,
not has_function_privilege('anon','public.student_preview_community_write_v1(text,uuid,uuid,uuid,text,text,text,boolean)','execute') as anon_denied;

begin; set local lock_timeout='3s';
create temp table community_admin_test as select
 (select p.id from public.profiles p join public.admin_users a on a.user_id=p.id where p.role='admin' and a.role='admin' limit 1) owner_id,
 (select p.id from public.profiles p join auth.users a on a.id=p.id where p.account_status='public' and coalesce(p.role,'')<>'admin' and not exists(select 1 from public.admin_users ad where ad.user_id=p.id) and (a.banned_until is null or a.banned_until<=now()) limit 1) peer_id;
grant select on community_admin_test to authenticated;
set local role authenticated;
do $$ declare o uuid;u uuid;pid uuid;cid uuid;v jsonb;rejected boolean:=false;
begin
select owner_id,peer_id into o,u from pg_temp.community_admin_test;
if o is null or u is null then raise exception 'test actors unavailable';end if;
perform set_config('request.jwt.claim.sub',u::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
pid:=public.student_preview_community_write_v1('post_create',p_content=>'Moderation fixture, rolled back');
cid:=public.student_preview_community_write_v1('comment_create',p_post=>pid,p_content=>'Moderation comment');
begin perform public.student_preview_community_admin_list_v1(p_post=>pid);exception when others then rejected:=true;end;
if not rejected then raise exception 'regular user admin list allowed';end if;
rejected:=false;
begin perform public.student_preview_community_admin_moderate_v1(pid,null,'hide','Permission test');exception when others then rejected:=true;end;
if not rejected then raise exception 'regular user moderation allowed';end if;
perform set_config('request.jwt.claim.sub',o::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',o,'role','authenticated')::text,true);
v:=public.student_preview_community_admin_list_v1(p_post=>pid);if jsonb_array_length(v)<>1 or v->0->>'id'<>pid::text then raise exception 'exact admin listing failed';end if;
perform public.student_preview_community_admin_moderate_v1(pid,null,'hide','Rollback moderation test');
v:=public.student_preview_community_admin_list_v1(p_status=>'hidden',p_post=>pid);if jsonb_array_length(v)<>1 then raise exception 'hidden filter failed';end if;
v:=public.student_preview_community_feed_v1(p_post=>pid);if jsonb_array_length(v)<>0 then raise exception 'hidden post visible';end if;
perform public.student_preview_community_admin_moderate_v1(pid,null,'approve','Rollback restore test');
v:=public.student_preview_community_feed_v1(p_post=>pid);if jsonb_array_length(v)<>1 then raise exception 'restored post missing';end if;
v:=public.student_preview_community_admin_comments_v1(pid);if jsonb_array_length(v)<>1 or v->0->>'id'<>cid::text then raise exception 'exact comment failed';end if;
perform public.student_preview_community_admin_moderate_v1(pid,cid,'remove','Rollback comment removal');
v:=public.student_preview_community_comments_v1(pid);if jsonb_array_length(v)<>0 then raise exception 'deleted comment visible';end if;
perform public.student_preview_community_admin_moderate_v1(pid,null,'remove','Rollback post removal');
v:=public.student_preview_community_admin_list_v1(p_status=>'deleted',p_post=>pid);if jsonb_array_length(v)<>1 then raise exception 'soft deletion history lost';end if;
end $$;
reset role; rollback;
select 'owner/moderation exact list, hide/restore, soft removal, unauthorized denied; rolled back' as result,
not has_function_privilege('anon','public.student_preview_community_admin_list_v1(text,text,integer,integer,uuid)','execute') as anon_denied;

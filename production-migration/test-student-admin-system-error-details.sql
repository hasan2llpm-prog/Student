begin;
create temp table ai_error_test_actor as select
 (select p.id from public.profiles p join public.admin_users a on a.user_id=p.id where p.role='admin' and a.role='admin' limit 1) owner_id,
 (select p.id from public.profiles p where coalesce(p.role,'')<>'admin' and not exists(select 1 from public.admin_users ad where ad.user_id=p.id) limit 1) peer_id;
grant select on ai_error_test_actor to authenticated;
set local role authenticated;
do $$ declare o uuid;u uuid;v jsonb;rejected boolean:=false;
begin select owner_id,peer_id into o,u from pg_temp.ai_error_test_actor;
perform set_config('request.jwt.claim.sub',o::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',o,'role','authenticated')::text,true);
v:=public.student_preview_admin_system_errors_v1('4394559d-9e45-4808-ae0a-f7685fd8907a',30,0);
if jsonb_array_length(v)<>1 or v->0->>'operation'<>'translate' or v->0->>'http_status'<>'429' or v->0->>'provider'<>'OpenRouter' then raise exception 'exact diagnostic failed';end if;
if (v->0 ? 'body') or (v->0 ? 'metadata') or (v->0 ? 'detail') then raise exception 'raw diagnostic leak';end if;
perform set_config('request.jwt.claim.sub',u::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
begin perform public.student_preview_admin_system_errors_v1('4394559d-9e45-4808-ae0a-f7685fd8907a');exception when others then rejected:=true;end;
if not rejected then raise exception 'ordinary user allowed admin diagnostics';end if;
end $$;reset role;rollback;
select 'exact translation 429 diagnostic visible to authorized admin; raw content omitted; ordinary access denied' result,not has_function_privilege('anon','public.student_preview_admin_system_errors_v1(uuid,integer,integer)','execute') anon_denied;

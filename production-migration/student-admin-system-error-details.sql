-- Read-only system error diagnostics. Keep source bodies/prompts/raw provider
-- error detail on the server; only structured allow-listed fields are returned.
create or replace function public.student_preview_admin_system_errors_v1(
 p_notification_id uuid default null,
 p_limit integer default 30,
 p_offset integer default 0
) returns jsonb
language plpgsql stable security definer
set search_path = ''
as $function$
begin
 perform student_preview_admin_private.require('errors');
 return (
  with matched as (
   select n.id,n.kind,n.created_at,n.metadata
   from public.notifications n
   where n.kind ~ '^admin_[a-z0-9_]+_error$'
     and n.audience='admin'
     and (n.user_id=auth.uid() or (n.user_id is null and n.is_broadcast=true))
     and (p_notification_id is null or n.id=p_notification_id)
   order by n.created_at desc,n.id desc
   limit case when p_notification_id is not null then 1 else greatest(1,least(coalesce(p_limit,30),50)) end
   offset case when p_notification_id is not null then 0 else greatest(0,least(coalesce(p_offset,0),5000)) end
  ), parsed as (
   select m.*,lower(coalesce(m.metadata->>'detail','')) d,
    lower(coalesce(m.metadata->>'operation',m.metadata->>'mode','')) mode,
    lower(coalesce(m.metadata->>'provider','')) provider,
    lower(coalesce(m.metadata->>'source','')) source,
    lower(coalesce(m.metadata->>'model','')) model,
    lower(coalesce(m.metadata->>'error_code','')) error_code
   from matched m
  ), safe as (
   select p.id,p.created_at,
    case when p.kind='admin_student_ai_error' then 'student_ai' else 'system' end component,
    case when p.kind='admin_student_ai_error' then 'student-ai' when p.source in ('send-push','student-preview','student-speech') then p.source else 'system' end source,
    case when p.mode in ('translate','translation') or p.d ~ '[( ](translate|translation)[) ]' then 'translate'
         when p.mode='chat' or p.d ~ '[( ]chat[) ]' then 'chat' else null end operation,
    case when p.provider='openrouter' or p.model='openrouter/free' or p.d ~ '(^|[^a-z])openrouter([^a-z]|$)' then 'OpenRouter'
         when p.provider='gemini' or p.d ~ '(^|[^a-z])gemini([^a-z]|$)' then 'Gemini'
         when p.provider='openai' or p.d ~ '(^|[^a-z])openai([^a-z]|$)' then 'OpenAI' else null end provider,
    case when p.metadata->>'provider_status' ~ '^[1-5][0-9][0-9]$' then (p.metadata->>'provider_status')::int
         when p.metadata->>'provider_code' ~ '^[1-5][0-9][0-9]$' then (p.metadata->>'provider_code')::int
         when p.metadata->>'http_status' ~ '^[1-5][0-9][0-9]$' then (p.metadata->>'http_status')::int
         when p.metadata->>'status_code' ~ '^[1-5][0-9][0-9]$' then (p.metadata->>'status_code')::int
         else (regexp_match(p.d,'(^|[^0-9])(400|401|403|404|408|409|429|500|502|503|504)([^0-9]|$)'))[2]::int end http_status,
    case when p.metadata->>'request_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p.metadata->>'request_id' else null end request_id,
    case when p.metadata->>'provider_status'='429' or p.metadata->>'provider_code'='429' or p.error_code in ('rate_limit','provider_rate_limit','external_provider_rate_limit','too_many_requests') or p.d like '%rate limit%' or p.d like '%429%' then 'rate_limit'
         when p.metadata->>'provider_status' in ('408','504') or p.error_code in ('timeout','provider_timeout') or p.d like '%timeout%' or p.d like '%timed out%' then 'timeout'
         when p.metadata->>'provider_status'='404' or p.metadata->>'provider_code'='404' or p.error_code in ('provider_not_found','not_found','model_not_found') or p.d like '%404%' then 'not_found'
         when p.metadata->>'provider_status' in ('401','403') or p.error_code='provider_auth' or p.d like '%401%' or p.d like '%403%' then 'provider_auth'
         when p.kind='admin_student_ai_error' then 'provider_error'
         else 'system_error' end error_key
   ,case when p.model='openrouter/free' then p.model else null end model
   from parsed p
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'created_at',s.created_at,'component',s.component,
   'source',s.source,'operation',s.operation,'provider',s.provider,'http_status',s.http_status,'model',s.model,
   'request_id',s.request_id,'error_key',s.error_key) order by s.created_at desc,s.id desc),'[]'::jsonb)
  from safe s
 );
end $function$;
revoke all on function public.student_preview_admin_system_errors_v1(uuid,integer,integer) from public,anon;
grant execute on function public.student_preview_admin_system_errors_v1(uuid,integer,integer) to authenticated;

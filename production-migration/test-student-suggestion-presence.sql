-- Run after student-suggestion-presence; no writes to real accounts or activity.
begin;
create temp table suggestion_presence_viewers as
 select p.id from public.profiles p join auth.users u on u.id=p.id
 where u.banned_until is null or u.banned_until<=now()
 order by p.id limit 10;
grant select on pg_temp.suggestion_presence_viewers to authenticated;
set local role authenticated;
do $$
declare v record; j jsonb; items jsonb; expiry timestamptz; n integer:=0;
begin
 for v in select id from pg_temp.suggestion_presence_viewers loop
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v.id,'role','authenticated','session_id',gen_random_uuid())::text,true);
  items:=public.student_preview_follow_suggestions_v1(24);
  for j in select value from jsonb_array_elements(items) loop
   if not (j?'online_until') then raise exception 'presence projection missing';end if;
   if (j->>'is_private')::boolean and j->>'follow_status'<>'following' and j->>'online_until' is not null then
     raise exception 'private presence exposed to unauthorized account';
   end if;
   if j->>'online_until' is not null then
     expiry:=(j->>'online_until')::timestamptz;
     if expiry<=statement_timestamp() or expiry>statement_timestamp()+interval '32 seconds' then raise exception 'invalid or stale online lease';end if;
   end if;
   n:=n+1;
  end loop;
 end loop;
 if n=0 then raise exception 'no suggestions available for test';end if;
end $$;
reset role;
rollback;
select 'suggestion presence privacy and lease projection passed' as result;

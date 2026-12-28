-- Run only after migration. Reads real data without exposing names or IDs.
begin;
set local lock_timeout='4s';
create temp table test_discovery as
  select p.id from public.profiles p join auth.users u on u.id=p.id
  where u.banned_until is null or u.banned_until<=now()
  order by p.id limit 5;
grant select on pg_temp.test_discovery to authenticated;
set local role authenticated;
do $$
declare a record; suggestion jsonb; ent jsonb; peer record; first_id uuid; count_candidates int; n int:=0;
begin
 for a in select id from pg_temp.test_discovery loop
   perform set_config('request.jwt.claims',jsonb_build_object('sub',a.id,'role','authenticated','session_id',gen_random_uuid())::text,true);
   suggestion:=public.student_preview_follow_suggestions_v1(24);
   for ent in select value from jsonb_array_elements(suggestion) loop
     if length(btrim(coalesce(ent->>'full_name','')))<2 or coalesce(ent->>'avatar_url','') !~ '^https://mlcbixsyizsuxxfjwrym[.]supabase[.]co/storage/v1/object/public/avatars/' then
       raise exception 'incomplete suggestion escaped filter';
     end if;
     if public.student_is_blocked_with((ent->>'id')::uuid) then raise exception 'blocked suggestion escaped filter';end if;
   end loop;
   if exists(select 1 from jsonb_array_elements(suggestion) with ordinality x(v,i)
     join jsonb_array_elements(suggestion) with ordinality y(v,i) on x.i<y.i
      and (x.v->>'follow_status'='following')=(y.v->>'follow_status'='following')
     where not coalesce((x.v->>'is_verified')::boolean,false) and coalesce((y.v->>'is_verified')::boolean,false)) then
     raise exception 'suggestion badge ordering incorrect';
   end if;
   select count(*) into count_candidates from public.student_preview_chat_people_v1('',500);
   if exists(select 1 from public.student_preview_chat_people_v1('',500) c where public.student_is_blocked_with(c.id)) then raise exception 'blocked chat discovery escaped';end if;
   if exists(select 1 from public.student_preview_chat_people_v1('',500) with ordinality x join public.student_preview_chat_people_v1('',500) with ordinality y on x.ordinality<y.ordinality where not coalesce(x.is_verified,false) and coalesce(y.is_verified,false)) then raise exception 'chat discovery badge ordering incorrect';end if;
   select * into peer from public.student_preview_chat_people_v1('',500) where nullif(username,'') is not null limit 1;
   if found then
     select id into first_id from public.student_search_accounts_v1(peer.username) limit 1;
     if first_id is distinct from peer.id then raise exception 'exact username is not first in search';end if;
     select id into first_id from public.student_preview_chat_people_v1(peer.username,30) limit 1;
     if first_id is distinct from peer.id then raise exception 'exact username is not first in chat picker';end if;
     select id into first_id from public.student_preview_game_search_v2(peer.username) limit 1;
     if first_id is distinct from peer.id then raise exception 'exact username is not first in game lookup';end if;
     n:=n+1;
   end if;
 end loop;
 if n=0 then raise exception 'no eligible actor and visible peer to test';end if;
end $$;
reset role;
rollback;
select 'verified discovery and incomplete suggestion filter passed' as result;

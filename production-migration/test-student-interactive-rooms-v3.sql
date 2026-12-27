-- Run with migration in a single disposable transaction; NEVER commit fixtures.
-- Tests assume seeded studentbot_01..50 and empty newly-created v3 tables.
update public.student_preview_flags_v1 set state='active',launch_at=null where feature_key='rooms';
do $$ declare a uuid;b uuid;r jsonb;rid uuid;m jsonb;t jsonb;k int;other uuid; begin
select id into a from public.profiles where username='studentbot_01'; select id into b from public.profiles where username='studentbot_02';
perform set_config('request.jwt.claim.sub',a::text,true); 
r:=public.student_rooms_v3_create('test room','secure123');rid:=(r->>'id')::uuid;
if (r->>'member_count')::int<>1 or not (r->>'is_private')::bool then raise exception 'create failed';end if;
begin perform public.student_rooms_v3_create('duplicate',null); raise exception 'duplicate succeeded'; exception when others then if sqlerrm='duplicate succeeded' then raise;end if;end;
perform public.student_rooms_v3_mic_policy(rid,true);
perform set_config('request.jwt.claim.sub',b::text,true);
for k in 1..5 loop m:=public.student_rooms_v3_join(rid,'wrong'); if not(m ? 'error') then raise exception 'bad password';end if;end loop;
m:=public.student_rooms_v3_join(rid,'secure123'); if not(m?'error') then raise exception 'throttle bypass';end if;
update student_rooms_v3_private.attempts set window_start=now()-interval '6 minutes' where room_id=rid;
m:=public.student_rooms_v3_join(rid,'secure123'); if (m->>'user_id')::uuid<>b then raise exception 'join failed';end if;
t:=public.student_rooms_v3_token_info(rid);if (t->>'can_publish')::bool then raise exception 'listener publishing';end if;
m:=public.student_rooms_v3_seat(rid,1);if not (m->>'pending')::bool then raise exception 'approval bypass';end if;
if (public.student_rooms_v3_token_info(rid)->>'can_publish')::bool then raise exception 'pending publish bypass';end if;
m:=public.student_rooms_v3_moderate(rid,a,b,'approve_mic');if not (m->>'can_publish')::bool then raise exception 'approval did not publish';end if;
m:=public.student_rooms_v3_moderate(rid,a,b,'mute'); if (m->>'can_publish')::bool then raise exception 'mute failed';end if;
m:=public.student_rooms_v3_moderate(rid,a,b,'unmute'); if not (m->>'can_publish')::bool then raise exception 'unmute failed';end if;
m:=public.student_rooms_v3_seat(rid,null);if m->>'seat' is not null then raise exception 'release seat failed';end if;
m:=public.student_rooms_v3_moderate(rid,a,b,'kick'); if public.student_rooms_v3_token_info(rid) is not null then raise exception 'kick failed';end if;
m:=public.student_rooms_v3_join(rid,'secure123');if not(m?'error') then raise exception 'ban failed';end if;
perform set_config('request.jwt.claim.sub',a::text,true);
perform public.student_rooms_v3_update(rid,'test room',null,false);
for other in select id from public.profiles where username like 'studentbot_%' and id not in (a,b) order by username limit 24 loop
 perform set_config('request.jwt.claim.sub',other::text,true);
 m:=public.student_rooms_v3_join(rid,null);if m?'error' then raise exception 'join unexpectedly rejected';end if;
end loop;
select id into other from public.profiles where username='studentbot_50';
perform set_config('request.jwt.claim.sub',other::text,true);
m:=public.student_rooms_v3_join(rid,null);if not (m?'error') then raise exception 'capacity bypass';end if;
if has_function_privilege('authenticated','public.student_rooms_v3_moderate(uuid,uuid,uuid,text)','EXECUTE') then raise exception 'mod exposed';end if;
if has_table_privilege('authenticated','student_rooms_v3_private.passwords','SELECT') then raise exception 'password exposed';end if;
if has_table_privilege('authenticated','public.student_rooms_v3','INSERT') then raise exception 'room direct insert';end if;
delete from public.student_rooms_v3_members where room_id=rid and user_id<>a;
perform set_config('request.jwt.claim.sub',a::text,true);
perform public.student_rooms_v3_leave(rid);if not exists(select 1 from public.student_rooms_v3 where id=rid and member_count=0) then raise exception 'empty room not preserved';end if;
update public.student_rooms_v3 set expires_at=now()-interval '1 second' where id=rid;
perform student_rooms_v3_private.cleanup();if exists(select 1 from public.student_rooms_v3 where id=rid) then raise exception 'cleanup failed';end if;
end $$;
select 'behavior + approval + 25 cap + ACL passed' as result;
update public.student_preview_flags_v1 set state='active',launch_at=null where feature_key='rooms';
do $$ declare rid uuid;a uuid;b uuid;o uuid; target uuid; s int; m jsonb; begin
select id into a from public.profiles where username='studentbot_49';select id into b from public.profiles where username='studentbot_50';
perform set_config('request.jwt.claim.sub',a::text,true); rid:=(public.student_rooms_v3_create('capacity test',null)->>'id')::uuid;
-- Simulate 98 concurrent leases without creating any auth account or sending any events.
for o in select id from public.profiles where username like 'studentbot_%' and id not in (a,b) order by username limit 9 loop
 insert into public.student_rooms_v3(name,created_by) values('capacity fixture',o) returning id into target;
 s:=case when (select count(*) from public.student_rooms_v3_members)=1 then 2 else 12 end;
 insert into public.student_rooms_v3_members(room_id,user_id,display_name,seat,audio_identity) select target,x.id,'fixture',row_number() over() -1,x.id::text||':'||gen_random_uuid() from (select id from public.profiles where username like 'studentbot_%' and id not in(a,b) order by username limit s)x;
end loop;
-- 2 + 8*12 = 98 seats; one listener = 99 participants. Test join full and mic boundary helper.
if student_rooms_v3_private.global_available(false) then raise exception 'global participant cap bypass';end if;
perform set_config('request.jwt.claim.sub',b::text,true); m:=public.student_rooms_v3_join(rid,null);if not(m?'error') then raise exception '100th joined';end if;
perform set_config('request.jwt.claim.sub',a::text,true);m:=public.student_rooms_v3_seat(rid,0);
if student_rooms_v3_private.global_available(true) then raise exception 'global mic cap bypass';end if;
perform public.student_rooms_v3_seat(rid,null);if not student_rooms_v3_private.global_available(true) then raise exception 'mic release did not free cap';end if;
delete from public.student_rooms_v3_members where room_id=target and seat=0;perform set_config('request.jwt.claim.sub',b::text,true);m:=public.student_rooms_v3_join(rid,null);if m?'error' then raise exception 'next participant blocked after release';end if;
end $$;
select 'global 99 participant/mic & immediate release passed' as result;

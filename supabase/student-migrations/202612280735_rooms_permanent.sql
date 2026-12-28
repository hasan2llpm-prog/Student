-- Permanent interactive-room records; only session presence expires.
alter table public.student_rooms_v3 alter column expires_at set default 'infinity'::timestamptz;
update public.student_rooms_v3 set expires_at='infinity'::timestamptz where expires_at<>'infinity'::timestamptz;

-- Preserve existing authenticated eligibility, password, capacity and membership
-- logic, changing only the room's last-opened update (not the member lease).
do $migration$
declare def text; newdef text; signature regprocedure;
begin
 foreach signature in array array['public.student_rooms_v3_heartbeat(uuid)'::regprocedure,'public.student_rooms_v3_join(uuid,text)'::regprocedure] loop
  select pg_get_functiondef(signature) into def;
  newdef:=replace(def,',expires_at=now()+interval ''7 days''','');
  if def=newdef then raise exception 'Expected seven-day expiry update not found: %',signature;end if;
  execute newdef;
 end loop;
 select pg_get_functiondef('public.student_rooms_v3_create(text,text)'::regprocedure) into def;
 newdef:=replace(def,'delete from public.student_rooms_v3 where created_by=u and expires_at<=now() and not exists(select 1 from public.student_rooms_v3_members m where m.room_id=student_rooms_v3.id and m.expires_at>now());','');
 if def=newdef then raise exception 'Expected expired-room deletion not found';end if;
 execute newdef;
end $migration$;

create or replace function student_rooms_v3_private.cleanup()
returns void language plpgsql security definer set search_path to ''
as $function$
declare r record;begin
 for r in select id from public.student_rooms_v3 where exists(select 1 from public.student_rooms_v3_members m where m.room_id=student_rooms_v3.id and m.expires_at<=now()) for update skip locked loop
  delete from public.student_rooms_v3_members where room_id=r.id and expires_at<=now();
  if found then update public.student_rooms_v3 set channel_epoch=channel_epoch+1 where id=r.id;end if;
  perform student_rooms_v3_private.recount(r.id);
 end loop;
end $function$;

alter table public.student_rooms_v3 add constraint student_rooms_v3_permanent_expiry_check check (expires_at='infinity'::timestamptz);


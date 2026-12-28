-- Public, stable three-digit identifiers for permanent room records, not a credential.
-- Keep the existing UUID, room eligibility/RLS, password and live membership unchanged.
alter table public.student_rooms_v3 add column room_code smallint;

-- The ALTER TABLE lock prevents creation while the existing rooms are backfilled.
-- Oldest first, with UUID tie breaking for deterministic numbers.
do $migration$
begin
 if (select count(*) from public.student_rooms_v3)>999 then
  raise exception 'room_code_pool_exhausted';
 end if;
end $migration$;
with numbered as (
 select id,row_number() over(order by created_at,id)::smallint as n
 from public.student_rooms_v3
)
update public.student_rooms_v3 r
set room_code=numbered.n from numbered where r.id=numbered.id;
alter table public.student_rooms_v3
 alter column room_code set not null,
 add constraint student_rooms_v3_room_code_range check(room_code between 1 and 999),
 add constraint student_rooms_v3_room_code_unique unique(room_code);

-- The create RPC already holds advisory transaction lock 99332177. Reuse the
-- same lock here so any INSERT path serializes assignment too. The unique
-- constraint independently prevents duplicate ids even at stronger isolation.
-- A deleted room's number becomes available again; an existing room's number
-- cannot change. No new permission, RLS policy, or exposed RPC is required.
create function student_rooms_v3_private.assign_room_code()
returns trigger language plpgsql security invoker set search_path to ''
as $function$
begin
 if tg_op='UPDATE' then
  if old.room_code is distinct from new.room_code then
   raise exception 'room_code_immutable';
  end if;
  return new;
 end if;
 perform pg_catalog.pg_advisory_xact_lock(99332177);
 select g.n::smallint into new.room_code
 from pg_catalog.generate_series(1,999) as g(n)
 where not exists(select 1 from public.student_rooms_v3 r where r.room_code=g.n)
 order by g.n limit 1;
 if new.room_code is null then
  raise exception 'room_code_pool_exhausted' using errcode='P0001';
 end if;
 return new;
end $function$;
revoke all on function student_rooms_v3_private.assign_room_code() from public,anon,authenticated;
create trigger student_rooms_v3_assign_room_code
 before insert or update of room_code on public.student_rooms_v3
 for each row execute function student_rooms_v3_private.assign_room_code();

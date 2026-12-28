-- Existing room metadata, memberships, RLS, limits and passwords remain untouched.
-- A small bounded allowlist of CSS themes; no arbitrary URLs or CSS from clients.
begin;
alter table public.student_rooms_v3
 add column if not exists background_theme text not null default 'amber_lounge'
 check(background_theme in ('amber_lounge','midnight_blue','emerald_lounge','royal_violet'));
create or replace function student_rooms_v3_private.set_background(p_room_id uuid,p_theme text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.student_rooms_v3%rowtype; u uuid:=auth.uid();
begin
 if u is null or not student_rooms_v3_private.enabled() or not student_rooms_v3_private.eligible(u)
    then raise exception 'room_theme_forbidden';end if;
 if p_theme is null or p_theme not in ('amber_lounge','midnight_blue','emerald_lounge','royal_violet')
    then raise exception 'room_theme_invalid';end if;
 select * into r from public.student_rooms_v3
 where id=p_room_id and created_by=u and expires_at>now() for update;
 if not found then raise exception 'room_theme_forbidden';end if;
 if r.background_theme is distinct from p_theme then
   update public.student_rooms_v3 set background_theme=p_theme where id=p_room_id returning * into r;
   insert into student_rooms_v3_private.management_audit(room_id,actor_id,action)
   values(p_room_id,u,'background_changed');
 end if;
 return to_jsonb(r);
end $$;
revoke all on function student_rooms_v3_private.set_background(uuid,text) from public,anon,authenticated;
grant execute on function student_rooms_v3_private.set_background(uuid,text) to authenticated;
create or replace function public.student_rooms_v3_set_background(p_room_id uuid,p_theme text)
returns jsonb language sql set search_path='' as $$
select student_rooms_v3_private.set_background(p_room_id,p_theme)
$$;
revoke all on function public.student_rooms_v3_set_background(uuid,text) from public,anon,authenticated;
grant execute on function public.student_rooms_v3_set_background(uuid,text) to authenticated;
commit;

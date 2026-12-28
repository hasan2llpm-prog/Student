-- Permanent, free cosmetic gifts. Apply after student-xp-cosmetics.sql.
-- No balance, XP, badge, account permission, or current equipment is modified.
create or replace function public.student_cosmetics_admin_gift_v1(p_user uuid,p_item uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c student_earned_verification_private.cosmetics%rowtype; inserted boolean;
begin
 perform student_earned_verification_private.require_owner();
 if p_user is null or not exists(
   select 1 from public.profiles p join auth.users u on u.id=p.id where p.id=p_user
 ) then raise exception 'cosmetic_recipient_not_found';end if;
 select * into c from student_earned_verification_private.cosmetics where id=p_item and active for share;
 if not found then raise exception 'cosmetic_not_found';end if;
 insert into student_earned_verification_private.cosmetic_unlocks(user_id,item_id)
 values(p_user,c.id) on conflict do nothing;
 inserted:=found;
 if inserted then
   perform student_preview_admin_private.audit('cosmetic_gift','profile',p_user::text,
     jsonb_build_object('item_id',c.id,'title',c.title,'kind',c.kind,'xp_cost',0));
 end if;
 return jsonb_build_object('ok',true,'granted',inserted,'already_owned',not inserted);
end $$;
revoke all on function public.student_cosmetics_admin_gift_v1(uuid,uuid) from public,anon,authenticated;
grant execute on function public.student_cosmetics_admin_gift_v1(uuid,uuid) to authenticated;

-- Owner-only searchable account picker; no email/identity metadata in this projection.
create or replace function public.student_cosmetics_admin_people_v1(p_query text default '') returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare q text:=lower(left(trim(coalesce(p_query,'')),200));
begin
 perform student_earned_verification_private.require_owner();
 return coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'full_name',s.full_name,'username',s.username)) from (
   select p.id,p.full_name,p.username
   from public.profiles p join auth.users u on u.id=p.id
   where q='' or p.id::text=q or position(q in lower(coalesce(p.username,'')||' '||coalesce(p.full_name,'')))>0
   order by (p.id::text=q or lower(coalesce(p.username,''))=q) desc,p.created_at desc,p.id
   limit 30
 ) s),'[]'::jsonb);
end $$;
revoke all on function public.student_cosmetics_admin_people_v1(text) from public,anon,authenticated;
grant execute on function public.student_cosmetics_admin_people_v1(text) to authenticated;

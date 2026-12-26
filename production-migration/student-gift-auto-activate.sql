-- Immediate activation for a newly granted item. A duplicate grant never overrides a later user choice.
create or replace function public.student_cosmetics_admin_gift_v1(p_user uuid,p_item uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c student_earned_verification_private.cosmetics%rowtype; inserted boolean; k text;
begin
 perform student_earned_verification_private.require_owner();
 if p_user is null or not exists(select 1 from public.profiles p join auth.users u on u.id=p.id where p.id=p_user) then raise exception 'cosmetic_recipient_not_found';end if;
 select * into c from student_earned_verification_private.cosmetics where id=p_item and active for share;
 if not found then raise exception 'cosmetic_not_found';end if;
 insert into student_earned_verification_private.cosmetic_unlocks(user_id,item_id) values(p_user,c.id) on conflict do nothing;
 inserted:=found;
 if inserted then
   k:=case when c.kind='sticker' then 'sticker' else 'name' end;
   insert into student_earned_verification_private.cosmetic_equipped(user_id,category,item_id) values(p_user,k,c.id)
   on conflict(user_id,category) do update set item_id=excluded.item_id;
   perform student_preview_admin_private.audit('cosmetic_gift','profile',p_user::text,jsonb_build_object('item_id',c.id,'title',c.title,'kind',c.kind,'xp_cost',0,'equipped',true));
 end if;
 return jsonb_build_object('ok',true,'granted',inserted,'already_owned',not inserted,'equipped',inserted);
end $$;
revoke all on function public.student_cosmetics_admin_gift_v1(uuid,uuid) from public,anon,authenticated;
grant execute on function public.student_cosmetics_admin_gift_v1(uuid,uuid) to authenticated;

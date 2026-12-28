-- One-time activation of previously sent gifts without replacing any current selection.
with gifts as (
 select distinct on (o.user_id,case when c.kind='sticker' then 'sticker' else 'name' end)
   o.user_id,case when c.kind='sticker' then 'sticker' else 'name' end as category,c.id as item_id
 from public.student_admin_audit_log_v21 a
 join student_earned_verification_private.cosmetics c on c.id::text=a.details->>'item_id' and c.active
 join student_earned_verification_private.cosmetic_unlocks o on o.item_id=c.id and o.user_id::text=a.target_id
 where a.action='cosmetic_gift' and a.target_type='profile'
 order by o.user_id,case when c.kind='sticker' then 'sticker' else 'name' end,a.created_at desc,a.id desc
)
insert into student_earned_verification_private.cosmetic_equipped(user_id,category,item_id)
select user_id,category,item_id from gifts
on conflict(user_id,category) do nothing;

-- Free-access campaign explicitly requested by the Student owner. Existing unlocks are unchanged.
with previous as (
 select id,title,min_xp,price_iqd from student_earned_verification_private.cosmetics
 where active and (min_xp<>0 or price_iqd is not null)
), changed as (
 update student_earned_verification_private.cosmetics c
 set min_xp=0,price_iqd=null,updated_at=clock_timestamp()
 from previous p where c.id=p.id returning p.id,p.title,p.min_xp,p.price_iqd
)
insert into public.student_admin_audit_log_v21(admin_id,action,target_type,target_id,details)
select a.user_id,'cosmetic_free_launch','cosmetic','all_active',jsonb_build_object('authorized_owner_campaign',true,'previous',jsonb_agg(to_jsonb(c)),'new_price_iqd',null,'new_min_xp',0)
from changed c cross join (select a.user_id from public.admin_users a join public.profiles p on p.id=a.user_id where lower(a.role)='admin' and lower(p.role)='admin' order by a.user_id limit 1) a
group by a.user_id
having count(*)>0;

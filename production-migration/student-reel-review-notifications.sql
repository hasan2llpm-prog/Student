begin;
-- A report itself never discloses the reporting member to the reel owner.
-- Only administrators receive a global admin-audience alert; users get their own result.
create or replace function student_reels_v2_private.notify_review_hold() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if not old.review_pending and new.review_pending then
  insert into public.notifications(user_id,actor_id,type,kind,title,body,link,audience,is_broadcast,is_read,metadata)
  values(null,null,'admin_reel_review','admin_reel_review','بلاغ محتوى يحتاج مراجعة','تم إخفاء ريل مؤقتاً بعد بلاغ عن العري أو المحتوى الإباحي. راجع البلاغات لاتخاذ القرار.','admin/reports','admin',true,false,jsonb_build_object('target_type','admin','target_id','reports','reel_id',new.id,'action_type','nudity_review'));
  insert into public.notifications(user_id,actor_id,type,kind,title,body,link,audience,is_broadcast,is_read,metadata)
  values(new.user_id,null,'reel_review_hold','reel_review_hold','ريل قيد المراجعة','تم إخفاء ريل لك مؤقتاً بعد بلاغ يتعلق بالمحتوى. ستراجع الإدارة البلاغ.','reels','user',false,false,jsonb_build_object('action_type','review_hold'));
 elsif old.review_pending and not new.review_pending then
  insert into public.notifications(user_id,actor_id,type,kind,title,body,link,audience,is_broadcast,is_read,metadata)
  values(new.user_id,null,'reel_review_result','reel_review_result',
  case when new.state='ready' then 'تمت إعادة الريل' else 'تم حذف الريل' end,
  case when new.state='ready' then 'رفضت الإدارة البلاغ وأعادت ظهور الريل.' else 'حذفت الإدارة الريل بعد مراجعة البلاغ.' end,
  'reels','user',false,false,jsonb_build_object('action_type','review_result','result',case when new.state='ready' then 'restored' else 'removed' end));
 end if;
 return new;
end $$;
revoke all on function student_reels_v2_private.notify_review_hold() from public,anon,authenticated;
drop trigger if exists student_reel_review_hold_notice on student_reels_v2_private.reels;
create trigger student_reel_review_hold_notice after update of review_pending on student_reels_v2_private.reels for each row when (old.review_pending is distinct from new.review_pending) execute function student_reels_v2_private.notify_review_hold();
commit;

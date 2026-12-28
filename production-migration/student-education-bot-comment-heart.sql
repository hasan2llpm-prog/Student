-- One bounded educational bot heart alongside qualifying encouragement, no XP or pushes.
begin;
insert into public.student_preview_flags_v1(feature_key,name,description,state)
values('education_bot_comment_heart','قلوب البوتات التعليمية','قلب آلي واحد من البوت المعلن لصاحب التعليق البشري المؤهل على منشور البوت نفسه. لا نقاط أو إشعارات دفع.','hidden')
on conflict(feature_key) do nothing;
create or replace function public.student_notify_comment_reaction_v17()
returns trigger language plpgsql security definer set search_path='' as $$
declare owner_id uuid; post_id_value uuid; n text;
begin
  if exists(select 1 from student_education_bots_private.encouragement_queue q
   where q.parent_comment_id=new.comment_id and q.bot_id=new.user_id and q.reply_id is not null and q.completed_at is null)
  then return new;end if;
  select c.user_id,c.post_id into owner_id,post_id_value from public.comments c where c.id=new.comment_id;
  if owner_id is null or owner_id=new.user_id then return new; end if;
  n:=public.student_actor_name_v16(new.user_id);
  insert into public.notifications(user_id,actor_id,title,body,kind,link,audience,is_broadcast,is_read,metadata)
  values(owner_id,new.user_id,'تفاعل مع تعليقك',coalesce(n,'مستخدم')||' تفاعل مع تعليقك.','comment_reaction',
    'post/'||post_id_value||'/comment/'||new.comment_id,'all',false,false,
    jsonb_build_object('target_type','post','target_id',post_id_value,'post_id',post_id_value,'comment_id',new.comment_id));
  return new;
end $$;
CREATE OR REPLACE FUNCTION student_education_bots_private.run_encouragement()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare q record; t timestamptz:=clock_timestamp(); day_start timestamptz; reply uuid; body text;
 done integer:=0; skipped integer:=0; errors integer:=0; total integer;
begin
 if auth.uid() is not null then raise exception 'bot_job_requires_server_context' using errcode='42501';end if;
 if not pg_try_advisory_xact_lock(hashtext('student-education-bot-encouragement')) then return jsonb_build_object('busy',true);end if;
 -- No historical backfill: queued comments expire after 30 minutes. A disabled
 -- feature discards its pending requests and cannot produce delayed spam.
 if not student_education_bots_private.encouragement_allowed() then
  update student_education_bots_private.encouragement_queue set completed_at=t,outcome='ineligible' where completed_at is null;
  return jsonb_build_object('enabled',false);
 end if;
 update student_education_bots_private.encouragement_queue set completed_at=t,outcome='expired'
 where completed_at is null and queued_at<t-interval '30 minutes';
 day_start:=date_trunc('day',t at time zone 'Asia/Baghdad') at time zone 'Asia/Baghdad';
 select count(*) into total from student_education_bots_private.encouragement_queue
  where outcome='replied' and completed_at>=day_start;
 for q in select * from student_education_bots_private.encouragement_queue
   where completed_at is null order by queued_at,parent_comment_id limit 12 for update skip locked loop
  begin
   -- Recheck deletion, ownership, recipient privacy, bans and both block systems
   -- at the moment of replying. The bot can never reply as another account.
   if not exists(
    select 1 from public.comments c join public.posts p on p.id=c.post_id
    join student_education_bots_private.registry r on r.user_id=p.user_id
    join public.profiles bp on bp.id=r.user_id join auth.users u on u.id=r.user_id
    where c.id=q.parent_comment_id and c.post_id=q.post_id and c.user_id=q.human_id
    and c.parent_id is null and c.deleted_at is null and nullif(btrim(c.content),'') is not null
    and p.user_id=q.bot_id and p.deleted_at is null and p.moderation_status='approved'
    and r.enabled and bp.full_name=r.name and bp.username='studentbot_'||lpad(r.slot::text,2,'0')
    and bp.role='student' and not bp.is_verified and u.raw_app_meta_data->>'student_bot_slot'=r.slot::text
   ) or student_education_bots_private.bot_uuid(q.human_id)
   or not student_education_bots_private.public_pair(q.bot_id,q.human_id)
   or exists(select 1 from public.comments c where c.parent_id=q.parent_comment_id and c.user_id=q.bot_id and c.deleted_at is null)
   then
    update student_education_bots_private.encouragement_queue set completed_at=t,outcome='ineligible' where parent_comment_id=q.parent_comment_id;
    skipped:=skipped+1;continue;
   end if;
   if total>=60 or (select count(*) from student_education_bots_private.encouragement_queue
      where outcome='replied' and human_id=q.human_id and completed_at>=day_start)>=3 then
    update student_education_bots_private.encouragement_queue set completed_at=t,outcome='daily_cap' where parent_comment_id=q.parent_comment_id;
    skipped:=skipped+1;continue;
   end if;
   -- Do not falsely assess correctness; generic encouragement only. No user
   -- comment text leaves the server or is quoted back; no fabricated likes.
   body:='تشجيع آلي من Student: '||(array[
     'عمل ممتاز! استمر في التعلّم.',
     'محاولة حلوة! كل خطوة تقرّبك من هدفك.',
     'استمر يا بطل! الممارسة اليومية تصنع الفرق.',
     'أحسنت المشاركة! واصل تطوير لغتك.',
     'جهد رائع! لا تتوقف عن المحاولة.',
     'نتمنى لك تعلّماً ممتعاً. تابع تقدّمك!'
   ])[1+floor(random()*6)::int];
   reply:=gen_random_uuid();
   -- The private receipt is visible to the notification trigger in the same
   -- transaction before the reply insert; no public client can set it.
   update student_education_bots_private.encouragement_queue
    set reply_id=reply where parent_comment_id=q.parent_comment_id;
   insert into public.comments(id,post_id,user_id,parent_id,content)
    values(reply,q.post_id,q.bot_id,q.parent_comment_id,body);
   -- One clearly attributed heart by the same bot; preserve prior manual reactions.
   if student_education_bots_private.flag('education_bot_comment_heart') then
    insert into public.student_comment_reactions(comment_id,user_id,emoji)
     values(q.parent_comment_id,q.bot_id,'❤️') on conflict(comment_id,user_id) do nothing;
   end if;
   update student_education_bots_private.encouragement_queue set completed_at=clock_timestamp(),outcome='replied'
    where parent_comment_id=q.parent_comment_id;
   done:=done+1;total:=total+1;
  exception when others then
   -- Roll back just this reply, including its reserved receipt, and retry
   -- within the 30-minute freshness window. Do not leak reader content.
   errors:=errors+1;
   raise warning 'Educational encouragement reply failed (SQLSTATE %)',sqlstate;
  end;
 end loop;
 -- Bound retained processing receipts. The insert-only queue cannot backfill
 -- existing comments after cleanup; the actual reply also independently dedupes.
 delete from student_education_bots_private.encouragement_queue where completed_at<t-interval '7 days';
 return jsonb_build_object('enabled',true,'replies',done,'skipped',skipped,'errors',errors);
end $function$

;revoke all on function student_education_bots_private.run_encouragement() from public,anon,authenticated,service_role;
commit;

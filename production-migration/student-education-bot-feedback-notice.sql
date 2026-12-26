-- Targeted notification only after a real educational-bot acknowledgment.
-- Retains suppressed separate reply/reaction hooks to avoid duplicate notices.
begin;
insert into public.student_preview_flags_v1(feature_key,name,description,state)
values('education_bot_feedback_notice','إشعار تفاعل البوت','إشعار واحد للرد والإعجاب الحقيقي على التعليق، مع فتح الرد نفسه.','active')
on conflict(feature_key) do nothing;
create table if not exists student_education_bots_private.encouragement_notices(
 parent_comment_id uuid primary key references public.comments(id) on delete cascade,
 notification_id uuid,created_at timestamptz not null default clock_timestamp()
);
alter table student_education_bots_private.encouragement_notices enable row level security;
revoke all on student_education_bots_private.encouragement_notices from public,anon,authenticated,service_role;
create or replace function student_education_bots_private.emit_encouragement_notice(p_parent uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare q record; heart boolean; notice_id uuid; subject text; message text;
begin
 if auth.uid() is not null or not student_education_bots_private.encouragement_allowed()
 or not student_education_bots_private.flag('education_bot_feedback_notice') then return false;end if;
 select e.*,bp.full_name bot_name into q from student_education_bots_private.encouragement_queue e
 join public.comments c on c.id=e.parent_comment_id and c.user_id=e.human_id and c.post_id=e.post_id and c.deleted_at is null
 join public.comments r on r.id=e.reply_id and r.parent_id=c.id and r.user_id=e.bot_id and r.post_id=e.post_id and r.deleted_at is null
 join public.posts p on p.id=e.post_id and p.user_id=e.bot_id and p.deleted_at is null and p.moderation_status='approved'
 join student_education_bots_private.registry b on b.user_id=e.bot_id and b.enabled
 join public.profiles bp on bp.id=b.user_id and bp.full_name=b.name and bp.username='studentbot_'||lpad(b.slot::text,2,'0') and bp.role='student' and not bp.is_verified
 join auth.users u on u.id=b.user_id and u.raw_app_meta_data->>'student_bot_slot'=b.slot::text
 where e.parent_comment_id=p_parent and e.outcome='replied' and e.completed_at is not null and e.completed_at>=now()-interval '30 minutes';
 if not found or student_education_bots_private.bot_uuid(q.human_id)
 or not student_education_bots_private.public_pair(q.bot_id,q.human_id) then return false;end if;
 insert into student_education_bots_private.encouragement_notices(parent_comment_id)
 values(p_parent) on conflict do nothing;
 if not found then return false;end if;
 select exists(select 1 from public.student_comment_reactions r where r.comment_id=p_parent and r.user_id=q.bot_id) into heart;
 subject:=case when heart then 'رد وإعجاب على تعليقك' else 'رد على تعليقك' end;
 message:=coalesce(q.bot_name,'بوت تعليمي')||case when heart then ' رد على تعليقك وأعجب به.' else ' رد على تعليقك.' end;
 insert into public.notifications(user_id,actor_id,type,kind,title,body,reference_type,reference_id,link,audience,is_broadcast,is_read,metadata)
 values(q.human_id,q.bot_id,'general','bot_comment_feedback',subject,message,'post',q.post_id,
 'post/'||q.post_id||'/comment/'||q.reply_id,'user',false,false,
 jsonb_build_object('target_type','post','target_id',q.post_id,'post_id',q.post_id,'comment_id',q.reply_id,'parent_comment_id',p_parent,'actor_name',q.bot_name,'heart',heart,'event_id',p_parent::text))
 returning id into notice_id;
 if notice_id is null then delete from student_education_bots_private.encouragement_notices where parent_comment_id=p_parent;return false;end if;
 update student_education_bots_private.encouragement_notices set notification_id=notice_id where parent_comment_id=p_parent;
 return true;
end $$;
revoke all on function student_education_bots_private.emit_encouragement_notice(uuid) from public,anon,authenticated,service_role;
create or replace function student_education_bots_private.encouragement_notice_trigger()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if old.completed_at is null and new.completed_at is not null and new.outcome='replied' then
  perform student_education_bots_private.emit_encouragement_notice(new.parent_comment_id);
 end if;
 return new;
exception when others then
 raise warning 'Educational feedback notification failed (SQLSTATE %)',sqlstate;
 return new;
end $$;
revoke all on function student_education_bots_private.encouragement_notice_trigger() from public,anon,authenticated,service_role;
drop trigger if exists student_education_bot_feedback_notice on student_education_bots_private.encouragement_queue;
create trigger student_education_bot_feedback_notice after update of completed_at on student_education_bots_private.encouragement_queue for each row execute function student_education_bots_private.encouragement_notice_trigger();
commit;
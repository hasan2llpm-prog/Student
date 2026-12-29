-- Three additional, rotating educational reminders. Keep existing daily vocabulary jobs intact.
-- Times Baghdad 09:00, 15:00, 19:00 (UTC 06:00, 12:00, 16:00).
create schema if not exists student_learning_reminders_private;
revoke all on schema student_learning_reminders_private from public, anon, authenticated, service_role;
create table if not exists student_learning_reminders_private.runs(
 learning_date date not null,
 slot text not null check(slot in ('09','15','19')),
 created_at timestamptz not null default now(),
 inserted_count integer not null default 0,
 primary key(learning_date,slot)
);
alter table student_learning_reminders_private.runs enable row level security;
revoke all on student_learning_reminders_private.runs from public, anon, authenticated, service_role;

insert into public.student_preview_flags_v1(feature_key,name,description,state,message)
values('daily_learning_motivation','تذكيرات التعلم التحفيزية','ثلاث رسائل يومية متنوّعة في 09:00 و15:00 و19:00 بتوقيت بغداد. تحترم تفضيل تذكير التعلم ولا تغيّر إشعارات المفردات.','active','')
on conflict(feature_key) do nothing;

create or replace function student_learning_reminders_private.send_slot(p_slot text,p_now timestamptz default clock_timestamp())
returns integer language plpgsql security definer set search_path='' as $$
declare local_now timestamp:=p_now at time zone 'Asia/Baghdad';
 date_key date:=local_now::date;
 planned_hour int;
 message_no int;
 notice_title text;
 notice_body text;
 notice_link text;
 icon_value text;
 inserted int;
begin
 if p_now is null or p_slot is null or p_slot not in ('09','15','19') then return 0; end if;
 planned_hour:=p_slot::int;
 -- No late catch-up spam: allow a 20-minute window in the intended slot only.
 if local_now < date_key + make_interval(hours=>planned_hour) or
    local_now >= date_key + make_interval(hours=>planned_hour,mins=>20) then return 0;end if;
 if not exists(select 1 from public.student_preview_flags_v1 f where f.feature_key='daily_learning_motivation' and (f.state='active' or (f.state='scheduled' and f.launch_at<=p_now))) then return 0;end if;
 -- Durable date/slot key survives midnight deletion and serializes concurrent retries.
 insert into student_learning_reminders_private.runs(learning_date,slot)
 values(date_key,p_slot) on conflict do nothing;
 if not found then return 0;end if;
 message_no:=mod(extract(isodow from date_key)::int-1,7)+1;
 if p_slot='09' then
  notice_title:='ابدأ يومك مع Student'; notice_link:='learning/skills';icon_value:='📚';
  notice_body:=(array['تعال نتدرّب قليلاً، دقائق من الإنجليزية تصنع فرقاً كبيراً.','كل يوم خطوة صغيرة نحو إنجليزية أفضل. جرّب درساً اليوم!','استثمر خمس دقائق في تعلم الإنجليزية اليوم.','التعلّم عادة، وليس سباقاً. ابدأ بدرس قصير.','جرّب مهارة جديدة في Student ولو لدقائق.','افتح درساً اليوم واجعل الإنجليزية جزءاً من يومك.','تحدّ نفسك بدرس قصير، واستمر بالتقدّم.'])[message_no];
 elsif p_slot='15' then
  notice_title:='قوِّ حصيلتك اللغوية';notice_link:='english/vocabulary';icon_value:='💡';
  notice_body:=(array['المفردات تقوّيك! راجع بعض الكلمات واستعملها في جملة.','راجع كلمات الأمس قبل تعلّم كلمات جديدة.','كل كلمة تتعلمها تفتح لك باباً جديداً.','اختبر ذاكرتك بكلمات تعرفها، وراجع الصعب منها.','كلمة جديدة ومثال صغير، خطوة جميلة نحو الطلاقة.','تريد إنجليزية أقوى؟ خصّص وقتاً لمراجعة مفرداتك.','جرّب أن تستخدم ثلاث مفردات جديدة في حديثك اليوم.'])[message_no];
 else
  notice_title:='وقت التحديات مع Student';notice_link:='learning/challenges';icon_value:='🏆';
  notice_body:=(array['ساحة التحديات تزيد مفرداتك. العب وتدرّب قليلاً!','جرّب تحدياً تعليمياً واختبر سرعة تذكّرك للكلمات.','حوّل المراجعة إلى لعبة ممتعة في ساحة التحديات.','تحدَّ نفسك وتعلّم من إجاباتك اليوم.','خمس دقائق لعب وتعلّم، هل أنت مستعد؟','تدرّب بطريقة ممتعة مع صديق أو بتحدٍّ فردي.','اختم يومك بجولة تعليمية واكتشف ما أتقنته.'])[message_no];
 end if;
 -- Reuse canonical daily_learning kind and current push preference (also rechecked
 -- before FCM send). Unique campaign differs from retired historical notices.
 insert into public.notifications(user_id,actor_id,type,kind,title,body,link,audience,is_broadcast,is_read,icon,metadata)
 select p.id,null,'daily_learning','daily_learning',notice_title,notice_body,notice_link,'user',false,false,icon_value,
  jsonb_build_object('campaign','student_learning_motivation_20261229_v1','learning_date',date_key::text,'slot',p_slot,'target_type','learning_motivation','target_id',notice_link)
 from public.profiles p join auth.users u on u.id=p.id
 left join public.student_notification_preferences pref on pref.user_id=p.id
 where p.account_status is distinct from 'blocked' and (u.banned_until is null or u.banned_until<=p_now)
 and coalesce(pref.daily_learning_reminder,true);
 get diagnostics inserted=row_count;
 update student_learning_reminders_private.runs set inserted_count=inserted where learning_date=date_key and slot=p_slot;
 delete from student_learning_reminders_private.runs where learning_date<date_key-45;
 return inserted;
end $$;
revoke execute on function student_learning_reminders_private.send_slot(text,timestamptz) from public, anon, authenticated, service_role;

-- Upsert schedules by stable names; no direct send during migration.
select cron.schedule('student-learning-motivation-0900-v1','0 6 * * *',$job$select student_learning_reminders_private.send_slot('09');$job$);
select cron.schedule('student-learning-motivation-1500-v1','0 12 * * *',$job$select student_learning_reminders_private.send_slot('15');$job$);
select cron.schedule('student-learning-motivation-1900-v1','0 16 * * *',$job$select student_learning_reminders_private.send_slot('19');$job$);

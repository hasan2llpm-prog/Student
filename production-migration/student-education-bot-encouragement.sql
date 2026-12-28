-- Educational, visibly automated feedback on new human top-level comments on the
-- posting bot's OWN approved public lesson. No backfill, XP, DMs or push spam.
begin;
create table if not exists student_education_bots_private.encouragement_queue(
 parent_comment_id uuid primary key references public.comments(id) on delete cascade,
 post_id uuid not null,
 human_id uuid not null,
 bot_id uuid not null,
 queued_at timestamptz not null default clock_timestamp(),
 completed_at timestamptz,
 reply_id uuid unique,
 outcome text check(outcome in('replied','ineligible','daily_cap','expired')),
 check(human_id<>bot_id)
);
alter table student_education_bots_private.encouragement_queue enable row level security;
revoke all on student_education_bots_private.encouragement_queue from public,anon,authenticated,service_role;
create index if not exists student_education_bot_encourage_pending
 on student_education_bots_private.encouragement_queue(queued_at,parent_comment_id) where completed_at is null;
create index if not exists student_education_bot_encourage_human_pending
 on student_education_bots_private.encouragement_queue(human_id,queued_at) where completed_at is null;
create index if not exists student_education_bot_encourage_completed
 on student_education_bots_private.encouragement_queue(completed_at,human_id) where outcome='replied';

insert into public.student_preview_flags_v1(feature_key,name,description,state)
values('education_bot_encouragement','تشجيع البوتات التعليمية','رد آلي معلن على التعليقات البشرية الجديدة في منشور البوت نفسه، ضمن حد ثلاثة ردود لكل حساب يومياً وستين رداً إجمالاً، دون إشعارات دفع.','hidden')
on conflict(feature_key) do nothing;

create or replace function student_education_bots_private.encouragement_allowed()
returns boolean language sql stable set search_path='' as $$
 select student_education_bots_private.flag('education_bots')
 and student_education_bots_private.flag('education_bot_encouragement')
 and student_education_bots_private.flag('community')
 and student_education_bots_private.flag('posts')
$$;

create or replace function student_education_bots_private.queue_encouragement()
returns trigger language plpgsql security definer set search_path='' as $$
declare b uuid;
begin
 -- Only actual new human top-level comments from the commenting account.
 -- Nested replies to a bot's feedback and automated comments cannot recurse.
 if new.parent_id is not null or new.deleted_at is not null or auth.uid() is distinct from new.user_id
    or student_education_bots_private.bot_uuid(new.user_id)
    or nullif(btrim(new.content),'') is null
    or not student_education_bots_private.encouragement_allowed() then return new;end if;
 select p.user_id into b from public.posts p
 join student_education_bots_private.registry r on r.user_id=p.user_id
 join public.profiles bp on bp.id=r.user_id join auth.users u on u.id=r.user_id
 where p.id=new.post_id and p.deleted_at is null and p.moderation_status='approved'
 and r.enabled and bp.full_name=r.name and bp.username='studentbot_'||lpad(r.slot::text,2,'0')
 and bp.role='student' and not bp.is_verified and u.raw_app_meta_data->>'student_bot_slot'=r.slot::text;
 if b is null or not student_education_bots_private.public_pair(b,new.user_id) then return new;end if;
 -- Limit queue growth as well as delivery. Normal comments are never rejected.
 if (select count(*) from student_education_bots_private.encouragement_queue
       where human_id=new.user_id and completed_at is null)>=3
    or (select count(*) from (select 1 from student_education_bots_private.encouragement_queue
       where completed_at is null limit 240) pending)>=240 then return new;end if;
 insert into student_education_bots_private.encouragement_queue(parent_comment_id,post_id,human_id,bot_id)
 values(new.id,new.post_id,new.user_id,b) on conflict(parent_comment_id) do nothing;
 return new;
exception when others then
 -- Preserve the actual student's comment even if automation is unavailable.
 raise warning 'Educational encouragement enqueue failed (SQLSTATE %)',sqlstate;
 return new;
end $$;
revoke all on function student_education_bots_private.queue_encouragement() from public,anon,authenticated,service_role;
drop trigger if exists zz_student_education_encouragement on public.comments;
create trigger zz_student_education_encouragement after insert on public.comments
 for each row execute function student_education_bots_private.queue_encouragement();

-- The existing commenter notification function remains unchanged for human
-- replies and explicit #سؤال_البوت interactions. A private server-created
-- reply receipt suppresses only the automated encouragement's push path.
create or replace function public.student_notify_comment_v16()
returns trigger language plpgsql security definer set search_path='' as $$
declare target_user uuid; n text; k text;
begin
  if new.parent_id is not null and exists(
   select 1 from student_education_bots_private.encouragement_queue q
   where q.reply_id=new.id and q.parent_comment_id=new.parent_id and q.bot_id=new.user_id and q.post_id=new.post_id
  ) then return new;end if;
  if new.parent_id is not null then select user_id into target_user from public.comments where id=new.parent_id; k:='comment_reply';
  else select user_id into target_user from public.posts where id=new.post_id; k:='comment'; end if;
  if target_user is null or target_user=new.user_id then return new; end if;
  n:=public.student_actor_name_v16(new.user_id);
  insert into public.notifications(user_id,actor_id,title,body,kind,link,audience,is_broadcast,is_read,metadata)
  values(target_user,new.user_id,case when k='comment_reply' then 'رد على تعليقك' else 'تعليق جديد' end,
    coalesce(n,'مستخدم')||case when k='comment_reply' then ' رد على تعليقك.' else ' علّق على منشورك.' end,
    k,'post/'||new.post_id||'/comment/'||new.id,'all',false,false,
    jsonb_build_object('target_type','post','target_id',new.post_id,'post_id',new.post_id,'comment_id',new.id));
  return new;
end $$;

create or replace function student_education_bots_private.run_encouragement()
returns jsonb language plpgsql security definer set search_path='' as $$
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
end $$;
revoke all on function student_education_bots_private.run_encouragement(),student_education_bots_private.encouragement_allowed() from public,anon,authenticated,service_role;
commit;

-- Staged ONLY. No bot accounts, posts, or cron jobs are created by this migration.
-- Release separately after approval and test. User-facing bot names explicitly identify automation.
begin;
create schema if not exists student_education_bots_private;
revoke all on schema student_education_bots_private from public,anon,authenticated;

create table if not exists student_education_bots_private.settings(
 id integer primary key check(id=1),
 daily_post_cap integer not null default 5 check(daily_post_cap between 1 and 5)
);
insert into student_education_bots_private.settings(id) values(1) on conflict do nothing;
alter table student_education_bots_private.settings enable row level security;
create table if not exists student_education_bots_private.registry(
 slot smallint primary key check(slot between 1 and 50),
 user_id uuid unique not null references public.profiles(id) on delete cascade,
 level text not null check(level in('A1','A2','B1','B2','C1')),
 name text not null check(name like 'بوت تعليمي • %'),
 enabled boolean not null default true
);
create table if not exists student_education_bots_private.daily_posts(
 day date not null,
 slot smallint not null references student_education_bots_private.registry(slot),
 vocabulary_id uuid not null,
 post_id uuid not null,
 normalized_word text not null unique,
 primary key(day,slot)
);
create table if not exists student_education_bots_private.follow_requests(
 user_id uuid not null references public.profiles(id) on delete cascade,
 bot_id uuid not null references student_education_bots_private.registry(user_id) on delete cascade,
 created_at timestamptz not null default now(),
 completed_at timestamptz,
 primary key(user_id,bot_id)
);
create table if not exists student_education_bots_private.answers(
 post_id uuid primary key,
 comment_id uuid not null,
 day date not null,
 user_id uuid not null
);
alter table student_education_bots_private.registry enable row level security;
alter table student_education_bots_private.daily_posts enable row level security;
alter table student_education_bots_private.follow_requests enable row level security;
alter table student_education_bots_private.answers enable row level security;
revoke all on all tables in schema student_education_bots_private from public,anon,authenticated;

insert into public.student_preview_flags_v1(feature_key,name,description,state) values
 ('education_bots','البوتات التعليمية','حسابات آلية معلنة. نشر 5 دروس يومياً بالتناوب بين 50 بوتاً. لا إعجابات مصطنعة.', 'hidden'),
 ('education_bot_reply','ردود البوت التعليمية','الرد على منشور عام بصيغة #سؤال_البوت word؛ حد خمسة ردود يومياً.', 'hidden'),
 ('education_bot_follow','متابعة تعليمية متبادلة','استجابة لطلب المستخدم الصريح بالفترة اليومية؛ الحسابات العامة فقط.', 'hidden')
on conflict(feature_key) do nothing;

-- Existing owner-only feature management permission and audit log.
create or replace function public.student_education_bot_admin_v1(p_daily_post_cap integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare d date:=(statement_timestamp() at time zone 'Asia/Baghdad')::date;
begin
 perform student_preview_admin_private.require('flags');
 if p_daily_post_cap is not null then
  if p_daily_post_cap not between 1 and 5 then raise exception 'invalid_bot_post_cap';end if;
  update student_education_bots_private.settings set daily_post_cap=p_daily_post_cap where id=1;
  perform student_preview_admin_private.audit('education_bot_cap','feature','education_bots',jsonb_build_object('daily_post_cap',p_daily_post_cap));
 end if;
 return jsonb_build_object('daily_post_cap',(select daily_post_cap from student_education_bots_private.settings where id=1),
   'ready',(select count(*) from student_education_bots_private.registry where enabled),
   'posts_today',(select count(*) from student_education_bots_private.daily_posts where day=d),
   'replies_today',(select count(*) from student_education_bots_private.answers where day=d),
   'followbacks_today',(select count(*) from student_education_bots_private.follow_requests where (completed_at at time zone 'Asia/Baghdad')::date=d));
end $$;
revoke all on function public.student_education_bot_admin_v1(integer) from public,anon,authenticated;
grant execute on function public.student_education_bot_admin_v1(integer) to authenticated;

create or replace function student_education_bots_private.flag(k text)
returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from public.student_preview_flags_v1 where feature_key=k and (state='active' or (state='scheduled' and launch_at<=statement_timestamp())))
$$;
create or replace function student_education_bots_private.bot_uuid(u uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from student_education_bots_private.registry where user_id=u)
 or exists(select 1 from auth.users where id=u and raw_app_meta_data->>'student_bot_slot' ~ '^([1-9]|[1-4][0-9]|50)$')
$$;
-- The canonical referral signup trigger must not allocate referral codes or
-- grant rewards to these nonhuman identities. Original human flow unchanged.
create or replace function student_preview_referral_private.capture_signup()
returns trigger language plpgsql security definer set search_path='' as $$
declare c text; owner_id uuid; mandatory boolean;
begin
 if new.raw_app_meta_data->>'student_bot_slot' ~ '^([1-9]|[1-4][0-9]|50)$' then return new; end if;
 mandatory:=coalesce(new.raw_user_meta_data->>'student_referral_policy','')='v1'
 and student_preview_referral_private.enabled('referral_codes')
 and student_preview_referral_private.enabled('referral_signup');
 if mandatory then
  c:=btrim(coalesce(new.raw_user_meta_data->>'student_referral_code',''));
  if c!~'^[1-9]([0-9]{0,4}|[0-9]{6,18})$' then raise exception 'student_referral_required';end if;
  owner_id:=student_preview_referral_private.inviter(c);
  if owner_id is null or owner_id=new.id then raise exception 'student_referral_invalid';end if;
  insert into student_preview_referral_private.attributions(referred_user,inviter_user,code_at_signup)
  values(new.id,owner_id,c);
 end if;
 begin
  if student_preview_referral_private.enabled('referral_codes') then
   perform student_preview_referral_private.ensure_code(new.id);
  end if;
 exception when others then
  raise warning 'Student referral allocation failed (SQLSTATE %)',sqlstate;
 end;
 return new;
end $$;

-- The bot credential path cannot assign administrative permissions.
create or replace function student_education_bots_private.no_admin_bot()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if student_education_bots_private.bot_uuid(new.user_id) then raise exception 'educational_bots_cannot_be_staff' using errcode='42501';end if;
 return new;
end $$;
drop trigger if exists student_education_bot_no_staff on student_preview_admin_private.staff;
create trigger student_education_bot_no_staff before insert or update on student_preview_admin_private.staff for each row execute function student_education_bots_private.no_admin_bot();
drop trigger if exists student_education_bot_no_admin on public.admin_users;
create trigger student_education_bot_no_admin before insert or update on public.admin_users for each row execute function student_education_bots_private.no_admin_bot();

-- Do not count automated identities/activity as real users or engagement.
-- Separate factual metrics supplement the existing administrative dashboard.
create or replace function public.student_education_bot_metrics_v1()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform student_preview_admin_private.require('overview');
 return jsonb_build_object(
 'users',(select count(*) from public.profiles p where not student_education_bots_private.bot_uuid(p.id)),
 'active',(select count(*) from public.profiles p where last_active_at>=now()-interval '5 minutes' and not student_education_bots_private.bot_uuid(p.id)),
 'new',(select count(*) from public.profiles p where created_at>=now()-interval '24 hours' and not student_education_bots_private.bot_uuid(p.id)),
 'bots',(select count(*) from public.profiles p where student_education_bots_private.bot_uuid(p.id)),
 'interactions',(select count(*) from public.post_likes l where l.created_at>=now()-interval '24 hours' and not student_education_bots_private.bot_uuid(l.user_id))+
                (select count(*) from public.comments c where c.created_at>=now()-interval '24 hours' and not student_education_bots_private.bot_uuid(c.user_id))
 );
end $$;
revoke all on function public.student_education_bot_metrics_v1() from public,anon,authenticated;
grant execute on function public.student_education_bot_metrics_v1() to authenticated;

-- Never allow humans to claim a server-reserved bot username. Never turn a
-- registered bot into a verified, privileged, or unlabeled human identity.
create or replace function student_education_bots_private.profile_guard()
returns trigger language plpgsql security definer set search_path='' as $$
declare slot_text text; b student_education_bots_private.registry%rowtype;
begin
 select raw_app_meta_data->>'student_bot_slot' into slot_text from auth.users where id=new.id;
 if lower(coalesce(new.username,'')) ~ '^studentbot_[0-9]+$'
    and (slot_text is null or slot_text !~ '^([1-9]|[1-4][0-9]|50)$' or lower(new.username)<>'studentbot_'||lpad(slot_text,2,'0')) then
    raise exception 'educational_username_reserved' using errcode='42501';
 end if;
 select * into b from student_education_bots_private.registry where user_id=new.id;
 if found and (new.username is distinct from 'studentbot_'||lpad(b.slot::text,2,'0')
     or new.full_name is distinct from b.name or new.display_name is distinct from b.name
     or new.role<>'student' or new.is_verified or new.verification_color is not null
     or new.verification_source is not null) then
   raise exception 'educational_bot_identity_protected' using errcode='42501';
 end if;
 return new;
end $$;
drop trigger if exists zz_student_education_bot_guard on public.profiles;
create trigger zz_student_education_bot_guard before insert or update on public.profiles
 for each row execute function student_education_bots_private.profile_guard();

-- Only an Auth Admin API-created identity carrying trusted app_metadata can be
-- finalized. An accidental colliding real profile/email can never be adopted.
create or replace function public.student_education_bot_provision_info_v1(p_slot integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare u uuid; ready boolean;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'service_only' using errcode='42501';end if;
 if p_slot is null or p_slot not between 1 and 50 then raise exception 'invalid_slot';end if;
 select id into u from auth.users where email='student-bot-'||lpad(p_slot::text,2,'0')||'@studentbot.invalid' and raw_app_meta_data->>'student_bot_slot'=p_slot::text;
 select exists(select 1 from student_education_bots_private.registry r join public.profiles p on p.id=r.user_id
  where r.slot=p_slot and r.user_id=u and p.avatar_url is not null) into ready;
 return jsonb_build_object('id',u,'ready',ready);
end $$;

create or replace function public.student_education_bot_finalize_v1(p_slot integer,p_user uuid,p_avatar text)
returns boolean language plpgsql security definer set search_path='' as $$
declare n text; lv text; existing uuid; expected text;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'service_only' using errcode='42501';end if;
 if p_slot is null or p_slot not between 1 and 50 or not exists(
   select 1 from auth.users where id=p_user and email='student-bot-'||lpad(p_slot::text,2,'0')||'@studentbot.invalid' and raw_app_meta_data->>'student_bot_slot'=p_slot::text
 ) then raise exception 'bad_bot_identity';end if;
 perform pg_advisory_xact_lock(hashtext('student-educational-bot'),p_slot);
 select user_id into existing from student_education_bots_private.registry where slot=p_slot;
 if existing is not null and existing<>p_user then raise exception 'bot_slot_taken';end if;
 expected:=p_user::text||'/educational-bot.svg';
 if p_avatar is distinct from 'https://mlcbixsyizsuxxfjwrym.supabase.co/storage/v1/object/public/avatars/'||expected
 or not exists(select 1 from storage.objects where bucket_id='avatars' and name=expected and nullif(version,'') is not null)
 then raise exception 'bot_avatar_missing';end if;
 lv:=(array['A1','A2','B1','B2','C1'])[(p_slot-1)%5+1];
 n:='بوت تعليمي • '||(array['المفردات','المحادثة','القراءة','الكتابة','القواعد','التعبيرات','الاستماع','الإملاء','مهارات الدراسة','الإنجليزية اليومية'])[(p_slot-1)/5+1]||' '||lv;
 if not exists(select 1 from public.profiles where id=p_user and role='student' and not is_verified and verification_source is null and verification_color is null) then raise exception 'bot_profile_not_safe';end if;
 update public.profiles set username='studentbot_'||lpad(p_slot::text,2,'0'),full_name=n,display_name=n,avatar_url=p_avatar,
  bio='حساب تعليمي آلي تابع إلى Student، وليس شخصاً حقيقياً. ينشر تمارين ومفردات إنجليزية من قاموس التطبيق. لا يرسل رسائل خاصة.',
  account_status='public',profile_completed_at=coalesce(profile_completed_at,now()),account_type_selected=true,
  role_selected_at=coalesce(role_selected_at,now()),favorite_subject='English'
 where id=p_user;
 insert into student_education_bots_private.registry(slot,user_id,level,name) values(p_slot,p_user,lv,n) on conflict(slot) do nothing;
 return true;
end $$;
revoke all on function public.student_education_bot_provision_info_v1(integer),public.student_education_bot_finalize_v1(integer,uuid,text) from public,anon,authenticated;
grant execute on function public.student_education_bot_provision_info_v1(integer),public.student_education_bot_finalize_v1(integer,uuid,text) to service_role;

-- Prevent points for artificial activity or gaming XP through bot content.
-- All original human-to-human and other XP event rules are kept unchanged.
create or replace function student_earned_verification_private.record_xp(u uuid,m text,k text,source uuid)
returns void language plpgsql security definer set search_path='' as $$ begin
 if u is null or k is null or source is null then return;end if;
 if student_education_bots_private.bot_uuid(u) then return;end if;
 if m in('posts','videos','likes','comments') and exists(
   select 1 from public.posts p where p.id=source and student_education_bots_private.bot_uuid(p.user_id)
 ) then return;end if;
 insert into student_earned_verification_private.xp_events(user_id,metric,event_key,source_id,first_at) values(u,m,k,source,clock_timestamp()) on conflict do nothing;
 perform student_earned_verification_private.sync_xp(u,m);
end $$;

-- Service-only pair check. Avoid pretending service calls are authenticated as
-- another user. Respect both block systems and account suspensions.
create or replace function student_education_bots_private.public_pair(a uuid,b uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select a<>b
 and exists(select 1 from auth.users u join public.profiles p on p.id=u.id where p.id=a and p.account_status='public' and (u.banned_until is null or u.banned_until<=now()))
 and exists(select 1 from auth.users u join public.profiles p on p.id=u.id where p.id=b and p.account_status='public' and (u.banned_until is null or u.banned_until<=now()))
 and not exists(select 1 from public.blocks where (blocker_id=a and blocked_id=b) or (blocker_id=b and blocked_id=a))
 and not exists(select 1 from public.chat_blocks where (blocker_id=a and blocked_id=b) or (blocker_id=b and blocked_id=a))
$$;

-- Explicit, separate positive request; normal follow does not itself give a bot
-- permission to reciprocate. No private account requests, no bot DMs.
create or replace function public.student_education_bot_follow_request_v1(p_bot uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();
begin
 if u is null or not public.student_beta_chat_account_allowed()
 or not student_education_bots_private.flag('education_bots') or not student_education_bots_private.flag('education_bot_follow')
 or student_education_bots_private.bot_uuid(u)
 or not exists(select 1 from student_education_bots_private.registry where user_id=p_bot and enabled)
 or not student_education_bots_private.public_pair(u,p_bot)
 or not exists(select 1 from public.follows where follower_id=u and following_id=p_bot)
 then raise exception 'bot_follow_unavailable' using errcode='42501';end if;
 insert into student_education_bots_private.follow_requests(user_id,bot_id) values(u,p_bot) on conflict(user_id,bot_id) do nothing;
 return true;
end $$;
revoke all on function public.student_education_bot_follow_request_v1(uuid) from public,anon,authenticated;
grant execute on function public.student_education_bot_follow_request_v1(uuid) to authenticated;

-- One transaction per run, at most 5 new learning posts / 5 replies / 5 follow
-- requests per Baghdad day. Repeated invocations do not duplicate work.
-- This job must be installed explicitly only after bot provisioning/review.
create or replace function student_education_bots_private.run_daily()
returns jsonb language plpgsql security definer set search_path='' as $$
declare d date:=(statement_timestamp() at time zone 'Asia/Baghdad')::date;
 start_slot integer; cap integer; b record; w record; req record; selected_bot uuid; posted uuid; body text; interactions integer:=0; follows_done integer:=0; posts_done integer:=0;
begin
 if not student_education_bots_private.flag('education_bots') or not student_education_bots_private.flag('community') or not student_education_bots_private.flag('posts') then return jsonb_build_object('enabled',false);end if;
 if not pg_try_advisory_xact_lock(hashtext('student-education-bots-daily')) then return jsonb_build_object('busy',true);end if;
 select daily_post_cap into cap from student_education_bots_private.settings where id=1;
 start_slot:=(((d-date '2027-01-01')*cap)%50+50)%50+1;
 for b in select r.* from student_education_bots_private.registry r join public.profiles p on p.id=r.user_id join auth.users u on u.id=r.user_id
   where r.enabled and p.account_status='public' and (u.banned_until is null or u.banned_until<=now()) order by (r.slot-start_slot+50)%50 limit cap loop
   exit when (select count(*) from student_education_bots_private.daily_posts where day=d)>=cap;
   if exists(select 1 from student_education_bots_private.daily_posts where day=d and slot=b.slot) then continue;end if;
   select v.id,v.word,v.meaning_ar,v.example_en,v.example_ar,v.part_of_speech,v.level into w from public.english_vocabulary v
    where v.is_active and upper(v.level)=b.level and v.source_rank between 1 and 5000
      and length(btrim(v.word)) between 2 and 48 and length(btrim(v.meaning_ar)) between 1 and 200
      and not exists(select 1 from student_education_bots_private.daily_posts p where p.normalized_word=lower(btrim(v.word)))
    order by md5(d::text||':'||b.slot::text||':'||v.id::text) limit 1;
   if not found then continue;end if;
   body:='درس آلي من Student | '||w.level||E'\n'||w.word||' — '||w.meaning_ar;
   if nullif(btrim(w.part_of_speech),'') is not null then body:=body||E'\n'||left(w.part_of_speech,50);end if;
   if nullif(btrim(w.example_en),'') is not null then body:=body||E'\nExample: '||left(w.example_en,300);end if;
   if nullif(btrim(w.example_ar),'') is not null then body:=body||E'\n'||left(w.example_ar,300);end if;
   body:=body||E'\nجرّب استخدام الكلمة في جملة من تأليفك.';
   insert into public.posts(user_id,content,post_type,media_type,moderation_status) values(b.user_id,body,'text','none','approved') returning id into posted;
   insert into student_education_bots_private.daily_posts(day,slot,vocabulary_id,post_id,normalized_word) values(d,b.slot,w.id,posted,lower(btrim(w.word)));
   posts_done:=posts_done+1;
 end loop;
 if student_education_bots_private.flag('education_bot_follow') then
   -- Request receipts survive retries/unfollow. No automatic follow if the
   -- requester stopped following the bot or changed privacy.
   for req in select r.* from student_education_bots_private.follow_requests r join student_education_bots_private.registry rb on rb.user_id=r.bot_id
    where r.completed_at is null and rb.enabled and r.created_at>now()-interval '7 days'
    and student_education_bots_private.public_pair(r.user_id,r.bot_id)
    and exists(select 1 from public.follows f where f.follower_id=r.user_id and f.following_id=r.bot_id)
    and not exists(select 1 from student_education_bots_private.follow_requests past where past.user_id=r.user_id and (past.completed_at at time zone 'Asia/Baghdad')::date=d)
    order by r.created_at limit 20 loop
    exit when (select count(*) from student_education_bots_private.follow_requests where (completed_at at time zone 'Asia/Baghdad')::date=d)>=5;
    if exists(select 1 from student_education_bots_private.follow_requests past where past.user_id=req.user_id and (past.completed_at at time zone 'Asia/Baghdad')::date=d) then continue;end if;
    insert into public.follows(follower_id,following_id) values(req.bot_id,req.user_id) on conflict do nothing;
    update student_education_bots_private.follow_requests set completed_at=clock_timestamp() where user_id=req.user_id and bot_id=req.bot_id;
    follows_done:=follows_done+1;
   end loop;
 end if;
 if student_education_bots_private.flag('education_bot_reply') then
   -- Explicit, narrowly scoped educational question: one vocabulary word only;
   -- no scraping/private posts and no transmission to any external provider.
   for req in select p.id,p.user_id,lower(btrim(substr(p.content,length('#سؤال_البوت ')+1))) term
    from public.posts p join public.profiles prof on prof.id=p.user_id
    where p.deleted_at is null and p.moderation_status='approved' and p.created_at>now()-interval '2 days'
    and prof.account_status='public' and not student_education_bots_private.bot_uuid(p.user_id)
    and p.content ~ '^#سؤال_البوت [A-Za-z][A-Za-z-]{1,39}$'
    and not exists(select 1 from student_education_bots_private.answers a where a.post_id=p.id)
    and not exists(select 1 from student_education_bots_private.answers a where a.user_id=p.user_id and a.day=d)
    order by p.created_at limit 30 loop
    exit when (select count(*) from student_education_bots_private.answers where day=d)>=5;
    if exists(select 1 from student_education_bots_private.answers a where a.user_id=req.user_id and a.day=d) then continue;end if;
    select v.word,v.meaning_ar,v.example_en,v.level into w from public.english_vocabulary v where v.is_active and lower(btrim(v.word))=req.term and v.source_rank between 1 and 5000 and length(btrim(v.meaning_ar)) between 1 and 200 order by v.source_rank,v.id limit 1;
    if not found then continue;end if;
    select r.user_id into selected_bot from student_education_bots_private.registry r where r.enabled and student_education_bots_private.public_pair(r.user_id,req.user_id) order by (r.level=upper(w.level)) desc,r.slot limit 1;
    if selected_bot is null then continue;end if;
    body:='رد تعليمي آلي: '||w.word||' تعني '||w.meaning_ar;
    if nullif(btrim(w.example_en),'') is not null then body:=body||E'\nExample: '||left(w.example_en,300);end if;
    insert into public.comments(post_id,user_id,content) values(req.id,selected_bot,body) returning id into posted;
    insert into student_education_bots_private.answers(post_id,comment_id,day,user_id) values(req.id,posted,d,req.user_id);
    interactions:=interactions+1;
   end loop;
 end if;
 return jsonb_build_object('enabled',true,'posts',posts_done,'replies',interactions,'follow_requests',follows_done);
end $$;
revoke all on all functions in schema student_education_bots_private from public,anon,authenticated;

-- Retain presence/privacy and real-user ranking. Bot avatars are the only
-- exception to owner-upload requirement, and only for the trusted registry.
create or replace function public.student_preview_follow_suggestions_v1(p_limit integer default 12)
returns jsonb language sql stable security definer set search_path='' as $$
 with settings as (
   select exists(select 1 from public.student_preview_flags_v1 where feature_key='verified_priority' and (state='active' or (state='scheduled' and launch_at<=now()))) priority,
     exists(select 1 from public.student_preview_flags_v1 where feature_key='suggestions_complete_profiles' and (state='active' or (state='scheduled' and launch_at<=now()))) complete_only,
     exists(select 1 from public.student_preview_flags_v1 where feature_key='chat_global_presence' and (state='active' or (state='scheduled' and launch_at<=statement_timestamp()))) presence_enabled
 ), me as (
   select * from public.profiles where id=auth.uid()
     and public.student_beta_chat_account_allowed()
 ), candidates as (
   select p.id,p.full_name,p.username,p.avatar_url,p.role,
     coalesce(p.is_verified,false) is_verified,p.verification_color,
     p.account_status='private' is_private,p.created_at,(bot.slot is not null) is_bot,
     (settings.priority and coalesce(p.is_verified,false)) badge_priority,
     case when bot.slot is null and settings.presence_enabled and (p.account_status='public' or exists(
       select 1 from public.follows f where f.follower_id=auth.uid() and f.following_id=p.id))
     then (select max(s.expires_at) from student_preview_games_private.presence s
      where s.user_id=p.id and s.expires_at>statement_timestamp()) end online_until,
     case
       when exists (select 1 from public.follows f where f.follower_id=auth.uid() and f.following_id=p.id) then 'following'
       when exists (select 1 from public.follow_requests r where r.sender_id=auth.uid() and r.receiver_id=p.id and r.status='pending') then 'requested'
       else 'not_following'
     end follow_status,
     case when bot.slot is not null or p.account_status='private' then 0 else
         (case when nullif(trim(p.governorate),'') is not null and lower(trim(p.governorate))=lower(trim(me.governorate)) then 4 else 0 end
       + case when nullif(trim(p.school_name),'') is not null and lower(trim(p.school_name))=lower(trim(me.school_name)) then 3 else 0 end
       + case when nullif(trim(p.university_name),'') is not null and lower(trim(p.university_name))=lower(trim(me.university_name)) then 3 else 0 end
       + case when nullif(trim(p.role),'') is not null and p.role=me.role then 1 else 0 end) end score,
     case when bot.slot is not null then '["بوت تعليمي آلي"]'::jsonb when p.account_status='private' then '[]'::jsonb else
       to_jsonb(array_remove(array[
         case when nullif(trim(p.governorate),'') is not null and lower(trim(p.governorate))=lower(trim(me.governorate)) then 'نفس المحافظة' end,
         case when nullif(trim(p.school_name),'') is not null and lower(trim(p.school_name))=lower(trim(me.school_name)) then 'نفس المدرسة' end,
         case when nullif(trim(p.university_name),'') is not null and lower(trim(p.university_name))=lower(trim(me.university_name)) then 'نفس الجامعة' end,
         case when p.role=me.role then case when p.role='teacher' then 'مدرس' when p.role in ('student','user') then 'طالب' end end
       ]::text[],null)) end common_reasons
   from public.profiles p left join student_education_bots_private.registry bot on bot.user_id=p.id cross join me cross join settings
   where p.id<>auth.uid() and (not student_education_bots_private.bot_uuid(p.id) or (bot.enabled and student_education_bots_private.flag('education_bots'))) and
     (nullif(trim(p.username),'') is not null or nullif(trim(p.full_name),'') is not null)
     and not coalesce(public.student_is_blocked_with(p.id),true)
     and (not settings.complete_only or (
       length(btrim(coalesce(p.full_name,'')))>=2
       and p.avatar_url like ('https://mlcbixsyizsuxxfjwrym.supabase.co/storage/v1/object/public/avatars/'||p.id::text||'/%')
       and exists (select 1 from storage.objects o
         where o.bucket_id='avatars'
           and o.name=substring(p.avatar_url from length('https://mlcbixsyizsuxxfjwrym.supabase.co/storage/v1/object/public/avatars/')+1)
           and (coalesce(o.owner_id,o.owner::text)=p.id::text or (bot.enabled and o.name=p.id::text||'/educational-bot.svg'))
           and nullif(o.version,'') is not null)
     ))
 ), numbered as (
   select *, row_number() over(partition by is_bot order by (follow_status='following'),badge_priority desc,score desc,
    case when is_bot then md5((statement_timestamp() at time zone 'Asia/Baghdad')::date::text||id::text||auth.uid()::text) else null end,created_at desc,id) position
   from candidates
 ), ranked as (
   select * from numbered where not is_bot or position<=2
   order by (follow_status='following'),
    (case when is_bot then 3+position*2-0.5 else position end),id
   limit greatest(1,least(coalesce(p_limit,12),24))
 )
 select coalesce(jsonb_agg(to_jsonb(ranked)-'score'-'created_at'-'badge_priority'-'position'
   order by (follow_status='following'),(case when is_bot then 3+position*2-0.5 else position end),id),'[]'::jsonb)
 from ranked;
$$;

revoke all on function public.student_preview_follow_suggestions_v1(integer) from public,anon,authenticated;
grant execute on function public.student_preview_follow_suggestions_v1(integer) to authenticated;


commit;

-- OTA53: stagger explicitly labeled educational service accounts using two private
-- batch receipts per Baghdad day. No user roles, moderation triggers, or XP are altered.
begin;
create table if not exists student_education_bots_private.post_batches(
 day date not null,
 batch smallint not null check(batch in(0,1)),
 posts smallint not null default 0 check(posts between 0 and 5),
 primary key(day,batch)
);
alter table student_education_bots_private.post_batches enable row level security;
revoke all on student_education_bots_private.post_batches from public,anon,authenticated,service_role;
create or replace function student_education_bots_private.run_batch(p_batch integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare d date:=(statement_timestamp() at time zone 'Asia/Baghdad')::date;
 start_slot integer; cap integer; remaining integer; batch_cap integer; previous_claim text; b record; w record; req record; selected_bot uuid; posted uuid; body text; interactions integer:=0; follows_done integer:=0; posts_done integer:=0;
begin
 if p_batch not in (0,1) or p_batch is null then raise exception 'invalid_bot_batch';end if;
 if auth.uid() is not null then raise exception 'bot_job_requires_server_context' using errcode='42501';end if;
 if not student_education_bots_private.flag('education_bots') or not student_education_bots_private.flag('community') or not student_education_bots_private.flag('posts') then return jsonb_build_object('enabled',false);end if;
 if not pg_try_advisory_xact_lock(hashtext('student-education-bots-daily')) then return jsonb_build_object('busy',true);end if;
 select daily_post_cap into cap from student_education_bots_private.settings where id=1;
 -- Morning handles two of the default five lessons; evening handles the remaining three.
 -- Keep the administrator's existing 1–5 daily cap, including explicit lower limits.
 select greatest(0,cap-count(*)::integer) into remaining from student_education_bots_private.daily_posts where day=d;
 batch_cap:=case when p_batch=0 then least(remaining,case when cap>=4 then 2 else cap end) else remaining end;
 if batch_cap>0 and not exists(select 1 from student_education_bots_private.post_batches where day=d and batch=p_batch) then
 insert into student_education_bots_private.post_batches(day,batch) values(d,p_batch);
 start_slot:=(((d-date '2027-01-01')*cap)%50+50)%50+1;
 for b in select r.* from student_education_bots_private.registry r join public.profiles p on p.id=r.user_id join auth.users u on u.id=r.user_id
   where r.enabled and p.account_status='public' and (u.banned_until is null or u.banned_until<=now())
   and p.username='studentbot_'||lpad(r.slot::text,2,'0') and p.role='student' and p.full_name=r.name and not p.is_verified
   and u.raw_app_meta_data->>'student_bot_slot'=r.slot::text
   order by (r.slot-start_slot+50)%50 limit cap loop
   exit when posts_done>=batch_cap or (select count(*) from student_education_bots_private.daily_posts where day=d)>=cap;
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
   -- Existing moderator enforces auth.uid() = new.user_id even for text-only posts.
   -- Supply ONLY the already validated service identity in a transaction-local claim;
   -- don't alter the policy, impersonate humans, or expose any token/RPC.
   previous_claim:=current_setting('request.jwt.claim.sub',true);
   perform set_config('request.jwt.claim.sub',b.user_id::text,true);
   insert into public.posts(user_id,content,post_type,media_type,moderation_status) values(b.user_id,body,'text','none','approved') returning id into posted;
   perform set_config('request.jwt.claim.sub',coalesce(previous_claim,''),true);
   insert into student_education_bots_private.daily_posts(day,slot,vocabulary_id,post_id,normalized_word) values(d,b.slot,w.id,posted,lower(btrim(w.word)));
   posts_done:=posts_done+1;
 end loop;
 update student_education_bots_private.post_batches set posts=posts_done where day=d and batch=p_batch;
 end if;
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

revoke all on function student_education_bots_private.run_batch(integer) from public,anon,authenticated,service_role;
create or replace function student_education_bots_private.run_daily()
returns jsonb language sql security definer set search_path='' as $$
 select student_education_bots_private.run_batch(case when extract(hour from statement_timestamp() at time zone 'Asia/Baghdad')<12 then 0 else 1 end)
$$;
revoke all on function student_education_bots_private.run_daily() from public,anon,authenticated,service_role;
update public.student_preview_flags_v1
set description='حسابات آلية معلنة. خمس دروس يومياً افتراضياً: درسان صباحاً وثلاثة مساءً بالتناوب بين 50 بوتاً. الحد قابل للتعديل من الإدارة.'
where feature_key='education_bots';
commit;

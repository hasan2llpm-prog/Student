// Actual isolated PostgreSQL WASM fixture. Never connects to production.
// npm install --prefix /tmp/student-bot-sql --ignore-scripts @electric-sql/pglite@0.3.14
// BOT_PGLITE=/tmp/student-bot-sql/node_modules/@electric-sql/pglite/dist/index.js node production-migration/test-student-education-bots-local.mjs
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {makeBotAvatar} from '../backend-preview/functions/student-education-bots/avatar.mjs'
const {PGlite}=await import(process.env.BOT_PGLITE||'@electric-sql/pglite')
const db=new PGlite()
await db.exec(`
 create role anon;create role authenticated;create role service_role;
 create schema auth;create schema storage;create schema student_preview_games_private;
 create schema student_earned_verification_private;create schema student_preview_admin_private; create schema student_preview_referral_private;
 create function auth.uid() returns uuid language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),nullif(current_setting('app.user',true),''))::uuid$$;
 create function auth.role() returns text language sql stable as $$select current_setting('app.role',true)$$;
 create table auth.users(id uuid primary key default gen_random_uuid(),email text unique,raw_app_meta_data jsonb,banned_until timestamptz);
 create table storage.objects(bucket_id text,name text,version text,owner_id text,owner uuid);
 create table public.admin_users(user_id uuid);create table student_preview_admin_private.staff(user_id uuid);create table public.post_likes(post_id uuid,user_id uuid,created_at timestamptz default now());
 create table public.profiles(id uuid primary key references auth.users(id),username text unique,full_name text,display_name text,avatar_url text,bio text,role text not null default 'student',is_verified boolean not null default false,verification_color text,verification_source text,account_status text default 'public',created_at timestamptz default now(),governorate text,school_name text,university_name text,last_active_at timestamptz,profile_completed_at timestamptz,account_type_selected boolean default false,role_selected_at timestamptz,favorite_subject text);
 create table public.posts(id uuid primary key default gen_random_uuid(),user_id uuid,content text,post_type text,media_type text,moderation_status text default 'approved',deleted_at timestamptz,created_at timestamptz default now());
 create function public.require_post_owner() returns trigger language plpgsql as $$begin if auth.uid() is null then raise exception 'not_authenticated';end if;if new.user_id<>auth.uid() then raise exception 'owner_mismatch';end if;return new;end$$;
 create trigger real_post_moderation before insert on public.posts for each row execute function public.require_post_owner();
 create table public.comments(id uuid primary key default gen_random_uuid(),post_id uuid,user_id uuid,content text,created_at timestamptz default now(),parent_id uuid,deleted_at timestamptz);
 create table public.notifications(id uuid default gen_random_uuid(),user_id uuid,actor_id uuid,title text,body text,kind text,link text,audience text,is_broadcast boolean,is_read boolean,metadata jsonb);
 create function public.student_actor_name_v16(u uuid) returns text language sql as $$ select full_name from public.profiles where id=u $$;
 create function public.student_notify_comment_v16() returns trigger language plpgsql as $$begin return new;end$$;
 create trigger trg_student_comment_notification_v16 after insert on public.comments for each row execute function public.student_notify_comment_v16();
 create table public.follows(follower_id uuid,following_id uuid,primary key(follower_id,following_id));
 create table public.follow_requests(sender_id uuid,receiver_id uuid,status text);
 create table public.blocks(blocker_id uuid,blocked_id uuid);create table public.chat_blocks(blocker_id uuid,blocked_id uuid);
 create table student_preview_games_private.presence(user_id uuid,expires_at timestamptz);
 create function public.student_beta_chat_account_allowed() returns boolean language sql as $$select auth.uid() is not null$$;
 create function public.student_is_blocked_with(p_other_user uuid) returns boolean language sql as $$select exists(select 1 from public.blocks where (blocker_id=auth.uid() and blocked_id=p_other_user) or (blocker_id=p_other_user and blocked_id=auth.uid()))$$;
 create table public.student_preview_flags_v1(feature_key text primary key,name text,state text,description text,launch_at timestamptz);
 insert into public.student_preview_flags_v1 values('community','community','active','',null),('posts','posts','active','',null),('suggestions_complete_profiles','complete','active','',null);
 create table public.english_vocabulary(id uuid default gen_random_uuid(),word text,meaning_ar text,example_en text,example_ar text,level text,part_of_speech text,is_active boolean default true,source_rank integer);
 insert into public.english_vocabulary(word,meaning_ar,example_en,level,part_of_speech,source_rank)
 select 'sample'||n,'مثال','Example sentence.','A1','noun',n from generate_series(1,40) n;
 insert into public.english_vocabulary(word,meaning_ar,level,source_rank)
 values ('help','مساعدة','A1',41),('assist','يساعد','A2',42),('learn','يتعلم','B1',43),('study','يدرس','B2',44),('retain','يحتفظ','C1',45);
 create table student_earned_verification_private.xp_events(user_id uuid,metric text,event_key text,source_id uuid,first_at timestamptz,unique(user_id,metric,event_key));
 create function student_earned_verification_private.sync_xp(uuid,text) returns void language sql as $$select$$;
 create function student_preview_admin_private.require(text) returns void language plpgsql as $$begin if auth.role()<>'owner' then raise exception 'admin_required';end if;end$$;
 create function student_preview_admin_private.audit(text,text,text,jsonb) returns void language sql as $$select$$;
`)
await db.exec(await readFile(new URL('./student-education-bots-v1.sql',import.meta.url),'utf8'))
await db.exec(await readFile(new URL('./student-education-bots-staggered.sql',import.meta.url),'utf8'))
await db.exec(await readFile(new URL('./student-education-bot-encouragement.sql',import.meta.url),'utf8'))
const sql=(q,args=[])=>db.query(q,args).then(x=>x.rows)
const one=async(q,args=[])=>Object.values((await sql(q,args))[0])[0]
assert.equal(await one('select count(*)::int from student_education_bots_private.registry'),0)
assert.deepEqual(await one("select student_education_bots_private.run_daily()"),{enabled:false})
await db.exec("select set_config('app.role','service_role',false)")
const avatars=new Set()
for(let slot=1;slot<=50;slot++){
 const email='student-bot-'+String(slot).padStart(2,'0')+'@studentbot.invalid'
 const id=await one("insert into auth.users(email,raw_app_meta_data) values($1,jsonb_build_object('student_bot_slot',$2::text)) returning id",[email,slot])
 await sql("insert into public.profiles(id,full_name) values($1,'بوت تعليمي • قيد الإعداد')",[id])
 await sql("insert into storage.objects(bucket_id,name,version) values('avatars',$1,'v1')",[id+'/educational-bot.svg'])
 assert.equal(await one('select public.student_education_bot_finalize_v1($1,$2,$3)',[slot,id,'https://mlcbixsyizsuxxfjwrym.supabase.co/storage/v1/object/public/avatars/'+id+'/educational-bot.svg']),true)
 const status=await one('select public.student_education_bot_provision_info_v1($1)',[slot]);assert.equal(status.ready,true)
 const svg=makeBotAvatar(slot);assert.match(svg,/^<svg/);assert.match(svg,/BOT /);assert(!svg.includes('<script'));avatars.add(svg)
}
assert.equal(avatars.size,50)
assert.equal(await one("select count(*)::int from public.profiles where full_name like 'بوت تعليمي • %' and not is_verified and profile_completed_at is not null and avatar_url is not null"),50)
const bot=await one('select user_id from student_education_bots_private.registry where slot=1')
await assert.rejects(sql('update public.profiles set is_verified=true where id=$1',[bot]),/educational_bot_identity_protected/)
await assert.rejects(sql('insert into public.admin_users values($1)',[bot]),/educational_bots_cannot_be_staff/)
const user=await one("insert into auth.users(email) values('local@example.invalid') returning id")
await assert.rejects(sql("insert into public.profiles(id,username) values($1,'studentbot_01')",[user]),/educational_username_reserved/)
await sql("insert into public.profiles(id,username,full_name,avatar_url) values($1,'test_student','طالب اختبار',$2)",[user,'https://mlcbixsyizsuxxfjwrym.supabase.co/storage/v1/object/public/avatars/'+user+'/photo.jpg'])
await sql("insert into storage.objects values('avatars',$1,'v1',$2,null)",[user+'/photo.jpg',user])
await sql("select set_config('app.user',$1,false),set_config('app.role','authenticated',false)",[user])
assert.equal((await one('select public.student_preview_follow_suggestions_v1(12)')).length,0)
await assert.rejects(sql('select public.student_education_bot_provision_info_v1(1)'),/service_only/)
await assert.rejects(sql('select public.student_education_bot_admin_v1(2)'),/admin_required/)
await db.exec("update public.student_preview_flags_v1 set state='active' where feature_key in('education_bots','education_bot_reply','education_bot_follow')")
const suggestions=await one('select public.student_preview_follow_suggestions_v1(12)')
assert.equal(suggestions.length,2)
assert(suggestions.every(x=>x.is_bot&&!x.is_verified&&x.common_reasons[0]==='بوت تعليمي آلي'&&x.online_until==null))
await assert.rejects(sql('select public.student_education_bot_follow_request_v1($1)',[bot]),/bot_follow_unavailable/)
await sql('insert into public.follows values($1,$2)',[user,bot])
assert.equal(await one('select public.student_education_bot_follow_request_v1($1)',[bot]),true)
await sql("insert into public.posts(user_id,content) values($1,'#سؤال_البوت help')",[user])
await db.exec("select set_config('app.role','owner',false)")
assert.equal((await one('select public.student_education_bot_admin_v1(5)')).daily_post_cap,5)
await assert.rejects(sql('select public.student_education_bot_admin_v1(50)'),/invalid_bot_post_cap/)
const counts=await one('select public.student_education_bot_metrics_v1()');assert.equal(counts.users,1);assert.equal(counts.bots,50)
await assert.rejects(sql('select student_education_bots_private.run_batch(0)'),/bot_job_requires_server_context/)
await db.exec("select set_config('app.user','',false)")
assert.equal(await one("select has_function_privilege('authenticated','student_education_bots_private.run_batch(integer)','EXECUTE')"),false)
assert.equal(await one("select has_function_privilege('authenticated','student_education_bots_private.run_daily()','EXECUTE')"),false)
assert.equal(await one("select has_table_privilege('authenticated','student_education_bots_private.post_batches','SELECT')"),false)
const run=await one('select student_education_bots_private.run_batch(0)')
assert.equal(run.posts,2);assert.equal(run.replies,1);assert.equal(run.follow_requests,1)
assert.equal(await one('select auth.uid()'),null)
assert.deepEqual(await one('select student_education_bots_private.run_batch(0)'),{enabled:true,posts:0,replies:0,follow_requests:0})
assert.deepEqual(await one('select student_education_bots_private.run_batch(1)'),{enabled:true,posts:3,replies:0,follow_requests:0})
assert.deepEqual(await one('select student_education_bots_private.run_batch(1)'),{enabled:true,posts:0,replies:0,follow_requests:0})
assert.equal(await one('select count(distinct slot)::int from student_education_bots_private.daily_posts'),5)
assert.equal(await one('select count(distinct normalized_word)::int from student_education_bots_private.daily_posts'),5)
assert.equal(await one('select auth.uid()'),null)
await sql("select set_config('app.user',$1,false)",[user])
assert.equal(await one('select count(*)::int from public.follows where follower_id=$1 and following_id=$2',[bot,user]),1)
assert.equal(await one('select count(*)::int from public.comments'),1)
const botPost=await one("select id from public.posts where user_id<>$1 limit 1",[user])
await sql("select student_earned_verification_private.record_xp($1,'likes','bot-content',$2)",[user,botPost])
await sql("select student_earned_verification_private.record_xp($1,'posts','bot-content',$2)",[bot,botPost])
assert.equal(await one('select count(*)::int from student_earned_verification_private.xp_events'),0)
const post=await one("insert into public.posts(user_id,content) values($1,'Human-authored content') returning id",[user])
await sql("select student_earned_verification_private.record_xp($1,'posts','human-content',$2)",[user,post])
assert.equal(await one('select count(*)::int from student_earned_verification_private.xp_events'),1)
await db.exec("update public.student_preview_flags_v1 set state='hidden' where feature_key='education_bots'")
await db.exec("select set_config('app.user','',false)")
assert.deepEqual(await one('select student_education_bots_private.run_daily()'),{enabled:false})
await sql("select set_config('app.user',$1,false)",[user])
assert.equal((await one('select public.student_preview_follow_suggestions_v1(12)')).length,0)

await db.exec("update public.student_preview_flags_v1 set state='active' where feature_key in ('education_bots','education_bot_encouragement')")
const owner=await one('select user_id from public.posts where id=$1',[botPost])
assert.notEqual(owner,user)
const parent=await one("insert into public.comments(post_id,user_id,content) values($1,$2,'Thanks for the lesson') returning id",[botPost,user])
assert.equal(await one('select count(*)::int from student_education_bots_private.encouragement_queue'),1)
const anotherPost=await one("insert into public.posts(user_id,content) values($1,'My own post') returning id",[user])
await sql("insert into public.comments(post_id,user_id,content) values($1,$2,'Not a bot post')",[anotherPost,user])
await sql("insert into public.comments(post_id,user_id,parent_id,content) values($1,$2,$3,'Nested comment')",[botPost,user,parent])
assert.equal(await one('select count(*)::int from student_education_bots_private.encouragement_queue'),1)
await assert.rejects(sql('select student_education_bots_private.run_encouragement()'),/bot_job_requires_server_context/)
await db.exec("select set_config('app.user','',false)")
assert.equal(await one("select has_function_privilege('authenticated','student_education_bots_private.run_encouragement()','EXECUTE')"),false)
assert.equal(await one("select has_table_privilege('authenticated','student_education_bots_private.encouragement_queue','SELECT')"),false)
assert.deepEqual(await one('select student_education_bots_private.run_encouragement()'),{enabled:true,replies:1,skipped:0,errors:0})
const reply=(await sql("select id,user_id,content,parent_id from public.comments where parent_id=$1 and user_id=$2",[parent,owner]))[0]
assert.equal(reply.user_id,owner);assert.equal(reply.parent_id,parent);assert.match(reply.content,/^تشجيع آلي من Student:/)
assert.equal(await one("select count(*)::int from public.notifications where metadata->>'comment_id'=$1",[reply.id]),0)
assert.deepEqual(await one('select student_education_bots_private.run_encouragement()'),{enabled:true,replies:0,skipped:0,errors:0})
await sql("select set_config('app.user',$1,false)",[user])
await sql("insert into public.comments(post_id,user_id,parent_id,content) values($1,$2,$3,'Reply to bot feedback')",[botPost,user,reply.id])
assert.equal(await one('select count(*)::int from student_education_bots_private.encouragement_queue'),1)
await sql("select set_config('app.user',$1,false)",[owner])
await sql("insert into public.comments(post_id,user_id,content) values($1,$2,'Bot cannot enqueue its own comments')",[botPost,owner])
assert.equal(await one('select count(*)::int from student_education_bots_private.encouragement_queue'),1)
await sql("select set_config('app.user',$1,false)",[user])
// Existing role/visibility rules: private and blocked students never receive replies.
await sql("update public.profiles set account_status='private' where id=$1",[user])
await sql("insert into public.comments(post_id,user_id,content) values($1,$2,'Private comment')",[botPost,user])
await sql("update public.profiles set account_status='public' where id=$1",[user])
await sql("insert into public.blocks values($1,$2)",[user,owner])
await sql("insert into public.comments(post_id,user_id,content) values($1,$2,'Blocked comment')",[botPost,user])
await sql("delete from public.blocks where blocker_id=$1 and blocked_id=$2",[user,owner])
assert.equal(await one('select count(*)::int from student_education_bots_private.encouragement_queue'),1)
const toBlock=await one("insert into public.comments(post_id,user_id,content) values($1,$2,'Block before delivery') returning id",[botPost,user])
await sql("insert into public.chat_blocks values($1,$2)",[user,owner])
await db.exec("select set_config('app.user','',false)")
assert.deepEqual(await one('select student_education_bots_private.run_encouragement()'),{enabled:true,replies:0,skipped:1,errors:0})
await sql("delete from public.chat_blocks where blocker_id=$1 and blocked_id=$2",[user,owner])
await sql("select set_config('app.user',$1,false)",[user])
for(let i=0;i<4;i++)await sql("insert into public.comments(post_id,user_id,content) values($1,$2,'Practice comment '||$3::text)",[botPost,user,i])
assert.equal(await one('select count(*)::int from student_education_bots_private.encouragement_queue where completed_at is null'),3)
await db.exec("select set_config('app.user','',false)")
assert.deepEqual(await one('select student_education_bots_private.run_encouragement()'),{enabled:true,replies:2,skipped:1,errors:0})
assert.equal(await one("select count(*)::int from student_education_bots_private.encouragement_queue where outcome='replied'"),3)
await sql("select student_earned_verification_private.record_xp($1,'comments','encourage-no-xp',$2)",[owner,reply.id])
assert.equal(await one('select count(*)::int from student_earned_verification_private.xp_events'),1)
await db.exec("update public.student_preview_flags_v1 set state='hidden' where feature_key='education_bot_encouragement'")
assert.deepEqual(await one('select student_education_bots_private.run_encouragement()'),{enabled:false})
await sql("select set_config('app.user',$1,false)",[user])
await sql("insert into public.comments(post_id,user_id,content) values($1,$2,'Flag disabled')",[botPost,user])
assert.equal(await one('select count(*)::int from student_education_bots_private.encouragement_queue where completed_at is null'),0)

await db.close()
console.log('PASS: active educational bots, real parent reply, safe queue, flags, no notification from automated encouragement, idempotency, caps, block/privacy, no XP, existing jobs preserved')

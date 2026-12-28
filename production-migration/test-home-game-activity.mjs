// Local isolated PostgreSQL/WASM test. No network, credentials or production writes.
// Set STUDENT_PGLITE to the installed @electric-sql/pglite dist/index.js.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {pathToFileURL} from 'node:url'
const pkg=process.env.STUDENT_PGLITE
const {PGlite}=await import(pkg?pathToFileURL(pkg).href:'@electric-sql/pglite')
const read=name=>fs.readFileSync(new URL(name,import.meta.url),'utf8')
const db=new PGlite()
const id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0')
const alice=id(1),bob=id(2),viewer=id(3),privateUser=id(4),banned=id(5),late=id(6),blocked=id(7),nonconsenting=id(8),tie=id(9)
const as=async u=>{await db.exec('reset role;set role authenticated;');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[u])}
const rows=async()=> (await db.query('select * from public.student_preview_recent_game_wins_v1()')).rows
const preference=async()=> (await db.query('select public.student_preview_game_activity_preference_v1() as j')).rows[0].j
const share=async v=> (await db.query('select public.student_preview_game_set_activity_shared_v1($1) as j',[v])).rows[0].j
await db.exec(`
create role anon;create role authenticated;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
grant usage on schema auth to authenticated,anon;
create table auth.users(id uuid primary key,banned_until timestamptz);
create table public.profiles(id uuid primary key references auth.users, full_name text,username text,account_status text);
create table public.student_preview_flags_v1(feature_key text primary key,name text,description text,state text,launch_at timestamptz);
create table public.test_blocks(a uuid,b uuid);
create function public.student_is_blocked_with(other uuid) returns boolean language sql stable as $$select exists(select 1 from public.test_blocks where (a=auth.uid() and b=other) or (a=other and b=auth.uid()))$$;
create publication supabase_realtime;
`)
for(const [uid,name,user,status] of [[alice,'علي','alice','public'],[bob,'بوب','bob','public'],[viewer,'مشاهد','viewer','public'],[privateUser,'خاص','private','private'],[banned,'محظور','banned','public'],[late,'متأخر','late','public'],[blocked,'حساب محجوب','blocked','public'],[nonconsenting,'لم يوافق','nonconsent','public'],[tie,'تعادل','tie','public']]){
 await db.query('insert into auth.users(id) values($1)',[uid]);await db.query('insert into public.profiles values($1,$2,$3,$4)',[uid,name,user,status])
}
await db.exec(read('preview-games-multiplayer.sql'))
await db.exec(read('student-home-news-ticker.sql'))
await db.exec(read('student-home-game-activity.sql'))
await as(alice);assert.deepEqual(await preference(),{eligible:true,shared:false});assert.deepEqual(await share(true),{eligible:true,shared:true});assert.deepEqual(await share(true),{eligible:true,shared:true});
await as(privateUser);assert.deepEqual(await preference(),{eligible:false,shared:false});await assert.rejects(share(true),/game_activity_public_only/)
await as(banned);await share(true);await as(blocked);await share(true);await as(tie);await share(true)
await db.exec('reset role')
for(let i=0;i<10;i++)await db.query('insert into public.student_preview_game_questions_v1(mode,question) values($1,$2)', ['duel',{prompt:'Question '+i,options:['right','wrong'],correct:0,word:'right',meaning:'صحيح',kind:'choice',seconds:15}])
await as(alice)
const invite=(await db.query("select public.student_preview_game_invite_v1('duel','bob') as j")).rows[0].j
await assert.rejects(db.query("update public.student_preview_game_matches_v1 set inviter_score=10 where id=$1",[invite.id]),/permission denied/)
await as(bob);await db.query("select public.student_preview_game_respond_v1($1,'accept')",[invite.id])
for(let i=0;i<10;i++){
 await as(alice);await db.query("select public.student_preview_game_answer_v1($1,$2,'0')",[invite.id,i])
 await as(bob);await db.query("select public.student_preview_game_answer_v1($1,$2,'1')",[invite.id,i])
}
await db.exec('reset role')
// Simulate historical, admin-only match records for privacy and eligibility edge cases.
async function match(a,b,score1,score2,answered1=10,answered2=10,age='1 second',status='finished',started=true){
 await db.query(`insert into public.student_preview_game_matches_v1(mode,status,inviter_id,invitee_id,inviter_name,invitee_name,inviter_score,invitee_score,inviter_answered,invitee_answered,invite_expires_at,starts_at,ends_at,updated_at)
 values('duel',$3,$1,$2,'not returned','not returned',$4,$5,$6,$7,now(),case when $9 then now()-interval '10 minutes' end,case when $9 then now()-interval '8 minutes' end,now()-$8::interval)`,[a,b,status,score1,score2,answered1,answered2,age,started])
}
await match(alice,bob,4,1,5,5,'0 seconds') // dedupe, latest winner
await match(banned,bob,4,1);await db.query("update auth.users set banned_until=now()+interval '1 day' where id=$1",[banned])
await match(privateUser,bob,4,1)
await match(late,bob,4,1,10,10,'2 minutes')
await match(blocked,bob,4,1);await db.query('insert into public.test_blocks values($1,$2)',[blocked,viewer])
await match(nonconsenting,bob,4,1)
await match(tie,bob,4,4)
await match(tie,bob,4,0,4,0)
await match(tie,bob,5,1,5,5,'7 hours')
await match(tie,bob,6,1,6,6,'1 second','active')
await match(tie,bob,6,1,6,6,'1 second','finished',false)
await as(late);await share(true) // previous result must remain private
await as(viewer)
assert.deepEqual(await rows(),[{winner_name:'علي',mode:'duel',opponent_kind:'friend'}])
await db.exec('reset role;set role anon')
await assert.rejects(rows(),/permission denied/)
await db.exec('reset role')
await db.query("update public.profiles set account_status='private' where id=$1",[alice])
await db.query("update public.profiles set account_status='public' where id=$1",[alice])
await as(alice);assert.deepEqual(await preference(),{eligible:true,shared:false})
await as(viewer);assert.deepEqual(await rows(),[])
await as(alice);await share(true)
await db.exec('reset role');await match(alice,bob,10,4,10,10,'0 seconds')
await as(viewer);assert.deepEqual(await rows(),[{winner_name:'علي',mode:'duel',opponent_kind:'friend'}])
await db.exec("reset role;update public.student_preview_flags_v1 set state='hidden' where feature_key='home_news_ticker'")
await as(viewer);assert.deepEqual(await rows(),[])
await db.exec("reset role;update public.student_preview_flags_v1 set state='active' where feature_key='home_news_ticker'")
await as(viewer);assert.deepEqual(await rows(),[{winner_name:'علي',mode:'duel',opponent_kind:'friend'}])
await db.exec("reset role;update public.student_preview_flags_v1 set state='hidden' where feature_key='home_game_activity'")
await as(viewer);assert.deepEqual(await rows(),[])
await assert.rejects(share(true),/game_activity_disabled/)
await as(alice);assert.deepEqual(await share(false),{eligible:true,shared:false})
await db.close()
console.log('PASS: actual friend round RPCs, anti-forgery ACL, opt-in, no late consent, private/revoked/public, blocked/banned, no tie/unfinished/no-show/stale, dedupe and admin flag')

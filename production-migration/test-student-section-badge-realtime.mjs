import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
const {PGlite}=await import(process.env.STUDENT_PGLITE?pathToFileURL(process.env.STUDENT_PGLITE).href:'@electric-sql/pglite');const db=new PGlite()
try{
 await db.exec(`
 create role anon;create role authenticated;create schema auth;grant usage on schema auth to authenticated;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create schema student_section_badge_private;create schema student_reels_v2_private;
 create table public.profiles(id uuid primary key,account_status text);
 insert into public.profiles values('00000000-0000-0000-0000-000000000001','public'),('00000000-0000-0000-0000-000000000002','private');
 create table student_reels_v2_private.reels(id int primary key,user_id uuid,state text,review_pending bool);
 create table public.posts(id int primary key,user_id uuid,moderation_status text,deleted_at timestamptz);
 `)
 await db.exec(readFileSync(new URL('../supabase/student-migrations/202612290724_student_section_badge_realtime.sql',import.meta.url),'utf8'))
 const revision=async()=>Number((await db.query('select revision from public.student_section_badge_signal_v1')).rows[0].revision)
 assert.equal(await revision(),0)
 await db.exec("insert into student_reels_v2_private.reels values(1,'00000000-0000-0000-0000-000000000001','pending',false),(2,'00000000-0000-0000-0000-000000000002','ready',false)")
 assert.equal(await revision(),0)
 await db.exec("update student_reels_v2_private.reels set state='ready' where id=1");assert.equal(await revision(),1)
 await db.exec("update student_reels_v2_private.reels set review_pending=true where id=1");assert.equal(await revision(),2)
 await db.exec("insert into public.posts values(1,'00000000-0000-0000-0000-000000000001','approved',null),(2,'00000000-0000-0000-0000-000000000002','approved',null)");assert.equal(await revision(),3)
 await db.exec("update public.posts set deleted_at=now() where id=1");assert.equal(await revision(),4)
 await db.exec("set role authenticated;select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false)");assert.equal(await revision(),4)
 await assert.rejects(db.query('update public.student_section_badge_signal_v1 set revision=90'),/permission denied/)
 await db.exec('reset role;set role anon');await assert.rejects(db.query('select * from public.student_section_badge_signal_v1'),/permission denied/)
 console.log('PASS sanitized realtime signal: public ready/approval/delete, ignored private/pending, read-only caller ACL')
}finally{await db.close()}

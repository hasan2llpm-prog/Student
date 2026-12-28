import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {PGlite} from '../../student-integration-test-deps/node_modules/@electric-sql/pglite/dist/index.js'
const db=new PGlite()
await db.exec(`
create role anon;create role authenticated;create role service_role;create schema auth;
create table auth.users(id uuid primary key,banned_until timestamptz);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table public.profiles(id uuid primary key,account_status text,role text,display_name text,full_name text,username text,avatar_url text);
create table public.blocks(blocker_id uuid,blocked_id uuid);
create table public.student_preview_flags_v1(feature_key text primary key,name text,state text,description text,message text,launch_at timestamptz);
grant usage on schema auth to authenticated;
`)
const source=readFileSync(new URL('../production-migration/student-educational-reels-v2.sql',import.meta.url),'utf8')
await db.exec(source.slice(0,source.indexOf('create or replace function student_reels_v2_private.upload_json')))
await db.exec(readFileSync(new URL('../production-migration/student-reel-smart-order.sql',import.meta.url),'utf8'))
const id=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0')
await db.query("insert into auth.users(id) values($1),($2),($3)",[id(1),id(2),id(3)])
await db.query("insert into public.profiles(id,account_status,username) values($1,'public','a'),($2,'public','b'),($3,'public','blocked')",[id(1),id(2),id(3)])
await db.query("insert into public.blocks values($1,$2)",[id(1),id(3)])
for(let n=10;n<=16;n++)await db.query("insert into student_reels_v2_private.reels(id,user_id,request_id,title,description,mime,video_bytes,thumbnail_bytes,video_key,thumbnail_key,final_video_key,final_thumbnail_key,state,published_at) values($1,$2,gen_random_uuid(),'t','','video/mp4',10,10,$1::uuid::text||'v',$1::uuid::text||'t',$1::uuid::text||'fv',$1::uuid::text||'ft','ready',now()-($3::int||' minutes')::interval)",[id(n),id(n===16?3:2),30-n])
const as=async user=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);await db.exec('set role authenticated')}
const feed=async(seed,snap=null,before=null,limit=20)=>(await db.query("select public.student_reel_v3_feed($1,$2,$3,$4) as v",[seed,snap,before,limit])).rows[0].v
const seen=async reel=>(await db.query("select public.student_reel_v3_seen($1) as v",[reel])).rows[0].v
await as(id(1));await assert.rejects(()=>feed(id(70)),/reel_unavailable/)
await db.exec('reset role');await db.exec("update public.student_preview_flags_v1 set state='active' where feature_key in ('educational_reels','educational_reels_smart_order')")
await as(id(1));await assert.rejects(()=>db.query('select * from student_reels_v2_private.views'),/permission denied/)
const first=await feed(id(71),null,null,2);assert.deepEqual(first.rows.map(r=>r.id),[id(15),id(14)])
await new Promise(r=>setTimeout(r,12))
assert.equal(await seen(id(15)),true);assert.equal(await seen(id(15)),true);assert.equal(await seen(id(16)),false)
const next=await feed(id(71),first.snapshot,id(14),20);assert.deepEqual(next.rows.map(r=>r.id),[id(13),id(12),id(11),id(10)])
const fresh=await feed(id(72));assert.deepEqual(fresh.rows.map(r=>r.id),[id(14),id(13),id(12),id(11),id(10),id(15)])
await seen(id(10));await seen(id(11))
const variants=new Set()
for(let n=73;n<82;n++){const f=await feed(id(n));assert.deepEqual(f.rows.slice(0,3).map(x=>x.id),[id(14),id(13),id(12)]);variants.add(f.rows.slice(3).map(x=>x.id).join(','))}
assert(variants.size>1)
await as(id(2));assert.deepEqual((await feed(id(99))).rows.map(x=>x.id),[id(16),id(15),id(14),id(13),id(12),id(11),id(10)])
await db.exec('reset role');assert.equal((await db.query('select count(*)::int n from student_reels_v2_private.views')).rows[0].n,3)
await db.exec('set role anon');await assert.rejects(()=>feed(id(98)),/permission denied/)
console.log('PASS hidden/ACL, newest unseen first, seen last/shuffled, snapshot pagination, block, user isolation, idempotent views')
await db.close()

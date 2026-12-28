import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {PGlite} from '../../student-integration-test-deps/node_modules/@electric-sql/pglite/dist/index.js'
const db=new PGlite()
await db.exec(`
create role anon;create role authenticated;create role service_role;create schema auth;
create table auth.users(id uuid primary key,banned_until timestamptz);
create table public.profiles(id uuid primary key,account_status text,role text,display_name text,full_name text,username text,avatar_url text);
create table public.blocks(blocker_id uuid,blocked_id uuid);
create table public.student_preview_flags_v1(feature_key text primary key,name text,state text,description text,message text,launch_at timestamptz);
create function public.student_is_admin(p_user uuid) returns boolean language sql stable as $$select exists(select 1 from public.profiles where id=p_user and role='admin')$$;
`)
const input=readFileSync(new URL('../production-migration/student-educational-reels-v2.sql',import.meta.url),'utf8')
await db.exec(input.slice(0,input.indexOf('create or replace function public.student_reel_v2_upload_info')))
await db.exec(readFileSync(new URL('../production-migration/student-reel-daily-limit.sql',import.meta.url),'utf8'))
await db.exec(`create table student_reels_v2_private.ik_limits(singleton boolean primary key,monthly_upload_limit int default 100);insert into student_reels_v2_private.ik_limits values(true,100);
create schema student_preview_admin_private;
create function student_preview_admin_private.require(p text) returns void language plpgsql as $$begin if current_setting('test.admin',true) is distinct from 'yes' then raise exception 'forbidden';end if;end$$;
create function student_preview_admin_private.audit(a text,t text,i text,d jsonb) returns void language plpgsql as $$begin null;end$$;`)
await db.exec(readFileSync(new URL('../production-migration/student-reel-daily-limit-config.sql',import.meta.url),'utf8'))
await assert.rejects(()=>db.exec('select public.student_reel_v2_ik_admin_set_daily_limit(6)'),/forbidden/)
await db.exec("select set_config('test.admin','yes',false)")
assert.equal((await db.query('select public.student_reel_v2_ik_admin_limits() as v')).rows[0].v.daily_user_limit,5)
assert.equal((await db.query('select public.student_reel_v2_ik_admin_set_daily_limit(6) as v')).rows[0].v.daily_user_limit,6)
await db.exec('select public.student_reel_v2_ik_admin_set_daily_limit(5)')

const u=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0')
await db.query("insert into auth.users(id) values($1),($2)",[u(1),u(2)])
await db.query("insert into public.profiles(id,account_status,role) values($1,'public','student'),($2,'public','admin')",[u(1),u(2)])
await db.exec("update public.student_preview_flags_v1 set state='active' where feature_key='educational_reels'")
const reserve=async(user,request)=> (await db.query("select public.student_reel_v2_reserve($1,$2,'Test','','video/mp4',1000,100) as result",[user,request])).rows[0].result
for(let n=10;n<15;n++)await reserve(u(1),u(n))
await assert.rejects(()=>reserve(u(1),u(15)),/reel_daily_limit/)
const dup=await reserve(u(1),u(10));assert(dup.id)
await db.query("update student_reels_v2_private.reels set state='deleted' where request_id=$1",[u(14)])
await reserve(u(1),u(16))
await db.query("update student_reels_v2_private.reels set published_at=now(),state='deleted' where request_id=$1",[u(13)])
await assert.rejects(()=>reserve(u(1),u(17)),/reel_daily_limit/)
for(let n=20;n<27;n++)await reserve(u(2),u(n))
await db.exec("insert into student_reels_v2_private.reels(user_id,request_id,title,description,mime,video_bytes,thumbnail_bytes,video_key,thumbnail_key,final_video_key,final_thumbnail_key,state) select '"+u(2)+"',gen_random_uuid(),'x','','video/mp4',1000,100,g::text||'v',g::text||'t',g::text||'fv',g::text||'ft','deleted' from generate_series(1,87) g")
await assert.rejects(()=>reserve(u(2),u(30)),/reel_global_daily_limit/)
console.log('PASS five per user, idempotent retry, failed upload frees slot, deleted published still counts, admin daily exemption, global cap unchanged')
await db.close()

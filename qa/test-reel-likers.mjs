import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {PGlite} from '../../student-integration-test-deps/node_modules/@electric-sql/pglite/dist/index.js'
const db=new PGlite()
await db.exec(`
create role anon;create role authenticated;create role service_role;create schema auth;
create table auth.users(id uuid primary key,banned_until timestamptz);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table public.profiles(id uuid primary key,account_status text,display_name text,full_name text,username text,avatar_url text);
create table public.blocks(blocker_id uuid,blocked_id uuid);
create table public.student_preview_flags_v1(feature_key text primary key,name text,state text,description text,message text,launch_at timestamptz);
create schema student_preview_admin_private;
create function student_preview_admin_private.require(p text) returns void language plpgsql as $$begin if auth.uid() is distinct from '00000000-0000-4000-8000-000000000009'::uuid then raise exception 'forbidden';end if;end$$;
create table public.audit_test(action text,kind text,id text,detail jsonb);
create function student_preview_admin_private.audit(a text,k text,i text,d jsonb default '{}'::jsonb) returns void language sql as $$insert into public.audit_test values(a,k,i,d)$$;
grant usage on schema auth to authenticated;
`)
const source=readFileSync(new URL('../production-migration/student-educational-reels-v2.sql',import.meta.url),'utf8')
await db.exec(source.slice(0,source.indexOf('create or replace function student_reels_v2_private.upload_json')))
await db.exec(readFileSync(new URL('../production-migration/student-educational-reel-comments.sql',import.meta.url),'utf8'))
await db.exec(readFileSync(new URL('../production-migration/student-educational-reel-likers.sql',import.meta.url),'utf8'))
const u=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0'),owner=u(1),a=u(2),b=u(3),blocked=u(4),admin=u(9),r=u(101),r2=u(102)
await db.query("insert into auth.users(id) select unnest($1::uuid[])",[[owner,a,b,blocked,admin]])
await db.query("insert into profiles(id,account_status,username) select i,case when i=$2 then 'private' else 'public' end,'test' from unnest($1::uuid[]) i",[[owner,a,b,blocked,admin],b])
for(const k of [r,r2])await db.query("insert into student_reels_v2_private.reels(id,user_id,request_id,title,description,mime,video_bytes,thumbnail_bytes,video_key,thumbnail_key,final_video_key,final_thumbnail_key,state) values($1,$2,gen_random_uuid(),'t','','video/mp4',10,10,$1::uuid::text||'v',$1::uuid::text||'t',$1::uuid::text||'fv',$1::uuid::text||'ft','ready')",[k,owner])
await db.query("insert into blocks values($1,$2)",[a,blocked])
const as=async user=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);await db.exec('set role authenticated')}
const query=async (name,args=[])=>{const p=args.map((_,i)=>'$'+(i+1)).join(',');return (await db.query('select public.student_reel_v2_comment_'+name+'('+p+') as v',args)).rows[0].v}
const page=async (reel=r,comment=null,beforeAt=null,beforeUser=null,limit=30)=>(await db.query('select public.student_reel_v2_likers_page($1,$2,$3,$4,$5) as v',[reel,comment,beforeAt,beforeUser,limit])).rows[0].v
await as(a);await assert.rejects(()=>page(),/unavailable/)
await db.exec('reset role');await db.exec("update public.student_preview_flags_v1 set state='active' where feature_key in ('educational_reels','educational_reels_comments')")
for(const [i,person] of [owner,a,b,blocked,admin].entries())await db.query("insert into student_reels_v2_private.likes(reel_id,user_id,created_at) values($1,$2,'2026-12-01'::timestamptz+$3::int*interval '1 second')",[r,person,i])
await as(a);let p=await page(r,null,null,null,1);assert.deepEqual(p.rows.map(x=>x.user_id),[admin]);assert.equal(p.has_more,true)
let cursor=p
p=await page(r,null,cursor.next_at,cursor.next_user,1);assert.deepEqual(p.rows.map(x=>x.user_id),[a]);assert.equal(p.has_more,true)
p=await page(r,null,p.next_at,p.next_user,1);assert.deepEqual(p.rows.map(x=>x.user_id),[owner]);assert.equal(p.has_more,false);assert.equal(p.next_user,null)
assert.deepEqual((await page(r,null,null,null,30)).rows.map(x=>x.user_id),[admin,a,owner])
await assert.rejects(()=>page(r,null,cursor.next_at,null,3),/cursor/)
const c=await query('create',[r,'hello',u(201),null]);await query('like',[r,c.id,true]);await as(owner);await query('like',[r,c.id,true]);await as(b);await query('like',[r,c.id,true]);await as(a)
assert.deepEqual(new Set((await page(r,c.id)).rows.map(x=>x.user_id)),new Set([owner,a]))
await assert.rejects(()=>page(r2,c.id),/unavailable/)
await db.exec('reset role');await db.exec("update public.student_preview_flags_v1 set state='hidden' where feature_key='educational_reels_comments'")
await as(a);await assert.rejects(()=>page(r,c.id),/unavailable/);assert.equal((await page()).rows.length,3)
await db.exec('reset role');await db.exec("update public.student_preview_flags_v1 set state='active' where feature_key='educational_reels_comments'")
await as(a);await query('delete',[r,c.id]);await assert.rejects(()=>page(r,c.id),/unavailable/)
await db.exec('reset role');await db.exec("set role anon");await assert.rejects(()=>page(),/permission denied/);await db.exec('reset role')
await db.query("update student_reels_v2_private.reels set state='deleted' where id=$1",[r])
await as(a);await assert.rejects(()=>page(),/unavailable/)
console.log('PASS reel and comment liker keyset pagination, actual account IDs, blocked/private visibility, deleted/disabled reel/comment and anon denial')
await db.close()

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
const u=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0'),owner=u(1),a=u(2),b=u(3),blocked=u(4),admin=u(9),r=u(101),r2=u(102)
await db.query("insert into auth.users(id) select unnest($1::uuid[])",[[owner,a,b,blocked,admin]])
await db.query("insert into profiles(id,account_status,username) select i,case when i=$2 then 'private' else 'public' end,'test' from unnest($1::uuid[]) i",[[owner,a,b,blocked,admin],b])
for(const k of [r,r2])await db.query("insert into student_reels_v2_private.reels(id,user_id,request_id,title,description,mime,video_bytes,thumbnail_bytes,video_key,thumbnail_key,final_video_key,final_thumbnail_key,state) values($1,$2,gen_random_uuid(),'t','','video/mp4',10,10,$1::uuid::text||'v',$1::uuid::text||'t',$1::uuid::text||'fv',$1::uuid::text||'ft','ready')",[k,owner])
await db.query("insert into blocks values($1,$2)",[a,blocked])
const as=async user=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);await db.exec('set role authenticated')}
const query=async (name,args=[])=>{const p=args.map((_,i)=>'$'+(i+1)).join(',');return (await db.query('select public.student_reel_v2_comment_'+name+'('+p+') as v',args)).rows[0].v}
await as(a)
await assert.rejects(()=>query('page',[r,null,null,20]),/unavailable/)
await db.exec('reset role');await db.exec("update public.student_preview_flags_v1 set state='active' where feature_key in ('educational_reels','educational_reels_comments')")
await as(a)
await assert.rejects(()=>db.query('select * from student_reels_v2_private.comments'),/permission denied/)
assert.equal((await query('page',[r,null,null,20])).total,0)
const c=await query('create',[r,'hello',u(201),null]);assert.equal(c.content,'hello')
assert.equal((await query('create',[r,'hello',u(201),null])).id,c.id)
await assert.rejects(()=>query('create',[r2,'hello',u(201),null]),/conflict/)
await as(b)
const reply=await query('create',[r,'reply',u(202),c.id]);assert.equal(reply.root_id,c.id);assert.equal(reply.parent_id,c.id)
await assert.rejects(()=>query('create',[r2,'cross reel',u(203),c.id]),/parent_invalid/)
assert.equal((await query('like',[r,c.id,true])).likes_count,1)
assert.equal((await query('like',[r,c.id,true])).likes_count,1)
assert.equal((await query('like',[r,c.id,false])).likes_count,0)
await assert.rejects(()=>query('delete',[r,c.id]),/forbidden/)
await as(a)
const reply2=await query('create',[r,'nested',u(204),reply.id]);assert.equal(reply2.root_id,c.id);assert.equal(reply2.parent_id,reply.id)
assert.equal((await query('like',[r,reply.id,true])).likes_count,1)
let p=await query('page',[r,null,null,1]);assert.equal(p.total,3);assert.equal(p.rows[0].replies_count,2);assert.equal(p.rows[0].id,c.id)
p=await query('page',[r,c.id,null,1]);assert.equal(p.rows.length,1);assert.equal(p.has_more,true)
p=await query('page',[r,c.id,p.rows[0].id,10]);assert.equal(p.rows.length,1)
await assert.rejects(()=>query('page',[r2,c.id,null,20]),/unavailable/)
await as(blocked);const bc=await query('create',[r,'blocked',u(205),null]);await as(a);p=await query('page',[r,null,null,20]);assert.equal(p.total,3);assert.equal(p.rows.some(x=>x.id===bc.id),false)
await assert.rejects(()=>query('like',[r,bc.id,true]),/unavailable/)
await assert.rejects(()=>query('admin_list'),/forbidden/)
await query('report',[r,reply.id,'test report'])
await as(admin);const reports=await query('admin_reports');assert.equal(reports.length,1);assert.equal(await query('admin_resolve',[reports[0].id,'remove']),true)
assert.equal((await query('admin_reports')).length,0)
await as(a);p=await query('page',[r,c.id,null,20]);assert.equal(p.rows.length,1);assert.equal(p.rows[0].parent_name,null)
await query('delete',[r,c.id]);p=await query('page',[r,null,null,20]);assert.equal(p.total,0)
await db.exec('reset role');await db.exec("set role anon");await assert.rejects(()=>query('page',[r,null,null,20]),/permission denied/);await db.exec('reset role')
await db.query("update student_reels_v2_private.reels set state='deleted' where id=$1",[r2])
await as(a);await assert.rejects(()=>query('page',[r2,null,null,20]),/unavailable/)
await db.exec('reset role');assert.equal((await db.query('select count(*) as n from audit_test')).rows[0].n,1)
console.log('PASS hidden feature, auth/ACL, idempotent comment and heart, nested and cross-reel parent, pagination and total, block, owner deletion, report moderation and audit, deleted reel')
await db.close()

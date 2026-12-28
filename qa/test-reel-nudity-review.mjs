import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {PGlite} from '../../student-integration-test-deps/node_modules/@electric-sql/pglite/dist/index.js'
const db=new PGlite()
await db.exec(`
create role anon;create role authenticated;create role service_role;create schema auth;
create table auth.users(id uuid primary key,banned_until timestamptz);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table public.profiles(id uuid primary key,account_status text,display_name text,full_name text,username text,avatar_url text,role text);
create table public.blocks(blocker_id uuid,blocked_id uuid);
create table public.notifications(id uuid default gen_random_uuid() primary key,user_id uuid,actor_id uuid,type text,kind text,title text,body text,link text,audience text,is_broadcast boolean,is_read boolean,metadata jsonb);
create table public.student_preview_flags_v1(feature_key text primary key,name text,state text,description text,message text,launch_at timestamptz);

create schema student_preview_admin_private;
create table public.admin_users(user_id uuid,role text);
create table student_preview_admin_private.staff(user_id uuid,role text);
create function student_preview_admin_private.require(p text) returns void language plpgsql as $$begin if auth.uid() is distinct from '00000000-0000-4000-8000-000000000009'::uuid then raise exception 'forbidden';end if;end$$;
create table public.audit_test(action text,kind text,id text,detail jsonb);
create function student_preview_admin_private.audit(a text,k text,i text,d jsonb default '{}'::jsonb) returns void language sql as $$insert into public.audit_test values(a,k,i,d)$$;
grant usage on schema auth to authenticated;
`)
const source=readFileSync(new URL('../production-migration/student-educational-reels-v2.sql',import.meta.url),'utf8')
await db.exec(source.slice(0,source.indexOf('create or replace function public.student_reel_v2_reserve')))
await db.exec(readFileSync(new URL('../production-migration/student-educational-reel-comments.sql',import.meta.url),'utf8'))
await db.exec(readFileSync(new URL('../production-migration/student-educational-reel-likers.sql',import.meta.url),'utf8'))
await db.exec(`
create table student_reels_v2_private.read_quota(day date not null,user_id uuid not null,count integer not null default 0,primary key(day,user_id));
create table student_reels_v2_private.views(user_id uuid,reel_id uuid,first_seen_at timestamptz default now(),primary key(user_id,reel_id));
create function student_reels_v2_private.smart_order_enabled() returns boolean language sql stable as $$select student_reels_v2_private.enabled()$$;
CREATE OR REPLACE FUNCTION public.student_reel_v2_cleanup_candidates(p_limit integer DEFAULT 30)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'video_key',r.video_key,'thumbnail_key',r.thumbnail_key,'final_video_key',case when r.state<>'ready' then r.final_video_key end,'final_thumbnail_key',case when r.state<>'ready' then r.final_thumbnail_key end,'cleanup_kind',case when r.state='ready' then 'staging' else 'all' end)),'[]'::jsonb)
from (select * from student_reels_v2_private.reels where not all_cleaned and expires_at<now()-interval '10 minutes' and (state<>'ready' or not staging_cleaned) order by expires_at limit greatest(1,least(coalesce(p_limit,30),100))) r
$function$;
CREATE OR REPLACE FUNCTION public.student_reel_v2_cleanup_done(p_id uuid, p_kind text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if p_kind not in ('all','staging') then return false;end if;
 update student_reels_v2_private.reels set staging_cleaned=true,all_cleaned=(p_kind='all'),state=case when p_kind='all' then 'deleted' else state end
 where id=p_id and expires_at<now()-interval '10 minutes' and not all_cleaned and (p_kind='staging' or state<>'ready');
 return found;
end $function$;
`)
await db.exec(readFileSync(new URL('../production-migration/student-reel-nudity-review.sql',import.meta.url),'utf8'))
await db.exec(readFileSync(new URL('../production-migration/student-reel-review-notifications.sql',import.meta.url),'utf8'))
const u=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0'),owner=u(1),a=u(2),b=u(3),blocked=u(4),admin=u(9),staff=u(8),support=u(7),fakeAdmin=u(6),r=u(101),r2=u(102)
await db.query("insert into auth.users(id) select unnest($1::uuid[])",[[owner,a,b,blocked,admin,staff,support,fakeAdmin]])
await db.query("insert into profiles(id,account_status,username,role) select i,'public','test',case when i in ($2::uuid,$3::uuid) then 'admin' else 'student' end from unnest($1::uuid[]) i",[[owner,a,b,blocked,admin,staff,support,fakeAdmin],admin,fakeAdmin])
await db.query('insert into public.admin_users values($1,\'admin\')',[admin])
await db.query('insert into student_preview_admin_private.staff values($1,\'moderator\'),($2,\'support\')',[staff,support])
for(const k of [r,r2])await db.query("insert into student_reels_v2_private.reels(id,user_id,request_id,title,description,mime,video_bytes,thumbnail_bytes,video_key,thumbnail_key,final_video_key,final_thumbnail_key,state,published_at,expires_at,staging_cleaned) values($1,$2,gen_random_uuid(),'t','','video/mp4',10,10,$1::uuid::text||'v',$1::uuid::text||'t',$1::uuid::text||'fv',$1::uuid::text||'ft','ready',now(),now()-interval '1 day',true)",[k,owner])
await db.query("insert into blocks values($1,$2)",[owner,blocked])
const as=async (user,role='authenticated')=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);await db.exec('set role '+role)}
const call=async (name,args=[])=>{const p=args.map((_,i)=>'$'+(i+1)).join(',');return (await db.query('select public.'+name+'('+p+') as v',args)).rows[0].v}
const f=(name,...args)=>call('student_reel_v2_'+name,args),v3=(name,...args)=>call('student_reel_v3_'+name,args)
await db.exec("update public.student_preview_flags_v1 set state='active' where feature_key in ('educational_reels','educational_reels_comments')")
await as(a);await assert.rejects(()=>f('report_nudity',r,'nudity'),/invalid/)
await db.exec('reset role');await db.exec("update student_preview_flags_v1 set state='active' where feature_key='educational_reels_nudity_report'")
await as(owner);await assert.rejects(()=>f('report_nudity',r,'nudity'),/invalid/)
await as(blocked);await assert.rejects(()=>f('report_nudity',r,'nudity'),/invalid/)
await as(a);assert.equal(await f('report',r,'general'),true);assert((await f('get',r)).id===r);await f('like',r,true)
const c=await f('comment_create',r,'hello',u(201),null);assert(c.id)
await as(b);await f('like',r,true);await f('comment_like',r,c.id,true);assert((await f('likers_page',r,null,null,null,10)).rows.length===2)
const session=await v3('feed',u(301),null,null,20);assert(session.rows.some(x=>x.id===r))
await as(a);assert.equal(await f('report_nudity',r,'nudity'),true);assert.equal(await f('report_nudity',r,'nudity'),true)
await as(b);assert.equal(await f('get',r),null);assert.equal((await f('feed',null,20)).some(x=>x.id===r),false)
assert.equal((await v3('feed',u(301),null,null,20)).rows.some(x=>x.id===r),false)
assert.equal(await v3('seen',r),false);assert.equal(await f('notice_target',r,c.id),null)
for(const [name,args] of [['like',[r,true]],['report',[r,'other']],['report_nudity',[r,'other']],['comment_page',[r,null,null,20]],['comment_create',[r,'test',u(202),null]],['comment_like',[r,c.id,true]],['comment_delete',[r,c.id]],['comment_report',[r,c.id,'reason']],['likers_page',[r,null,null,null,30]]])await assert.rejects(()=>f(name,...args),/unavailable|invalid|not_found/)
await as(owner);assert.equal(await f('get',r),null)
await assert.rejects(()=>f('review_media',admin,r),/permission denied/)
await as('', 'service_role')
for(const actor of [owner,a,b,admin])assert.equal(await f('read_info',actor,r),null)
assert.equal(await f('upload_info',owner,r),null);await assert.rejects(()=>f('remove',owner,r),/not_found/)
assert.equal(await f('review_media',a,r),null);assert.equal(await f('review_media',support,r),null);assert.equal(await f('review_media',fakeAdmin,r),null)
assert.equal((await f('review_media',admin,r)).id,r);assert.equal((await f('review_media',staff,r)).id,r);assert.equal(await f('review_media',admin,r2),null)
await db.exec('reset role');assert.equal((await f('cleanup_candidates',30)).some(x=>x.id===r),false);assert.equal(await f('cleanup_done',r,'all'),false)
assert.equal((await db.query('select state,review_pending,all_cleaned from student_reels_v2_private.reels where id=$1',[r])).rows[0].state,'ready')
await db.exec('reset role');assert.equal((await db.query("select count(*)::int n from notifications where kind='admin_reel_review' and is_broadcast and audience='admin'")).rows[0].n,1);assert.equal((await db.query("select count(*)::int n from notifications where kind='reel_review_hold' and user_id=$1 and actor_id is null",[owner])).rows[0].n,1)
await as(admin);const report=(await f('admin_reports')).find(x=>x.reel_id===r);assert(report.is_nudity&&report.review_pending&&report.reason_kind==='nudity');assert((await f('admin_list')).find(x=>x.id===r).review_pending)
await assert.rejects(()=>f('admin_resolve',report.id,'close'),/decision_required/)
assert.equal(await f('admin_resolve',report.id,'restore'),true)
await as(b);assert((await f('get',r)).id===r);assert.equal(await v3('seen',r),true);assert((await f('comment_page',r,null,null,10)).rows.length===1)
await as(a);await assert.rejects(()=>f('report_nudity',r,'again'),/already_reviewed/)
await as(b);await f('report',r,'general');assert((await f('get',r)).id===r);await f('report_nudity',r,'new reporter')
await as(admin);const report2=(await f('admin_reports')).find(x=>x.reel_id===r&&x.is_nudity);assert.equal(await f('admin_resolve',report2.id,'remove'),true)
await db.exec('reset role');assert((await f('cleanup_candidates',30)).some(x=>x.id===r&&x.cleanup_kind==='all'));assert.equal((await db.query('select state from student_reels_v2_private.reels where id=$1',[r])).rows[0].state,'deleted')
assert.equal((await db.query('select count(*) n from audit_test')).rows[0].n,2)
await db.query("update auth.users set banned_until=now()+interval '1 day' where id=$1",[blocked]);await as(blocked);await assert.rejects(()=>f('report_nudity',r2,'nudity'),/invalid/);await db.exec('reset role')
for(let i=401;i<=411;i++)await db.query("insert into student_reels_v2_private.reels(id,user_id,request_id,title,description,mime,video_bytes,thumbnail_bytes,video_key,thumbnail_key,final_video_key,final_thumbnail_key,state,published_at,expires_at,staging_cleaned) values($1,$2,gen_random_uuid(),'t','','video/mp4',10,10,$1::uuid::text||'v',$1::uuid::text||'t',$1::uuid::text||'fv',$1::uuid::text||'ft','ready',now(),now()-interval '1 day',true)",[u(i),owner])
await as(staff);for(let i=401;i<=410;i++)await f('report',u(i),'general');await assert.rejects(()=>f('report_nudity',u(411),'nudity'),/limit/);assert((await f('get',u(411))).id===u(411))
await db.exec('reset role');await db.exec('set role anon');await assert.rejects(()=>f('report_nudity',r2,'nudity'),/permission denied/);await db.exec('reset role')
console.log('PASS dedicated holds, general normal, ACL self/blocked/anon, idempotence, both feeds, signed read, comment/like/seen/likers/notice denial, review media ACL, owner deletion blocked, cleanup retention, explicit restore/remove and audit')
await db.exec('reset role');assert.equal((await db.query("select count(*)::int n from notifications where kind='reel_review_result' and user_id=$1 and actor_id is null",[owner])).rows[0].n,2)
await db.close()

import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {PGlite} from '../../student-integration-test-deps/node_modules/@electric-sql/pglite/dist/index.js'
const db=new PGlite()
const sql=p=>readFileSync(new URL(p,import.meta.url),'utf8')
await db.exec(`
create role anon;create role authenticated;create role service_role;create schema auth;
create table auth.users(id uuid primary key,banned_until timestamptz);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table public.profiles(id uuid primary key,account_status text,display_name text,full_name text,username text,avatar_url text);
create table public.blocks(blocker_id uuid,blocked_id uuid);
create table public.student_preview_flags_v1(feature_key text primary key,name text,state text,description text,message text,launch_at timestamptz);
create schema student_preview_admin_private;
create function student_preview_admin_private.require(p text) returns void language plpgsql as $$begin raise exception 'forbidden';end$$;
create function student_preview_admin_private.audit(a text,k text,i text,d jsonb default '{}'::jsonb) returns void language plpgsql as $$begin null;end$$;
create table public.notifications(id uuid default gen_random_uuid() primary key,user_id uuid references profiles(id),actor_id uuid references profiles(id),type text,kind text,title text,body text,reference_type text,reference_id uuid,link text,audience text,is_broadcast boolean,is_read boolean,metadata jsonb,created_at timestamptz default now());
create table public.posts(id uuid, user_id uuid,deleted_at timestamptz,moderation_status text,post_type text,media_mime text,media_low_url text,media_url text);
create table public.reels(id bigint,user_id uuid,moderation_status text,visibility text,thumbnail_url text);
create table public.comments(id uuid,post_id uuid,deleted_at timestamptz,content text);
create table public.reel_comments(id uuid,reel_id bigint,deleted_at timestamptz,content text);
create function public.student_can_view_owner_content_v27(uuid) returns boolean language sql stable as $$select true$$;
create function public.student_smart_notification_events_beta() returns table(event_id uuid,group_key text,kind text,actor_id uuid,actor_name text,created_at timestamptz,is_read boolean,title text,body text,link text,target_type text,target_id text,comment_id text) language sql stable as $$select n.id,'event:'||n.id,n.kind,n.actor_id,n.metadata->>'actor_name',n.created_at,n.is_read,n.title,n.body,n.link,n.metadata->>'target_type',n.metadata->>'target_id',n.metadata->>'comment_id' from notifications n where n.user_id=auth.uid()$$;
grant usage on schema auth to authenticated;
grant select on all tables in schema public to authenticated;
`)
const base=sql('../production-migration/student-educational-reels-v2.sql')
await db.exec(base.slice(0,base.indexOf('create or replace function student_reels_v2_private.upload_json')))
await db.exec(sql('../production-migration/student-educational-reel-comments.sql'))
await db.exec(sql('../production-migration/student-reel-interaction-notifications.sql'))
await db.exec(sql('../production-migration/student-reel-notification-page.sql'))
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const owner=id(1),a=id(2),b=id(3),reel=id(100)
await db.query("insert into auth.users(id) values($1),($2),($3)",[owner,a,b])
await db.query("insert into profiles(id,account_status,username) values($1,'public','owner'),($2,'public','a'),($3,'public','b')",[owner,a,b])
await db.query("insert into student_reels_v2_private.reels(id,user_id,request_id,title,description,mime,video_bytes,thumbnail_bytes,video_key,thumbnail_key,final_video_key,final_thumbnail_key,state,published_at) values($1,$2,gen_random_uuid(),'t','','video/mp4',10,10,'v','t','fv','ft','ready',now())",[reel,owner])
await db.exec("update public.student_preview_flags_v1 set state='active' where feature_key in ('educational_reels','educational_reels_comments')")
await db.query("insert into student_reels_v2_private.likes(reel_id,user_id) values($1,$2),($1,$3)",[reel,owner,a])
await db.query("delete from student_reels_v2_private.likes where reel_id=$1 and user_id=$2",[reel,a])
await db.query("insert into student_reels_v2_private.likes(reel_id,user_id) values($1,$2)",[reel,a])
const query=async(s,args=[]) => (await db.query(s,args)).rows
assert.equal((await query("select count(*)::int n from notifications where kind='reel_like'"))[0].n,1)
await db.query("insert into student_reels_v2_private.comments(id,reel_id,user_id,request_id,content) values($1,$2,$3,gen_random_uuid(),'hello')",[id(201),reel,a])
await db.query("insert into student_reels_v2_private.comments(id,reel_id,user_id,request_id,content,parent_id,root_id) values($1,$2,$3,gen_random_uuid(),'reply',$4,$4)",[id(202),reel,b,id(201)])
await db.query("insert into student_reels_v2_private.comment_likes(comment_id,user_id) values($1,$2)",[id(201),b])
assert.equal((await query("select count(*)::int n from notifications where user_id=$1",[owner]))[0].n,3)
assert.equal((await query("select count(*)::int n from notifications where user_id=$1",[a]))[0].n,2)
assert.equal((await query("select count(*)::int n from notifications where actor_id=user_id or is_broadcast"))[0].n,0)
await db.query("insert into public.blocks values($1,$2)",[owner,b])
await db.query("insert into student_reels_v2_private.likes(reel_id,user_id) values($1,$2)",[reel,b])
assert.equal((await query("select count(*)::int n from notifications"))[0].n,5)
await db.query("delete from public.blocks where blocker_id=$1 and blocked_id=$2",[owner,b])
await db.query("select set_config('request.jwt.claim.sub',$1,false)",[owner])
await db.exec('set role authenticated')
const page=(await query("select public.student_smart_notification_page_beta() as v"))[0].v
assert(page.every(x=>x.target_available&&x.target_id===reel&&x.target_type==='reel'))
assert(page.some(x=>x.comment_id===id(201)&&x.excerpt==='hello'))
await db.exec('reset role')
await db.query("update student_reels_v2_private.reels set state='deleted' where id=$1",[reel])
await db.exec('set role authenticated')
assert.equal((await query("select public.student_reel_v2_notice_target($1,$2) as v",[reel,id(201)]))[0].v,null)
await db.exec('reset role');await db.exec('set role anon')
await assert.rejects(()=>db.query('select public.student_reel_v2_notice_target($1,$2)',[reel,id(201)]),/permission denied/)
console.log('PASS genuine reel events; no self notices, no duplicates, replies & likes, blocked suppression, new reel notification page, deleted unavailable, ACL')
await db.close()

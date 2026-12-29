import {pathToFileURL} from 'node:url'
const {PGlite}=await import(process.env.STUDENT_PGLITE?pathToFileURL(process.env.STUDENT_PGLITE).href:'@electric-sql/pglite')
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const db=new PGlite()
const A='00000000-0000-4000-8000-000000000001',B='00000000-0000-4000-8000-000000000002',C='00000000-0000-4000-8000-000000000003'
try{
await db.exec(`
create role anon;create role authenticated;
create schema auth;grant usage on schema auth to authenticated;
create table auth.users(id uuid primary key,created_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table public.profiles(id uuid primary key,account_status text);
insert into auth.users values ('${A}',now()-interval '40 days'),('${B}',now()-interval '40 days'),('${C}',now()-interval '40 days');
insert into public.profiles values ('${A}','public'),('${B}','public'),('${C}','private');
create table public.student_preview_flags_v1(feature_key text primary key,name text,state text,description text,message text,launch_at timestamptz);
insert into public.student_preview_flags_v1(feature_key,state) values ('messages','active'),('educational_reels','active'),('community','active'),('posts','active'),('rooms','active'),('game_hub','active');
grant select on public.student_preview_flags_v1 to authenticated;
create schema student_reels_v2_private;
create table student_reels_v2_private.reels(id uuid primary key,user_id uuid,state text,review_pending bool,created_at timestamptz,published_at timestamptz);
create table student_reels_v2_private.views(user_id uuid,reel_id uuid,primary key(user_id,reel_id));
create function student_reels_v2_private.eligible(u uuid) returns boolean language sql stable as $$select exists(select 1 from public.profiles where id=u)$$;
create function student_reels_v2_private.enabled() returns boolean language sql stable as $$select exists(select 1 from public.student_preview_flags_v1 where feature_key='educational_reels' and state='active')$$;
create function student_reels_v2_private.visible(u uuid,owner uuid) returns boolean language sql stable as $$select owner=u or exists(select 1 from public.profiles where id=owner and account_status='public')$$;
create table public.posts(id uuid,user_id uuid,deleted_at timestamptz,moderation_status text,created_at timestamptz);
grant select on public.posts to authenticated;
alter table public.posts enable row level security;
create policy visible on public.posts to authenticated using(user_id<>'${C}');
create function public.student_preview_community_available_v1() returns boolean language sql as $$select exists(select 1 from public.student_preview_flags_v1 where feature_key='community' and state='active')$$;
create function public.student_preview_community_visible_v1(p_user uuid) returns boolean language sql as $$select p_user<>'${C}'::uuid$$;
create function public.student_preview_admin_access_v1() returns jsonb language sql stable as $$select jsonb_build_object('role',case when auth.uid()='${B}'::uuid then 'owner' else null end)$$;
create table public.test_threads(user_id uuid,unread_count bigint);
create function public.student_preview_chat_threads() returns table(unread_count bigint) language sql security definer as $$select unread_count from public.test_threads where user_id=auth.uid()$$;
create table public.test_events(user_id uuid,event_id uuid,created_at timestamptz,kind text,link text,target_type text,is_read boolean);
create function public.student_smart_notification_events_beta() returns table(event_id uuid,created_at timestamptz,kind text,link text,target_type text,is_read boolean) language sql security definer as $$select event_id,created_at,kind,link,target_type,is_read from public.test_events where user_id=auth.uid()$$;
insert into student_reels_v2_private.reels select gen_random_uuid(),u,s,p,t,t from (values
 ('${B}'::uuid,'ready',false,now()-interval '1 day'),('${B}'::uuid,'ready',false,now()-interval '2 days'),('${C}'::uuid,'ready',false,now()),('${A}'::uuid,'ready',false,now()),('${B}'::uuid,'ready',true,now()),('${B}'::uuid,'pending',false,now()),('${B}'::uuid,'ready',false,now()-interval '8 days')) q(u,s,p,t);
insert into student_reels_v2_private.views select '${A}',id from student_reels_v2_private.reels where published_at<now()-interval '36 hours' and published_at>now()-interval '7 days';
insert into public.posts values(gen_random_uuid(),'${B}',null,'approved',now()),(gen_random_uuid(),'${A}',null,'approved',now()),(gen_random_uuid(),'${C}',null,'approved',now());
insert into public.test_threads values ('${A}',2),('${A}',3),('${B}',22);
insert into public.test_events select u,gen_random_uuid(),now(),kind,null,target,false from (values ('${A}'::uuid,'room_invite','room'),('${B}'::uuid,'room_invite','room'),('${A}'::uuid,'game_invite','game'),('${A}'::uuid,'request_review_needed','admin'),('${A}'::uuid,'admin_broadcast','admin'),('${B}'::uuid,'admin_broadcast','admin'),('${B}'::uuid,'request_review_needed','admin')) q(u,kind,target);
`)
await db.exec(readFileSync(new URL('./student-section-badges.sql',import.meta.url),'utf8'))
const asUser=async id=>{await db.exec('reset role;set role authenticated;');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id])}
const badge=async(open=null)=>(await db.query('select public.student_section_badges_v1($1) as badge',[open])).rows[0].badge
await asUser(A)
assert.deepEqual(await badge(),{reels:1,messages:5,community:1,rooms:1,game_hub:1})
assert.equal((await badge('reels')).reels,0)
assert.equal((await badge('community')).community,0)
assert.equal((await badge('messages')).messages,5)
assert.equal((await badge('rooms')).rooms,undefined)
assert.equal((await badge('rooms')).game_hub,1)
await assert.rejects(db.query('select * from student_section_badge_private.visits'),/permission denied/)
await assert.rejects(db.query("update student_section_badge_private.visits set seen_at=now()"),/permission denied/)
await db.exec('reset role')
assert.equal((await db.query("select count(*)::int n from test_events where user_id=$1 and not is_read",[A])).rows[0].n,4)
await db.exec("insert into student_reels_v2_private.reels values(gen_random_uuid(),'"+B+"','ready',false,clock_timestamp(),clock_timestamp())")
await asUser(A)
assert.equal((await badge()).reels,1)
await asUser(B)
assert.equal((await badge()).messages,22)
assert.equal((await badge()).admin,1)
assert.equal((await badge()).community,1)
await db.exec("reset role;update public.student_preview_flags_v1 set state='hidden' where feature_key='section_new_badges';")
await asUser(A)
assert.deepEqual(await badge(),{})
await db.exec("reset role;set role anon;")
await assert.rejects(badge(),/permission denied/)
console.log('PASS: own messages, visible new/unseen reels/posts, independent badge visits, recipient-scoped events, account isolation, anonymous/private ACLs, admin kill switch')
}finally{await db.close()}

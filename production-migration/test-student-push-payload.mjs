// Isolated database fixtures; never contacts production.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
const {PGlite}=await import(process.env.STUDENT_PGLITE?pathToFileURL(process.env.STUDENT_PGLITE).href:'@electric-sql/pglite')
const sql=process.env.STUDENT_PUSH_SQL||readFileSync(new URL('../supabase/student-migrations/202612280755_push_payload_privacy.sql',import.meta.url),'utf8')
const db=new PGlite()
const a='00000000-0000-4000-8000-000000000001',b='00000000-0000-4000-8000-000000000002',c='00000000-0000-4000-8000-000000000003'
const conv='00000000-0000-4000-8000-000000000011',m='00000000-0000-4000-8000-000000000012',id='00000000-0000-4000-8000-000000000013',g='00000000-0000-4000-8000-000000000014',room='00000000-0000-4000-8000-000000000015'
try{
await db.exec("create role anon;create role authenticated;create role service_role;create schema auth;grant usage on schema auth to authenticated,anon,service_role;create function auth.role() returns text language sql stable as $$select current_setting('request.jwt.claim.role',true)$$;create schema student_preview_chat_private;")
await db.exec("create table public.profiles(id uuid primary key,full_name text,username text);create table public.notifications(id uuid primary key,user_id uuid,actor_id uuid,type text,title text,body text,kind text,link text,audience text,is_broadcast boolean default false,reference_id uuid,reference_type text,metadata jsonb default '{}',created_at timestamptz default now());create table public.student_notification_preferences(user_id uuid primary key,daily_learning_reminder boolean default true,room_invites boolean default true);create table public.chat_messages(id uuid primary key,conversation_id uuid,sender_id uuid,body text,message_type text,deleted_at timestamptz,created_at timestamptz default now());create table public.chat_conversations(id uuid primary key,kind text,title text);create table public.chat_members(conversation_id uuid,user_id uuid,joined_at timestamptz default now()-interval '1 hour',muted_until timestamptz,is_banned boolean default false);create table student_preview_chat_private.stale_chat_state(user_id uuid,conversation_id uuid,deleted_before timestamptz);create table public.blocks(blocker_id uuid,blocked_id uuid);create table public.follows(follower_id uuid,following_id uuid);create table public.follow_requests(sender_id uuid,receiver_id uuid,status text);create table public.student_preview_game_matches_v1(id uuid,inviter_id uuid,invitee_id uuid,status text,mode text,invite_expires_at timestamptz);create table public.student_rooms_v3(id uuid,created_by uuid,is_private boolean,name text);create table public.student_rooms_v3_members(room_id uuid,user_id uuid,is_owner boolean,expires_at timestamptz);")
await db.exec("create function student_preview_chat_private.active(uuid) returns boolean language sql stable as $$ select exists(select 1 from public.profiles where id=$1) $$;create function student_preview_chat_private.blocked(uuid,uuid) returns boolean language sql stable as $$select exists(select 1 from public.blocks where (blocker_id=$1 and blocked_id=$2) or (blocker_id=$2 and blocked_id=$1))$$;")
await db.exec("insert into profiles values ('"+a+"','المستلم','me'),('"+b+"','المرسل','sender'),('"+c+"','غريب','other');insert into chat_conversations values ('"+conv+"','direct','');insert into chat_members(conversation_id,user_id) values ('"+conv+"','"+a+"'),('"+conv+"','"+b+"');insert into chat_messages(id,conversation_id,sender_id,body,message_type) values ('"+m+"','"+conv+"','"+b+"','النص الصحيح','text');insert into follows values ('"+b+"','"+a+"');")
await db.exec(sql);await db.exec(sql)
const notice=async(fields={})=>{
 await db.exec("reset role")
 await db.query('delete from notifications where id=$1',[id])
 const n={user_id:a,actor_id:b,kind:'message',title:'عنوان مزيف',body:'نص مزيف',metadata:{message_id:m,conversation_id:conv},is_broadcast:false,reference_id:null,reference_type:null,...fields}
 await db.query("insert into notifications(id,user_id,actor_id,kind,title,body,metadata,is_broadcast,reference_id,reference_type,audience) values($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,'user')",[id,n.user_id,n.actor_id,n.kind,n.title,n.body,JSON.stringify(n.metadata),n.is_broadcast,n.reference_id,n.reference_type])
}
const resolve=async()=>{
 await db.exec("reset role;select set_config('request.jwt.claim.role','service_role',false);set role service_role")
 return (await db.query('select student_push_payload_v1($1) as payload',[id])).rows[0].payload
}
const modify=async(q)=>{await db.exec("reset role");await db.exec(q)}
await notice();const good=await resolve()
assert.equal(good.title,'رسالة من المرسل');assert.equal(good.body,'النص الصحيح')
assert.equal(good.user_id,a);assert.equal(good.link,'message/'+conv)
await modify("insert into student_notification_preferences(user_id,private_message_previews) values ('"+a+"',false)")
const redacted=await resolve();assert.equal(redacted.title,'رسالة جديدة');assert.equal(redacted.body,'افتح Student لقراءة الرسالة.');assert.equal(redacted.hide_actor,true)
await modify("update student_notification_preferences set private_message_previews=true where user_id='"+a+"'")
await modify("update chat_messages set message_type='file',body='private-filename.pdf' where id='"+m+"'")
assert.equal((await resolve()).body,'أرسل ملفًا')
await notice({user_id:c});assert.equal(await resolve(),null) // no membership
await notice({actor_id:c});assert.equal(await resolve(),null) // wrong sender
await notice({user_id:null,is_broadcast:true});assert.equal(await resolve(),null)
await notice();await modify("insert into blocks values ('"+a+"','"+b+"')");assert.equal(await resolve(),null)
await modify("delete from blocks;update chat_members set muted_until=now()+interval '1 hour' where user_id='"+a+"'");assert.equal(await resolve(),null)
await modify("update chat_members set muted_until=null where user_id='"+a+"'")
await modify("insert into student_preview_chat_private.stale_chat_state values ('"+a+"','"+conv+"',now())");assert.equal(await resolve(),null)
await modify("delete from student_preview_chat_private.stale_chat_state;update chat_messages set deleted_at=now() where id='"+m+"'");assert.equal(await resolve(),null)
await notice({kind:'follow',metadata:{}});assert.equal((await resolve()).title,'متابعة جديدة من المرسل')
await modify("insert into student_preview_game_matches_v1 values ('"+g+"','"+b+"','"+a+"','pending','guess',now()+interval '15 minutes')")
await notice({kind:'game_invite',metadata:{target_id:g}});const game=await resolve();assert.equal(game.link,'game/'+g);assert.match(game.body,/التخمين الذكي/)
await modify("insert into student_rooms_v3 values ('"+room+"','"+b+"',false,'English Room');insert into student_rooms_v3_members values ('"+room+"','"+b+"',true,now()+interval '15 minutes')")
await notice({kind:'room_invite',reference_id:room,reference_type:'room',metadata:{target_id:room}});const invite=await resolve();assert.match(invite.body,/English Room/);assert.equal(invite.link,'rooms/'+room)
await modify("update student_notification_preferences set room_invites=false where user_id='"+a+"'")
assert.equal(await resolve(),null)
// Admin request events are accepted only through the canonical ledger resolver.
await notice({kind:'request_review_needed',metadata:{request_id:room},body:'private id details'})
assert.equal(await resolve(),null) // missing request-event migration fails closed
await modify("create function public.student_request_notice_push_v1(uuid) returns jsonb language sql stable security definer set search_path='' as $request$select case when $1='"+id+"'::uuid and exists(select 1 from public.notifications where notifications.id=$1 and kind='request_review_needed' and user_id='"+a+"'::uuid and actor_id='"+b+"'::uuid) then jsonb_build_object('title','طلب تعديل بيانات مبكر','body','طلب جديد للمراجعة.','link','admin/profiles') else null end$request$;revoke execute on function public.student_request_notice_push_v1(uuid) from public,anon,authenticated;grant execute on function public.student_request_notice_push_v1(uuid) to service_role;")
const req=await resolve();assert.equal(req.title,'طلب تعديل بيانات مبكر');assert.equal(req.body,'طلب جديد للمراجعة.');assert.equal(req.link,'admin/profiles');assert.equal(req.hide_actor,true)
await notice({kind:'request_review_needed',user_id:c});assert.equal(await resolve(),null)
await notice({kind:'request_review_needed',user_id:null,is_broadcast:true});assert.equal(await resolve(),null)
await db.exec("reset role;select set_config('request.jwt.claim.role','authenticated',false);set role authenticated")
await assert.rejects(()=>db.query('select student_push_payload_v1($1)',[id]),/permission denied/)
console.log('SQL resolver: authorized recipient, preference, safe attachment, wrong sender/member, broadcast, blocks/mute/delete, follow/game/room and role ACL: PASS')
}finally{await db.close()}

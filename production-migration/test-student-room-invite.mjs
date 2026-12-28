import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
const {PGlite}=await import(process.env.STUDENT_PGLITE?pathToFileURL(process.env.STUDENT_PGLITE).href:'@electric-sql/pglite')
const db=new PGlite(), id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const owner=id(1),s2=id(2),s3=id(3),room=id(100),otherRoom=id(101)
try{
 await db.exec(`
create role anon;create role authenticated;create role service_role;create schema student_rooms_v3_private;
create table public.student_preview_flags_v1(feature_key text primary key,name text,description text,state text,launch_at timestamptz);
create table public.student_notification_preferences(user_id uuid primary key,daily_learning_reminder boolean default true);
create table public.student_rooms_v3(id uuid primary key,name text,created_by uuid,is_private boolean);
create table public.student_rooms_v3_members(room_id uuid,user_id uuid,display_name text,audio_identity text,seat int,muted boolean,is_owner boolean,expires_at timestamptz);
create table student_rooms_v3_private.passwords(room_id uuid,hash text);
create table public.profiles(id uuid primary key,role text,profile_completed_at timestamptz,last_active_at timestamptz,eligible boolean);
create table public.blocks(blocker_id uuid,blocked_id uuid);create table public.chat_blocks(blocker_id uuid,blocked_id uuid);
create table public.notifications(id uuid default gen_random_uuid(),user_id uuid,actor_id uuid,type text,kind text,title text,body text,reference_type text,reference_id uuid,audience text,is_broadcast boolean,icon text,link text,metadata jsonb);
create function student_rooms_v3_private.enabled() returns boolean language sql as $$select true$$;
create function student_rooms_v3_private.eligible(u uuid) returns boolean language sql as $$select coalesce((select eligible from public.profiles where id=u),false)$$;
`)
 await db.exec(readFileSync(new URL('../supabase/student-migrations/202612280743_room_invitation.sql',import.meta.url),'utf8'))
 for(let i=1;i<=40;i++)await db.query("insert into public.profiles values($1,'student',now(),now(),true)",[id(i)])
 await db.query("insert into public.student_rooms_v3 values($1,'Practice English',$2,false),($3,'Second Room',$4,false)",[room,owner,otherRoom,id(7)])
 for(const [i,ident] of [[1,'o'],[2,'a'],[3,'b']])await db.query("insert into public.student_rooms_v3_members values($1,$2,$3,$4,$5,false,$6,now()+interval '120 seconds')",[room,id(i),'Student '+i,ident,i-1,i===1])
 await db.query("insert into public.blocks values($1,$2);",[id(4),owner])
 await db.query("insert into public.chat_blocks values($1,$2)",[owner,id(5)])
 await db.query("insert into public.student_notification_preferences(user_id,room_invites) values($1,false)",[id(6)])
 await db.query("insert into public.student_rooms_v3_members values($1,$2,'Other active','z',null,false,false,now()+interval '120 seconds')",[otherRoom,id(7)])
 const send=async(actor=owner,mics=['o','a','b'])=>(await db.query("select public.student_rooms_v3_send_invites($1,$2,'o',$3) result",[room,actor,mics])).rows[0].result
 assert.equal((await send(s2)).status,'not_public_owner');assert.equal((await send(owner,['o','a'])).status,'not_enough_speakers')
 await db.query('update public.student_rooms_v3 set is_private=true where id=$1',[room]);assert.equal((await send()).status,'not_public_owner');await db.query('update public.student_rooms_v3 set is_private=false where id=$1',[room])
 await db.query("insert into student_rooms_v3_private.passwords values($1,'hash')",[room]);assert.equal((await send()).status,'not_public_owner');await db.query('delete from student_rooms_v3_private.passwords where room_id=$1',[room])
 await db.query("update public.student_rooms_v3_members set muted=true where user_id=$1",[s3]);assert.equal((await send()).status,'not_enough_speakers');await db.query("update public.student_rooms_v3_members set muted=false where user_id=$1",[s3])
 await db.exec("update public.student_preview_flags_v1 set state='hidden' where feature_key='room_invites'");assert.equal((await send()).status,'unavailable');await db.exec("update public.student_preview_flags_v1 set state='active' where feature_key='room_invites'")
 assert.equal((await db.query('select count(*)::int n from public.notifications')).rows[0].n,0)
 assert.deepEqual(await send(),{status:'sent',count:25})
 const rows=(await db.query('select * from public.notifications')).rows;assert.equal(rows.length,25);assert(rows.every(n=>n.kind==='room_invite'&&n.actor_id===owner&&n.reference_id===room&&n.is_broadcast===false&&n.body.includes('Practice English')&&n.audience==='user'));assert(rows.every(n=>![1,2,3,4,5,6,7].map(id).includes(n.user_id)))
 assert.equal((await send()).status,'cooldown');assert.equal((await db.query('select count(*)::int n from public.notifications')).rows[0].n,25)
 const perms=(await db.query("select has_function_privilege('authenticated','public.student_rooms_v3_send_invites(uuid,uuid,text,text[])','execute') auth,has_function_privilege('service_role','public.student_rooms_v3_send_invites(uuid,uuid,text,text[])','execute') service")).rows[0];assert.equal(perms.auth,false);assert.equal(perms.service,true)
 console.log('PASS: room invitation SQL owner/public/password/speakers/flag checks, targeted cap, exclusions, cooldown, service-only ACL (isolated; no notifications sent).')
}finally{await db.close()}

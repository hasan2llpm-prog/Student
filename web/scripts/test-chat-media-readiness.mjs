// Executes the actual migration in isolated PostgreSQL WASM, with minimal
// auth/conversation/room fixtures. No connection to Supabase or actual users.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
const {PGlite}=await import(process.env.STUDENT_PGLITE?pathToFileURL(process.env.STUDENT_PGLITE).href:'@electric-sql/pglite')
const db=new PGlite()
await db.exec(`
 create role anon; create role authenticated; create schema auth; create schema student_chat_private; create schema storage;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create table auth.users(id uuid primary key,banned_until timestamptz);
 create table student_chat_private.media_decoder_capabilities(user_id uuid primary key,confirmed_at timestamptz);
 create table public.chat_conversations(id uuid primary key,kind text not null);
 create table public.chat_members(conversation_id uuid,user_id uuid,role text,is_banned bool default false,muted_until timestamptz);
 create table public.student_preview_chat_options(conversation_id uuid primary key,members_can_send bool,members_can_media bool,members_can_files bool);
 create table public.chat_blocks(blocker_id uuid,blocked_id uuid);
 create table public.blocks(blocker_id uuid,blocked_id uuid);
 create table public.student_social_rooms(id uuid primary key,kind text,members_can_media bool,members_can_files bool);
 create table public.student_social_room_members(room_id uuid,user_id uuid,member_role text);
 create table storage.buckets(id text,public bool);
 insert into storage.buckets values ('student-beta-chat-private-v1',false);
 create function public.student_beta_chat_account_allowed() returns bool language sql stable security definer set search_path=pg_catalog as $$
 select exists(select 1 from auth.users where id=auth.uid() and (banned_until is null or banned_until<=now())) $$;
 create function public.student_is_chat_member(p_thread uuid,p_uid uuid) returns bool language sql stable security definer set search_path=pg_catalog as $$
 select exists(select 1 from public.chat_members where conversation_id=p_thread and user_id=p_uid and not is_banned) $$;
 create function public.student_beta_chat_can_interact(p_thread uuid) returns boolean language sql stable security definer set search_path=pg_catalog as $$
 select public.student_beta_chat_account_allowed() and public.student_is_chat_member(p_thread,auth.uid())
 and not exists(select 1 from public.chat_conversations c join public.chat_members peer on peer.conversation_id=c.id and peer.user_id<>auth.uid()
 join auth.users u on u.id=peer.user_id where c.id=p_thread and c.kind='direct'
 and (peer.is_banned or u.banned_until>now()
 or exists(select 1 from public.chat_blocks b where (b.blocker_id=auth.uid() and b.blocked_id=peer.user_id) or (b.blocker_id=peer.user_id and b.blocked_id=auth.uid()))
 or exists(select 1 from public.blocks b where (b.blocker_id=auth.uid() and b.blocked_id=peer.user_id) or (b.blocker_id=peer.user_id and b.blocked_id=auth.uid()))))
 $$;
`)
await db.exec(readFileSync(new URL('../../production-migration/preview-chat-media-readiness.sql',import.meta.url),'utf8'))
try {
 const make=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0')
 const [sender,recipient,outsider,dm,group,channel,room]=[1,2,3,4,5,6,7].map(make)
 for(const id of [sender,recipient,outsider])await db.query('insert into auth.users(id) values ($1)',[id])
 await db.query('insert into student_chat_private.media_decoder_capabilities(user_id) values ($1),($2)',[sender,outsider])
 for(const [id,kind] of [[dm,'direct'],[group,'group'],[channel,'channel']])await db.query('insert into public.chat_conversations values ($1,$2)',[id,kind])
 for(const [thread,user,role] of [[dm,sender,'member'],[dm,recipient,'member'],[group,sender,'member'],[group,recipient,'owner'],[channel,sender,'owner'],[channel,recipient,'subscriber']])await db.query('insert into public.chat_members(conversation_id,user_id,role) values ($1,$2,$3)',[thread,user,role])
 await db.query('insert into public.student_preview_chat_options values ($1,true,true,true)',[group])
 await db.query("insert into public.student_social_rooms values ($1,'group',true,true)",[room])
 await db.query("insert into public.student_social_room_members values ($1,$2,'owner'),($1,$3,'member')",[room,sender,recipient])
 async function check(user,thread,want,kind='direct'){await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);const r=await db.query('select public.student_private_chat_media_ready_beta_v1($1,$2) as ok',[kind,thread]);assert.equal(r.rows[0].ok,want,`${user}/${thread}`)}
 await check(sender,dm,true);await check(sender,group,true);await check(sender,channel,true);await check(sender,room,false,'room')
 await check(recipient,dm,false);await check(outsider,dm,false)
 await db.query('insert into public.blocks values ($1,$2)',[recipient,sender]);await check(sender,dm,false);await db.exec('delete from public.blocks')
 await db.query('update public.student_preview_chat_options set members_can_send=false where conversation_id=$1',[group]);await check(sender,group,false)
 await db.query('update public.student_preview_chat_options set members_can_send=true,members_can_media=false,members_can_files=false where conversation_id=$1',[group]);await check(sender,group,false)
 await db.query('update public.student_preview_chat_options set members_can_files=true where conversation_id=$1',[group]);await check(sender,group,true)
 await db.query("update public.chat_members set muted_until=now()+interval '1 minute' where conversation_id=$1 and user_id=$2",[group,sender]);await check(sender,group,false)
 await db.query('insert into student_chat_private.media_decoder_capabilities(user_id) values ($1)',[recipient]);await check(recipient,channel,false)
 await db.query("update public.chat_members set role='admin' where conversation_id=$1 and user_id=$2",[channel,recipient]);await check(recipient,channel,true)
 await db.query("update auth.users set banned_until=now()+interval '1 day' where id=$1",[sender]);await check(sender,channel,false)
 await db.query('update public.chat_members set is_banned=true where conversation_id=$1 and user_id=$2',[channel,recipient]);await check(recipient,channel,false)
 const permissions=await db.query("select has_function_privilege('anon','public.student_private_chat_media_ready_beta_v1(text,uuid)','EXECUTE') as anon, has_function_privilege('authenticated','public.student_private_chat_media_ready_beta_v1(text,uuid)','EXECUTE') as auth");assert.deepEqual(permissions.rows[0],{anon:false,auth:true})
 console.log('PASS: actual migration in isolated Postgres: old client recipient, direct/group/channel, sender decoder requirement, blocked/nonmember/banned/muted/denied group/subscriber, owner/admin, room gate preserved, anon grant denied.')
}finally{await db.close()}

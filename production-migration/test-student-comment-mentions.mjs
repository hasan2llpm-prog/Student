import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
const {PGlite}=await import(process.env.STUDENT_PGLITE?pathToFileURL(process.env.STUDENT_PGLITE).href:'@electric-sql/pglite')
const db=new PGlite()
const ids=Object.fromEntries(['owner','sender','peer','blocked','private','fourth','fifth','sixth','seventh'].map((n,i)=>[n,'00000000-0000-4000-8000-'+String(i+1).padStart(12,'0')]))
const {owner,sender,peer,blocked,private:priv,fourth,fifth,sixth,seventh}=ids
const post='10000000-0000-4000-8000-000000000001'
await db.exec(`
 create role anon;create role authenticated;create role service_role;create schema auth;
 create table auth.users(id uuid primary key,banned_until timestamptz);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create table public.profiles(id uuid primary key,username text unique,full_name text,account_status text default 'public');
 create table public.student_preview_flags_v1(feature_key text primary key,name text,description text,state text,launch_at timestamptz);
 create table public.posts(id uuid primary key,user_id uuid,deleted_at timestamptz,moderation_status text);
 create table public.comments(id uuid primary key default gen_random_uuid(),post_id uuid,user_id uuid,content text,deleted_at timestamptz);
 create table public.notifications(id uuid primary key default gen_random_uuid(),user_id uuid,actor_id uuid,type text,kind text,title text,body text,reference_type text,reference_id uuid,link text,audience text,is_broadcast boolean,is_read boolean,metadata jsonb);
 create table public.blocks(blocker_id uuid,blocked_id uuid);create table public.chat_blocks(blocker_id uuid,blocked_id uuid);create table public.follows(follower_id uuid,following_id uuid);
 create function public.student_preview_community_available_v1() returns boolean language sql stable as $$select auth.uid() is not null$$;
 create function public.student_actor_name_v16(p_user uuid) returns text language sql stable as $$select full_name from public.profiles where id=p_user$$;
 create function public.student_is_blocked_with(p_other_user uuid) returns boolean language sql stable as $$select exists(select 1 from public.blocks where (blocker_id=auth.uid() and blocked_id=p_other_user) or (blocked_id=auth.uid() and blocker_id=p_other_user))$$;
`)
for(const [name,id] of Object.entries(ids)){await db.query('insert into auth.users values($1,null)',[id]);await db.query('insert into profiles values($1,$2,$2,$3)',[id,name,'public'])}
await db.query("insert into posts values($1,$2,null,'approved')",[post,owner]);await db.query('insert into blocks values($1,$2)',[blocked,sender])
await db.exec(`create function public.existing_owner_notice() returns trigger language plpgsql as $$
begin insert into notifications(user_id,actor_id,kind,metadata) select user_id,new.user_id,'comment',jsonb_build_object('comment_id',new.id) from posts where id=new.post_id;return new;end $$;
create trigger existing_owner_notice after insert on comments for each row execute function public.existing_owner_notice();`)
await db.exec(readFileSync(new URL('./student-comment-mentions.sql',import.meta.url),'utf8'))
const auth=async id=>db.query("select set_config('request.jwt.claim.sub',$1,false)",[id])
await auth(sender)
async function comment(text){return (await db.query('insert into comments(post_id,user_id,content) values($1,$2,$3) returning id',[post,sender,text])).rows[0].id}
async function notices(cid){return (await db.query("select user_id,kind,reference_id,metadata from notifications where metadata->>'comment_id'=$1 and kind='comment_mention' order by user_id",[cid])).rows}
const cid=await comment('Hi @peer @peer @blocked @sender mail@fourth.com @unknown.');let out=await notices(cid)
assert.equal(out.length,1);assert.equal(out[0].user_id,peer);assert.equal(out[0].kind,'comment_mention');assert.equal(out[0].reference_id,post);assert.equal(out[0].metadata.comment_id,cid)
await db.query('update comments set content=$1 where id=$2',['Changed @peer. @fourth',cid]);out=await notices(cid);assert.equal(out.length,2)
await db.query('update comments set content=$1 where id=$2',['@peer @fourth @peer',cid]);assert.equal((await notices(cid)).length,2)
await db.query("update profiles set account_status='private' where id=$1",[owner]);await db.query("insert into follows values($1,$2),($2,$1)",[owner,sender]);const secret=await comment('@peer @private');assert.equal((await notices(secret)).length,0)
await db.query("insert into follows values($1,$2),($2,$1)",[owner,peer]);const access=await comment('@peer');assert.equal((await notices(access)).length,1)
await db.query("update profiles set account_status='public' where id=$1",[owner]);const capped=await comment('@owner @peer @fourth @fifth @sixth @seventh');assert.equal((await notices(capped)).length,5);assert.equal((await db.query("select count(*)::int n from notifications where user_id=$1 and metadata->>'comment_id'=$2",[owner,capped])).rows[0].n,1)
await db.exec("update student_preview_flags_v1 set state='hidden' where feature_key='comment_mentions'");assert.equal((await notices(await comment('@peer'))).length,0)
await db.exec("update student_preview_flags_v1 set state='active' where feature_key='comment_mentions'");await auth('');assert.equal((await notices(await comment('@peer'))).length,0)
assert.equal((await db.query("select has_function_privilege('authenticated','student_comment_mentions_private.notify()','execute') ok")).rows[0].ok,false)
console.log('PASS: exact target, case/duplicate mentions, edit once, email exclusion, blocks, private owner, mutual-follow visibility, max five, flag and unauthenticated protection.')
await db.close()

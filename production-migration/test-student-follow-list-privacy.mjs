import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
const {PGlite}=await import(process.env.STUDENT_PGLITE?pathToFileURL(process.env.STUDENT_PGLITE).href:'@electric-sql/pglite')
const db=new PGlite()
const a='00000000-0000-4000-8000-000000000001',b='00000000-0000-4000-8000-000000000002',c='00000000-0000-4000-8000-000000000003',d='00000000-0000-4000-8000-000000000004'
try{
await db.exec(`
create role anon;create role authenticated;create schema auth;grant usage on schema auth to authenticated,anon;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table public.profiles(id uuid primary key,full_name text,username text,avatar_url text,is_verified boolean,verification_color text,role text,account_status text default 'public');
create table public.follows(follower_id uuid references profiles,following_id uuid references profiles,created_at timestamptz default now(),primary key(follower_id,following_id));
create table public.blocks(blocker_id uuid,blocked_id uuid);
alter table follows enable row level security;
grant select,insert,delete on follows to authenticated;grant select on follows to anon;grant select on profiles to authenticated;
create policy follows_select_authenticated on follows for select to authenticated using(true);
create policy follows_view on follows for select to authenticated using(true);
create policy student_follows_read on follows for select to authenticated using(true);
create policy deliberately_open_guest on follows for select to anon using(true);
create policy follows_insert_own on follows for insert to authenticated with check(follower_id=auth.uid());
create policy follows_delete_own on follows for delete to authenticated using(follower_id=auth.uid());
create schema student_education_bots_private;
create function student_education_bots_private.retired(uuid) returns boolean language sql stable as $$select false$$;
create function public.student_beta_chat_account_allowed() returns boolean language sql stable as $$select auth.uid() is not null$$;
create function public.student_is_blocked_with(p_other_user uuid) returns boolean language sql stable security definer set search_path='' as $$select auth.uid() is null or exists(select 1 from public.blocks b where (b.blocker_id=auth.uid() and b.blocked_id=p_other_user) or (b.blocked_id=auth.uid() and b.blocker_id=p_other_user))$$;
create function public.student_can_view_owner_content_v27(p_owner uuid) returns boolean language sql stable security definer set search_path='' as $$select auth.uid()=p_owner or exists(select 1 from public.profiles where id=p_owner and account_status='public') or exists(select 1 from public.follows a join public.follows b on b.follower_id=a.following_id and b.following_id=a.follower_id where a.follower_id=auth.uid() and a.following_id=p_owner)$$;
create function public.student_preview_community_visible_v1(p_user uuid) returns boolean language sql stable set search_path='' as $$select auth.uid() is not null and public.student_can_view_owner_content_v27(p_user) and (p_user=auth.uid() or not public.student_is_blocked_with(p_user))$$;
insert into profiles(id,full_name,username) values ('${a}','A','a'),('${b}','B','b'),('${c}','C','c'),('${d}','D','d');
insert into follows(follower_id,following_id) values ('${b}','${a}'),('${d}','${a}'),('${a}','${c}'),('${b}','${c}');
`)
await db.exec(readFileSync(new URL('../supabase/student-migrations/202612280731_follow_list_privacy.sql',import.meta.url),'utf8'))
await db.exec(readFileSync(new URL('../supabase/student-migrations/202612280731_follow_list_privacy.sql',import.meta.url),'utf8')) // repeatable DDL
async function user(id){await db.exec(`reset role;select set_config('request.jwt.claim.sub','${id}',false);set role authenticated`)}
const get=async(sql,params=[]) => (await db.query(sql,params)).rows[0].data
const list=(id,kind,offset=0,limit=30)=>get('select student_follow_list_page_v1($1,$2,$3,$4) data',[id,kind,offset,limit])
const stats=id=>get('select student_follow_list_stats_v1($1) data',[id])
const toggle=(kind,value)=>get('select student_follow_list_privacy_v1($1,$2) data',[kind,value])
const raw=async(f,t)=>(await db.query('select * from follows where follower_id=$1 and following_id=$2',[f,t])).rows.length
await user(c)
assert.equal((await list(a,'followers')).items.length,2)
const page=await list(a,'followers',0,1)
assert.equal(page.items.length,1);assert.equal(page.next_offset,1)
assert.notEqual(page.items[0].id,(await list(a,'followers',1,1)).items[0].id)
assert.equal(raw(b,a) instanceof Promise,true);assert.equal(await raw(b,a),1)
await user(a)
assert.equal((await toggle('followers',true)).hide_followers,true)
assert.equal((await list(a,'followers')).items.length,2);assert.equal((await list(a,'followers')).hidden,true)
assert.equal((await list(a,'following')).items.length,1)
await user(c)
assert.deepEqual((await list(a,'followers')).items,[])
assert.equal((await list(a,'followers')).hidden,true)
assert.equal((await stats(a)).followers,2) // count is not membership
assert.equal(await raw(b,a),0)
assert.equal((await list(b,'following')).items.some(p=>p.id===a),false) // no reverse-list inference
assert.equal((await list(a,'following')).items.length,1) // independent directions
await user(b)
assert.equal(await raw(b,a),1) // participant can manage their own edge
await user(a)
assert.equal((await toggle('following',true)).hide_followers,true)
assert.equal((await list(a,'following')).items.length,1)
await user(d)
assert.equal((await list(a,'following')).hidden,true)
assert.equal(await raw(a,c),0)
assert.equal((await list(c,'followers')).items.some(p=>p.id===a),false)
await user(a)
await toggle('followers',false)
assert.equal((await stats(a)).hide_following,true)
await user(c)
assert.equal((await list(a,'followers')).items.length,2)
await db.exec(`reset role;insert into blocks values ('${b}','${c}');update profiles set account_status='private' where id='${d}'`)
await user(c)
assert.equal((await list(b,'following')).visible,false)
assert.equal((await list(d,'following')).visible,false)
assert.deepEqual((await list(a,'followers')).items,[]) // blocked B, private D
await db.exec("reset role;select set_config('request.jwt.claim.sub','',false);set role anon")
assert.equal((await db.query('select * from follows')).rows.length,0)
await assert.rejects(()=>list(a,'followers'),/permission denied/)
await assert.rejects(()=>toggle('followers',true),/permission denied/)
await user(a)
await assert.rejects(()=>db.query('select * from student_follow_privacy_private.preferences'),/permission denied/)
assert.equal((await list(a,'followers')).visible,true)
assert.equal((await list(a,'followers')).items.length,2)
console.log('PASS follow list privacy: owner, independent switches, RLS raw/reverse leakage, anonymous, blocked/private, pagination and count')
}finally{await db.close()}

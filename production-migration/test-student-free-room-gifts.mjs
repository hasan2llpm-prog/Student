import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const {PGlite}=await import(process.env.STUDENT_PGLITE||'@electric-sql/pglite')
const db=new PGlite()
const a='10000000-0000-4000-8000-000000000001',b='10000000-0000-4000-8000-000000000002',c='10000000-0000-4000-8000-000000000003',bot='10000000-0000-4000-8000-000000000004',t='20000000-0000-4000-8000-000000000001',w='20000000-0000-4000-8000-000000000002',room='30000000-0000-4000-8000-000000000001'
await db.exec(`
 create role anon;create role authenticated;
 create schema realtime;create table realtime.hints(topic text,event text);create function realtime.send(jsonb,text,text,boolean) returns void language sql as $$insert into realtime.hints values($3,$2)$$;create schema auth;create schema student_earned_verification_private;create schema student_preview_admin_private;create schema student_rooms_v3_private;
 create table auth.users(id uuid primary key,banned_until timestamptz);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('app.uid',true),'')::uuid$$;
 create table public.profiles(id uuid primary key,username text,full_name text);
 create table public.student_preview_flags_v1(feature_key text primary key,name text,state text,description text,launch_at timestamptz);
 create table student_earned_verification_private.xp_tasks(id uuid primary key,label text,period text,target integer,active boolean);
 create table student_earned_verification_private.xp_awards(user_id uuid,task_id uuid,period_start timestamptz,xp integer,primary key(user_id,task_id,period_start));
 create function student_earned_verification_private.flag_enabled(k text) returns boolean language sql stable as $$select exists(select 1 from public.student_preview_flags_v1 where feature_key=k and state='active')$$;
 create function student_earned_verification_private.require_user() returns uuid language plpgsql as $$begin if auth.uid() is null then raise exception 'denied';end if;return auth.uid();end$$;
 create function student_preview_admin_private.role() returns text language sql stable as $$select case when auth.uid()='${a}' then 'owner' else 'student' end$$;
 create function student_earned_verification_private.require_owner() returns uuid language plpgsql as $$begin if student_preview_admin_private.role()<>'owner' then raise exception 'admin_required';end if;return auth.uid();end$$;
 create function student_preview_admin_private.audit(text,text,text,jsonb) returns void language plpgsql as $$begin return;end$$;
 create table public.student_rooms_v3(id uuid primary key,expires_at timestamptz,channel_epoch integer not null default 1);
 create table public.student_rooms_v3_members(room_id uuid,user_id uuid,expires_at timestamptz);
 create function student_rooms_v3_private.active_member(r uuid,u uuid) returns boolean language sql stable as $$select exists(select 1 from public.student_rooms_v3_members where room_id=r and user_id=u and expires_at>now())$$;
 create function public.student_is_blocked_with(uuid) returns boolean language sql stable as $$select false$$;
 insert into auth.users values ('${a}',null),('${b}',null),('${c}',null),('${bot}',null);
 insert into public.profiles values('${a}','owner','Owner'),('${b}','student','Student'),('${c}','outsider','Outside'),('${bot}','studentbot_01','Bot');
 insert into student_earned_verification_private.xp_tasks values('${t}','Daily','daily',1,true),('${w}','Weekly','weekly',1,true);
 insert into public.student_rooms_v3 values('${room}',now()+interval '1 day');
 insert into public.student_rooms_v3_members values('${room}','${a}',now()+interval '1 hour'),('${room}','${b}',now()+interval '1 hour');
 grant usage on schema auth to authenticated;
`)
const sql=process.env.STUDENT_GIFT_BASE_SQL||readFileSync(new URL('./student-room-gifts-v1.sql',import.meta.url),'utf8')
await db.exec(sql)
await db.exec("update public.student_preview_flags_v1 set state='active' where feature_key='room_gifts'")
const uid=async(id)=>{await db.exec(`select set_config('app.uid','${id}',false)`)}
const result=async(q)=> (await db.query(q)).rows[0].x
const award=async(user,task,period)=>db.exec(`insert into student_earned_verification_private.xp_awards values('${user}','${task}','${period}',100) on conflict do nothing`)
await award(a,t,'2026-12-27');await award(a,t,'2026-12-27');await award(a,w,'2026-12-21');await award(bot,t,'2026-12-27')
await uid(a)
let treasury=await result('select public.student_room_gift_treasury_v1() x');assert.equal(treasury.balance,35);assert.equal(treasury.earned,35)
let n=0
const send=(target,item='heart',id='40000000-0000-4000-8000-00000000000'+(++n))=>result(`select public.student_room_gift_send_v1('${room}','${target}','${item}','${id}',${item==='crown'?300:10}) x`)
const request='40000000-0000-4000-8000-000000000099'
await assert.rejects(send(c),/gift_room_unavailable/)
await assert.rejects(send(a),/gift_invalid_recipient/)
await assert.rejects(send(b,'crown'),/gift_insufficient_points/)
assert.equal((await send(b,'heart',request)).balance,25)
assert.equal((await send(b,'heart',request)).balance,25)
assert.equal(await result('select count(*)::integer x from realtime.hints'),1)
assert.equal((await result('select public.student_room_gift_events_v1(\''+room+'\') x')).length,1)
await uid(b);treasury=await result('select public.student_room_gift_treasury_v1() x');assert.equal(treasury.balance,0);assert.equal(treasury.received,1)
await assert.rejects(result("select public.student_room_gift_admin_save_v1('settings',null,1,true,2) x"),/admin_required/)
await uid(bot);assert.equal((await result('select public.student_room_gift_treasury_v1() x')).balance,0)
await uid(a);await result("select public.student_room_gift_admin_save_v1('settings',null,12,true,28) x");await result(`select public.student_room_gift_admin_save_v1('task','${t}',4,true,null) x`)
await award(a,t,'2026-12-28');assert.equal((await result('select public.student_room_gift_treasury_v1() x')).balance,29)
await db.exec("update public.student_preview_flags_v1 set state='hidden' where feature_key='room_gifts'");await award(a,t,'2026-12-29');assert.equal((await result('select public.student_room_gift_treasury_v1() x')).balance,29)
await assert.rejects(send(b),/gift_disabled/)
assert.equal(await result("select has_function_privilege('anon','public.student_room_gift_send_v1(uuid,uuid,text,uuid,integer)','execute') x"),false)
assert.equal(await result("select has_schema_privilege('authenticated','student_room_gifts_private','usage') x"),false)
console.log('PASS: separate reward ledger, daily/weekly defaults, bot exclusion, exact-once credit, gifts membership/charge/idempotency, owner-only settings, flag, ACL; isolated schema fixtures')

// Existing task-earned baseline passed before adding free allowance.
await db.exec(`
 create schema student_preview_games_private; create schema student_education_bots_private;
 create table student_preview_games_private.app_last_seen(user_id uuid primary key,last_seen_at timestamptz not null);
 alter table public.profiles add column profile_completed_at timestamptz;
 update public.profiles set profile_completed_at=now() where id in ('${a}','${b}','${bot}');
 create function student_rooms_v3_private.eligible(uuid) returns boolean language sql stable as $fn$select exists(select 1 from auth.users where id=$1 and (banned_until is null or banned_until<=now()))$fn$;
 create function student_education_bots_private.bot_uuid(uuid) returns boolean language sql stable as $fn$select $1='${bot}'::uuid$fn$;
 update public.student_preview_flags_v1 set state='active' where feature_key='room_gifts';
`)
const migration=process.env.STUDENT_FREE_GIFT_SQL||readFileSync(new URL('../supabase/student-migrations/202612280815_free_room_gift_allowance.sql',import.meta.url),'utf8')
await db.exec(migration);await db.exec(migration)
const vault=()=>result('select public.student_room_gift_treasury_v1() x')
const grantCount=user=>result(`select coalesce((select grant_count from student_room_gifts_private.free_allowances where user_id='${user}'),0)::integer x`)
const heartbeat=user=>db.exec(`insert into student_preview_games_private.app_last_seen values ('${user}',now()) on conflict(user_id) do update set last_seen_at=excluded.last_seen_at`)
await uid(a);assert.equal((await vault()).free_balance,0);assert.equal(await grantCount(a),0)
await heartbeat(a);assert.equal(await grantCount(a),1);let v=await vault();assert.equal(v.free_balance,5000000);assert.equal(v.earned_balance,29);assert.equal(v.balance,5000029)
await Promise.all([heartbeat(a),heartbeat(a),vault(),vault()]);assert.equal(await grantCount(a),1)
await heartbeat(c);assert.equal(await grantCount(c),0);await heartbeat(bot);assert.equal(await grantCount(bot),0)
await db.exec(`update auth.users set banned_until=now()+interval '1 hour' where id='${b}'`);await heartbeat(b);assert.equal(await grantCount(b),0)
await db.exec(`update auth.users set banned_until=null where id='${b}'`)
await uid(a)
// Simulate consuming almost the entire initial grant; exact zero auto-refills.
await db.exec(`update student_room_gifts_private.free_allowances set balance=10 where user_id='${a}'`)
const req2='40000000-0000-4000-8000-000000000098'
const results=await Promise.all([send(b,'heart',req2),send(b,'heart',req2),send(b,'heart',req2)])
assert.equal(results[0].free_points,10);assert.equal(await grantCount(a),2)
v=await vault();assert.equal(v.free_balance,5000000);assert.equal(v.earned_balance,29);assert.equal(v.free_spent,10)
assert.equal(await result(`select count(*)::integer x from student_room_gifts_private.receipts where id='${req2}'`),1)
await uid(b);v=await vault();assert.equal(v.earned_balance,0);assert.equal(v.received,2);assert.equal(v.free_balance,5000000);assert.equal(await grantCount(b),1)
await assert.rejects(result("select public.student_room_gift_admin_save_v1('free_allowance',null,20,false,null) x"),/admin_required/)
await uid(a);await result("select public.student_room_gift_admin_save_v1('free_allowance',null,20,false,null) x")
v=await vault();assert.equal(v.free_balance,0);assert.equal(v.balance,29);assert.equal(v.free_enabled,false)
await send(b,'heart','40000000-0000-4000-8000-000000000097');assert.equal((await vault()).earned_balance,19);assert.equal(await grantCount(a),2)
await result("select public.student_room_gift_admin_save_v1('free_allowance',null,20,true,null) x")
await db.exec(`update student_room_gifts_private.free_allowances set balance=3 where user_id='${a}'`)
await send(b,'heart','40000000-0000-4000-8000-000000000096');v=await vault();assert.equal(v.free_balance,13);assert.equal(v.earned_balance,19);assert.equal(await grantCount(a),3)
await db.exec(`update student_preview_games_private.app_last_seen set last_seen_at=now()-interval '10 minutes' where user_id='${a}'`);v=await vault();assert.equal(v.free_balance,0);assert.equal(v.earned_balance,19)
assert.equal(await result("select has_function_privilege('authenticated','student_room_gifts_private.ensure_free(uuid)','execute') x"),false)
assert.equal(await result("select has_table_privilege('authenticated','student_room_gifts_private.free_allowances','update') x"),false)
console.log('PASS: 5,000,000 initial/refill, duplicate heartbeat/send, earned isolation, recipient nontransfer, disabled/re-enabled/changed amount, incomplete/bot/banned/inactive, admin-only ACL, synthetic concurrent call burst.')
await db.close()

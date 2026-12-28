import {createRequire} from 'node:module'
const require=createRequire(process.env.PGLITE_TEST_PACKAGE||import.meta.url)
const {PGlite}=require('@electric-sql/pglite')
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const db=new PGlite()
const uid='11111111-1111-4111-8111-111111111111', owner='22222222-2222-4222-8222-222222222222', second='33333333-3333-4333-8333-333333333333'
await db.exec(`
create role anon; create role authenticated;
create schema auth; create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
create table auth.users(id uuid primary key,email text,raw_app_meta_data jsonb,email_confirmed_at timestamptz,banned_until timestamptz);
create schema student_preview_referral_private;create schema student_preview_profile_private;
create table student_preview_profile_private.completed(user_id uuid primary key references auth.users(id));
create table student_preview_referral_private.attributions(referred_user uuid primary key references auth.users(id),inviter_user uuid references auth.users(id),code_at_signup text);
create table public.student_preview_flags_v1(feature_key text primary key,name text,state text,description text,launch_at timestamptz);
create table student_preview_referral_private.test_codes(code text primary key, owner_id uuid references auth.users(id));
create function student_preview_referral_private.enabled(p_key text) returns boolean language sql stable as $$select exists(select 1 from public.student_preview_flags_v1 where feature_key=p_key and state='active')$$;
create function student_preview_referral_private.inviter(p_code text) returns uuid language sql stable as $$select owner_id from student_preview_referral_private.test_codes where code=p_code$$;
create function public.student_referral_signup_enabled_v1() returns boolean language sql stable as $$select true$$;
create function public.student_referral_code_validate_v1(p_code text) returns boolean language sql stable as $$select student_preview_referral_private.inviter(p_code) is not null$$;
insert into auth.users values('${owner}','owner@example.test','{"provider":"email"}',now(),null);
insert into student_preview_referral_private.test_codes values('1','${owner}');
`)
await db.exec(readFileSync(new URL('../production-migration/student-google-referral-draft.sql',import.meta.url),'utf8'))
const scalar=async (q,params=[])=>Object.values((await db.query(q,params)).rows[0])[0]
const insert=async(id,email,provider)=>db.query("insert into auth.users values($1,$2,jsonb_build_object('provider',$3::text),now(),null)",[id,email,provider])
assert.equal(await scalar('select public.student_google_signup_ready_v1()'),false)
await db.exec(readFileSync(new URL('../production-migration/student-google-referral-qa.sql',import.meta.url),'utf8'))
assert.equal(await scalar("select public.student_google_signup_test_ready_v1('student@example.test')"),false)
await db.exec("insert into student_google_signup_private.test_allowlist values(sha256(convert_to('student@example.test','UTF8')),now()+interval '1 hour')")
assert.equal(await scalar("select public.student_google_signup_test_ready_v1('Student@example.test')"),true)
assert.equal(await scalar("select public.student_google_signup_test_ready_v1('stranger@example.test')"),false)
assert.equal(await scalar("select public.student_google_signup_prepare_v1('stranger@example.test','1')"),false)
assert.equal(await scalar("select public.student_google_signup_prepare_v1('student@example.test','1')"),true)
await db.exec("update student_google_signup_private.test_allowlist set expires_at=now()-interval '1 second'")
assert.equal(await scalar("select public.student_google_signup_test_ready_v1('student@example.test')"),false)
await db.exec("delete from student_google_signup_private.intents")

await assert.rejects(insert(uid,'student@example.test','google'),/student_google_signup_closed/)
await insert(second,'legacy@example.test','email')
await db.exec("update public.student_preview_flags_v1 set state='active' where feature_key='google_signup'")
assert.equal(await scalar("select public.student_google_signup_prepare_v1('student@example.test','999')"),false)
await assert.rejects(insert(uid,'student@example.test','google'),/student_google_referral_required/)
assert.equal(await scalar("select public.student_google_signup_prepare_v1('student@example.test','1')"),true)
await assert.rejects(insert(uid,'wrong@example.test','google'),/student_google_referral_required/)
await insert(uid,'Student@example.test','google')
assert.equal(await scalar("select count(*)::integer from student_google_signup_private.intents"),0)
await assert.rejects(db.query('insert into student_preview_profile_private.completed values($1)',[uid]),/رمز الإحالة/)
await db.query("select set_config('test.uid',$1,false)",[uid])
assert.equal(await scalar('select public.student_google_referral_pending_v1()'),true)
await db.query("insert into student_preview_referral_private.test_codes values('2',$1)",[uid])
assert.equal(await scalar("select public.student_google_referral_confirm_v1('2')"),false)
assert.equal(await scalar("select public.student_google_referral_confirm_v1('999')"),false)
assert.equal(await scalar("select public.student_google_referral_confirm_v1('1')"),true)
assert.equal(await scalar("select public.student_google_referral_confirm_v1('1')"),false)
assert.equal(await scalar('select public.student_google_referral_pending_v1()'),false)
assert.equal(await scalar('select count(*)::integer from student_preview_referral_private.attributions'),1)
await db.query('insert into student_preview_profile_private.completed values($1)',[uid])
await db.query('insert into student_preview_profile_private.completed values($1)',[second])
assert.equal(await scalar("select has_function_privilege('anon','public.student_google_referral_confirm_v1(text)','execute')"),false)
assert.equal(await scalar("select has_function_privilege('anon','public.student_google_signup_prepare_v1(text,text)','execute')"),true)
await db.close()
console.log('draft migration verified: disabled, mandatory invite, wrong email, one-use intent, self referral denied, profile gate, one attribution, legacy unchanged, ACL')

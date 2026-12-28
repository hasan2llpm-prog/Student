// Isolated PostgreSQL regression using the real migration and minimal existing RPC contracts.
// STUDENT_PGLITE=/path/to/@electric-sql/pglite/dist/index.js node scripts/test-deferred-referral.mjs
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
const {PGlite}=await import(process.env.STUDENT_PGLITE?pathToFileURL(process.env.STUDENT_PGLITE).href:'@electric-sql/pglite')
const db=new PGlite()
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
try{
 await db.exec(`
 create role anon;create role authenticated;
 create schema auth;create schema student_google_signup_private;create schema student_preview_profile_private;create schema student_preview_referral_private;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
 create table auth.users(id uuid primary key,email text,raw_app_meta_data jsonb not null,raw_user_meta_data jsonb not null default '{}',email_confirmed_at timestamptz,banned_until timestamptz);
 create table public.profiles(id uuid primary key,profile_completed_at timestamptz);
 create table student_google_signup_private.pending(user_id uuid primary key references auth.users(id),proposed_code text not null,confirmed_at timestamptz);
 create table student_google_signup_private.intents(email_hash bytea primary key,code text,expires_at timestamptz);
 create table student_preview_profile_private.completed(user_id uuid primary key);
 create table student_preview_referral_private.attributions(referred_user uuid primary key,inviter_user uuid,code_at_signup text);
 create table student_preview_referral_private.codes(code text primary key,owner_id uuid);
 create function student_preview_referral_private.inviter(p_code text) returns uuid language sql stable as $$select owner_id from student_preview_referral_private.codes where code=p_code$$;
 create function public.student_google_signup_ready_v1() returns boolean language sql stable as $$select coalesce(current_setting('test.google',true),'on')<>'off'$$;
 create function public.student_google_signup_test_ready_v1(text) returns boolean language sql stable as $$select false$$;
 create function public.student_referral_signup_enabled_v1() returns boolean language sql stable as $$select true$$;
 create function public.student_google_referral_pending_v1() returns boolean language sql stable as $$select exists(select 1 from student_google_signup_private.pending where user_id=auth.uid() and confirmed_at is null)$$;
 create function student_google_signup_private.capture() returns trigger language plpgsql as $$begin return new;end$$;
 create trigger student_google_invite_on_signup after insert on auth.users for each row execute function student_google_signup_private.capture();
 create function student_google_signup_private.guard_profile_complete() returns trigger language plpgsql as $$begin if exists(select 1 from student_google_signup_private.pending where user_id=new.user_id and confirmed_at is null) then raise exception 'required';end if;return new;end$$;
 create trigger student_google_referral_before_complete before insert on student_preview_profile_private.completed for each row execute function student_google_signup_private.guard_profile_complete();
 create function public.student_preview_my_profile_v1() returns jsonb language sql stable as $$select jsonb_build_object('owner_exempt',false,'requires_setup',not exists(select 1 from student_preview_profile_private.completed where user_id=auth.uid()))$$;
 create function public.student_preview_save_profile_v1(p_name text,p_username text,p_province text,p_gender text,p_school text,p_university text,p_department text,p_stage text,p_role text,p_avatar text) returns void language plpgsql as $$begin if p_name='wrong' then raise exception 'invalid_profile';end if;update public.profiles set profile_completed_at=now() where id=auth.uid();insert into student_preview_profile_private.completed values(auth.uid()) on conflict do nothing;end$$;
 insert into auth.users values('${uid(1)}','inviter@invalid','{"provider":"email"}','{"student_referral_policy":"v1"}',now(),null);
 insert into public.profiles values('${uid(1)}',now());
 insert into student_preview_profile_private.completed values('${uid(1)}');
 insert into student_preview_referral_private.codes values('1','${uid(1)}');
 `)
 await db.exec(readFileSync(new URL('../../supabase/student-migrations/202612280647_deferred_signup_referral.sql',import.meta.url),'utf8'))
 async function user(n,provider,meta={}){await db.query('insert into auth.users values($1,$2,$3,$4,now(),null)',[uid(n),n+'@invalid',JSON.stringify({provider}),JSON.stringify(meta)]);await db.query('insert into public.profiles values($1,null)',[uid(n)])}
 async function login(n){await db.query("select set_config('test.uid',$1,false)",[uid(n)])}
 const pending=async()=> (await db.query('select public.student_google_referral_pending_v1() as v')).rows[0].v
 const call=(name,code)=>db.query("select public.student_preview_save_profile_with_referral_v2($1,'user','بغداد','male','school','','','','student','avatar',$2)",[name,code])
 await user(2,'google');await login(2);assert.equal(await pending(),true)
 assert.equal((await db.query('select public.student_preview_my_profile_v2() as p')).rows[0].p.referral_required,true)
 await assert.rejects(db.query('update public.profiles set profile_completed_at=now() where id=$1',[uid(2)]),/رمز الإحالة/)
 await assert.rejects(db.query('insert into student_preview_profile_private.completed values($1)',[uid(2)]),/required/)
 await assert.rejects(call('good','999'),/رمز الإحالة/)
 await db.query('insert into student_preview_referral_private.codes values($1,$2)',['2',uid(2)])
 await assert.rejects(call('good','2'),/رمز الإحالة/)
 await assert.rejects(call('wrong','1'),/invalid_profile/);assert.equal(await pending(),true)
 assert.equal(Number((await db.query('select count(*) n from student_preview_referral_private.attributions')).rows[0].n),0)
 await call('good','1');assert.equal(await pending(),false)
 assert.equal((await db.query('select public.student_preview_my_profile_v2() as p')).rows[0].p.requires_setup,false)
 await call('good','1');assert.equal(Number((await db.query('select count(*) n from student_preview_referral_private.attributions')).rows[0].n),1)
 await user(3,'email',{student_referral_policy:'v2'});await login(3);assert.equal(await pending(),true)
 await user(4,'email');await login(4);assert.equal(await pending(),true)
 await user(5,'email',{student_referral_policy:'v1'});await login(5);assert.equal(await pending(),false)
 await login(1);assert.equal(await pending(),false)
 await db.query("select set_config('test.google','off',false)")
 await assert.rejects(user(6,'google'),/student_google_signup_closed/)
 console.log('PASS: new Google/email defer; old account unchanged; provider flag; no missing/invalid/self referral; guarded profile; atomic rollback and one attribution.')
}finally{await db.close()}

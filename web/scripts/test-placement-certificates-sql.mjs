import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
import {createDiagnostic,scoreDiagnostic} from '../src/placementDiagnostic.ts'
const {PGlite}=await import(process.env.STUDENT_PGLITE?pathToFileURL(process.env.STUDENT_PGLITE).href:'@electric-sql/pglite')
const db=new PGlite()
const u='00000000-0000-0000-0000-000000000001',v='00000000-0000-0000-0000-000000000002'
try{
 await db.exec(`create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);insert into auth.users values('${u}'),('${v}');
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
 create table public.profiles(id uuid primary key,full_name text,username text);insert into public.profiles values('${u}','اسم الاختبار','test'),('${v}','آخر','two');
 create table public.student_preview_flags_v1(feature_key text primary key,name text,description text,state text,launch_at timestamptz);insert into public.student_preview_flags_v1 values('placement','placement','','active',null);
 create table public.student_english_profiles(user_id uuid primary key,overall_level text,grammar_level text,vocabulary_level text,placement_score int,placement_completed_at timestamptz);
 create function public.student_save_placement_result(o text,g text,v text,s int) returns void language sql as $$
 insert into public.student_english_profiles values(auth.uid(),o,g,v,s,now()) on conflict(user_id) do update set overall_level=o,grammar_level=g,vocabulary_level=v,placement_score=s,placement_completed_at=now()$$;
 create function public.student_get_my_english_profile() returns setof public.student_english_profiles language sql as $$select * from public.student_english_profiles where user_id=auth.uid()$$;
 create function public.student_is_blocked_with(uuid) returns boolean language sql as $$select false$$;
 create function public.student_preview_community_visible_v1(uuid) returns boolean language sql as $$select true$$;
 grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;
 `)
 await db.exec(readFileSync(new URL('../../supabase/student-migrations/202612282239_student_placement_certificates.sql',import.meta.url),'utf8'))
 await db.exec("set role authenticated;select set_config('test.uid','"+u+"',false)")
 const form=createDiagnostic(),answers=form.map(q=>({id:q.id,value:q.accepted[0]})),arg=JSON.stringify(answers),attempt=crypto.randomUUID()
 async function rpc(sql,args=[]){return (await db.query(sql,args)).rows[0]?.p}
 const p=await rpc('select public.student_preview_save_placement_certificate_v1($1::jsonb,$2::uuid) p',[arg,attempt]);assert.equal(p.placement_score,scoreDiagnostic(answers).placement_score);assert.equal(p.overall_level,'C2');assert(p.certificate_id)
 assert.equal((await rpc('select public.student_preview_save_placement_certificate_v1($1::jsonb,$2::uuid) p',[arg,attempt])).certificate_id,p.certificate_id)
 const my=await rpc('select public.student_certificate_my_v1(null) p');assert.equal(my.id,p.certificate_id);assert.equal(my.score,100);assert.equal(my.rating,'امتياز');assert.equal(my.token,null);assert.equal(my.skills.listening,6)
 assert.deepEqual(await rpc('select public.student_certificate_recent_v1() p'),[])
 const c=await rpc('select public.student_share_placement_certificate_public_v1($1::uuid) p',[my.id]);assert(c.token)
 await db.exec("reset role;set role anon;select set_config('test.uid','',false)")
 const pub=await rpc('select public.student_verify_placement_certificate_public_v1($1::uuid) p',[c.token]);assert.equal(pub.name,'اسم الاختبار');assert.equal(pub.score,100);assert(!Object.hasOwn(pub,'user_id'))
 await assert.rejects(db.query('select public.student_certificate_my_v1(null)'),/permission denied/)
 await db.exec("reset role;set role authenticated;select set_config('test.uid','"+v+"',false)")
 assert.equal(await rpc('select public.student_certificate_my_v1($1::uuid) p',[c.id]),null)
 await assert.rejects(db.query('select public.student_certificate_publish_v1($1::uuid,true)',[c.id]),/certificate_unavailable/)
 await db.exec("select set_config('test.uid','"+u+"',false)")
 await db.query('select public.student_certificate_publish_v1($1::uuid,true)',[c.id])
 const feed=await rpc('select public.student_certificate_recent_v1() p');assert.equal(feed.length,1);assert.equal(feed[0].certificate_id,c.id);assert(!Object.hasOwn(feed[0],'token'))
 await db.query('select public.student_certificate_publish_v1($1::uuid,false)',[c.id]);assert.deepEqual(await rpc('select public.student_certificate_recent_v1() p'),[])
 await db.query('select public.student_unshare_placement_certificate_v1($1::uuid)',[c.id]);assert.equal(await rpc('select public.student_verify_placement_certificate_public_v1($1::uuid) p',[c.token]),null)
 const partial=form.map(q=>({id:q.id,value:q.skill==='listening'?null:q.accepted[0]}));const p2=await rpc('select public.student_preview_save_placement_certificate_v1($1::jsonb,$2::uuid) p',[JSON.stringify(partial),crypto.randomUUID()]);assert(!p2.certificate_id)
 const low=await rpc('select public.student_preview_save_placement_certificate_v1($1::jsonb,$2::uuid) p',[JSON.stringify(form.map(q=>({id:q.id,value:'wrong'}))),crypto.randomUUID()]);assert.equal(low.placement_score,0);assert(low.certificate_id)
 await assert.rejects(db.query("select * from student_placement_private.certificates"),/permission denied/)
 console.log('PASS: server score, idempotent certificate, all grades, partial no issue, opt-in QR, revoke, feed consent, account isolation, private ACL.')
}finally{await db.close()}

// Local Postgres/WASM test only: no production database is read or changed.
// STUDENT_PGLITE=/path/to/@electric-sql/pglite/dist/index.js node scripts/test-placement-v2-sql.mjs
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
import {createDiagnostic,scoreDiagnostic} from '../src/placementDiagnostic.ts'
const {PGlite}=await import(process.env.STUDENT_PGLITE?pathToFileURL(process.env.STUDENT_PGLITE).href:'@electric-sql/pglite')
const db=new PGlite()
try{
 await db.exec(`create role anon;create role authenticated;create schema auth;
 create function auth.uid() returns uuid language sql stable as $$select '00000000-0000-0000-0000-000000000001'::uuid$$;
 create table public.student_english_profiles(user_id uuid primary key,overall_level text,grammar_level text,vocabulary_level text,placement_score int,placement_completed_at timestamptz);
 create function public.student_save_placement_result(o text,g text,v text,s int) returns void language sql as $$
 insert into public.student_english_profiles values(auth.uid(),o,g,v,s,now()) on conflict(user_id) do update set overall_level=o,grammar_level=g,vocabulary_level=v,placement_score=s,placement_completed_at=now()$$;
 create function public.student_get_my_english_profile() returns setof public.student_english_profiles language sql as $$select * from public.student_english_profiles where user_id=auth.uid()$$;
 grant usage on schema auth to authenticated;grant select,insert,update on public.student_english_profiles to authenticated;
 `)
 await db.exec(readFileSync(new URL('../../production-migration/student-placement-diagnostic-v2.sql',import.meta.url),'utf8'))
 await db.exec('set role authenticated')
 for(let i=0;i<20;i++){
  const form=createDiagnostic(),answers=form.map(q=>({id:q.id,value:i%3===0&&q.skill==='listening'?null:Math.random()<.7?' '+q.accepted[0].toUpperCase()+' ':'wrong'}))
  const expected=scoreDiagnostic(answers)
  const response=(await db.query('select public.student_preview_save_placement_v2($1::jsonb) p',[JSON.stringify(answers)])).rows[0].p
  for(const k of ['overall_level','grammar_level','vocabulary_level','placement_score'])assert.equal(response[k],expected[k])
 }
 const form=createDiagnostic(),answers=form.map(q=>({id:q.id,value:q.accepted[0]}))
 await assert.rejects(db.query('select public.student_preview_save_placement_v2($1::jsonb)',[JSON.stringify(answers.slice(1))]),/invalid_assessment/)
 await assert.rejects(db.query('select public.student_preview_save_placement_v2($1::jsonb)',[JSON.stringify(answers.map((a,i)=>i===0?{...a,value:null}:a))]),/invalid_answer/)
 await db.exec('reset role;set role anon')
 await assert.rejects(db.query('select public.student_preview_save_placement_v2($1::jsonb)',[JSON.stringify(answers)]),/permission denied/)
 console.log('PASS: compiled and executed v2 RPC in local Postgres; 20 randomized server/client scoring comparisons, invalid attempts and anon denied')
}finally{await db.close()}

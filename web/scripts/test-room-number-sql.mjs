import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
const {PGlite}=await import(process.env.STUDENT_PGLITE?pathToFileURL(process.env.STUDENT_PGLITE).href:'@electric-sql/pglite')
const db=new PGlite()
try{
 await db.exec(`
 create role anon; create role authenticated;
 create schema student_rooms_v3_private;
 create table public.student_rooms_v3(id uuid primary key default gen_random_uuid(),name text not null,created_by uuid default gen_random_uuid(),created_at timestamptz not null default now(),expires_at timestamptz not null default 'infinity', member_count int not null default 0);
 create policy room_select on public.student_rooms_v3 for select to authenticated using(true);
 alter table public.student_rooms_v3 enable row level security;
 grant select on public.student_rooms_v3 to authenticated;
 insert into public.student_rooms_v3(id,name,created_at) values ('00000000-0000-0000-0000-000000000002','Second','2026-12-02'),('00000000-0000-0000-0000-000000000001','First','2026-12-01');
 `)
 await db.exec(readFileSync(new URL('../../supabase/student-migrations/202612280738_room_number.sql',import.meta.url),'utf8'))
 const rows=()=>db.query('select name,room_code from public.student_rooms_v3 order by room_code')
 assert.deepEqual((await rows()).rows,[{name:'First',room_code:1},{name:'Second',room_code:2}])
 await db.exec(`update public.student_rooms_v3 set name='Renamed',member_count=2 where room_code=1;`)
 assert.deepEqual((await rows()).rows[0],{name:'Renamed',room_code:1})
 // The trigger, not caller input, assigns the next available id.
 await db.exec("insert into public.student_rooms_v3(name,room_code) values('Third',999)")
 assert.equal((await rows()).rows[2].room_code,3)
 await assert.rejects(db.exec("update public.student_rooms_v3 set room_code=999 where room_code=3"),/room_code_immutable/)
 // 996 inserts fill the remaining codes; every row receives a different id.
 await db.exec("insert into public.student_rooms_v3(name) select 'room '||g from generate_series(1,996) g")
 const count=(await db.query('select count(*)::int as total,count(distinct room_code)::int as distinct_codes,min(room_code)::int as first,max(room_code)::int as last from public.student_rooms_v3')).rows[0]
 assert.deepEqual(count,{total:999,distinct_codes:999,first:1,last:999})
 await assert.rejects(db.exec("insert into public.student_rooms_v3(name) values('Overflow')"),/room_code_pool_exhausted/)
 // Explicit deletion releases only the deleted room's ID; remaining rooms are never renumbered.
 await db.exec("delete from public.student_rooms_v3 where room_code=5; insert into public.student_rooms_v3(name) values('New room')")
 assert.equal((await db.query("select room_code from public.student_rooms_v3 where name='New room'")).rows[0].room_code,5)
 const gates=(await db.query("select has_table_privilege('authenticated','public.student_rooms_v3','SELECT') as reads,has_table_privilege('authenticated','public.student_rooms_v3','INSERT') as inserts,has_function_privilege('authenticated','student_rooms_v3_private.assign_room_code()','EXECUTE') as execute_trigger")).rows[0]
 assert.deepEqual(gates,{reads:true,inserts:false,execute_trigger:false})
 console.log('PASS: actual room-code migration on local PostgreSQL engine: deterministic backfill, immutable codes, authoritative assignment, 999 unique IDs, exhaustion error, explicit deletion reuse, unchanged SELECT/write/trigger grants.')
}finally{await db.close()}

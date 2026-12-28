import assert from 'node:assert/strict';
// Run with a temporary test-only PGlite installation, no real database.
// STUDENT_PGLITE=/path/to/@electric-sql/pglite/dist/index.js node scripts/test-arabic-search-sql.mjs
import {pathToFileURL} from 'node:url';
const {PGlite}=await import(process.env.STUDENT_PGLITE?pathToFileURL(process.env.STUDENT_PGLITE).href:'@electric-sql/pglite');
import {readFileSync} from 'node:fs';
const db=new PGlite();
await db.exec(`
 CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
 CREATE SCHEMA auth; CREATE SCHEMA student_preview_games_private; CREATE SCHEMA student_preview_chat_private; CREATE SCHEMA student_preview_admin_private; CREATE SCHEMA student_identity_private; CREATE SCHEMA student_admin_private; CREATE SCHEMA student_earned_verification_private;
 CREATE FUNCTION student_preview_admin_private.require(section text) returns void language plpgsql as $$begin if auth.uid() is distinct from '00000000-0000-0000-0000-000000000001'::uuid then raise exception 'permission_denied';end if;end$$;
 CREATE FUNCTION student_admin_private.require_admin() returns void language sql as $$select student_preview_admin_private.require('roles')$$;
 CREATE FUNCTION student_earned_verification_private.require_owner() returns void language sql as $$select student_preview_admin_private.require('owner')$$;
 CREATE TABLE student_identity_private.identity_state(user_id uuid,identity_locked_until timestamptz);
 CREATE TABLE student_preview_admin_private.staff(user_id uuid,role text);
 CREATE FUNCTION auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 CREATE FUNCTION public.student_beta_chat_account_allowed() returns boolean language sql stable as $$select auth.uid() is not null$$;
 CREATE FUNCTION public.student_is_blocked_with(id uuid) returns boolean language sql stable as $$select id='00000000-0000-0000-0000-000000000004'$$;
 CREATE FUNCTION student_preview_games_private.me() returns uuid language sql stable as $$select auth.uid()$$;
 CREATE FUNCTION student_preview_games_private.is_online(id uuid) returns boolean language sql stable as $$select id='00000000-0000-0000-0000-000000000002'$$;
 CREATE FUNCTION student_preview_chat_private.active(id uuid) returns boolean language sql stable as $$select id is not null$$;
 CREATE TABLE public.profiles(id uuid primary key,username text,full_name text,avatar_url text,role text,governorate text,account_status text,is_verified boolean,verification_color text,profile_completed_at timestamptz,created_at timestamptz default now());
 CREATE TABLE auth.users(id uuid primary key,banned_until timestamptz);
 CREATE TABLE public.student_preview_flags_v1(feature_key text,state text,launch_at timestamptz);
 CREATE TABLE public.chat_conversations(id uuid,kind text,title text,description text,avatar_url text,is_public boolean,updated_at timestamptz);
 CREATE TABLE public.chat_members(conversation_id uuid,user_id uuid,is_banned boolean);
 CREATE TABLE public.english_vocabulary(id uuid,word text,meaning_ar text,level text,part_of_speech text,example_en text,example_ar text,source_rank integer,is_active boolean);
 CREATE TABLE public.education_materials(id uuid,title text,description text,material_type text,file_url text,external_url text,file_name text,mime_type text,status text,created_at timestamptz);
 INSERT INTO public.profiles values
 ('00000000-0000-0000-0000-000000000001','owner','حسابي',null,'student','بغداد','public',false,null,now(),now()),
 ('00000000-0000-0000-0000-000000000002','ahmad123','أَحـمَد عَلِيّ','https://example.com/avatar','student','بغداد','private',false,null,now(),now()),
 ('00000000-0000-0000-0000-000000000003','teacher','إِبْراهِيم','https://example.com/avatar2','teacher','البصرة','public',true,'blue',now(),now()),
 ('00000000-0000-0000-0000-000000000004','blocked','أحمد محظور',null,'student','البصرة','public',true,'blue',now(),now());
 INSERT INTO auth.users(id) SELECT id FROM public.profiles;
 INSERT INTO public.student_preview_flags_v1 values ('verified_priority','active',null);
 INSERT INTO public.chat_conversations VALUES ('00000000-0000-0000-0000-000000000011','group','أَلعاب',null,null,true,now()),('00000000-0000-0000-0000-000000000012','group','أصدقاء',null,null,false,now());
 INSERT INTO public.english_vocabulary VALUES ('00000000-0000-0000-0000-000000000021','lion','أَسَد','A1','noun','a lion','أسد',1,true),('00000000-0000-0000-0000-000000000022','rabbit','أرنب','A1','noun','a rabbit','أرنب',2,false);
 INSERT INTO public.education_materials VALUES ('00000000-0000-0000-0000-000000000031','إملاء',null,'doc',null,null,null,null,'published',now()),('00000000-0000-0000-0000-000000000032','إملاء مسودة',null,'doc',null,null,null,null,'draft',now());
 GRANT USAGE ON SCHEMA auth TO authenticated; GRANT SELECT ON public.profiles, public.student_preview_flags_v1,public.english_vocabulary,public.education_materials TO authenticated;
 ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
 CREATE POLICY profile_view ON public.profiles FOR SELECT TO authenticated USING (true);
 ALTER TABLE public.education_materials ENABLE ROW LEVEL SECURITY;
 CREATE POLICY materials_view ON public.education_materials FOR SELECT TO authenticated USING (status='published');
 ALTER TABLE public.english_vocabulary ENABLE ROW LEVEL SECURITY;
 CREATE POLICY vocab_view ON public.english_vocabulary FOR SELECT TO authenticated USING (is_active);
`);
const migration=readFileSync(new URL('../../production-migration/student-arabic-search.sql',import.meta.url),'utf8');
try{await db.exec(migration)}catch(e){console.error(e.message,e.position,e.query?.slice(0,200));throw e}
const q=async(sql,args=[]) => (await db.query(sql,args)).rows;
const asUser='00000000-0000-0000-0000-000000000001';
await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${asUser}',false)`);
const normalized=(await q("select public.student_search_normalize_v1(' @ أَحـمَد عَلِيّ ١٢۳۴  ﺣﺴﻦ ') as v"))[0].v;
assert.equal(normalized,'احمد علي 1234 حسن');
const people=await q("select username,governorate,avatar_url from public.student_search_accounts_v1($1)",['ا']);
assert.ok(people.some(r=>r.username==='ahmad123'&&r.avatar_url&&r.governorate===null),'private governorate redacted and avatar retained');
assert.ok(people.some(r=>r.username==='teacher'));
assert.ok(!people.some(r=>r.username==='blocked'),'blocked account excluded');
assert.equal((await q("select username from public.student_search_accounts_v1($1)",['@AHMAD123']))[0].username,'ahmad123');
assert.equal((await q("select username from public.student_search_accounts_v1($1)",['احم']))[0].username,'ahmad123');
assert.equal((await q("select username from public.student_preview_chat_people_v1($1,30)",['احم']))[0].username,'ahmad123');
assert.equal((await q("select username,online from public.student_preview_game_search_v1($1)",['احم']))[0].online,true);
assert.equal((await q("select title from public.student_preview_chat_discover($1)",['ا'])).length,1);
assert.equal((await q("select word from public.student_search_words_folded_v1($1)",['ا'])).length,1);
assert.equal((await q("select title from public.student_search_materials_folded_v1($1)",['ا'])).length,1);
assert.equal((await q("select count(*)::int n from public.student_search_accounts_v1($1)",['%']))[0].n,0);
const adminUsers=(await q("select public.student_preview_verification_list_v1('احم',30,0) as r"))[0].r;
assert.ok(adminUsers.some(x=>x.username==='ahmad123'));
const giftMatches=(await q("select public.student_cosmetics_admin_people_v1('احم') as r"))[0].r;
assert.ok(giftMatches.some(x=>x.username==='ahmad123'));
const supportMatches=(await q("select public.student_preview_support_candidates_v1('ا',null) as r"))[0].r;
assert.ok(supportMatches.some(x=>x.username==='ahmad123'));
await db.exec("set role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false)");
await assert.rejects(q("select public.student_preview_verification_list_v1('ا',30,0)"),/permission_denied/);
await assert.rejects(q("select public.student_cosmetics_admin_people_v1('ا')"),/permission_denied/);
await assert.rejects(q("select public.student_preview_support_candidates_v1('ا',null)"),/permission_denied/);
await db.exec("set role anon");
await assert.rejects(q("select public.student_search_normalize_v1('أَحـمَد')"),/permission denied/);

console.log('PASS: actual PostgreSQL migration executes; Arabic first-letter and folded identity names, English @username, chat/game pickers, one-letter public chat only, private governorate and blocked accounts, dictionary/course status predicates and literal percent.');
await db.close();

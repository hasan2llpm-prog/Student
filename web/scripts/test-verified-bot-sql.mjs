// Run real migrations on local PGlite with fixture profiles/game bank; no network/live data.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
const {PGlite}=await import(process.env.STUDENT_PGLITE?pathToFileURL(process.env.STUDENT_PGLITE).href:'@electric-sql/pglite')
const db=new PGlite()
try {
 await db.exec(`create role anon;create role authenticated;create schema auth;create schema student_preview_games_private;
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid',true),'')::uuid $$;
 create table auth.users(id uuid primary key,banned_until timestamptz);
 create table public.profiles(id uuid primary key,full_name text,account_status text);
 create table public.student_preview_flags_v1(feature_key text primary key,name text,description text,state text,launch_at timestamptz);
 create table public.student_preview_game_questions_v1(mode text,question jsonb);
 create table public.student_preview_game_matches_v1(id uuid primary key,mode text,status text,inviter_id uuid,invitee_id uuid,inviter_score int,invitee_score int,inviter_answered int,invitee_answered int,starts_at timestamptz,updated_at timestamptz);
 create table student_preview_games_private.visual_keys(visual_key text primary key);
 create table public.student_english_profiles(user_id uuid,overall_level text,placement_completed_at timestamptz);
 create table public.english_vocabulary(word text,level text,is_active boolean);
 create function student_preview_games_private.level_rank(text) returns numeric language sql immutable as $$select 1::numeric$$;
 create function student_preview_games_private.me() returns uuid language plpgsql stable as $$begin if auth.uid() is null then raise exception 'game_auth_required';end if;return auth.uid();end$$;
 create function student_preview_games_private.require_enabled(text) returns void language sql as $$select null::void$$;
 create function public.student_is_blocked_with(uuid) returns boolean language sql stable as $$select false$$;
 insert into public.student_preview_flags_v1(feature_key,state) values ('home_news_ticker','active');
 insert into auth.users(id) values('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002');
 insert into public.profiles values('00000000-0000-0000-0000-000000000001','Test Student','public'),('00000000-0000-0000-0000-000000000002','Other Student','public');
 insert into public.student_preview_game_questions_v1
 select mode,jsonb_build_object('prompt','Question '||i,'kind','choice','options',jsonb_build_array('wrong','right','also wrong','last wrong'),'word','word'||i,'meaning','meaning'||i,'seconds',30,'correct',1)
 from unnest(array['duel','context','guess','listen','odd','wheel','truefalse']) mode cross join generate_series(1,12)i;`)
 for(const f of ['student-home-game-activity.sql','student-verified-bot-games.sql'])await db.exec(readFileSync(new URL('../../production-migration/'+f,import.meta.url),'utf8'))
 const who=async n=>{await db.exec('reset role;set role authenticated');await db.query("select set_config('app.uid',$1,false)",['00000000-0000-0000-0000-00000000000'+n])}
 const rpc=async(name,args=[])=>{const res=await db.query('select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') AS p',args);return res.rows[0]?.p}
 await who(1)
 await rpc('student_preview_game_set_activity_shared_v1',[true])
 const round=await rpc('student_preview_start_bot_v1',['context']);assert.equal(round.question.position,0);assert.equal(round.answers.length,0);assert(!('correct' in round.question));assert(!('word' in round.question));assert(!('bot_marks' in round))
 assert.equal((await rpc('student_preview_start_bot_v1',['context'])).id,round.id)
 await assert.rejects(db.query('select * from student_preview_games_private.bot_rounds'),/permission denied/)
 await assert.rejects(rpc('student_preview_bot_answer_v1',[round.id,1,'1']),/game_position_invalid/)
 const first=await rpc('student_preview_bot_answer_v1',[round.id,0,'1']);assert.equal(first.score,1);assert.equal(first.position,1);assert.equal(first.answers[0].correct,true)
 const retry=await rpc('student_preview_bot_answer_v1',[round.id,0,'0']);assert.equal(retry.score,1);assert.equal(retry.position,1)
 assert.equal((await db.query('select * from public.student_preview_recent_game_wins_v1()')).rows.length,0)
 await who(2);await assert.rejects(rpc('student_preview_bot_snapshot_v1',[round.id]),/game_not_found/);await assert.rejects(rpc('student_preview_bot_answer_v1',[round.id,1,'1']),/game_not_found/)
 await who(1);let fin;for(let pos=1;pos<10;pos++)fin=await rpc('student_preview_bot_answer_v1',[round.id,pos,'1'])
 assert.equal(fin.status,'finished');assert.equal(fin.score,10);assert.equal(fin.answers.length,10);assert.equal(fin.question,null)
 let feed=(await db.query('select * from public.student_preview_recent_game_wins_v1()')).rows
 assert.equal(feed.length,Number(fin.score>fin.bot_score));if(feed.length)assert.deepEqual(feed[0],{winner_name:'Test Student',mode:'context',opponent_kind:'bot'})
 await rpc('student_preview_game_set_activity_shared_v1',[false]);assert.equal((await db.query('select * from public.student_preview_recent_game_wins_v1()')).rows.length,0)
 await rpc('student_preview_game_set_activity_shared_v1',[true]);assert.equal((await db.query('select * from public.student_preview_recent_game_wins_v1()')).rows.length,0)
 const abandoned=await rpc('student_preview_start_bot_v1',['duel']);await rpc('student_preview_cancel_bot_v1',[abandoned.id]);assert.equal((await rpc('student_preview_bot_snapshot_v1',[abandoned.id])).status,'abandoned')
 const expire=await rpc('student_preview_start_bot_v1',['duel'])
 await db.exec('reset role');await db.query("update student_preview_games_private.bot_rounds set ends_at=clock_timestamp()-interval '1 seconds' where id=$1",[expire.id]);await who(1)
 assert.equal((await rpc('student_preview_bot_answer_v1',[expire.id,0,'1'])).status,'expired')
 // deterministic fixture after source-level scoring above, verify round-window behavior
 const late=await rpc('student_preview_start_bot_v1',['context']);await db.exec('reset role');await db.query("update student_preview_games_private.bot_rounds set question_ends_at=clock_timestamp()-interval '2 seconds' where id=$1",[late.id]);await who(1)
 assert.equal((await rpc('student_preview_bot_answer_v1',[late.id,0,'1'])).answers[0].correct,false)
 await rpc('student_preview_cancel_bot_v1',[late.id])
 for(let i=0;i<26;i++){const x=await rpc('student_preview_start_bot_v1',['context']);await rpc('student_preview_cancel_bot_v1',[x.id])}
 await assert.rejects(rpc('student_preview_start_bot_v1',['context']),/game_bot_limit/)
 await db.exec('reset role;set role anon');await assert.rejects(rpc('student_preview_start_bot_v1',['context']),/permission denied/)
 console.log('PASS: real SQL verified bot, canonical private questions, authoritative scoring, retries, ownership, no partial/expired headlines, consent timing/revocation, daily cap and anon denial')
}finally{await db.close()}

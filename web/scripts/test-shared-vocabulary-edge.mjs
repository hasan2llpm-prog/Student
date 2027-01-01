import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import ts from 'typescript'
const calls=[],uid='00000000-0000-0000-0000-000000000001',token='synthetic-test-token'
let handler,allowed='reserved',auth=true,geminiAnswer='جناس',memoryAnswer='جناس'
globalThis.Deno={env:{get:k=>({SUPABASE_URL:'https://student.test',SUPABASE_SERVICE_ROLE_KEY:'synthetic-service-key',SUPABASE_ANON_KEY:'synthetic-public-key'})[k]},serve:f=>handler=f}
globalThis.__svCreateClient=()=>({auth:{getUser:async(t)=>{assert.equal(t,token);return auth?{data:{user:{id:uid}}}:{error:'denied'}}},rpc:async(name,args)=>{calls.push({rpc:name,args});return {data:name.includes('reserve')?allowed:'added'}}})
const nativeFetch=globalThis.fetch
globalThis.fetch=async(url,opts)=>{
 assert.match(url,/^https:\/\/student\.test\/functions\/v1\/student-translate(?:-gemini)?$/)
 const body=JSON.parse(opts.body);assert.deepEqual(body,{text:'anagram',source:'en',target:'ar'})
 assert.equal(opts.headers.Authorization,'Bearer '+token);assert.equal(opts.headers.apikey,'synthetic-public-key');assert.equal(opts.redirect,'error')
 const gemini=url.endsWith('-gemini');calls.push({url,body})
 return new Response(JSON.stringify({ok:true,engine:gemini?'Gemini':'MyMemory',answer:gemini?geminiAnswer:memoryAnswer}))
}
const f=new URL('.sv-edge-'+process.pid+'.mjs',import.meta.url)
const code=ts.transpileModule(readFileSync(new URL('../../supabase/functions/student-shared-vocabulary/index.ts',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText.replace(/import[^\n]+esm\.sh[^\n]+\n/,'const createClient=globalThis.__svCreateClient;\n')
writeFileSync(f,code)
try{
 await import(f.href)
 async function request(body,withAuth=true){return handler(new Request('https://student.test/functions/v1/student-shared-vocabulary',{method:'POST',headers:withAuth?{Authorization:'Bearer '+token}:{},body:JSON.stringify(body)}))}
 assert.equal((await request({word:'anagram'},false)).status,401);assert.equal(calls.length,0)
 assert.equal((await request({word:'some private sentence'})).status,400);assert.equal(calls.length,0)
 assert.equal((await request({word:'anagram',meaning_ar:'client injection'})).status,400);assert.equal(calls.length,0)
 auth=false;assert.equal((await request({word:'anagram'})).status,401);assert.equal(calls.length,0);auth=true
 for(const status of ['disabled','exists','not_eligible','pending','quota']){allowed=status;calls.length=0;assert.equal((await (await request({word:'anagram'})).json()).status,status);assert.equal(calls.length,1)}
 allowed='reserved';calls.length=0;assert.equal((await (await request({word:'anagram'})).json()).status,'added')
 assert.equal(calls.length,3);assert.equal(calls[2].args.p_meaning_ar,'جناس');assert.equal(calls[2].args.p_user,uid)
 geminiAnswer='private@example.com';calls.length=0;assert.equal((await (await request({word:'anagram'})).json()).status,'added');assert.equal(calls.length,4);assert.equal(calls[3].args.p_meaning_ar,'جناس')
 memoryAnswer='<script>جناس</script>';calls.length=0;assert.equal((await request({word:'anagram'})).status,503);assert.equal(calls.filter(x=>x.rpc?.includes('publish')).length,0)
 console.log('PASS Edge actual handler with synthetic JWT and mocked providers: auth, consent/quota/duplicates, strict token body, same-project authenticated provider, no arbitrary client meaning, malformed result rejection/fallback, no production calls')
}finally{unlinkSync(f);globalThis.fetch=nativeFetch;delete globalThis.Deno;delete globalThis.__svCreateClient}

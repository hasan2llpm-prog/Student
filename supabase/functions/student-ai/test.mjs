import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import {webcrypto} from 'node:crypto'
import {stripTypeScriptTypes} from 'node:module'
let handler, calls=0, usage=0, dailyCount=0, authenticated=true, settingsEnabled=true, time=Date.now()
const alerts=[],logs=[]
let response=new Response('{}',{status:503})
class Clock extends Date {static now(){return time}}
function chain(table){
  const q={select:()=>q,eq:()=>q,contains:()=>q,gte:()=>q,limit:()=>Promise.resolve({data:[]}),maybeSingle:()=>Promise.resolve({data:{is_enabled:settingsEnabled,free_daily_limit:20}}),insert:(v)=>{if(table==='notifications')alerts.push(v);if(table==='student_ai_usage')usage++;return Promise.resolve({data:{}})},then:(resolve)=>resolve({count:dailyCount})};return q
}
const createClient=()=>({auth:{getUser:async()=>authenticated?{data:{user:{id:'synthetic-fixture-account'}},error:null}:{data:{user:null},error:{}}},from:chain})
const mockFetch=async(_url,opts)=>{calls++;const body=JSON.parse(opts.body);assert.equal(body.model,'openrouter/free');assert.equal(body.provider.allow_fallbacks,true);return response.clone()}
const src=fs.readFileSync(new URL('./index.ts',import.meta.url),'utf8').replace(/^import .*?;\n/,'')
const js=stripTypeScriptTypes(src)
vm.runInNewContext(js,{Deno:{serve:f=>handler=f,env:{get:()=> 'TEST_ONLY'}},createClient,fetch:mockFetch,Date:Clock,Response,Request,AbortSignal,crypto:webcrypto,console:{error:(...a)=>logs.push(a)}})
const req=async(mode='translate')=>{const r=await handler(new Request('https://example.invalid',{method:'POST',headers:{Authorization:'Bearer fixture', 'Content-Type':'application/json'},body:JSON.stringify({mode,text:'test-prompt-sensitive'})}));return {status:r.status,data:await r.json()}}
response=new Response(JSON.stringify({error:{code:429,message:'test-prompt-sensitive unsafe',metadata:{provider_code:'rate_limit_exceeded',raw:'SECRET_FROM_PROVIDER'}}}),{status:429,headers:{'Retry-After':'9'}})
let r=await req()
assert.equal(r.status,503);assert.equal(r.data.provider_status,429);assert.equal(r.data.error,'AI_PROVIDER_UNAVAILABLE')
assert.equal(r.data.local_fallback,true);assert.equal(r.data.operation,'translate');assert.equal(r.data.retry_after_seconds,9);assert.equal(calls,1);assert.equal(usage,0)
assert.equal(alerts[0].metadata.request_id,r.data.request_id);assert.equal(alerts[0].audience,'admin')
r=await req('ask');assert.equal(r.status,503);assert.equal(r.data.local_fallback,false);assert.equal(r.data.operation,'ask');assert.equal(calls,1)
authenticated=false;r=await req();assert.equal(r.status,401);assert.equal(calls,1);authenticated=true
dailyCount=20;r=await req();assert.equal(r.status,429);assert.equal(r.data.error,'AI_DAILY_LIMIT');assert.equal(calls,1);dailyCount=0
settingsEnabled=false;r=await req();assert.equal(r.data.error,'AI_DISABLED');assert.equal(calls,1);settingsEnabled=true
time+=10000
response=new Response(JSON.stringify({error:{code:404,message:'No endpoint test-prompt-sensitive',metadata:{provider_code:'SECRET_FROM_PROVIDER'}}}),{status:404})
r=await req('ask');assert.equal(r.status,503);assert.equal(r.data.provider_code,'404');assert.equal(r.data.provider_status,404);assert.equal(calls,2);assert.equal(usage,0)
time+=21000
response=new Response(JSON.stringify({choices:[{message:{content:'Good answer'}}]}),{status:200})
r=await req();assert.equal(r.status,200);assert.equal(r.data.answer,'Good answer');assert.equal(usage,1);assert.equal(calls,3)
response=new Response(JSON.stringify({error:{code:403,message:'unsafe test-prompt-sensitive'}}),{status:403})
r=await req('ask');assert.equal(r.status,502);assert.equal(r.data.provider_status,403);assert.equal(calls,4);assert.equal(usage,1)
response=new Response(JSON.stringify({error:{code:429,message:'embedded rate limit'}}),{status:200})
r=await req();assert.equal(r.status,503);assert.equal(r.data.provider_status,429);assert.equal(calls,5)
time+=31000
response=new Response(JSON.stringify({choices:[{message:{content:''}}]}),{status:200})
r=await req();assert.equal(r.status,502);assert.equal(r.data.error,'EMPTY_AI_RESPONSE');assert.equal(usage,1)
const diagnostic=JSON.stringify({alerts,logs})
assert.ok(!diagnostic.includes('test-prompt-sensitive'));assert.ok(!diagnostic.includes('SECRET_FROM_PROVIDER'))
console.log('PASS: provider 429/404, cooldown, auth/daily limit, free-only success, upstream refusal, embedded error, empty response, usage, sanitized admin/log diagnostics')

// Test deployed handler through a mocked DB and FCM; no network requests leave this process.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import vm from 'node:vm'
const require=createRequire(process.env.STUDENT_TS_REQUIRE||new URL('../web/package.json',import.meta.url))
const ts=require('typescript')
const src=process.env.STUDENT_PUSH_SOURCE||readFileSync(new URL('../supabase/functions/send-push/index.ts',import.meta.url),'utf8')
const stripped=src.replace(/^import .*\n/gm,'')
const code=ts.transpileModule(stripped,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
const id='00000000-0000-4000-8000-000000000001',recipient='00000000-0000-4000-8000-000000000002'
const actor='00000000-0000-4000-8000-000000000003',token='T'.repeat(120),validKey='synthetic-server-key'
let handler,dbCalls=0,invalidToken=false,record,requests=[]
const bindings=[{id:'token-1',fcm_token:token,user_id:recipient,platform:'android-fcm'}]
function query(table){
 const state={};const q={
  select(cols,opts){state.cols=cols;state.head=opts?.head;return q},
  eq(k,v){state[k]=v;return q},neq(){return q},in(k,v){state[k]=v;return q},is(){return q},
  range(){return q},update(){return q},insert(){return q},
  maybeSingle(){if(table==='profiles')return Promise.resolve({data:{role:'student'},error:null})
   if(table==='device_push_tokens')return Promise.resolve({data:invalidToken?null:{id:'token-1'},error:null})
   return Promise.resolve({data:null,error:null})},
  then(resolve){let data=[];if(table==='device_push_tokens'&&state.is_active)data=bindings;
   resolve({data,count:1,error:null})}
 };return q
}
const db={from:query,rpc:async(name,args)=>{dbCalls++;assert.equal(name,'student_push_payload_v1');assert.equal(args.p_notice,id);return {data:record,error:null}}}
class GoogleAuth{async getClient(){return {getAccessToken:async()=>({token:'fake-token'})}}}
const sandbox={exports:{},createClient:()=>db,GoogleAuth,console:{error:()=>{}},TextEncoder,URL,Response,Request,JSON,Set,Map,setTimeout,Deno:{env:{get:k=>({SUPABASE_URL:'https://mock.test',SUPABASE_SERVICE_ROLE_KEY:validKey,FIREBASE_SERVICE_ACCOUNT_JSON:'{}',FIREBASE_PROJECT_ID:'mock'})[k]},serve:f=>handler=f},fetch:async(url,opts)=>{requests.push(JSON.parse(opts.body));return new Response('{}',{status:200})}}
vm.runInNewContext(code,sandbox)
const request=(key,payload)=>handler(new Request('https://example.test/send-push',{method:'POST',headers:{'Content-Type':'application/json',...(key?{Authorization:'Bearer '+key}:{})},body:JSON.stringify(payload)}))
const fake={type:'INSERT',schema:'public',table:'notifications',record:{id,user_id:actor,is_broadcast:true,title:'FORGED',body:'FORGED',metadata:{secret:'FORGED'}}}
assert.equal((await request('',fake)).status,401)
assert.equal((await request('attacker',fake)).status,401)
assert.equal(dbCalls,0);assert.equal(requests.length,0)
record={id,user_id:recipient,actor_id:actor,kind:'message',title:'رسالة من الطالب',body:'المحتوى الموثوق',private_message:true,is_broadcast:false,link:'message/test'}
assert.equal((await request(validKey,fake)).status,200)
assert.equal(dbCalls,1);assert.equal(requests.length,1)
const send=requests.pop().message
assert.deepEqual(send.notification,{title:record.title,body:record.body})
assert.equal(send.token,token);assert.equal(send.android.notification.visibility,'PRIVATE')
assert.equal(send.data.notification_id,id);assert.equal(send.data.metadata,'{}');assert.ok(!JSON.stringify(send).includes('FORGED'))
record={...record,title:'رسالة جديدة',body:'افتح Student لقراءة الرسالة.',hide_actor:true}
await request(validKey,fake);const hidden=requests.pop().message
assert.equal(hidden.data.actor_id,'');assert.equal(hidden.notification.title,'رسالة جديدة')
invalidToken=true;await request(validKey,fake);assert.equal(requests.length,0);invalidToken=false
record={...record,user_id:null,is_broadcast:true};await request(validKey,fake);assert.equal(requests.length,0)
record=null;await request(validKey,fake);assert.equal(requests.length,0)
console.log('Push webhook authorization, trusted-record delivery, private visibility, stale device, forged payload and private broadcast: PASS')

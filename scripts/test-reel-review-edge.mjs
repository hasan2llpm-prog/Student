import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {createRequire} from 'node:module'
const ts=createRequire(new URL('../web/package.json',import.meta.url))('typescript')
const prefix='.test-reel-review-'+process.pid,files=[]
function save(name,s){const u=new URL(prefix+name+'.mjs',import.meta.url);writeFileSync(u,s);files.push(u);return u}
const actor='00000000-0000-4000-8000-000000000001',moderator='00000000-0000-4000-8000-000000000002',held='00000000-0000-4000-8000-000000000003',publicReel='00000000-0000-4000-8000-000000000004'
const stub=save('stub',`
export const calls=[]
export const validConfiguration=()=>true, MAX_VIDEO_BYTES=3145728,MAX_THUMB_BYTES=131072
export async function signedRead(c,path,t,seconds){calls.push(['sign',path,seconds]);return 'https://ik.imagekit.io/mock/'+path}
export const signedUpload=()=>{},verifiedBytes=()=>{},verifiedThumbnail=()=>{},verifiedDetails=()=>{},listAssetFolder=()=>{},eraseAssetFolder=()=>{},inspectMP4=()=>{},inspectJPEG=()=>{}
export function createClient(url,key,options){return key==='service'?{rpc:async(name,args)=>{calls.push(['rpc',name,args]);return {data:name==='student_reel_v2_review_media'?(args.p_user_id==='00000000-0000-4000-8000-000000000002'&&args.p_id==='00000000-0000-4000-8000-000000000003'?{id:args.p_id}:null):(name==='student_reel_v2_read_info'&&args.p_id==='00000000-0000-4000-8000-000000000004'?{id:args.p_id}:null),error:null}}}:{auth:{getUser:async()=>{const token=options.global.headers.Authorization;return {data:{user:token==='Bearer admin'?{id:'00000000-0000-4000-8000-000000000002'}:token==='Bearer member'?{id:'00000000-0000-4000-8000-000000000001'}:null},error:null}}}}}
`)
let handler
globalThis.Deno={env:{get:n=>n==='SUPABASE_SERVICE_ROLE_KEY'?'service':'mock'},serve:fn=>handler=fn}
let source=ts.transpileModule(readFileSync(new URL('../supabase/functions/student-reels-r2/index.ts',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText
for(const p of ['https://esm.sh/@supabase/supabase-js@2.57.4','./imagekit.ts','./media.ts'])source=source.replaceAll('"'+p+'"',JSON.stringify('./'+prefix+'stub.mjs'))
try{
 await import(save('edge',source).href);const {calls}=await import(stub.href)
 const req=(token,action,id)=>handler(new Request('https://example.test',{method:'POST',headers:token?{Authorization:token}:{},body:JSON.stringify({action,id,p_user_id:moderator})}))
 assert.equal((await req(null,'admin_view',held)).status,401)
 assert.equal((await req('Bearer member','admin_view',held)).status,404)
 assert.equal(calls.filter(x=>x[0]==='sign').length,0)
 assert.equal((await req('Bearer admin','view',held)).status,404)
 assert.equal((await req('Bearer admin','admin_view',held)).status,200)
 assert.deepEqual(calls.filter(x=>x[0]==='sign').map(x=>x[2]),[120,120])
 assert.equal((await req('Bearer member','view',publicReel)).status,200)
 assert.deepEqual(calls.filter(x=>x[0]==='sign').map(x=>x[2]),[120,120,90,90])
 assert(calls.some(x=>x[0]==='rpc'&&x[1]==='student_reel_v2_review_media'&&x[2].p_user_id===actor))
 console.log('PASS authenticated review route; caller ID not trusted; held normal reads denied; short signed URLs')
}finally{for(const f of files)unlinkSync(f)}

// Run from web: STUDENT_JSDOM=/absolute/path/to/jsdom/lib/api.js node scripts/test-stale-chat-reminders.mjs
import {cp,writeFile,mkdtemp,symlink,readdir,readFile,rm,mkdir} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {build} from 'vite'
import react from '@vitejs/plugin-react'
const base=resolve(import.meta.dirname,'..')
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const workspace=await mkdtemp(join(base,'.stale-chat-ui-test-'))
try{
 await mkdir(join(workspace,'src'))
 await cp(join(base,'src/StageNotifications.tsx'),join(workspace,'src/StageNotifications.tsx'))
 await symlink(join(base,'node_modules'),join(workspace,'node_modules'),'dir')
 const files={
 'entry.tsx': `import React from 'react'
import {createRoot} from 'react-dom/client'
import StageNotifications from './src/StageNotifications'
import {requests} from './src/productionClient'
let confirmCount=0,canDelete=false,notices:string[]=[]
window.confirm=()=>{confirmCount++;return canDelete}
const root=createRoot(document.querySelector('#app')!)
const wait=()=>new Promise(r=>setTimeout(r,100))
const check=(ok:any,msg:string)=>{if(!ok)throw Error(msg)}
const button=(row:Element,label:string)=>Array.from(row.querySelectorAll('button')).find(b=>b.textContent===label)!
async function test(){
 root.render(<StageNotifications me="user" onBack={()=>{}} onNavigate={()=>{throw Error('unexpected navigation')}} onMessage={()=>{}} onBadge={()=>{}} notice={s=>notices.push(s)} productionMode/>)
 await wait()
 let rows=Array.from(document.querySelectorAll('.sn-row'))
 check(rows.length===2,'two reminders render')
 check(rows.every(r=>button(r,'حذف نهائي')&&button(r,'إبقاء')),'actual Delete/Keep controls')
 button(rows[0],'إبقاء').click();await wait()
 check(requests.length===1&&requests[0].name==='student_stale_chat_decide_v1'&&requests[0].args.p_request==='11111111-1111-4111-8111-111111111111'&&requests[0].args.p_delete===false,'keep exact scoped request')
 check(confirmCount===0,'no confirmation for Keep')
 rows=Array.from(document.querySelectorAll('.sn-row'))
 check(rows.length===1,'keep removed only first prompt')
 button(rows[0],'حذف نهائي').click();await wait()
 check(confirmCount===1&&requests.length===1,'cancel sends no deletion')
 canDelete=true;button(rows[0],'حذف نهائي').click();await wait()
 check(confirmCount===2&&requests.length===2&&requests[1].args.p_request==='22222222-2222-4222-8222-222222222222'&&requests[1].args.p_delete===true,'confirmed delete exact scoped request')
 check(document.querySelectorAll('.sn-row').length===0,'only acted prompts removed')
 check(notices.includes('تم إبقاء المحادثة.')&&notices.includes('تم حذف المحادثة من حسابك.'),'clear result')
 root.unmount()
 document.body.dataset.result='PASS'
}
test().catch(e=>{root.unmount();document.body.dataset.result='FAIL:'+e.message})`,
 'src/productionClient.ts': `const notice=(n:string)=>({key:n,notification_id:n,kind:'stale_chat_reminder',title:'محادثة قديمة',body:'هل تريد حذفها؟',reference_id:n,reference_type:'stale_chat_request',metadata:{},created_at:new Date().toISOString(),unread:true,actor_count:0,actors:[]})
let rows=[notice('11111111-1111-4111-8111-111111111111'),notice('22222222-2222-4222-8222-222222222222')]
export const requests:any[]=[]
export const production={channel:()=>({on(){return this},subscribe(){return this}}),removeChannel:()=>{},rpc:async(name:string,args:any)=>{requests.push({name,args});rows=rows.filter(r=>r.key!==args.p_request);return {data:args.p_delete?'deleted':'kept',error:null}}}
export async function notices(){return rows}
export async function mentionNotice(){return null}
export async function markNotice(){}
export function imageUrl(){return ''}`,
 'src/stagingClient.ts': 'export const staging={}',
 'src/StudentCosmetics.tsx': 'export function AccountName({name}:any){return <span>{name}</span>} export function useCosmeticNames(){return {}}',
 'src/FollowBackButton.tsx': 'export default function FollowBackButton(){return <button>Follow</button>}',
 'src/mobileRuntime.ts': 'export const isNative=false',
 'src/originalNativePush.ts': 'export async function originalPushEnabled(){return false};export async function enableOriginalPush(){};export async function disableOriginalPush(){}',
 'src/stageNotices.ts': 'export function cachedNotices(){return []};export async function feed(){return []};export function saveNotices(){};export async function markNotice(){}',
 'src/stageWebPush.ts': 'export async function deviceNoticesEnabled(){return false};export async function enableDeviceNotices(){};export async function disableDeviceNotices(){};export async function testDeviceNotice(){}'
 }
 for(const [file,source] of Object.entries(files))await writeFile(join(workspace,file),source)
 await writeFile(join(workspace,'index.html'),'<div id="app"></div><script type="module" src="/entry.tsx"></script>')
 await build({root:workspace,configFile:false,plugins:[react()],logLevel:'error'})
 const js=(await readdir(join(workspace,'dist/assets'))).find(f=>f.endsWith('.js'))
 const dom=new JSDOM('<div id="app"></div>',{url:'https://test.example/',runScripts:'dangerously',pretendToBeVisual:true})
 try{
  dom.window.eval(await readFile(join(workspace,'dist/assets',js),'utf8'))
  for(let i=0;i<100&&!dom.window.document.body.dataset.result;i++)await new Promise(r=>setTimeout(r,50))
  const result=dom.window.document.body.dataset.result
  if(result!=='PASS')throw Error(result||'test timed out')
  console.log('PASS mounted stale chat reminders: Keep, cancelled Delete, confirmed Delete, scoped RPC, notification removal')
 }finally{dom.window.close()}
}finally{await rm(workspace,{recursive:true,force:true})}

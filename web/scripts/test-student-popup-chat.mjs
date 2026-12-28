import assert from 'node:assert/strict'
import ts from 'typescript'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL,fileURLToPath} from 'node:url'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const key of ['window','document','navigator','HTMLElement','HTMLInputElement','HTMLTextAreaElement','HTMLButtonElement','Event','MouseEvent','KeyboardEvent'])Object.defineProperty(globalThis,key,{value:key==='window'?dom.window:dom.window[key],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
globalThis.ResizeObserver=class{observe(){} disconnect(){}}
const React=await import('react'),{createRoot}=await import('react-dom/client'),{act,createElement:h}=React
const temp=[]
const filename=name=>'.stage-image-'+process.pid+'-'+name+'.mjs'
function save(name,content){const dest=new URL(filename(name),import.meta.url);writeFileSync(dest,content);temp.push(dest);return dest}
function compile(name,type='ts'){const raw=readFileSync(new URL('../src/'+name+'.'+type,import.meta.url),'utf8');return save(name,ts.transpileModule(raw,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText.replace(/\bimport['" ]+\.\/chat-image\.css['"];?/g,'').replace(/(['"])\.\/([\w-]+)\1/g,(_,q,n)=>q+'./'+filename(n)+q))}
for(const n of ['searchText','chatScroll','stableRefresh','chatPresenceText','chatMedia','mobileBack','reelShareLink'])compile(n)
for(const n of ['StableField','ChatMediaPreview','ChatImageUI','StudentPopupHeading'])compile(n,'tsx')
save('chatVoice','export async function startVoiceCapture(){throw Error()}')
save('StageOwnerSettings','export const OwnerSettings=()=>null')
save('StageMembersPage','export default ()=>null')
save('StageFileReader','export default ()=>null')
save('ReelMessageCard','export default ()=>null')
save('StudentCosmetics','export const useCosmeticNames=()=>({});export const AccountName=({name})=>name')
save('ActiveNowStrip','export default ()=>null')
save('chatDiscovery','export const useChatDiscovery=()=>({rows:[],loading:false})')
save('chatTranslation','export async function translateChatText(){return{}}')
save('communityApi','export const sharedPostId=()=>null')
const backend=save('ChatBackend',`
 export const me='owner',peer='other'
 const rows=['direct','channel'].map(kind=>({id:kind,kind,title:'Room '+kind,other_user_id:kind==='direct'?peer:null,last_at:'2026-12-28T15:00:00Z',can_send:true,my_role:'owner',member_count:2,unread_count:0,pinned_message_id:null}))
 const msgs={direct:[],channel:[]}
 export const calls=[],errors=[]
 export function add(thread,text,file){msgs[thread].push({id:'msg'+msgs[thread].length,conversation_id:thread,sender_id:me,body:text,message_type:'image',media_url:'beta-chat-private://direct/'+thread+'/owner/demo.jpg',file_name:file.name,file_size:file.size,created_at:'2026-12-28T16:00:00Z',reply_to:null,forwarded_from:null,edited_at:null,deleted_at:null})}
 const api={PAGE:20,cachedThreads:()=>rows,cachedMessages:(_,id)=>msgs[id],threads:async()=>rows,cacheThreads(){},history:async id=>[...msgs[id]],cacheMessages(){},members:async()=>[],activity:async()=>[],tick:async()=>{},markRead:async()=>{},groupSettings:async()=>({options:{members_can_send:true,members_can_media:true,members_can_files:true,reactions_enabled:true}}),reactions:async()=>[],sortMessages:x=>[...new Map(x.map(m=>[m.id,m])).values()],messagePreview:m=>m.body,discoverChats:async()=>[],attachmentUrl:async(ref,download)=>{calls.push(['url',ref,download]);return 'https://private.example/signed'},sendMessage:async(me,id,text,file,quote,phase)=>{calls.push(['send',id,text,file.name,file.type,quote]);phase('رفع المرفق…');add(id,text,file)}}
 const channel=()=>({on(){return this},subscribe(){return this}})
 const client={from(){return{select(){return this},limit(){return Promise.resolve({data:[],error:null})}}},channel,removeChannel:async()=>{}}
 export const useChatBackend=()=>({api,client,originalMode:false,avatar:async()=>'',channels:{cleared:'clear',activity:'activity',options:'options',reactions:'reactions'}})
 export const originalChatError=e=>e.message
`)
const {default:Stage}=await import(compile('StageMessages','tsx').href)
const {calls,errors}=await import(backend.href)
const {dispatchMobileBack}=await import(new URL(filename('mobileBack'),import.meta.url).href)
const root=createRoot(document.getElementById('root'))
async function click(label){const node=document.querySelector('button[aria-label="'+label+'"]');assert.ok(node,label);await act(async()=>node.click())}
async function pick(file){const picker=document.querySelector('input[type=file]');Object.defineProperty(picker,'files',{configurable:true,value:[file]});await act(async()=>picker.dispatchEvent(new Event('change',{bubbles:true})))}
async function caption(text){const area=document.querySelector('textarea');area.value=text;await act(async()=>area.dispatchEvent(new Event('input',{bubbles:true})))}
const people=[{id:'other',full_name:'Other user',profile_completed_at:'2026-12-28'}]
const props={me:'owner',people,notice:x=>errors.push(x),startThread:null,onStartConsumed(){},onActiveChange(){}}
try{
 await act(async()=>root.render(h(Stage,props)))
 for(const id of ['direct','channel']){
  const row=[...document.querySelectorAll('.sc-row')].find(e=>e.textContent.includes(id==='direct'?'Other user':'Room channel'));assert.ok(row)
  await act(async()=>row.click());assert.ok(document.querySelector('.sc-chat-active'))
  const file=new File(['photo'],'lesson.jpg',{type:'image/jpeg'})
  await pick(file);assert.ok(document.querySelector('.student-image-draft'))
  await click('إلغاء إرفاق الصورة');assert.equal(document.querySelector('.student-image-draft'),null)
  await pick(file);await caption('تعليق على الصورة')
  assert.equal(document.querySelector('textarea').placeholder,'أضف وصفاً للصورة (اختياري)')
  await click('إرسال الصورة')
  assert.deepEqual(calls.findLast(c=>c[0]==='send'),['send',id,'تعليق على الصورة','lesson.jpg','image/jpeg',null])
  assert.equal(document.querySelector('.student-image-draft'),null)
  assert.match(document.querySelector('.dm-image-caption').textContent,/تعليق على الصورة/)
  const bubble=document.querySelector('.dm-image-bubble');assert.ok(bubble)
  await act(async()=>bubble.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true})))
  assert.ok(document.querySelector('.dm-menu-position>.student-popup-heading'))
  assert.match(document.querySelector('.student-popup-heading').textContent,/خيارات الرسالة/)
  const close=document.querySelector('.student-popup-heading button[aria-label="إغلاق"]');assert.ok(close)
  assert.ok([...document.querySelectorAll('.dm-action-menu>button')].some(x=>x.textContent.includes('رد')))
  await act(async()=>close.click());assert.equal(document.querySelector('.dm-menu-position'),null)
  assert.ok(document.querySelector('.sc-chat-active'))
  await act(async()=>bubble.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true})))
  await act(async()=>{assert.equal(dispatchMobileBack(),true)});assert.equal(document.querySelector('.dm-menu-position'),null)
  await click('عرض الصورة بملء الشاشة');assert.ok(document.querySelector('.student-image-viewer'));assert.equal(document.querySelector('.student-image-viewer img').src,'https://private.example/signed')
  await act(async()=>{assert.equal(dispatchMobileBack(),true)});assert.equal(document.querySelector('.student-image-viewer'),null);assert.ok(document.querySelector('.sc-chat-active'))
  await pick(file);await act(async()=>{assert.equal(dispatchMobileBack(),true)});assert.equal(document.querySelector('.student-image-draft'),null);assert.ok(document.querySelector('.sc-chat-active'))
  await click('رجوع');assert.ok(document.querySelector('.sc-chat-list'))
 }
 assert.deepEqual(errors,[])
 console.log('PASS: actual StageMessages direct + channel context menu opens, displays real existing options and header X, close X and Android back dismiss only popup; file caption/viewer regressions pass.')
}finally{await act(async()=>root.unmount());for(const f of temp)unlinkSync(fileURLToPath(f));dom.window.close()}

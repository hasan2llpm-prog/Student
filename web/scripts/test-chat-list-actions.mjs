import assert from 'node:assert/strict'
import ts from 'typescript'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL,fileURLToPath} from 'node:url'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const key of ['window','document','navigator','HTMLElement','HTMLInputElement','HTMLTextAreaElement','HTMLButtonElement','Event','MouseEvent','KeyboardEvent'])Object.defineProperty(globalThis,key,{value:key==='window'?dom.window:dom.window[key],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
globalThis.ResizeObserver=class{observe(){}disconnect(){}};globalThis.requestAnimationFrame=window.requestAnimationFrame.bind(window);globalThis.cancelAnimationFrame=window.cancelAnimationFrame.bind(window)
const React=await import('react'),{createRoot}=await import('react-dom/client'),{act,createElement:h}=React
const temp=[]
const filename=name=>'.stage-chat-list-'+process.pid+'-'+name+'.mjs'
function save(name,content){const dest=new URL(filename(name),import.meta.url);writeFileSync(dest,content);temp.push(dest);return dest}
function compile(name,type='ts'){const raw=readFileSync(new URL('../src/'+name+'.'+type,import.meta.url),'utf8');return save(name,ts.transpileModule(raw,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText.replace(/\bimport['" ]+\.\/chat-image\.css['"];?/g,'').replace(/(['"])\.\/([\w-]+)\1/g,(_,q,n)=>q+'./'+filename(n)+q))}
for(const n of ['searchText','chatScroll','stableRefresh','chatPresenceText','chatMedia','mobileBack','reelShareLink'])compile(n)
for(const n of ['StableField','ChatMediaPreview','ChatImageUI'])compile(n,'tsx')
save('chatVoice','export async function startVoiceCapture(){throw Error()}')
save('StudentPopupHeading','export default ()=>null')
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
 const textMessage=(id,thread,body,at)=>({id,conversation_id:thread,sender_id:me,body,message_type:'text',media_url:null,file_name:null,file_size:null,created_at:at,reply_to:null,forwarded_from:null,edited_at:null,deleted_at:null})
 const oldest=textMessage('old-pin','direct','old pinned message','2026-10-01T00:00:00Z')
 msgs.direct.push(textMessage('current-msg','direct','new message','2026-12-28T16:00:00Z'))
 export const setOldPin=()=>{rows.find(x=>x.id==='direct').pinned_message_id='old-pin'}
 export const restoreDirect=()=>{if(!rows.some(x=>x.id==='direct'))rows.push({id:'direct',kind:'direct',title:'Room direct',other_user_id:peer,last_at:'2026-12-28T15:00:00Z',can_send:true,my_role:'owner',member_count:2,unread_count:0,pinned_message_id:null})}
 export const calls=[],errors=[]
 export function add(thread,text,file){msgs[thread].push({id:'msg'+msgs[thread].length,conversation_id:thread,sender_id:me,body:text,message_type:'image',media_url:'beta-chat-private://direct/'+thread+'/owner/demo.jpg',file_name:file.name,file_size:file.size,created_at:'2026-12-28T16:00:00Z',reply_to:null,forwarded_from:null,edited_at:null,deleted_at:null})}
 const api={PAGE:20,cachedThreads:()=>rows.map(x=>({...x})),cachedMessages:(_,id)=>msgs[id],threads:async()=>rows.map(x=>({...x})),cacheThreads(){},history:async(id,before)=>before?[textMessage('earlier-msg',id,'older context','2026-09-30T00:00:00Z')]:[...msgs[id]],message:async(id,mid)=>mid==='old-pin'?oldest:msgs[id].find(m=>m.id===mid)||null,pin:async(id,mid)=>{calls.push(['pin',id,mid]);rows.find(x=>x.id===id).pinned_message_id=mid},clearMine:async id=>{calls.push(['clearMine',id]);rows.splice(rows.findIndex(x=>x.id===id),1)},clearBoth:async id=>{calls.push(['clearBoth',id]);rows.splice(rows.findIndex(x=>x.id===id),1)},cacheMessages(){},members:async()=>[],activity:async()=>[],tick:async()=>{},markRead:async()=>{},groupSettings:async()=>({options:{members_can_send:true,members_can_media:true,members_can_files:true,reactions_enabled:true}}),reactions:async()=>[],sortMessages:x=>[...new Map(x.map(m=>[m.id,m])).values()],messagePreview:m=>m.body,discoverChats:async()=>[],attachmentUrl:async(ref,download)=>{calls.push(['url',ref,download]);return 'https://private.example/signed'},sendMessage:async(me,id,text,file,quote,phase)=>{calls.push(['send',id,text,file.name,file.type,quote]);phase('رفع المرفق…');add(id,text,file)}}
 const channel=()=>({on(){return this},subscribe(){return this}})
 const client={from(){return{select(){return this},limit(){return Promise.resolve({data:[],error:null})}}},channel,removeChannel:async()=>{}}
 export const useChatBackend=()=>({api,client,originalMode:false,avatar:async()=>'',channels:{cleared:'clear',activity:'activity',options:'options',reactions:'reactions'}})
 export const originalChatError=e=>e.message
`)
const {default:Stage}=await import(compile('StageMessages','tsx').href)
const {calls,errors,setOldPin,restoreDirect}=await import(backend.href)
const {dispatchMobileBack}=await import(new URL(filename('mobileBack'),import.meta.url).href)
let root=createRoot(document.getElementById('root'))
async function click(label){const node=document.querySelector('button[aria-label="'+label+'"]');assert.ok(node,label);await act(async()=>node.click())}
async function pick(file){const picker=document.querySelector('input[type=file]');Object.defineProperty(picker,'files',{configurable:true,value:[file]});await act(async()=>picker.dispatchEvent(new Event('change',{bubbles:true})))}
async function caption(text){const area=document.querySelector('textarea');area.value=text;await act(async()=>area.dispatchEvent(new Event('input',{bubbles:true})))}
const people=[{id:'other',full_name:'Other user',profile_completed_at:'2026-12-28'}]
const props={me:'owner',people,notice:x=>errors.push(x),startThread:null,onStartConsumed(){},onActiveChange(){}}

const choose=async(prefix)=>{const b=[...document.querySelectorAll('.sc-thread-action-sheet button')].find(x=>x.textContent.trim()===prefix);assert.ok(b,prefix);await act(async()=>b.click());}
const rowNames=()=>[...document.querySelectorAll('.sc-conversation-row .sc-row strong')].map(x=>x.textContent)
const openDirect=async()=>{const row=[...document.querySelectorAll('.sc-row')].find(x=>x.textContent.includes('Other user'));assert.ok(row);await act(async()=>{row.dispatchEvent(new MouseEvent('pointerdown',{bubbles:true,button:0}));row.dispatchEvent(new MouseEvent('pointerup',{bubbles:true,button:0}));row.click()});}
let allowConfirm=false;globalThis.confirm=()=>allowConfirm
try{
 await act(async()=>root.render(h(Stage,props)))
 assert.equal(rowNames()[0],'Other user');
 // Holding a row opens its action sheet instead of the conversation.
 const held=document.querySelector('.sc-conversation-row .sc-row');
 await act(async()=>{held.dispatchEvent(new MouseEvent('pointerdown',{bubbles:true,button:0,clientX:40,clientY:40}));await new Promise(r=>setTimeout(r,510));held.dispatchEvent(new MouseEvent('pointerup',{bubbles:true,button:0}));held.click()});
 assert.ok(document.querySelector('.sc-thread-action-sheet'));assert.ok(document.querySelector('.sc-chat-list'));await choose('إلغاء');

 await click('خيارات محادثة Room channel');assert.equal([...document.querySelectorAll('.sc-thread-action-sheet button')].some(b=>b.textContent.includes('حذف')),false)
 await choose('تثبيت في الأعلى');assert.equal(rowNames()[0],'Room channel');
 await act(async()=>root.unmount());root=createRoot(document.getElementById('root'));await act(async()=>root.render(h(Stage,props)));assert.equal(rowNames()[0],'Room channel','pin survives reopening the list')
 await click('خيارات محادثة Room channel');await choose('إلغاء تثبيت المحادثة');assert.equal(rowNames()[0],'Other user')
 await openDirect();await act(async()=>document.querySelector('.dm-bubble').click());const pin=[...document.querySelectorAll('.dm-action-menu button')].find(b=>b.textContent.trim()==='تثبيت');assert.ok(pin);await act(async()=>pin.click());assert.deepEqual(calls.findLast(c=>c[0]==='pin'),['pin','direct','current-msg']);assert.ok(document.querySelector('.sc-pin'));await click('رجوع')
 // Remote pin points to an older message not yet in the recent-page window.
 setOldPin();await act(async()=>new Promise(r=>setTimeout(r,30)));await openDirect();await act(async()=>new Promise(r=>setTimeout(r,40)));assert.match(document.querySelector('.sc-pin').textContent,/old pinned message/);assert.equal(document.getElementById('msg-old-pin'),null);
 await act(async()=>document.querySelector('.sc-pin button').click());assert.ok(document.getElementById('msg-old-pin'));assert.ok(document.getElementById('msg-earlier-msg'));assert.equal(document.getElementById('msg-current-msg'),null);assert.ok(document.querySelector('.sc-history-return'));await act(async()=>document.querySelector('.sc-history-return').click());assert.ok(document.getElementById('msg-current-msg'));await click('رجوع')
 await click('خيارات محادثة Other user');await choose('حذف من طرفي فقط');assert.equal(calls.some(c=>c[0]==='clearMine'),false,'cancelled confirmation must not delete');allowConfirm=true;await choose('حذف من طرفي فقط');assert.deepEqual(calls.findLast(c=>c[0]==='clearMine'),['clearMine','direct']);assert.equal(rowNames().includes('Other user'),false)
 restoreDirect();await act(async()=>root.unmount());root=createRoot(document.getElementById('root'));await act(async()=>root.render(h(Stage,props)));await click('خيارات محادثة Other user');await choose('حذف من الطرفين');assert.deepEqual(calls.findLast(c=>c[0]==='clearBoth'),['clearBoth','direct']);assert.equal(rowNames().includes('Other user'),false)
 console.log('PASS actual chat screen: pin list persistence, channel guard, message pin and historical jump, cancel and explicit self/both deletion.')
}finally{await act(async()=>root.unmount());for(const f of temp)unlinkSync(fileURLToPath(f));dom.window.close()}

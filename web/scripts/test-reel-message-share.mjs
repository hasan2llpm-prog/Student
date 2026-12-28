import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {webcrypto} from 'node:crypto'
import ts from 'typescript'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','HTMLElement','Event','MouseEvent','InputEvent'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
if(!globalThis.crypto)Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true})
Object.defineProperty(navigator,'clipboard',{value:{writeText:async s=>clip=s},configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const {act,createElement:h}=await import('react'),{createRoot}=await import('react-dom/client')
const prefix='.reel-msg-test-'+process.pid+'-',files=[]
function save(name,code){const u=new URL(prefix+name+'.mjs',import.meta.url);writeFileSync(u,code);files.push(u);return u}
const compile=(name,replacements={})=>{
 let js=ts.transpileModule(readFileSync(new URL('../src/'+name,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText
 for(const[k,v]of Object.entries(replacements))js=js.replaceAll("'"+k+"'",JSON.stringify('./'+prefix+v+'.mjs'))
 return save(name.split('.')[0],js.replace(/import '\.\/reel-message-card\.css';/,''))
}
const stub=save('stub',`
export const calls=[]
let deny=false,invalid=false,fail=false
export const setDeny=v=>deny=v,setInvalid=v=>invalid=v,setFail=v=>fail=v
export async function getReel(id,signal){calls.push(['get',id]);signal.addEventListener('abort',()=>calls.push(['abort',id]));if(deny)return null;return {id,title:'Test Reel',display_name:'Student A',duration_seconds:8}}
export async function viewReel(id,signal){calls.push(['view',id]);return{thumbnail_url:invalid?'https://evil.test/a.jpg':'https://ik.imagekit.io/test/thumbnail.jpg?ik-s=FAKE'}}
export const threads=async()=>[{id:'allowed',title:'Allowed',can_send:true},{id:'blocked',title:'Blocked',can_send:false}]
export const sendOptimisticText=async(...args)=>{calls.push(['send',...args]);if(fail)throw Error('network');return 'message'}
export const registerMobileBack=()=>()=>{}
`)
const link=compile('reelShareLink.ts')
const map={'./reelShareLink':'reelShareLink','./reelsApi':'stub','./productionChatApi':'stub','./mobileBack':'stub'}
const card=compile('ReelMessageCard.tsx',map),share=compile('ReelShareSheet.tsx',map)
const {default:Card}=await import(card.href),{default:Sheet}=await import(share.href)
const {calls,setDeny,setInvalid,setFail}=await import(stub.href)
const {reelShareText,reelShareUrl,sharedReelId,isReelShareOnly,signedReelThumbnail}=await import(link.href)
const id='f8a90400-7208-4b35-b473-555ed203f673',other='11111111-1111-4111-8111-111111111111'
assert.equal(sharedReelId(reelShareText(id)),id)
assert.equal(sharedReelId(reelShareUrl(id)),id)
assert.equal(sharedReelId('look '+reelShareUrl(id)+' thank you'),id)
assert(!isReelShareOnly('look '+reelShareUrl(id)+' thank you'))
assert(isReelShareOnly(reelShareText(id)))
for(const u of ['https://evil.test/?reel='+id,'https://student-b1v.pages.dev.evil.test/?reel='+id,reelShareUrl(id)+'&token=secret',reelShareUrl(id)+'-bad','https://user@student-b1v.pages.dev/?reel='+id])assert.equal(sharedReelId(u),null)
assert(!signedReelThumbnail('https://ik.imagekit.io.evil.test/test'))
assert.throws(()=>reelShareUrl('bad'))
let opened='',clip='',closed=0
const notices=[],reel={id,title:'Test Reel'}
const root=createRoot(document.getElementById('root')),tick=()=>new Promise(r=>setTimeout(r,10))
const render=async el=>{await act(async()=>{root.render(el);await tick()});await act(tick)}
const click=async button=>await act(async()=>{assert(button);button.click();await tick()})
const find=text=>[...document.querySelectorAll('button')].find(b=>b.textContent.includes(text))
const sheet=allowMessages=>h(Sheet,{reel,uid:'sender',allowMessages,notice:s=>notices.push(s),close:()=>closed++})
try{
 await render(sheet(false))
 assert(!find('إرسال في الرسائل'))
 await click(find('نسخ الرابط'));assert.equal(clip,reelShareUrl(id))
 await render(sheet(true));await click(find('إرسال في الرسائل'));assert(find('Allowed'));assert(!find('Blocked'))
 await click(find('Allowed'));setDeny(true);await click(find('إرسال الريل'));assert(!calls.some(c=>c[0]==='send'));assert(notices.some(n=>n.includes('غير متاح')))
 setDeny(false);setFail(true);await click(find('إرسال الريل'));setFail(false);await click(find('إرسال الريل'))
 const sent=calls.filter(c=>c[0]==='send');assert.equal(sent.length,2);assert.equal(sent[0][5],sent[1][5]);assert.deepEqual(sent[1].slice(1,5),['sender','allowed',reelShareText(id),null]);assert(!sent[1][3].includes('imagekit'));assert.equal(closed,1)
 await render(h(Card,{id,viewer:'recipient',onOpen:s=>opened=s}))
 assert.equal(document.querySelector('.dm-reel-preview img').getAttribute('src'),'https://ik.imagekit.io/test/thumbnail.jpg?ik-s=FAKE')
 assert.equal(document.querySelectorAll('video').length,0)
 await click(document.querySelector('.dm-reel-preview'));assert.equal(opened,id)
 setDeny(true);const before=calls.filter(c=>c[0]==='view').length
 await render(h(Card,{id:other,viewer:'recipient',onOpen:s=>opened=s}));assert(document.body.textContent.includes('هذا الريل غير متاح'));assert.equal(calls.filter(c=>c[0]==='view').length,before);assert(!document.querySelector('.dm-reel-preview'))
 setDeny(false);setInvalid(true);await render(h(Card,{id,viewer:'recipient',onOpen:s=>opened=s}));assert(!document.querySelector('.dm-reel-preview'));assert(document.body.textContent.includes('تعذر تحميل الريل'))
 const stage=readFileSync(new URL('../src/StageMessages.tsx',import.meta.url),'utf8'),entry=readFileSync(new URL('../src/OriginalAccountPreview.tsx',import.meta.url),'utf8')
 assert(stage.includes('onOpen={id=>onOpenReel(id,current)}'))
 assert(stage.includes('onOpenReel&&originalMode&&isReelShareOnly(m.body)'))
 assert(entry.includes("go('reels',{reelTarget:id})"))
 assert(entry.includes('if(thread)locationRef.current={...locationRef.current,startThread:thread}'))
 assert(entry.includes('setReelTarget(next.reelTarget)'))
 console.log('PASS: exact canonical links, authenticated get/view, private or deleted refusal, thumbnail-only preview, exact navigation, allowed threads, retry idempotency, disabled messages and copy outside app')
}finally{await act(async()=>root.unmount());for(const f of files)unlinkSync(f);dom.window.close()}

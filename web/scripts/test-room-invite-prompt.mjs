import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL,fileURLToPath} from 'node:url'
import ts from 'typescript'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','HTMLElement','Event','sessionStorage'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const {act,createElement:h}=await import('react'),{createRoot}=await import('react-dom/client')
const files=[],name=x=>'.room-invite-'+process.pid+'-'+x+'.mjs'
function save(n,code){const u=new URL(n,import.meta.url);writeFileSync(u,code);files.push(u);return u}
const stub=save(name('stub'),`export const calls=[];export const registerMobileBack=()=>()=>{},roomError=e=>e.message;export async function voiceAction(action,room){calls.push([action,room]);return {status:'sent',count:3}}`)
const code=ts.transpileModule(readFileSync(new URL('../src/RoomInvitePrompt.tsx',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText.replace(/from ['"]\.\/(?:mobileBack|roomsApi)['"]/g,"from './"+name('stub')+"'")
const component=save(name('component'),code),root=createRoot(document.getElementById('root'))
try{
 const Prompt=(await import(component.href)).default,service=await import(stub.href),notes=[]
 const valid=()=>[1,2,3].map((n,i)=>({user_id:String(n),audio_identity:'mic-'+n,is_owner:i===0,seat:i,muted:false,expires_at:new Date(Date.now()+120000).toISOString()}))
 const base={enabled:true,room:{id:'room',created_by:'1',is_private:false},uid:'1',members:valid(),liveMics:new Set(['mic-2','mic-3']),speakers:new Set(['mic-1','mic-2','mic-3']),mic:true,connected:true,covered:false,notice:v=>notes.push(v)}
 const render=p=>act(async()=>root.render(h(Prompt,p)))
 await render({...base,room:{...base.room,is_private:true}});assert.equal(document.querySelector('[role=alertdialog]'),null)
 await render({...base,uid:'2'});assert.equal(document.querySelector('[role=alertdialog]'),null)
 await render({...base,speakers:new Set(['mic-1','mic-2'])});assert.equal(document.querySelector('[role=alertdialog]'),null)
 await render(base);assert.ok(document.querySelector('[role=alertdialog]'));assert.equal(service.calls.length,0)
 const yes=[...document.querySelectorAll('button')].find(x=>x.textContent.includes('نعم'));await act(async()=>yes.click());assert.deepEqual(service.calls,[['invite','room']]);assert.equal(document.querySelector('[role=alertdialog]'),null);assert.match(notes.at(-1),/3 دعوة/)
 await render({...base,tick:1});assert.equal(document.querySelector('[role=alertdialog]'),null)
 await render({...base,room:{...base.room,id:'second'}});assert.ok(document.querySelector('[role=alertdialog]'));await act(async()=>[...document.querySelectorAll('button')].find(x=>x.textContent.includes('لا، شكراً')).click());assert.equal(service.calls.length,1)
 console.log('PASS: actual invitation prompt requires owner/public/three recent speakers, explicit consent before request, cancel and one prompt per session.')
}finally{await act(async()=>root.unmount());for(const f of files)unlinkSync(fileURLToPath(f));dom.window.close()}

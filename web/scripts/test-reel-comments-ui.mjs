import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import ts from 'typescript'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','HTMLElement','Event','MouseEvent','InputEvent'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
dom.window.confirm=()=>true
const {act,createElement:h}=await import('react'),{createRoot}=await import('react-dom/client')
const prefix='.reel-comment-ui-test-'+process.pid+'-',files=[]
function save(s,code){const u=new URL(prefix+s+'.mjs',import.meta.url);writeFileSync(u,code);files.push(u);return u}
const stub=save('stub',`
import React from 'react'
export const calls=[]
let rows=[{id:'c1',reel_id:'reel',parent_id:null,root_id:null,user_id:'peer',content:'Question',created_at:new Date().toISOString(),display_name:'Peer',avatar_url:null,parent_name:null,likes_count:0,liked:false,replies_count:0}]
export const commentPage=async(reel,root,before)=>{calls.push(['page',reel,root,before]);return {rows:rows.filter(x=>x.root_id===root),total:rows.length,has_more:false}}
export const commentCreate=async(reel,content,requestId,parent)=>{calls.push(['create',reel,content,parent]);const p=rows.find(x=>x.id===parent);const row={id:'mine',reel_id:reel,parent_id:parent,root_id:parent?(p.root_id||p.id):null,user_id:'me',content,created_at:new Date().toISOString(),display_name:'Me',avatar_url:null,parent_name:p?.display_name??null,likes_count:0,liked:false,replies_count:0};rows.push(row);if(parent){const root=rows.find(x=>x.id===row.root_id);root.replies_count++};return row}
export const commentLike=async(reel,id,liked)=>{calls.push(['like',reel,id,liked]);const c=rows.find(x=>x.id===id);c.liked=liked;c.likes_count=liked?1:0;return {...c}}
export const commentDelete=async(reel,id)=>{calls.push(['delete',reel,id]);rows=rows.filter(x=>x.id!==id);return true}
export const commentReport=async(reel,id,reason)=>{calls.push(['report',reel,id,reason]);return true}
export const commentError=()=> 'error';
export const useCosmeticNames=()=>({}),AccountName=p=>React.createElement('span',null,p.name),CosmeticFrame=p=>p.children,ChromeAvatar=p=>React.createElement('span',null,p.name),imageUrl=s=>s||'';
export const registerMobileBack=()=>()=>{}
`)
const stable=save('stable',ts.transpileModule(readFileSync(new URL('../src/StableField.tsx',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText)
let js=ts.transpileModule(readFileSync(new URL('../src/ReelComments.tsx',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText
for(const k of ['mobileBack','StudentCosmetics','StudentChrome','productionClient','reelCommentsApi'])js=js.replaceAll("'./"+k+"'",JSON.stringify('./'+prefix+'stub.mjs'))
js=js.replaceAll("'./StableField'",JSON.stringify('./'+prefix+'stable.mjs')).replace(/import '\.\/reel-comments\.css';/,'')
const comp=save('comp',js)
const {default:App}=await import(comp.href),{calls}=await import(stub.href)
const root=createRoot(document.getElementById('root'));let closed=0;const counts=[]
const tick=()=>new Promise(r=>setTimeout(r,20))
const button=(text)=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===text)
async function click(b){assert(b);await act(async()=>{b.click();await tick()})}
async function type(area,value){await act(async()=>{area.value=value;area.dispatchEvent(new dom.window.InputEvent('input',{bubbles:true,data:value}));await tick()})}
try{
 await act(async()=>{root.render(h(App,{reelId:'reel',uid:'me',onClose:()=>closed++,notice:()=>{},onCount:n=>counts.push(n),onProfile:id=>calls.push(['profile',id])}));await tick()});await act(tick)
 assert(document.querySelector('.erc-row'));assert.equal(counts.at(-1),1)
 await click(document.querySelector('[aria-label="إعجاب بالتعليق"]'));assert.equal(document.querySelector('[aria-pressed=true]').getAttribute('aria-label'),'إلغاء إعجاب التعليق')
 await click(document.querySelector('[aria-label="ملف Peer"]'));assert(calls.some(x=>x[0]==='profile'&&x[1]==='peer'))
 await click(button('رد'));assert(document.querySelector('.erc-replying'))
 await type(document.querySelector('[aria-label="كتابة تعليق"]'),'Answer')
 assert.equal(document.querySelector('[aria-label="إرسال التعليق"]').disabled,false)
 await click(document.querySelector('[aria-label="إرسال التعليق"]'));assert(calls.some(x=>x[0]==='create'&&x[2]==='Answer'&&x[3]==='c1'));assert(document.querySelector('.erc-child'));assert.equal(counts.at(-1),2)
 await click(document.querySelector('.erc-child [aria-label="إعجاب بالتعليق"]'));assert(document.querySelector('.erc-child [aria-pressed=true]'))
 await click(button('إبلاغ'));assert(document.querySelector('.erc-report'))
 await type(document.querySelector('[aria-label="سبب البلاغ"]'),'reason')
 await click(button('إرسال البلاغ'));assert(calls.some(x=>x[0]==='report'&&x[3]==='reason'));assert(!document.querySelector('.erc-report'))
 await click(button('حذف'));assert(calls.some(x=>x[0]==='delete'&&x[2]==='mine'));assert.equal(counts.at(-1),1)
 await click(document.querySelector('[aria-label="إغلاق التعليقات"]'));assert.equal(closed,1)
 console.log('PASS actual React reel comment sheet: count, profile, root/reply hearts, reply typing/send, report, delete, close')
}finally{await act(async()=>root.unmount());for(const f of files)unlinkSync(f);dom.window.close()}

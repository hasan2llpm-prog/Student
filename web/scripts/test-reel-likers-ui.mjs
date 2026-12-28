import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import ts from 'typescript'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','HTMLElement','Event','MouseEvent','InputEvent'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const {act,createElement:h}=await import('react'),{createRoot}=await import('react-dom/client')
const prefix='.reel-likers-test-'+process.pid+'-',files=[]
function save(s,code){const u=new URL(prefix+s+'.mjs',import.meta.url);writeFileSync(u,code);files.push(u);return u}
const stub=save('stub',`
import React from 'react'
export const calls=[]
export const reelLikersPage=async(reel,comment,beforeAt,beforeUser,signal)=>{calls.push([reel,comment,beforeAt,beforeUser]);return beforeUser?{rows:[{user_id:'peer2',display_name:'Peer 2',avatar_url:null}],has_more:false,next_at:null,next_user:null}:{rows:[{user_id:'peer1',display_name:'Peer 1',avatar_url:null}],has_more:true,next_at:'time',next_user:'peer1'}}
export const useCosmeticNames=()=>({}),AccountName=p=>React.createElement('span',null,p.name),CosmeticFrame=p=>p.children,ChromeAvatar=p=>React.createElement('span',null,p.name),imageUrl=s=>s||'';
let back;export function registerMobileBack(cb,priority){back=cb;calls.push(['back priority',priority]);return()=>{back=null}};export const nativeBack=()=>back?.()
`)
let js=ts.transpileModule(readFileSync(new URL('../src/ReelLikers.tsx',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText
for(const k of ['mobileBack','StudentCosmetics','StudentChrome','productionClient','reelLikersApi'])js=js.replaceAll("'./"+k+"'",JSON.stringify('./'+prefix+'stub.mjs'))
js=js.replace(/import '\.\/reel-likers\.css';/,'')
const comp=save('comp',js)
const {default:App}=await import(comp.href),{calls,nativeBack}=await import(stub.href)
const root=createRoot(document.getElementById('root'))
let closed=0;const profiles=[]
const tick=()=>new Promise(r=>setTimeout(r,15))
async function click(b){assert(b);await act(async()=>{b.click();await tick()})}
try{
 await act(async()=>{root.render(h(App,{reelId:'reel',commentId:'c1',onClose:()=>closed++,onProfile:id=>profiles.push(id)}));await tick()});await act(tick)
 assert(document.querySelector('[aria-label="المعجبون بالتعليق"]'))
 assert.deepEqual(calls.find(c=>c[0]==='reel'),['reel','c1',null,null])
 await click([...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='عرض المزيد'))
 assert.equal(document.querySelectorAll('.erl-person').length,2)
 assert(calls.some(c=>c[2]==='time'&&c[3]==='peer1'))
 assert(![...document.querySelectorAll('button')].some(x=>x.textContent.trim()==='عرض المزيد'))
 await click(document.querySelector('[aria-label="ملف Peer 2"]'));assert.deepEqual(profiles,['peer2'])
 await click(document.querySelector('[aria-label="تحديث المعجبين"]'));assert.equal(document.querySelectorAll('.erl-person').length,1)
 await click(document.querySelector('[aria-label="إغلاق المعجبين"]'));assert.equal(closed,1)
 await act(async()=>nativeBack());assert.equal(closed,2)
 console.log('PASS actual React liker sheet: comment RPC, account rows, next-page cursor, profile navigation, refresh, close, native back')
}finally{await act(async()=>root.unmount());for(const f of files)unlinkSync(f);dom.window.close()}

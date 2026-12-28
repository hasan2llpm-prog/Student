import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import ts from 'typescript'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','HTMLElement','Event','MouseEvent'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const {act,createElement:h}=await import('react'),{createRoot}=await import('react-dom/client')
const prefix='.reel-queue-test-'+process.pid+'-',files=[]
function save(name,content){const u=new URL(prefix+name+'.mjs',import.meta.url);writeFileSync(u,content);files.push(u);return u}
const stub=save('stub',`
export const data=new Map(),calls=[]
export const getStored=async key=>data.get(key)
export const putStored=async (key,value)=>{data.set(key,value)}
export const MAX_VIDEO_BYTES=3145728
export const reelError=e=>e.message
export const uploadReel=(file,thumb,title,description,key,signal,progress)=>new Promise((resolve,reject)=>{const row={file,thumb,title,description,key,signal,progress,resolve,reject};calls.push(row);signal.addEventListener('abort',()=>reject(new DOMException('aborted','AbortError')),{once:true})})
`)
let js=ts.transpileModule(readFileSync(new URL('../src/reelUploadQueue.ts',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText
for(const s of ['./vocabularyCache','./reelsApi'])js=js.replaceAll("'"+s+"'",JSON.stringify('./'+prefix+'stub.mjs'))
const hook=save('hook',js),{useReelUploadQueue}=await import(hook.href),{data,calls}=await import(stub.href)
let result
function Host({uid,route,enabled=true}){result=useReelUploadQueue(uid,enabled);return h('div',null,route+':'+(result.state?.status||'empty'))}
const root=createRoot(document.getElementById('root')),tick=()=>new Promise(r=>setTimeout(r,10))
const draft={file:new Blob(['file']),thumbnail:new Blob(['thumb']),title:'title',description:'desc',requestId:'123'}
try{
 await act(async()=>{root.render(h(Host,{uid:'a',route:'reels'}));await tick()})
 await act(async()=>{assert(result.start(draft));assert(!result.start(draft));await tick()})
 assert.equal(calls.length,1);assert.equal(result.state.status,'uploading');assert(data.get('student-reel-upload-pending-v1:a'))
 await act(async()=>{calls[0].progress(41);root.render(h(Host,{uid:'a',route:'messages'}));await tick()})
 assert.equal(result.state.progress,41);assert(!calls[0].signal.aborted)
 await act(async()=>{calls[0].reject(Error('network'));await tick()});assert.equal(result.state.status,'failed')
 await act(async()=>{result.retry();await tick()});assert.equal(calls.length,2);assert.equal(calls[1].key,'123')
 await act(async()=>{calls[1].resolve({id:'posted',state:'ready'});await tick()});assert.equal(result.state.status,'ready');assert.equal(result.state.progress,100);assert.equal(result.revision,1);assert.equal(data.get('student-reel-upload-pending-v1:a'),null)
 await act(async()=>{assert(result.start({...draft,requestId:'456'}));await tick()})
 assert.equal(calls.length,3)
 await act(async()=>{root.render(h(Host,{uid:'b',route:'home'}));await tick()})
 assert(calls[2].signal.aborted);assert.equal(result.state,null);assert.equal(data.get('student-reel-upload-pending-v1:a'),null)
 await act(async()=>{const own={owner:'c',createdAt:Date.now(),draft:{...draft,requestId:'saved'}};data.set('student-reel-upload-pending-v1:c',own);root.render(h(Host,{uid:'c',route:'home'}));await tick()})
 assert.equal(calls.length,4);assert.equal(calls[3].key,'saved')
 await act(async()=>{calls[3].reject(Error('reel_expired'));await tick()});assert.equal(result.state.status,'failed')
 await act(async()=>{result.retry();await tick()});assert.equal(calls.length,5);assert.notEqual(calls[4].key,'saved')
 await act(async()=>{result.cancel();await tick()});assert(calls[4].signal.aborted);assert.equal(result.state,null);assert.equal(data.get('student-reel-upload-pending-v1:c'),null)
 console.log('PASS background across routes, real progress, duplicate block, retry ID, completion, account switch abort, restore, expiry renewal, cancellation')
}finally{await act(async()=>root.unmount());for(const f of files)unlinkSync(f);dom.window.close()}

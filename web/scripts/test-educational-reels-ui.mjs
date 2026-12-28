import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import ts from 'typescript'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','HTMLElement','Event','MouseEvent','InputEvent'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const proto=dom.window.HTMLMediaElement.prototype
let plays=0,pauses=0;proto.play=function(){plays++;return Promise.resolve()};proto.pause=function(){pauses++};proto.load=function(){}
const ios=[];globalThis.IntersectionObserver=class{constructor(cb,options){this.cb=cb;this.options=options;this.nodes=[];ios.push(this)}observe(n){this.nodes.push(n)}disconnect(){}}
const {act,createElement:h}=await import('react'),{createRoot}=await import('react-dom/client')
const prefix='.reels-ui-test-'+process.pid+'-',files=[]
function save(s,code){const u=new URL(prefix+s+'.mjs',import.meta.url);writeFileSync(u,code);files.push(u);return u}
const stub=save('stub',`
import React from 'react'
export const calls=[]
const rows=[0,1,2,3].map(i=>({id:'reel'+i,title:'Title '+i,description:'desc',display_name:'name',user_id:i===0?'me':'peer',likes_count:0,liked:false}))
export const feedReels=async()=>rows.slice(),getReel=async()=>null
export const viewReel=async(id,signal)=>{calls.push(['view',id]);signal.addEventListener('abort',()=>calls.push(['abort',id]));return {video_url:'https://ik.imagekit.io/test/'+id+'.mp4',thumbnail_url:'https://ik.imagekit.io/test/'+id+'.jpg'}}
export const likeReel=async(id,liked)=>{calls.push(['like',id,liked]);return{liked,likes_count:1}},deleteReel=async()=>({ok:true}),reportReel=async()=>true
export const inspectVideo=async()=>({thumbnail:new Blob([])}),uploadReel=async()=>({state:'ready'}),reelError=()=> 'error',MAX_VIDEO_BYTES=20971520
export const useCosmeticNames=()=>({}),AccountName=p=>React.createElement('span',null,p.name),CosmeticFrame=p=>p.children,ChromeAvatar=p=>React.createElement('span',null,p.name),imageUrl=s=>s||'';
export const StableInput=p=>React.createElement('input',p),StableTextarea=p=>React.createElement('textarea',p),registerMobileBack=()=>()=>{}
`)
let js=ts.transpileModule(readFileSync(new URL('../src/StageEducationalReels.tsx',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText
js=js.replaceAll("'./StableField'",JSON.stringify('./'+prefix+'stub.mjs')).replaceAll("'./mobileBack'",JSON.stringify('./'+prefix+'stub.mjs')).replaceAll("'./reelsApi'",JSON.stringify('./'+prefix+'stub.mjs')).replaceAll("'./StudentCosmetics'",JSON.stringify('./'+prefix+'stub.mjs')).replaceAll("'./StudentChrome'",JSON.stringify('./'+prefix+'stub.mjs')).replaceAll("'./productionClient'",JSON.stringify('./'+prefix+'stub.mjs')).replace(/import '\.\/educational-reels\.css';/,'')
const comp=save('comp',js)
const {default:App}=await import(comp.href),{calls}=await import(stub.href)
const conn=new dom.window.EventTarget();conn.effectiveType='4g';conn.downlink=10;Object.defineProperty(navigator,'connection',{value:conn,configurable:true});
const root=createRoot(document.getElementById('root'));const notice=()=>{}
const tick=()=>new Promise(r=>setTimeout(r,10))
try{
 await act(async()=>{root.render(h(App,{uid:'me',notice}));await tick()});await act(tick)
 assert.equal(document.querySelectorAll('video').length,2)
 assert.deepEqual(calls.filter(x=>x[0]==='view').map(x=>x[1]),['reel0','reel1'])
 const io=ios.at(-1);assert.deepEqual(io.options.threshold,[0,.75,1])
 await act(async()=>{io.cb([{isIntersecting:true,intersectionRatio:.8,target:document.querySelector('[data-index="0"]')}]);await tick()})
 assert(plays>0)
 await act(async()=>{document.querySelector('button[aria-label="إعجاب"]').click();await tick()});assert.equal(document.querySelector('button[aria-label="إعجاب"]').getAttribute('aria-pressed'),'true')
 await act(async()=>{ios.at(-1).cb([{isIntersecting:true,intersectionRatio:.8,target:document.querySelector('[data-index="2"]')}]);await tick()});await act(tick)
 assert.deepEqual([...document.querySelectorAll('video')].map(v=>v.src),['https://ik.imagekit.io/test/reel2.mp4','https://ik.imagekit.io/test/reel3.mp4'])
 assert(calls.some(x=>x[0]==='abort'&&x[1]==='reel0'))
 await act(async()=>{conn.effectiveType='2g';conn.downlink=.2;conn.dispatchEvent(new dom.window.Event('change'));await tick()});assert.equal(document.querySelectorAll('video').length,1);assert.equal(document.querySelector('video').preload,'metadata')
 await act(async()=>{document.querySelector('.er-shell>header button').click();await tick()})
 assert.equal(document.querySelectorAll('video').length,0)
 assert(document.querySelector('input[type=file]'));assert(pauses>0)
 console.log('PASS: reel paging/current+next media only, visibility threshold, like, detach and upload screen')
}finally{await act(async()=>root.unmount());for(const f of files)unlinkSync(f);dom.window.close()}

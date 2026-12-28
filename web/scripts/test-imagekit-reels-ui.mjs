import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import ts from 'typescript'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','HTMLElement','Event','MouseEvent','InputEvent'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
globalThis.confirm=()=>true
window.confirm=()=>true
const proto=dom.window.HTMLMediaElement.prototype
let plays=0,pauses=0;proto.play=function(){plays++;return Promise.resolve()};proto.pause=function(){pauses++};proto.load=function(){}
const ios=[];globalThis.IntersectionObserver=class{constructor(cb,options){this.cb=cb;this.options=options;this.nodes=[];ios.push(this)}observe(n){this.nodes.push(n)}disconnect(){}}
const {act,createElement:h}=await import('react'),{createRoot}=await import('react-dom/client')
const prefix='.reels-ui-test-'+process.pid+'-',files=[]
function save(s,code){const u=new URL(prefix+s+'.mjs',import.meta.url);writeFileSync(u,code);files.push(u);return u}
const stub=save('stub',`
import React from 'react'
export const calls=[]
const rows=[0,1,2,3].map(i=>({id:'reel'+i,title:'Title '+i,description:'desc',display_name:'name',user_id:i===0?'me':'peer',likes_count:0,liked:false,width:576,height:1024}))
export const feedReels=async()=>rows.slice(),getReel=async()=>null
export const smartFeedReels=async(seed,snapshot,before,signal)=>{calls.push(['smart_feed',seed,snapshot,before]);return{rows:rows.slice(),snapshot:'2026-12-28T00:00:00Z'}}
export const markReelSeen=async(id,signal)=>{calls.push(['seen',id]);return true}
export const viewReel=async(id,signal)=>{calls.push(['view',id]);signal.addEventListener('abort',()=>calls.push(['abort',id]));return {video_url:'https://ik.imagekit.io/test/'+id+'.mp4',thumbnail_url:'https://ik.imagekit.io/test/'+id+'.jpg'}}
export const likeReel=async(id,liked)=>{calls.push(['like',id,liked]);return{liked,likes_count:1}},deleteReel=async()=>({ok:true}),reportReel=async()=>true,reportReelNudity=async id=>{calls.push(['nudity',id]);return true}
export const inspectVideo=async()=>({thumbnail:new Blob([])}),uploadReel=async(file,thumb,title,description,key,signal,onProgress)=>{calls.push(['upload',title,description]);onProgress(100);return {state:'ready'}},reelError=()=> 'error',MAX_VIDEO_BYTES=20971520
export const useCosmeticNames=()=>({}),AccountName=p=>React.createElement('span',null,p.name),CosmeticFrame=p=>p.children,ChromeAvatar=p=>React.createElement('span',null,p.name),imageUrl=s=>s||'';
export function ReelLikers(p){return React.createElement('div',{id:'test-likers'},React.createElement('button',{onClick:p.onClose},'Close likers'))}
export function ReelComments(p){return React.createElement('div',{id:'test-comments'},React.createElement('button',{onClick:()=>{p.onCount?.(3);p.onClose()}},'Close comments'))}
export function ReelShareSheet(p){return React.createElement('div',{id:'test-share'},React.createElement('button',{onClick:p.close},'Close share'))}
export default function FollowBackButton(){return React.createElement('button',null,'متابعة')}
export const StableInput=p=>React.createElement('input',p),StableTextarea=p=>React.createElement('textarea',p),registerMobileBack=()=>()=>{}
`)
let js=ts.transpileModule(readFileSync(new URL('../src/StageEducationalReels.tsx',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText
js=js.replaceAll("'./StableField'",JSON.stringify('./'+prefix+'stub.mjs')).replaceAll("'./mobileBack'",JSON.stringify('./'+prefix+'stub.mjs')).replaceAll("'./reelsApi'",JSON.stringify('./'+prefix+'stub.mjs')).replaceAll("'./StudentCosmetics'",JSON.stringify('./'+prefix+'stub.mjs')).replaceAll("'./StudentChrome'",JSON.stringify('./'+prefix+'stub.mjs')).replaceAll("'./productionClient'",JSON.stringify('./'+prefix+'stub.mjs')).replaceAll("'./FollowBackButton'",JSON.stringify('./'+prefix+'stub.mjs')).replace("import ReelComments from './ReelComments';","import {ReelComments} from './"+prefix+"stub.mjs';").replace("import ReelShareSheet from './ReelShareSheet';","import {ReelShareSheet} from './"+prefix+"stub.mjs';").replace("import ReelLikers from './ReelLikers';","import {ReelLikers} from './"+prefix+"stub.mjs';").replace(/import '\.\/educational-reels\.css';/,'')
const comp=save('comp',js)
const {default:App}=await import(comp.href),{calls}=await import(stub.href)
const conn=new dom.window.EventTarget();conn.effectiveType='4g';conn.downlink=10;Object.defineProperty(navigator,'connection',{value:conn,configurable:true});
const root=createRoot(document.getElementById('root'));const notice=()=>{}
const tick=()=>new Promise(r=>setTimeout(r,10))
try{
 await act(async()=>{root.render(h(App,{uid:'me',notice,onQueueUpload:d=>{calls.push(['upload',d.title,d.description]);return true},commentsEnabled:true,allowMessages:true,nudityReportEnabled:true,smartOrder:true,onBack:()=>calls.push(['back']),onProfile:id=>calls.push(['profile',id])}));await tick()});await act(tick)
 assert.equal(document.querySelectorAll('video').length,2)
 assert.deepEqual(calls.filter(x=>x[0]==='view').map(x=>x[1]),['reel0','reel1'])
 const io=ios.at(-1);assert.deepEqual(io.options.threshold,[0,.75,1])
 await act(async()=>{io.cb([{isIntersecting:true,intersectionRatio:.8,target:document.querySelector('[data-index="0"]')}]);await tick()})
 assert(plays>0)
 await act(async()=>{document.querySelector('button[aria-label="عرض المعجبين بالريل"]').click();await tick()});assert(document.querySelector('#test-likers'))
 await act(async()=>{document.querySelector('#test-likers button').click();await tick()});assert(!document.querySelector('#test-likers'))
 
 assert(calls.some(x=>x[0]==='smart_feed'))
 const video=document.querySelector('video')
 Object.defineProperty(video,'paused',{value:false,configurable:true})
 Object.defineProperty(video,'duration',{value:8,configurable:true})
 video.currentTime=1
 await act(async()=>{video.dispatchEvent(new dom.window.Event('timeupdate',{bubbles:true}));await tick()})
 assert(!calls.some(x=>x[0]==='seen'))
 video.currentTime=2.5
 await act(async()=>{video.dispatchEvent(new dom.window.Event('timeupdate',{bubbles:true}));await tick()})
 assert.deepEqual(calls.filter(x=>x[0]==='seen'),[['seen','reel0']])
 await act(async()=>{video.dispatchEvent(new dom.window.Event('timeupdate',{bubbles:true}));await tick()})
 assert.equal(calls.filter(x=>x[0]==='seen').length,1)
 
 const pauseAt=pauses
 await act(async()=>{document.querySelector('button[aria-label="التعليقات"]').click();await tick()});assert(document.querySelector('#test-comments'));assert(pauses>pauseAt)
 await act(async()=>{document.querySelector('#test-comments button').click();await tick()});assert(!document.querySelector('#test-comments'));assert.equal(document.querySelector('button[aria-label="التعليقات"] small').textContent,'3')
 await act(async()=>{document.querySelector('button[aria-label="مشاركة"]').click();await tick()});assert(document.querySelector('#test-share'))
 await act(async()=>{document.querySelector('#test-share button').click();await tick()});assert(!document.querySelector('#test-share'))
 
 assert(document.querySelector('.er-media.er-portrait'))
 await act(async()=>{document.querySelector('button[aria-label="رجوع"]').click();document.querySelector('.er-profile').click();await tick()})
 assert(calls.some(x=>x[0]==='back'));assert(calls.some(x=>x[0]==='profile'&&x[1]==='me'))
 await act(async()=>{document.querySelector('.er-expand').click();await tick()});assert(document.querySelector('.er-caption.er-expanded'))
 await act(async()=>{document.querySelector('.er-expand').click();document.querySelector('button[aria-label="المزيد"]').click();await tick()});assert(document.querySelector('.er-more-actions button[aria-label="حذف الفيديو"]'))
 await act(async()=>{document.querySelector('button[aria-label="المزيد"]').click();await tick()})
 
 await act(async()=>{document.querySelector('button[aria-label="إعجاب"]').click();await tick()});assert.equal(document.querySelector('button[aria-label="إعجاب"]').getAttribute('aria-pressed'),'true')
 await act(async()=>{ios.at(-1).cb([{isIntersecting:true,intersectionRatio:.8,target:document.querySelector('[data-index="2"]')}]);await tick()});await act(tick)
 assert.deepEqual([...document.querySelectorAll('video')].map(v=>v.src),['https://ik.imagekit.io/test/reel2.mp4','https://ik.imagekit.io/test/reel3.mp4'])
 assert(calls.some(x=>x[0]==='abort'&&x[1]==='reel0'))
 await act(async()=>{document.querySelector('button[aria-label="المزيد"]').click();await tick()})
 await act(async()=>{document.querySelector('button[aria-label="الإبلاغ"]').click();await tick()})
 assert(document.querySelector('.er-nudity-report'))
 await act(async()=>{document.querySelector('.er-nudity-report button').click();await tick()});assert(calls.some(x=>x[0]==='nudity'&&x[1]==='reel2'));assert(!document.querySelector('.er-report'))
 await act(async()=>{conn.effectiveType='2g';conn.downlink=.2;conn.dispatchEvent(new dom.window.Event('change'));await tick()});assert.equal(document.querySelectorAll('video').length,1);assert.equal(document.querySelector('video').preload,'metadata')
 await act(async()=>{document.querySelector('button[aria-label="إضافة ريل"]').click();await tick()})
 assert(document.querySelector('.er-rules-card'));assert(!document.querySelector('input[type=file]'))
 await act(async()=>{document.querySelector('.er-rules-cancel').click();await tick()});assert(!document.querySelector('.er-rules-card'))
 await act(async()=>{document.querySelector('button[aria-label="إضافة ريل"]').click();await tick()});
 await act(async()=>{document.querySelector('.er-rules-continue').click();await tick()})
 
 assert.equal(document.querySelectorAll('video').length,0)
 assert(document.querySelector('input[type=file]'));assert(pauses>0)
 const picker=document.querySelector('input[type=file]');let opened=0;picker.click=()=>{opened++}
 await act(async()=>{document.querySelector('.er-choose').click();await tick()});assert.equal(opened,1)
 Object.defineProperty(picker,'files',{value:[new dom.window.File(['video'],'test.mp4',{type:'video/mp4'})],configurable:true})
 await act(async()=>{picker.dispatchEvent(new dom.window.Event('change',{bubbles:true}));await tick()});assert(document.querySelector('.er-thumbnail-button'));assert(document.querySelector('.er-audience'))
 await act(async()=>{document.querySelector('.er-thumbnail-button').click();await tick()});assert.equal(opened,2)
 assert(!document.querySelector('.er-upload-footer .er-primary').disabled)
 await act(async()=>{document.querySelector('.er-upload form').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));await tick()})
 assert(calls.some(x=>x[0]==='upload'&&x[1]==='ريل تعليمي'));assert(!document.querySelector('.er-upload'))
 
 console.log('PASS: reel paging/current+next media only, visibility threshold, like, detach and upload screen')
}finally{await act(async()=>root.unmount());for(const f of files)unlinkSync(f);dom.window.close()}

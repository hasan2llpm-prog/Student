// Actual OriginalSearch React screen, StableInput, and client RPC wrapper.
// Use a temporary test-only dependency: STUDENT_JSDOM=/path/to/jsdom/lib/api.js
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL,fileURLToPath} from 'node:url'
import ts from 'typescript'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','HTMLElement','HTMLInputElement','HTMLTextAreaElement','InputEvent','CompositionEvent','Event','MouseEvent'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const React=await import('react'),{createRoot}=await import('react-dom/client')
const {act,createElement:h}=React
const suffix=String(process.pid),name=x=>'.arabic-search-test-'+suffix+'-'+x+'.mjs',files=[]
function save(n,code){const u=new URL(name(n),import.meta.url);writeFileSync(u,code);files.push(u);return u}
function compile(n){return ts.transpileModule(readFileSync(new URL('../src/'+n,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText}
const helper=save('helper',compile('searchText.ts'))
save('field',compile('StableField.tsx'))
const stub=save('stub',`
import {createElement as h} from 'react'
import {matchesSearch,searchRank} from './${name('helper')}'
export const calls=[],delay=ms=>new Promise(r=>setTimeout(r,ms))
export const rows=[{id:'2',full_name:'أَحـمَد عَلِيّ',username:'ahmad',avatar_url:'https://example.test/avatar-2.jpg',role:'student',governorate:'بغداد'},{id:'3',full_name:'إبراهيم',username:'ibrahim',avatar_url:'https://example.test/avatar-3.jpg',role:'teacher'}]
export const production={rpc(fn,args){calls.push({fn,args});return {async abortSignal(signal){await delay(args.p_term==='ا'?80:10);if(signal.aborted)throw new Error('aborted');return {data:rows.filter(p=>matchesSearch(args.p_term,p.full_name,p.username)).sort((a,b)=>searchRank(args.p_term,a.username,a.full_name)-searchRank(args.p_term,b.username,b.full_name)),error:null}}}}}
export const rpc=async()=>[], imageUrl=u=>u||'', baselineVocabulary=async()=>[],getStored=async()=>[],registerMobileBack=()=>()=>{},disposeStudentSpeech=()=>{},playStudentSpeech=()=>{},useCosmeticNames=()=>({}),AccountName=({name})=>h('span',null,name),CosmeticName=AccountName,ChromeAvatar=({name,src})=>h('img',{src,alt:name}),VerificationLevel=()=>null,useVerificationXpProfile=()=>null,joinedDate=()=>null,isEducationalBot=()=>false
export default function VerifiedBadge(){return null}
`)
const api=compile('originalSearchApi.ts').replace(/from ['"]\.\/searchText['"]/g,"from './"+name('helper')+"'").replace(/from ['"]\.\/(?:productionClient|vocabularyCache)['"]/g,"from './"+name('stub')+"'")
save('api',api)
let src=compile('OriginalSearch.tsx').replace(/import ["']\.\/original-search\.css["'];?\n/g,'').replace(/from ['"]\.\/StableField['"]/g,"from './"+name('field')+"'").replace(/from ['"]\.\/originalSearchApi['"]/g,"from './"+name('api')+"'").replace(/from ['"]\.\/(?:StudentChrome|StudentCosmetics|productionClient|VerifiedBadge|VerificationXpProfile|mobileBack|studentSpeech|educationBots|EducationBotFollowRequest|FollowBackButton)['"]/g,"from './"+name('stub')+"'")
const component=save('component',src)
let root
try{
 const Screen=(await import(component.href)).default,service=await import(stub.href),search=await import(helper.href)
 assert.equal(search.normalizeSearch(' @ أَحـمَد عَلِيّ ١٢۳۴  ﺣﺴﻦ '),'احمد علي 1234 حسن')
 assert.ok(search.matchesSearch('اب', 'إبراهيم'));assert.equal(search.searchRank('AHMAD','ahmad','أحمد'),0);assert.ok(!search.matchesSearch('%','Ahmed'))
 root=createRoot(document.getElementById('root'))
 let resume=null;const props={uid:'1',speechEnabled:false,allowProfile:true,allowWords:true,allowMessages:true,readerEnabled:false,onMessage:async()=>{},notice:()=>{},onResumeChange:s=>resume=s}
 await act(async()=>root.render(h(Screen,props)))
 const input=()=>document.querySelector('input[aria-label="بحث"]'),wait=ms=>new Promise(r=>setTimeout(r,ms))
 function type(v,composing=false){const t=input();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(t,v);t.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',isComposing:composing,data:v}))}
 // Android Arabic IME regression: first candidate visible in DOM only
 // after compositionupdate; there is NO input / change / compositionend.
 await act(async()=>{input().focus();input().dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));input().dispatchEvent(new CompositionEvent('compositionupdate',{bubbles:true,data:'ا'}));Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input(),'ا');await wait(100)})
 
 await act(async()=>wait(250))
 assert.equal(service.calls.at(-1).args.p_term,'ا','first Arabic letter reaches RPC without compositionend')
 assert.equal(document.querySelectorAll('.os-person-result').length,2);assert.equal(service.calls.length,1,'fallback must not duplicate the first query')
 assert.equal(document.querySelector('.os-person-result img')?.getAttribute('src')?.startsWith('https://example.test/avatar'),true)
 await act(async()=>type('اح',true)); await act(async()=>wait(180))
 assert.equal(document.querySelectorAll('.os-person-result').length,1)
 assert.match(document.querySelector('.os-person-result').textContent,/@ahmad/)
 await act(async()=>document.querySelector('.os-person-result').click())
 assert.match(document.body.textContent,/أَحـمَد عَلِيّ/)
 assert.ok(document.querySelector('.os-profile-detail'))
 assert.equal(resume.selected.username,'ahmad')
 // Chat route unmounts the search route; returning restores the exact profile.
 const memory=resume
 await act(async()=>root.render(null))
 await act(async()=>root.render(h(Screen,{...props,resume:memory})))
 assert.ok(document.querySelector('.os-profile-detail'))
 assert.match(document.body.textContent,/أَحـمَد عَلِيّ/)
 await act(async()=>document.querySelector('.os-back').click())
 assert.equal(input().value,'اح')

 await act(async()=>type('@IBRAHIM'));await act(async()=>wait(180))
 assert.equal(document.querySelectorAll('.os-person-result').length,1)
 assert.match(document.querySelector('.os-person-result').textContent,/@ibrahim/)
 // Start a slow query, then change it while the RPC is outstanding. New input wins.
 await act(async()=>type('ا'));await act(async()=>wait(130));await act(async()=>type('اح'));await act(async()=>wait(220))
 assert.equal(document.querySelectorAll('.os-person-result').length,1)
 assert.match(document.querySelector('.os-person-result').textContent,/@ahmad/)
 console.log('PASS: first Arabic letter during IME composition, actual client RPC, rows/avatar/username, profile navigation/resume, English search and stale result rejection')
}finally{if(root)await act(async()=>root.unmount());for(const f of files)unlinkSync(fileURLToPath(f));dom.window.close()}

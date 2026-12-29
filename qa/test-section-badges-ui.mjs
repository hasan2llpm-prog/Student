import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {createRequire} from 'node:module'
import {pathToFileURL} from 'node:url'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dir=new URL('../web/',import.meta.url)
const require=createRequire(new URL('package.json',dir));const ts=require('typescript')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const key of ['window','document','navigator','HTMLElement','Event','MouseEvent'])Object.defineProperty(globalThis,key,{value:dom.window[key],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const names=[],name=x=>'.badge-test-'+process.pid+'-'+x+'.mjs'
function save(n,code){const u=new URL(name(n),dir);writeFileSync(u,code);names.push(u);return u}
const replace=(s,old,n)=>s.replaceAll("'./"+old+"'","'./"+name(n)+"'").replaceAll('"./'+old+'"','"./'+name(n)+'"')
function compile(file){return ts.transpileModule(readFileSync(new URL('src/'+file,dir),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText.replace(/^import ['"][^'"]+\.css['"];?\s*$/gm,'')}
save('cosmetics','export const AccountName=({name})=>name; export const useCosmeticNames=()=>({})')
save('mobile','export const isNative=false')
save('back','export const dispatchMobileBack=()=>false')
save('news','export default function News(){return null}; export const homeNewsItems=()=>[]')
save('invite','export default function Invite(){return null}')
save('games','export const useRecentGameWins=()=>[]')
save('rpc',`export const production={rpc:(name,p)=>({abortSignal:async signal=>globalThis.badgeMock(name,p,signal)}),channel:()=>({on(){return this},subscribe(){return this}}),removeChannel:async()=>{}}`)
const hook=save('hook',replace(compile('sectionBadges.ts'),'productionClient','rpc'))
let chrome=compile('StudentChrome.tsx')
for(const [old,n] of Object.entries({StudentCosmetics:'cosmetics',mobileRuntime:'mobile',mobileBack:'back',HomeNewsTicker:'news',InviteNewsTicker:'invite',gameActivity:'games',sectionBadges:'hook'}))chrome=replace(chrome,old,n)
const module=save('chrome',chrome)
const {createElement:h,useState,act}=await import(pathToFileURL(require.resolve('react')).href)
const {createRoot}=await import(pathToFileURL(require.resolve('react-dom/client')).href)
const {useSectionBadges}=await import(hook.href)
const {default:Chrome,StudentHome,StudentMenu,menuItems}=await import(module.href)
let counts={reels:2,messages:120,community:3,rooms:4,admin:0},calls=[],enabled=true,uid='a'
globalThis.badgeMock=async(name,args,signal)=>{assert.equal(name,'student_section_badges_v1');calls.push(args.p_open);if(signal.aborted)return {error:true};if(args.p_open!==null)counts[args.p_open]=0;return {data:{...counts},error:null}}
function App(){const[route,go]=useState('home');const sectionBadges=useSectionBadges(uid,enabled,route,true);const selection={go,shown:()=>true,displayName:i=>i.title,sectionBadges};return h(Chrome,{...selection,route,title:'Student',name:'Student',noticeCount:7},route==='home'?h(StudentHome,selection):route==='menu'?h(StudentMenu,{...selection,menu:menuItems(true),name:'Student',username:'test',onLogout:()=>{}}):h('p',null,route))}
const root=createRoot(document.querySelector('#root'))
const wait=async(ms=900)=>{await act(async()=>{await new Promise(r=>setTimeout(r,ms))})}
const find=(selector,text)=>[...document.querySelectorAll(selector)].find(el=>el.getAttribute('aria-label')?.startsWith(text))
const click=async el=>{assert.ok(el);await act(async()=>el.click());await wait()}
try{
 await act(async()=>root.render(h(App)));await wait()
 assert.equal(find('.nl-bottom button','ريلز').querySelector('.student-section-badge').textContent,'2')
 assert.equal(find('.nl-bottom button','الرسائل').querySelector('.student-section-badge').textContent,'99+')
 assert.equal(find('.nl-grid button','الغرف الصوتية').querySelector('.student-section-badge').textContent,'4')
 assert.equal(find('.nl-top button','القائمة').querySelector('.student-section-badge').textContent,'3')
 await click(find('.nl-bottom button','ريلز'));assert.ok(!find('.nl-bottom button','ريلز').querySelector('.student-section-badge'))
 await click(find('.nl-bottom button','الرسائل'));assert.equal(find('.nl-bottom button','الرسائل').querySelector('.student-section-badge').textContent,'99+')
 await click(find('.nl-bottom button','الرئيسية'));await click(find('.nl-top button','القائمة'))
 assert.equal(find('.student-menu-list button','المجتمع').querySelector('.student-section-badge').textContent,'3')
 await click(find('.student-menu-list button','المجتمع'));assert.equal(counts.community,0)
 await click(find('.nl-bottom button','الرئيسية'));assert.ok(!find('.nl-top button','القائمة').querySelector('.student-section-badge'))
 enabled=false;await act(async()=>root.render(h(App)));assert.equal(document.querySelectorAll('.student-section-badge').length,0)
 assert.ok(calls.includes('reels')&&calls.includes('community')&&!calls.includes('messages'))
 console.log('PASS: actual StudentChrome/StudentHome/StudentMenu icon badges, 99+ display, accessible label, open route clears section but not unread messages, flag hide')
}finally{await act(async()=>root.unmount());for(const n of names)unlinkSync(n);dom.window.close()}

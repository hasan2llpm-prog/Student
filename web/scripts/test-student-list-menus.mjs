import assert from 'node:assert/strict'
import ts from 'typescript'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL,fileURLToPath} from 'node:url'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const key of ['window','document','navigator','HTMLElement','Event','MouseEvent','KeyboardEvent'])Object.defineProperty(globalThis,key,{value:key==='window'?dom.window:dom.window[key],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const {createElement:h,act}=await import('react'),{createRoot}=await import('react-dom/client')
const files=[],f=n=>'.list-'+process.pid+'-'+n+'.mjs'
const save=(n,s)=>{const url=new URL(f(n),import.meta.url);files.push(url);writeFileSync(url,s);return url}
const compile=n=>save(n,ts.transpileModule(readFileSync(new URL('../src/'+n+'.tsx',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText.replace(/\bimport['" ]+\.\/[\w-]+\.css['"];?/g,'').replace(/(['"])\.\/([\w-]+)\1/g,(_,q,n)=>q+'./'+f(n)+q))
save('StudentCosmetics','export const useCosmeticNames=()=>({});export const AccountName=({name})=>name')
save('mobileRuntime','export const isNative=true')
save('mobileBack','export const dispatchMobileBack=()=>false;export const registerMobileBack=()=>()=>{}')
save('HomeNewsTicker','export default ()=>null;export const homeNewsItems=()=>[]')
save('InviteNewsTicker','export default ()=>null')
save('gameActivity','export const useRecentGameWins=()=>[]')
const calls=[]
const api=save('originalSettingsApi',`export const hits=[];export const getStoredTheme=()=>'light';export const setStoredTheme=v=>hits.push(['theme',v]);export const readAccountPreferences=async()=>({email:'a@example.com',privacy:'public',dailyReminder:false,roomInvites:true,privateMessagePreviews:true});export const changePrivacy=async(_u,v)=>{hits.push(['privacy',v]);return v};export const changeDailyReminder=async(_u,v)=>v;export const changeRoomInvites=async(_u,v)=>v;export const changePrivateMessagePreviews=async(_u,v)=>v;export const readPhonePush=async()=>true;export const changePhonePush=async(_u,v)=>v;export const sendOwnPasswordReset=async()=>{};export const readBlockedAccounts=async()=>[];export const removeOwnBlocks=async()=>{}`)
const {StudentMenu,menuItems}=await import(compile('StudentChrome').href)
const {default:Settings}=await import(compile('OriginalSettings').href)
const {hits}=await import(api.href)
const root=createRoot(document.getElementById('root'))
try{
 const selection={go:r=>calls.push(r),shown:r=>r!=='profile',displayName:i=>i.title}
 await act(async()=>root.render(h(StudentMenu,{menu:menuItems(true,true,true),name:'Student',username:'Student',onLogout:()=>calls.push('logout'),...selection})))
 const rows=[...document.querySelectorAll('.student-menu-list>button')]
 assert.equal(rows.length,5)
 assert.ok(rows.some(x=>x.textContent.includes('الإعدادات')))
 assert.ok(rows.some(x=>x.textContent.includes('الدعم والاقتراحات')))
 assert.equal(document.querySelectorAll('.student-menu-list .student-menu-logout').length,0)
 await act(async()=>rows.find(x=>x.textContent.includes('الإعدادات')).click())
 assert.equal(calls.at(-1),'settings')
 await act(async()=>document.querySelector('.student-menu-logout').click())
 assert.equal(calls.at(-1),'logout')
 await act(async()=>root.render(h(Settings,{uid:'user',notice:()=>{},onProfile:()=>calls.push('profile'),onLogout:()=>calls.push('logout')})))
 assert.ok(document.querySelectorAll('.os-card').length>=5)
 assert.equal(document.querySelectorAll('.os-theme-options>button').length,3)
 const dark=[...document.querySelectorAll('.os-theme-options>button')].find(x=>x.textContent==='داكن')
 await act(async()=>dark.click())
 assert.deepEqual(hits.at(-1),['theme','dark'])
 assert.equal(dark.getAttribute('aria-pressed'),'true')
 const priv=document.querySelector('button[role="switch"][aria-label="حساب خاص"]')
 await act(async()=>priv.click())
 assert.deepEqual(hits.at(-1),['privacy','private'])
 assert.equal(priv.getAttribute('aria-checked'),'true')
 assert.ok(![...document.querySelectorAll('.os-row')].some(x=>/معلومات التطبيق|الدعم والاقتراحات/.test(x.textContent)))
 await act(async()=>document.querySelector('.os-danger').click())
 assert.ok(document.querySelector('[role="alertdialog"]'))
 await act(async()=>document.querySelector('.os-cancel').click())
 assert.equal(document.querySelector('[role="alertdialog"]'),null)
 console.log('PASS: grouped actual main menu, real Settings action, support unique, separate logout, actual theme selection, account privacy switch and logout confirmation.')
}finally{await act(async()=>root.unmount());for(const file of files)unlinkSync(fileURLToPath(file));dom.window.close()}

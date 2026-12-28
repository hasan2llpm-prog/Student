import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL,fileURLToPath} from 'node:url'
import {webcrypto} from 'node:crypto'
import ts from 'typescript'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','HTMLElement','Event','MouseEvent','localStorage'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const {act,createElement:h}=await import('react'),{createRoot}=await import('react-dom/client')
const files=[],name=x=>'.invite-'+process.pid+'-'+x+'.mjs'
function save(n,code){const u=new URL(n,import.meta.url);writeFileSync(u,code);files.push(u);return u}
const compile=(path,aliases={})=>{let code=ts.transpileModule(readFileSync(new URL('../src/'+path,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText.replace(/import ['"]\.\/[^'"]+\.css['"];?\n/g,'');for(const [old,next] of Object.entries(aliases))code=code.replaceAll("'./"+old+"'","'./"+name(next)+"'").replaceAll('"./'+old+'"','"./'+name(next)+'"');return code}
save(name('service'),`export const isNative=false,isStudentRelease=true,checkApkUpdate=async()=>({available:true,version:"3.0.0",newVersion:"3.0.1"}),dispatchMobileBack=()=>true,useRecentGameWins=()=>['لا تعرض هذا الخبر'];export const AccountName=()=>null,useCosmeticNames=()=>({});export const getReferralSummary=async()=>({enabled:true,code:'1234567'});export const normalizeReferralCode=s=>s.trim(),validReferralCode=s=>/^[1-9]([0-9]{0,4}|[0-9]{6,18})$/.test(s)`)
const util=save(name('util'),compile('studentInvite.ts',{studentReferral:'service'}))
save(name('ticker'),compile('InviteNewsTicker.tsx',{studentReferral:'service',studentInvite:'util',mobileRuntime:'service'}))
save(name('oldTicker'),compile('HomeNewsTicker.tsx'))
const chrome=save(name('chrome'),compile('StudentChrome.tsx',{StudentCosmetics:'service',mobileRuntime:'service',mobileBack:'service',gameActivity:'service',HomeNewsTicker:'oldTicker',InviteNewsTicker:'ticker'}))
let root
try{
 const {default:Chrome}=await import(chrome.href),u=await import(util.href)
 let clipboard='';Object.defineProperty(navigator,'clipboard',{value:{writeText:async v=>clipboard=v},configurable:true})
 const props={route:'home',title:'Student',name:'Student',go:()=>{},shown:()=>true,displayName:x=>x.title,activityUid:'me',inviteNews:true,inviteUid:'me',homeNews:'خبر قديم',homeGameActivity:true}
 root=createRoot(document.getElementById('root'))
 await act(async()=>root.render(h(Chrome,props,'Home')))
 assert.ok(document.querySelector('.invite-news-ticker'));assert.match(document.querySelector('.invite-news-ticker').textContent,/3\.0\.1/);assert.equal(document.querySelector('.home-news-viewport'),null);assert.equal(document.body.textContent.includes('خبر قديم'),false)
 await act(async()=>document.querySelector('.invite-ticker-copy').click());assert.equal(clipboard,'https://hasan2llpm-prog.github.io/Student/invite.html#ref=1234567');assert.equal(u.pendingInviteCode(),'')
 assert.equal(u.receiveInviteLink('https://example.invalid/?code=1'),false);assert.equal(u.receiveInviteLink('student://reset-password?flow=google&code=1'),false);assert.equal(u.receiveInviteLink('student://reset-password?flow=referral&code=1234567'),true);assert.equal(u.pendingInviteCode(),'1234567');u.clearPendingInvite();assert.equal(u.pendingInviteCode(),'')
 await act(async()=>root.render(h(Chrome,{...props,route:'messages'},'Chat')));assert.equal(document.querySelector('.invite-news-ticker'),null)
 await act(async()=>root.render(h(Chrome,{...props,inviteUid:undefined},'Home')));assert.equal(document.querySelector('.invite-news-ticker'),null)
 const fixture=JSON.parse(readFileSync(new URL('./fixtures/student-apk-manifest-3.0.0.json',import.meta.url),'utf8')),landingHtml=readFileSync(new URL('../invite-site/invite.html',import.meta.url),'utf8'),landingJs=readFileSync(new URL('../invite-site/invite.js',import.meta.url),'utf8')
 async function landing(wrapper){const page=new JSDOM(landingHtml,{url:clipboard,runScripts:'outside-only'});const w=page.window;Object.defineProperty(w.crypto,'subtle',{value:webcrypto.subtle});w.TextEncoder=TextEncoder;w.TextDecoder=TextDecoder;w.AbortSignal=AbortSignal;w.fetch=async()=>({ok:true,json:async()=>wrapper});w.eval(landingJs);for(let i=0;i<20&&w.document.getElementById('status').textContent.includes('جاري');i++)await new Promise(r=>setTimeout(r,5));return page}
 const good=await landing(fixture);assert.equal(good.window.document.getElementById('code').textContent,'1234567');assert.equal(good.window.document.getElementById('open').href,'student://reset-password?flow=referral&code=1234567');assert.equal(good.window.document.getElementById('download').hidden,false);assert.equal(good.window.document.getElementById('download').href,'https://github.com/hasan2llpm-prog/Student/releases/download/student-v3.0.0/Student.apk');good.window.close()
 const invalid=await landing({...fixture,signature:fixture.signature.replace(/^./,'B')});assert.equal(invalid.window.document.getElementById('download').hidden,true);assert.equal(invalid.window.document.getElementById('retry').hidden,false);invalid.window.close()
 console.log('PASS: personal invite-only ticker, real clipboard payload, deep-link isolation, signed APK landing, rejected bad signature and admin visibility.')
}finally{if(root)await act(async()=>root.unmount());for(const f of files)unlinkSync(fileURLToPath(f));dom.window.close()}

import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL,fileURLToPath} from 'node:url'
import ts from 'typescript'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','HTMLElement','Event','MouseEvent','localStorage'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const {act,createElement:h,StrictMode}=await import('react'),{createRoot}=await import('react-dom/client')
const files=[],name=x=>'.apk-gate-'+process.pid+'-'+x+'.mjs'
function save(n,code){const u=new URL(n,import.meta.url);writeFileSync(u,code);files.push(u);return u}
const transpile=p=>ts.transpileModule(readFileSync(new URL('../src/'+p,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText.replace(/^import ['"][^'"]+\.css['"];?\s*$/gm,'')
save(name('service'),`export const App={addListener:async()=>({remove:async()=>{}})};export const getOtaProgress=async()=>({nativeVersionName:globalThis.mock.native});export const checkApkUpdate=async()=>{globalThis.mock.checks++;return globalThis.mock.promise};export const installApkUpdate=async()=>{globalThis.mock.installs++};export const getApkProgress=async()=>({phase:'downloading',downloadedBytes:25,totalBytes:100});`)
save(name('progress'),transpile('UpdateProgressBar.tsx'))
const gate=save(name('gate'),transpile('RequiredApkGate.tsx').replace(/from ['"](?:@capacitor\/app|\.\/mobileRuntime)['"]/g,"from './"+name('service')+"'").replace(/from ['"]\.\/UpdateProgressBar['"]/g,"from './"+name('progress')+"'"))
let root
async function mount(id,native,online=true){Object.defineProperty(navigator,'onLine',{value:online,configurable:true});let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});globalThis.mock={native,promise,checks:0,installs:0};const {default:Gate}=await import(gate.href+'?'+id);root=createRoot(document.getElementById('root'));await act(async()=>root.render(h(StrictMode,null,h(Gate,null,h('div',{id:'student'},'app')))));return {pass:async(info)=>{await act(async()=>resolve(info))},fail:async()=>{await act(async()=>reject(Error('offline')))}}}
const unmount=async()=>{await act(async()=>root.unmount());root=null}
try{
 const {backgroundApkUrl}=await import(gate.href+'?url');assert.equal(backgroundApkUrl('3.0.0','3.0.1'),'https://github.com/hasan2llpm-prog/Student/releases/download/student-v3.0.1/Student.apk');assert.equal(backgroundApkUrl('3.0.1','3.0.0'),null);assert.equal(backgroundApkUrl('3.0.0','https://example.invalid'),null);
 const current=await mount('current','3.0.0');assert.equal(mock.checks,1);assert.equal(document.querySelector('#student'),null);await current.pass({available:false,version:'3.0.0'});assert.ok(document.querySelector('#student'));await unmount()
 const update=await mount('update','3.0.0');await update.pass({available:true,version:'3.0.0',newVersion:'3.0.1'});assert.equal(document.querySelector('#student'),null);assert.match(document.body.textContent,/3\.0\.1/);const external=document.querySelector('a[aria-label="تحميل بالخلفية عبر المتصفح"]');assert.ok(external);assert.match(document.getElementById('apk-internal-help').textContent,/ابقَ داخل Student/);assert.match(document.getElementById('apk-background-help').textContent,/يمكنك الخروج/);assert.equal(external.href,'https://github.com/hasan2llpm-prog/Student/releases/download/student-v3.0.1/Student.apk');external.addEventListener('click',e=>e.preventDefault());await act(async()=>external.click());assert.match(document.body.textContent,/تنزيل الملف في المتصفح/);await act(async()=>document.querySelector('button').click());assert.equal(mock.installs,1);assert.match(document.body.textContent,/Android/);await unmount()
 await mount('offline-required','3.0.0',false);assert.equal(mock.checks,0);assert.equal(document.querySelector('#student'),null);assert.match(document.body.textContent,/3\.0\.1/);await unmount()
 await mount('offline-updated','3.0.1',false);assert.ok(document.querySelector('#student'));await unmount()
 const failed=await mount('failed','3.0.1');await failed.fail();assert.equal(document.querySelector('#student'),null);assert.match(document.body.textContent,/تعذر التحقق/);await unmount()
 const hung=await mount('hung','3.0.1');await act(async()=>new Promise(r=>setTimeout(r,8500)));assert.equal(document.querySelector('#student'),null);await hung.pass({available:false,version:'3.0.1'});assert.ok(document.querySelector('#student'));await unmount()
 console.log('PASS: signed APK mandatory gate, current and old/version update, user-confirmed install, offline locked only for known old version, new APK opens offline, network failure held, stalled check does not unlock after eight seconds.')
}finally{if(root)await unmount();for(const f of files)unlinkSync(fileURLToPath(f));dom.window.close()}

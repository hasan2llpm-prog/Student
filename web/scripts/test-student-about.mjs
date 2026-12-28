import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL,fileURLToPath} from 'node:url'
import ts from 'typescript'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','HTMLElement','Event','MouseEvent'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const {act,createElement:h,StrictMode}=await import('react'),{createRoot}=await import('react-dom/client')
const files=[],name=x=>'.student-about-'+process.pid+'-'+x+'.mjs'
function save(n,code){const u=new URL(n,import.meta.url);writeFileSync(u,code);files.push(u);return u}
const transpile=p=>ts.transpileModule(readFileSync(new URL('../src/'+p,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText.replace(/^import ['"][^'"]+\.css['"];?\s*$/gm,'')
const routeSource=readFileSync(new URL('../src/OriginalAccountPreview.tsx',import.meta.url),'utf8')
assert.match(routeSource,/import StudentAbout from ['"]\.\/StudentAbout['"]/)
assert.match(routeSource,/function OriginalAbout\(\)\{return <StudentAbout\/>\}/)
assert.match(routeSource,/case 'about':content=<OriginalAbout\/>/)
save(name('service'),`export const App={getInfo:async()=>({version:'3.0.1'})};export const isNative=true,isStudentRelease=true;export const mobileVersion=async()=>78;export const getSettings=async()=>({terms:'قواعد اختبار',rules:'التزم بالاحترام'});export const subscribeAdmin=()=>()=>{};export const getOtaProgress=async()=>globalThis.mock.otaState;export const checkMobileUpdate=async(force)=>{if(!force)throw Error('required force');globalThis.mock.otaChecks++;return globalThis.mock.otaCheckPromise};export const checkApkUpdate=async()=>{globalThis.mock.apkChecks++;return globalThis.mock.apkCheckPromise};export const getApkProgress=async()=>globalThis.mock.apkState;export const installApkUpdate=async()=>{globalThis.mock.apkInstalls++;return globalThis.mock.apkInstallPromise};`)
save(name('progress'),transpile('UpdateProgressBar.tsx'))
const replaceDeps=s=>s.replace(/from ['"](?:@capacitor\/app|\.\/mobileRuntime|\.\/previewAdminApi)['"]/g,"from './"+name('service')+"'").replace(/from ['"]\.\/UpdateProgressBar['"]/g,"from './"+name('progress')+"'").replace(/from ['"]\.\/ApkUpdatePanel['"]/g,"from './"+name('apk')+"'").replace(/from ['"]\.\/OtaUpdatePanel['"]/g,"from './"+name('ota')+"'")
save(name('apk'),replaceDeps(transpile('ApkUpdatePanel.tsx')))
save(name('ota'),replaceDeps(transpile('OtaUpdatePanel.tsx')))
const screen=save(name('screen'),replaceDeps(transpile('StudentAbout.tsx')))
const {default:About}=await import(screen.href)
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {resolve,reject,promise}}
let root;const press=async(match)=>{const b=[...document.querySelectorAll('button')].find(x=>match.test(x.textContent));assert.ok(b,match.toString());assert.equal(b.disabled,false);await act(async()=>b.click())}
const pause=ms=>act(async()=>new Promise(r=>setTimeout(r,ms)))
try{
 const check=deferred();globalThis.mock={apkCheckPromise:check.promise,apkChecks:0,otaChecks:0,apkInstalls:0,otaState:{sequence:2147483719,pending:0,running:false,phase:'idle'},apkState:{phase:'checking'}}
 root=createRoot(document.getElementById('root'));await act(async()=>root.render(h(StrictMode,null,h(About))))
 assert.equal(mock.apkChecks,1);assert.match(document.body.textContent,/3\.0\.1/);assert.match(document.body.textContent,/78/);assert.equal(document.querySelector('.student-about').dir,'rtl');assert.equal(document.querySelectorAll('.sab-card').length,2);assert.equal(document.querySelectorAll('details').length,2)
 assert.equal(document.querySelector('progress').hasAttribute('value'),false)
 await act(async()=>check.resolve({available:false,version:'3.0.1'}));assert.match(document.body.textContent,/تستخدم أحدث إصدار من التطبيق/)
 const failed=deferred();mock.apkCheckPromise=failed.promise;await press(/فحص تحديث التطبيق/);await act(async()=>failed.reject(new Error('offline')));assert.match(document.body.textContent,/تعذر فحص إصدار التطبيق/);assert.equal(mock.apkChecks,2);assert.match(document.body.textContent,/3\.0\.1/)
 const available=deferred();mock.apkCheckPromise=available.promise;await press(/فحص تحديث التطبيق/);await act(async()=>available.resolve({available:true,version:'3.0.1',newVersion:'3.0.2'}));assert.match(document.body.textContent,/3\.0\.2 متاح للتثبيت/)
 const install=deferred();mock.apkInstallPromise=install.promise;mock.apkState={phase:'downloading',downloadedBytes:30,totalBytes:100};await press(/تنزيل وتثبيت التحديث/);await pause(10);assert.equal(mock.apkInstalls,1);assert.equal(document.querySelector('.sab-card progress').value,30);assert.match(document.body.textContent,/30%/)
 await act(async()=>install.resolve());assert.match(document.body.textContent,/أكمل التثبيت من نافذة Android/);assert.equal(document.querySelector('.sab-card progress'),null)
 const ota=deferred();mock.otaCheckPromise=ota.promise;await press(/فحص تحديث الواجهة/);mock.otaState={sequence:2147483719,pending:0,running:true,phase:'downloading',downloadedBytes:65,totalBytes:100};await pause(650);assert.equal(mock.otaChecks,1);assert.equal(document.querySelectorAll('progress').length,1);assert.equal(document.querySelector('progress').value,65)
 mock.otaState={sequence:2147483719,pending:2147483720,running:false,phase:'ready'};await act(async()=>ota.resolve({status:'staged',...mock.otaState}));assert.match(document.body.textContent,/التحديث جاهز للتطبيق/);assert.equal(document.querySelector('progress').value,100);assert.match(document.body.textContent,/أغلق التطبيق كلياً وافتحه/)
 await act(async()=>root.unmount());root=null
 // An unavailable server is not equivalent to 'latest'.
 mock.otaState={sequence:2147483719,pending:0,running:false,phase:'idle'};mock.apkCheckPromise=Promise.resolve({available:false,version:'3.0.1'});mock.otaCheckPromise=Promise.resolve({status:'no-update',...mock.otaState});root=createRoot(document.getElementById('root'));await act(async()=>root.render(h(About)));await press(/فحص تحديث الواجهة/);assert.match(document.body.textContent,/تعذر التحقق من أحدث واجهة/);assert.doesNotMatch(document.body.textContent,/تستخدم أحدث واجهة متاحة/)
 console.log('PASS: Actual About route, native installed app + interface versions, legal info, APK check success/network error/available/install/progress, OTA true bytes, staged completion, unavailable server.')
}finally{if(root)await act(async()=>root.unmount());for(const f of files)unlinkSync(fileURLToPath(f));dom.window.close()}

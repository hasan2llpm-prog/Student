import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL,fileURLToPath} from 'node:url'
import ts from 'typescript'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','HTMLElement','Event','MouseEvent','localStorage'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const {act,createElement:h,StrictMode}=await import('react'),{createRoot}=await import('react-dom/client')
const files=[],name=x=>'.ota-gate-'+process.pid+'-'+x+'.mjs'
function save(n,code){const u=new URL(n,import.meta.url);writeFileSync(u,code);files.push(u);return u}
const transpile=p=>ts.transpileModule(readFileSync(new URL('../src/'+p,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText.replace(/^import ['"][^'"]+\.css['"];?\s*$/gm,'')
save(name('service'),`export const App={exitApp:async()=>globalThis.mock.exit++,addListener:async(event,fn)=>{globalThis.mock.appState=fn;return {remove:async()=>{}}}};export const markMobileReady=async()=>globalThis.mock.ack++;export const getOtaProgress=async()=>globalThis.mock.info;export const checkMobileUpdate=async(force)=>{if(!force)throw Error('expected forced check');globalThis.mock.checks++;return globalThis.mock.promise};`)
save(name('progress'),transpile('UpdateProgressBar.tsx'))
const gate=save(name('gate'),transpile('RequiredOtaGate.tsx').replace(/from ['"](?:@capacitor\/app|\.\/mobileRuntime)['"]/g,"from './"+name('service')+"'").replace(/from ['"]\.\/UpdateProgressBar['"]/g,"from './"+name('progress')+"'"))
let root
async function mount(id,info,online=true){Object.defineProperty(navigator,'onLine',{value:online,configurable:true});let resolve;const promise=new Promise(r=>resolve=r);globalThis.mock={info,promise,checks:0,ack:0,exit:0};const {default:Gate}=await import(gate.href+'?'+id);root=createRoot(document.getElementById('root'));await act(async()=>root.render(h(StrictMode,null,h(Gate,null,h('div',{id:'student'},'app')))));return async status=>{await act(async()=>resolve({status,...mock.info}))}}
const unmount=async()=>{await act(async()=>root.unmount());root=null}
try{
 const currentSeq=2147483726,nextSeq=currentSeq+1
 const done=await mount('current',{sequence:currentSeq,pending:0,running:true});assert.equal(mock.checks,1);assert.equal(mock.ack,1);assert.equal(document.querySelector('#student'),null);assert.ok(document.querySelector('progress'));assert.equal(document.querySelector('progress').hasAttribute('value'),false);mock.info.running=false;await done('current');assert.ok(document.querySelector('#student'));await unmount()
 const future=await mount('new',{sequence:currentSeq,pending:0,running:true,phase:'downloading',downloadedBytes:25,totalBytes:100,nativeVersionName:'3.0.1'});assert.equal(document.querySelector('#student'),null);assert.equal(document.querySelector('progress').value,25)
 // A slow download must remain gated past the old 12-second deadline.
 await act(async()=>new Promise(r=>setTimeout(r,12500)));assert.equal(document.querySelector('#student'),null);assert.equal(document.querySelector('progress').value,25)
 mock.info={sequence:currentSeq,pending:nextSeq,running:false,nativeVersionName:'3.0.1'};await future('staged');assert.equal(document.querySelector('#student'),null);assert.equal(document.querySelector('progress').value,100);await act(async()=>document.querySelector('button').click());assert.equal(mock.exit,1);await unmount()
 // Pending must remain mandatory across app launches and offline failures.
 await mount('pending',{sequence:currentSeq,pending:nextSeq,running:false,nativeVersionName:'3.0.1'},false);assert.equal(mock.checks,0);assert.equal(document.querySelector('#student'),null);assert.equal(document.querySelector('progress').value,100);await unmount()
 await mount('offline-known',{sequence:currentSeq,pending:0,running:false,phase:'network-error',nativeVersionName:'3.0.1'},false);assert.equal(mock.checks,0);assert.equal(document.querySelector('#student'),null);assert.match(document.body.textContent,/تعذر إكمال التحديث/);await unmount()
 // Only the newer launched native sequence clears the signed requirement.
 await mount('installed-offline',{sequence:nextSeq,pending:0,running:false,nativeVersionName:'3.0.1'},false);assert.equal(mock.checks,0);assert.ok(document.querySelector('#student'));assert.equal(localStorage.getItem('student-ota-required-verified-v2'),null);await unmount()
 const failed=await mount('failed-online',{sequence:nextSeq,pending:0,running:true});mock.info.running=false;await failed('retained');assert.equal(document.querySelector('#student'),null);assert.match(document.body.textContent,/تعذر إكمال التحديث/);await unmount()
 const hung=await mount('hung',{sequence:nextSeq,pending:0,running:true,phase:'checking'});await act(async()=>new Promise(r=>setTimeout(r,100)));assert.equal(document.querySelector('#student'),null);mock.info.running=false;await hung('current');assert.ok(document.querySelector('#student'));await unmount()
 // Android's file chooser temporarily backgrounds the WebView. A routine
 // foreground check must not unmount the already-open app or lose the chosen file.
 const resumed=await mount('resume',{sequence:nextSeq,pending:0,running:true});mock.info.running=false;await resumed('current');
 const beforeResume=document.querySelector('#student');assert.ok(beforeResume);let completeResume;mock.promise=new Promise(r=>completeResume=r);
 const realNow=Date.now;Date.now=()=>realNow()+70000;
 try{await act(async()=>{mock.appState({isActive:false});mock.appState({isActive:true});await new Promise(r=>setTimeout(r,20))});assert.equal(mock.checks,2);assert.equal(document.querySelector('#student'),beforeResume,'resume must preserve the mounted file chooser and account');
 await act(async()=>completeResume({status:'retained',...mock.info}));assert.equal(document.querySelector('#student'),beforeResume,'failed routine check without a signed requirement must not reset the screen');
 }finally{Date.now=realNow}
 await unmount()
 // If an actual verified download begins while the current app is open,
 // observe native progress and hide the old interface rather than letting it run.
 const background=await mount('background',{sequence:nextSeq,pending:0,running:true});mock.info.running=false;await background('current');assert.ok(document.querySelector('#student'))
 let resolved;mock.promise=new Promise(r=>resolved=r);mock.info={sequence:nextSeq,pending:0,running:true,phase:'preparing',nativeVersionName:'3.0.1'}
 await act(async()=>new Promise(r=>setTimeout(r,2400)));assert.equal(document.querySelector('#student'),null)
 mock.info={sequence:nextSeq,pending:nextSeq+1,running:false,nativeVersionName:'3.0.1'};await act(async()=>resolved({status:'staged',...mock.info}));assert.equal(document.querySelector('#student'),null);assert.equal(document.querySelector('progress').value,100);await unmount()
 console.log('PASS: no bypass at 12s, signed active download, verified progress and pending restart, offline retained requirement, launch sequence unlock, no online error bypass, background download closes old interface')
}finally{if(root)await unmount();for(const f of files)unlinkSync(fileURLToPath(f));dom.window.close()}

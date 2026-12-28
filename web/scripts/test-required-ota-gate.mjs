import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL,fileURLToPath} from 'node:url'
import ts from 'typescript'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','HTMLElement','Event','MouseEvent'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const {act,createElement:h,StrictMode}=await import('react'),{createRoot}=await import('react-dom/client')
const files=[],name=x=>'.ota-gate-'+process.pid+'-'+x+'.mjs'
function save(n,code){const u=new URL(n,import.meta.url);writeFileSync(u,code);files.push(u);return u}
const transpile=p=>ts.transpileModule(readFileSync(new URL('../src/'+p,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText.replace(/^import ['"][^'"]+\.css['"];?\s*$/gm,'')
save(name('service'),`export const App={exitApp:async()=>globalThis.mock.exit++};export const markMobileReady=async()=>globalThis.mock.ack++;export const getOtaProgress=async()=>globalThis.mock.info;export const checkMobileUpdate=async(force)=>{if(!force)throw Error('expected forced check');globalThis.mock.checks++;return globalThis.mock.promise};`)
save(name('progress'),transpile('UpdateProgressBar.tsx'))
const gate=save(name('gate'),transpile('RequiredOtaGate.tsx').replace('MAX_GATE_WAIT_MS = 12000','MAX_GATE_WAIT_MS = 35').replace(/from ['"](?:@capacitor\/app|\.\/mobileRuntime)['"]/g,"from './"+name('service')+"'").replace(/from ['"]\.\/UpdateProgressBar['"]/g,"from './"+name('progress')+"'"))
let root
async function mount(id,info,online=true){Object.defineProperty(navigator,'onLine',{value:online,configurable:true});let resolve;const promise=new Promise(r=>resolve=r);globalThis.mock={info,promise,checks:0,ack:0,exit:0};const {default:Gate}=await import(gate.href+'?'+id);root=createRoot(document.getElementById('root'));await act(async()=>root.render(h(StrictMode,null,h(Gate,null,h('div',{id:'student'},'app')))));return async status=>{await act(async()=>resolve({status,...mock.info}))}}
const unmount=async()=>{await act(async()=>root.unmount());root=null}
try{
 const done=await mount('current',{sequence:2147483708,pending:0,running:true});assert.equal(mock.checks,1);assert.equal(mock.ack,1);assert.equal(document.querySelector('#student'),null);assert.ok(document.querySelector('progress'));assert.equal(document.querySelector('progress').hasAttribute('value'),false);mock.info.running=false;await done('current');assert.ok(document.querySelector('#student'));await unmount()
 const future=await mount('new',{sequence:2147483708,pending:0,running:true,phase:'downloading',downloadedBytes:25,totalBytes:100});assert.equal(document.querySelector('#student'),null);assert.equal(document.querySelector('progress').value,25);mock.info={sequence:2147483708,pending:2147483725,running:false};await future('staged');assert.equal(document.querySelector('#student'),null);assert.equal(document.querySelector('progress').value,100);await act(async()=>document.querySelector('button').click());assert.equal(mock.exit,1);await unmount()
 const failed=await mount('failure',{sequence:2147483708,pending:0,running:true});mock.info.running=false;await failed('retained');assert.ok(document.querySelector('#student'));await unmount()
 const old=await mount('old',{sequence:2147483700,pending:0,running:true});await old('retained');assert.equal(document.querySelector('#student'),null);assert.match(document.body.textContent,/تعذر إكمال التحديث/);assert.equal(document.querySelector('button').disabled,true);await unmount()
 const pending=await mount('hang',{sequence:2147483708,pending:0,running:true,phase:'checking'});await act(async()=>new Promise(r=>setTimeout(r,70)));assert.ok(document.querySelector('#student'));await pending('retained');await unmount()
 await mount('offline',{sequence:2147483708,pending:0,running:false},false);assert.equal(mock.checks,0);assert.ok(document.querySelector('#student'));await unmount()
 await mount('pending',{sequence:2147483708,pending:2147483709,running:false},false);assert.equal(mock.checks,0);assert.equal(document.querySelector('#student'),null);assert.equal(document.querySelector('progress').value,100);await unmount()
 console.log('PASS: signed native check gates startup, real/indeterminate progress, future arbitrary revision, staged restart, errors, offline and pending. No live network or APK changes.')
}finally{if(root)await unmount();for(const f of files)unlinkSync(fileURLToPath(f));dom.window.close()}

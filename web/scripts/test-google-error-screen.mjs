// Real React DOM checks of the Android callback screen and direct signup action.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL,fileURLToPath} from 'node:url'
import ts from 'typescript'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','HTMLElement','Event','MouseEvent','sessionStorage'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const {act,createElement:h}=await import('react'),{createRoot}=await import('react-dom/client')
const files=[],name=x=>'.google-error-screen-'+process.pid+'-'+x+'.mjs'
function save(n,code){const u=new URL(n,import.meta.url);writeFileSync(u,code);files.push(u);return u}
const service=save(name('service'),`
 export const App={addListener:async(_,fn)=>{globalThis.emitGoogle=fn;return {remove(){}}},getLaunchUrl:async()=>undefined};
 export const recovery={auth:{signOut:async()=>{throw Error('must not sign out recovery for Google')}}};
 export const receiveInviteLink=raw=>raw.includes('flow=referral'),authMessage=()=>'', googleAuthMessage=e=>e.message,googleAuthOffersSignup=e=>e.offerSignup;
 export const openGoogleSignupOnReturn=()=>sessionStorage.setItem('route','signup');
 export const finishGoogle=async()=>{throw Object.assign(Error('اختر إنشاء حساب جديد وأدخل رمز الإحالة'),{offerSignup:true})}
`)
const code=ts.transpileModule(readFileSync(new URL('../src/ReleaseRecoveryGate.tsx',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText.replace(/from ['"](?:@capacitor\/app|\.\/productionClient|\.\/studentGoogleAuth|\.\/studentInvite)['"]/g,"from './"+name('service')+"'")
const gate=save(name('gate'),code)
let root
try{
 const {default:Gate}=await import(gate.href)
 root=createRoot(document.getElementById('root'))
 await act(async()=>root.render(h(Gate,null,h('div',{id:'auth'},'login'))))
 assert.ok(document.querySelector('#auth'));await act(async()=>globalThis.emitGoogle({url:'student://reset-password?flow=referral&code=1234567'}));assert.ok(document.querySelector('#auth'));
 await act(async()=>globalThis.emitGoogle({url:'student://reset-password?flow=google&error=server_error'}))
 assert.match(document.body.textContent,/رمز الإحالة/)
 const direct=document.querySelector('.student-auth-submit')
 assert.equal(direct.textContent,'إنشاء حساب جديد')
 await act(async()=>direct.click())
 assert.ok(document.querySelector('#auth'));assert.equal(sessionStorage.getItem('route'),'signup')
 console.log('PASS: actual Google error screen provides a direct signup action and returns safely.')
}finally{if(root)await act(async()=>root.unmount());for(const f of files)unlinkSync(fileURLToPath(f));dom.window.close()}

// Real React/DOM verification, no live login and no real user or referral used.
// STUDENT_JSDOM=/path/to/jsdom/lib/api.js node scripts/test-auth-google-layout.mjs
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL,fileURLToPath} from 'node:url'
import ts from 'typescript'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','HTMLElement','HTMLInputElement','HTMLFormElement','InputEvent','CompositionEvent','Event','MouseEvent','FormData'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const {act,createElement:h}=await import('react'),{createRoot}=await import('react-dom/client')
const files=[],name=x=>'.auth-google-layout-'+process.pid+'-'+x+'.mjs'
function save(n,code){const u=new URL(n,import.meta.url);writeFileSync(u,code);files.push(u);return u}
function compile(code){return ts.transpileModule(code,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText}
const service=save(name('service'),`
 export const shouldOpenGoogleSignup=()=>false,clearGoogleSignupRoute=()=>{}; export const calls=[]; let ready=false; export const setReady=value=>ready=value;
 export const isStudentRelease=true, registerMobileBack=()=>()=>{};
 export const googleSignupAvailable=async email=>ready||email==='owner@example.invalid';
 export const cleanEmail=s=>s.trim(),validEmail=s=>/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(s),authMessage=e=>String(e?.message||'error');
 export const normalizeReferralCode=s=>s.trim(),validReferralCode=s=>/^\\d{7,}$/.test(s),referralSignupEnabled=async()=>true,validateReferralCode=async s=>s==='1234567';
 export const RECOVERY_REDIRECT='student://reset-password';
 export const production={auth:{signInWithPassword:async p=>{calls.push(['login-email',p]);return {error:null}},signUp:async p=>{calls.push(['signup',p]);return {error:null,data:{session:null}}},resend:async p=>{calls.push(['resend',p]);return {error:null}}}};
 export const recovery={auth:{resetPasswordForEmail:async(...a)=>{calls.push(['reset-email',...a]);return {error:null}}}};
 export const signInWithUsername=async(...a)=>{calls.push(['login-username',...a]);return {error:null}},recoverWithAdminCode=async(...a)=>{calls.push(['reset-code',...a])};
 export const beginGoogle=async(...a)=>{calls.push(['google',...a])},googleAuthMessage=e=>String(e?.message||'error');
`)
save(name('field'),compile(readFileSync(new URL('../src/StableField.tsx',import.meta.url),'utf8')))
let src=compile(readFileSync(new URL('../src/OriginalAuthScreen.tsx',import.meta.url),'utf8')).replace(/import ['"]\.\/student-auth-flow\.css['"];?/g,'').replace(/from ['"]\.\/StableField['"]/g,"from './"+name('field')+"'").replace(/from ['"]\.\/(?:productionClient|studentReferral|mobileRuntime|mobileBack|studentGoogleAuth)['"]/g,"from './"+name('service')+"'")
const component=save(name('component'),src)
let root
try{
 const {default:Screen}=await import(component.href),stub=await import(service.href)
 const find=s=>document.querySelector(s),btn=()=>find('.sa-google-button')
 const click=async selector=>await act(async()=>find(selector).click())
 const type=async (name,value)=>await act(async()=>{const input=find('[name='+name+']');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:value}))})
 const tick=async()=>await act(async()=>new Promise(r=>setTimeout(r,570)))
 const submit=async()=>await act(async()=>find('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})))
 root=createRoot(document.getElementById('root'));await act(async()=>root.render(h(Screen,{onBack(){}})))
 assert.equal(find('#sa-login-tab').textContent.trim(),'الحساب القديم')
 assert.equal(find('#sa-signup-tab').textContent.trim(),'إنشاء حساب جديد')
 assert.equal(btn().disabled,true)
 assert.equal(btn().querySelector('img').getAttribute('src'),'/student-google-g.png')
 assert.equal(find('.sa-recovery').nextElementSibling.className,'sa-google-block')
 await type('login','owner@example.invalid');await tick();assert.equal(btn().disabled,false)
 await click('.sa-google-button');assert.deepEqual(stub.calls.pop(),['google','owner@example.invalid','',false])
 await type('login','@olduser');await type('password','secret-old');await submit();assert.deepEqual(stub.calls.pop(),['login-username','olduser','secret-old'])
 await click('.sa-recovery button:first-of-type');await type('email','old@example.invalid');await submit();assert.equal(stub.calls.pop()[0],'reset-email')
 await click('.sa-return');await click('.sa-recovery button:last-of-type');await type('username','olduser');await type('code','0123456789abcdef0123456789abcdef');await type('password','newSecret');await type('confirm','newSecret');await submit();assert.equal(stub.calls.pop()[0],'reset-code')
 await click('.sa-return');await click('#sa-signup-tab');assert.equal(find('[name=referral_code]').required,true)
 await type('email','owner@example.invalid');await tick();assert.equal(btn().disabled,false)
 await click('.sa-google-button');assert.equal(stub.calls.length,0);assert.match(document.body.textContent,/رمز الإحالة الصالح/)
 await type('referral_code','1234567');await click('.sa-google-button');assert.equal(stub.calls.length,0);assert.match(document.body.textContent,/أكّد قراءتك/)
 await click('[name=understood]');await click('.sa-google-button');assert.deepEqual(stub.calls.pop(),['google','owner@example.invalid','1234567',true])
 await type('password','newSecret');await type('confirm','newSecret');await submit();assert.equal(stub.calls.pop()[0],'signup');assert.match(document.body.textContent,/الخطوة التالية: تأكيد بريدك/)
 await act(async()=>root.unmount());root=createRoot(document.getElementById('root'));stub.setReady(true);await act(async()=>root.render(h(Screen,{onBack(){}})))
 assert.equal(btn().disabled,false);await click('.sa-google-button');assert.deepEqual(stub.calls.pop(),['google','','',false]);await click('#sa-login-panel .student-auth-switch');assert.equal(find('[name=referral_code]').required,true)
 console.log('PASS: distinct tabs, official Google mark, below recovery, disabled until readiness, scoped test, existing username login/recoveries, mandatory referral/terms, email registration and public login.')
}finally{if(root)await act(async()=>root.unmount());for(const f of files)unlinkSync(fileURLToPath(f));dom.window.close()}

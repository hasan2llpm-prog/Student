// Real referral components; all RPC/clipboard/confirmation operations are
// mocked, and no real referral is assigned or payment requested.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {fileURLToPath,pathToFileURL} from 'node:url'
import ts from 'typescript'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','HTMLElement','HTMLInputElement','Event','MouseEvent'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
globalThis.confirm=()=>true
const copied=[],shared=[],notices=[]
Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{copied.push(value)}}})
Object.defineProperty(navigator,'share',{value:async value=>shared.push(value.text)})
const React=await import('react'),{act,createElement:h}=React,{createRoot}=await import('react-dom/client')
const prefix='.referral-test-'+process.pid+'-',files=[]
function save(name,code){const u=new URL(prefix+name+'.mjs',import.meta.url);writeFileSync(u,code);files.push(u);return u}
const stub=save('api',`let data={enabled:true,code:'1234567890123456789',standard_code:'1234567890123456789',registered:3,completed:2,xp:42};export const setData=d=>data=d, getReferralSummary=async()=>data, referralSignupEnabled=async()=>true, referralCatalog=async()=> [{code:'7',price_iqd:12000},{code:'888',price_iqd:null},{code:'4444',price_iqd:25000},{code:'1',price_iqd:null,official_kind:'owner'},{code:'5555',price_iqd:null,official_kind:'staff'},{code:'90909',price_iqd:85000}];export const claims=[];export const claimShortCode=async code=>claims.push(code)`)
const field=save('field',`import {createElement as h} from 'react';export const StableInput=p=>h('input',p)`)
async function component(name){const input=readFileSync(new URL('../src/'+name+'.tsx',import.meta.url),'utf8');let source=ts.transpileModule(input,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText.replace(/import ['"]\.\/student-referral\.css['"];?\n/g,'').replace(/from ['"]\.\/studentReferral['"]/g,"from './"+prefix+"api.mjs'").replace(/from ['"]\.\/StableField['"]/g,"from './"+prefix+"field.mjs'");return(await import(save(name,source).href)).default}
let root
try{
 const Personal=await component('StudentReferralCard'),Store=await component('ReferralStore'),api=await import(stub.href)
 root=createRoot(document.getElementById('root'))
 let index=0
 async function render(Component,props){await act(async()=>root.render(h(Component,{...props,key:++index,notice:x=>notices.push(x)})))}
 const label=x=>document.querySelector('[aria-label="'+x+'"]')
 const code=()=>label('رمز الإحالة الخاص بك')
 const tone=()=>document.querySelector('.referral-personal-ticket').dataset.tone
 await render(Personal,{uid:'me'})
 assert.equal(tone(),'jade');assert.equal(code().value,'1234567890123456789');assert.equal(code().readOnly,true);assert.ok(code().classList.contains('referral-long-code'))
 await act(async()=>label('نسخ رمز الإحالة').click());assert.equal(copied.at(-1),code().value)
 await act(async()=>label('مشاركة رمز الإحالة').click());assert.equal(shared.at(-1),'رمز الإحالة الخاص بي في Student: '+code().value)
 const normalMarkup=document.getElementById('root').innerHTML
 const data={enabled:true,registered:8,completed:5,xp:90,standard_code:'1234567890123456789'}
 api.setData({...data,code:'1',official_code:'1',official_kind:'owner',premium_code:'777'})
 await render(Personal,{uid:'owner'});assert.equal(tone(),'gold');assert.match(document.body.textContent,/رمز الإدارة الدائم/);assert.equal(code().value,'1');assert.match(document.body.textContent,/1234567890123456789/);assert.match(document.body.textContent,/777/)
 const officialMarkup=document.getElementById('root').innerHTML
 api.setData({...data,code:'4444',official_code:'4444',official_kind:'staff'})
 await render(Personal,{uid:'staff'});assert.equal(tone(),'sapphire')
 api.setData({...data,code:'888',premium_code:'888'})
 await render(Personal,{uid:'premium'});assert.equal(tone(),'violet');assert.equal(code().value,'888')
 await render(Store,{owner:false});assert.equal(document.querySelectorAll('.referral-store-ticket').length,6);assert.ok(new Set([...document.querySelectorAll('.referral-store-ticket')].map(x=>x.dataset.tone)).size>=3)
 assert.equal(document.querySelectorAll('.referral-store-info button').length,0)
 assert.equal(document.querySelectorAll('.referral-locked').length,6)
 assert.equal(api.claims.length,0)
 const storeMarkup=document.getElementById('root').innerHTML
 await render(Store,{owner:true});const buttons=document.querySelectorAll('.referral-store-info button');assert.equal(buttons.length,6)
 await act(async()=>buttons[0].click());assert.deepEqual(api.claims,['7'])
 if(process.env.REFERRAL_PREVIEW_HTML){
  const style=['styles.css','native-lab.css','stage-theme.css','student-jewel-theme.css','stage-profile.css','student-referral.css'].map(name=>readFileSync(new URL('../src/'+name,import.meta.url),'utf8')).join('\n')
  writeFileSync(process.env.REFERRAL_PREVIEW_HTML,'<!doctype html><html lang="ar" dir="rtl" data-theme="light" data-student-jewel="on"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+style+'</style><body><script>if(location.hash==="#dark")document.documentElement.dataset.theme="dark"</script><main class="nl-app"><div class="pf-account-layout">'+normalMarkup+officialMarkup+'</div>'+storeMarkup+'</main></body></html>')
 }
 console.log('PASS: real personal/store tickets, 19-digit copy/share, official/staff/premium themes, owner-only selection, no public payment')
}finally{if(root)await act(async()=>root.unmount());dom.window.close();for(const file of files)unlinkSync(fileURLToPath(file))}

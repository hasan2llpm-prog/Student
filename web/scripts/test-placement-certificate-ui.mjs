import assert from 'node:assert/strict'
import ts from 'typescript'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL,fileURLToPath} from 'node:url'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','HTMLElement','HTMLInputElement','Event','MouseEvent'])Object.defineProperty(globalThis,k,{value:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const React=await import('react'),{createRoot}=await import('react-dom/client');const {act,createElement:h}=React
const name=x=>'.cert-ui-'+process.pid+'-'+x+'.mjs',paths=[]
function put(n,s){const u=new URL(name(n),import.meta.url);writeFileSync(u,s);paths.push(u);return u}
const stub=put('stub',`
export let downloaded=0,shared=0,published=0,revoked=0;
const c={id:'abc',token:null,name:'طالب اختبار',level:'B2',score:85,date:'2026-12-28T00:00:00Z',skills:{},published_at:null};
export const myCertificate=async()=>({...c}),shareCertificate=async()=>{shared++;c.token='01234567-89ab-cdef-0123-456789abcdef';return {...c}},unshareCertificate=async()=>{revoked++;c.token=null},verifyCertificate=async()=>null,publishCertificate=async(_,enabled)=>{published+=enabled?1:-1;c.published_at=enabled?'2026-12-28T00:00:00Z':null};
export const downloadCertificate=async()=>{downloaded++},grade=()=> 'جيد جداً',labels={},verifiedCode=()=>null,qrVerificationUrl=t=>'https://example.invalid/#'+t;`)
const code=ts.transpileModule(readFileSync(new URL('../src/PlacementCertificatePanel.tsx',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText.replace(/import ['"]\.\/placement-certificate\.css['"];?\n/g,'').replace(/from ['"]\.\/placementCertificate(?:Api)?['"]/g,"from './"+name('stub')+"'")
const component=put('component',code);let root
try{
 const Panel=(await import(component.href)).default,svc=await import(stub.href)
 root=createRoot(document.getElementById('root'))
 await act(async()=>root.render(h(Panel,{enabled:true,achievementEnabled:true})))
 const btn=t=>[...document.querySelectorAll('button')].find(b=>b.textContent.includes(t))
 assert(btn('تنزيل الشهادة PDF').disabled);assert(btn('نشر إنجازي').disabled)
 await act(async()=>document.querySelectorAll('input[type=checkbox]')[0].click())
 await act(async()=>btn('تنزيل الشهادة PDF').click());assert.equal(svc.shared,1);assert.equal(svc.downloaded,1);assert.equal(svc.published,0)
 assert(document.querySelector('a[href^="https://example.invalid"]'));assert(btn('نشر إنجازي').disabled)
 await act(async()=>document.querySelector('input[type=checkbox]').click());await act(async()=>btn('نشر إنجازي').click());assert.equal(svc.published,1)
 await act(async()=>btn('إخفاء إنجازي').click());assert.equal(svc.published,0)
 await act(async()=>btn('إبطال الرمز').click());assert.equal(svc.revoked,1);assert(!document.querySelector('a[href^="https://example.invalid"]'))
 await act(async()=>root.render(h(Panel,{enabled:false})));assert(!document.querySelector('.pl-certificate'))
 console.log('PASS certificate panel: separate consent, real actions through API, download, revoke and admin hide')
}finally{if(root)await act(async()=>root.unmount());for(const p of paths)unlinkSync(fileURLToPath(p));dom.window.close()}

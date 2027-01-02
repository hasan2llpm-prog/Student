import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL,fileURLToPath} from 'node:url'
import ts from 'typescript'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','HTMLElement','HTMLInputElement','Event','MouseEvent','localStorage'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const React=await import('react'),{createRoot}=await import('react-dom/client'),{act,createElement:h}=React
const files=[],name=x=>'.reader-library-test-'+process.pid+'-'+x+'.mjs',path=x=>'./'+name(x)
function save(key,code){const u=new URL(name(key),import.meta.url);writeFileSync(u,code);files.push(u);return u}
function compile(file){return ts.transpileModule(readFileSync(new URL('../src/'+file,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText}
const stub=save('storage',`
export const readerFileLimit=20,readerFileSizeLimit=20*1024*1024,readerTotalLimit=80*1024*1024
const local=new Map();export const saves=[],opens=[],deletes=[]
export const readerLibraryAccount=uid=>/^[0-9a-f-]{36}$/.test(uid)
export const readerSupportedFile=f=>/\\.txt$/i.test(f.name)
export const readerFileSize=n=>n+' bytes'
export const readerStorageError=e=>String(e)
export async function listReaderFiles(uid){return [...(local.get(uid)??new Map()).values()].map(r=>r.item)}
export async function saveReaderFile(uid,f){saves.push({uid,name:f.name});const per=local.get(uid)??new Map(),id=f.name;local.set(uid,per);if(per.has(id))return{item:per.get(id).item,existing:true};const item={id,name:f.name,type:f.type,size:f.size,lastModified:f.lastModified,savedAt:Date.now()};per.set(id,{item,f});return{item,existing:false}}
export async function openReaderFile(uid,id){opens.push({uid,id});return local.get(uid).get(id).f}
export async function deleteReaderFile(uid,id){deletes.push({uid,id});local.get(uid).delete(id)}
`)
save('reader',`import React from 'react';export let lastProps;export default function Reader(p){lastProps=p;return React.createElement('section',{"aria-label":"اختبار القارئ"},React.createElement('span',null,p.name),p.onSaveFile&&React.createElement('button',{disabled:p.fileSaved||p.savingFile,onClick:p.onSaveFile},p.fileSaved?'الملف محفوظ':'حفظ الملف'),React.createElement('button',{onClick:p.onClose},'رجوع للقائمة'))}`)
const component=save('component',compile('ReaderLauncher.tsx').replace(/import ['"]\.\/reader(?:-library)?\.css['"];?\n/g,'').replace(/from ['"]\.\/readerSavedFiles['"]/g,`from '${path('storage')}'`).replace(/import\(['"]\.\/StageFileReader['"]\)/g,`import('${path('reader')}')`))
let root;const revoked=[],oldRevoke=URL.revokeObjectURL;URL.revokeObjectURL=u=>{revoked.push(u);oldRevoke(u)}
try{
 const m=await import(stub.href),Read=(await import(component.href)).default,reader=await import(path('reader'))
 const uid='00000000-0000-0000-0000-000000000001',other='00000000-0000-0000-0000-000000000002',notices=[]
 const props={uid,notice:s=>notices.push(s),onClose(){},sharedVocabularyEnabled:true}
 root=createRoot(document.getElementById('root'))
 const render=async p=>await act(async()=>{root.render(h(Read,p));await new Promise(r=>setTimeout(r,10))})
 const click=async text=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===text||x.getAttribute('aria-label')===text);assert.ok(b,text);await act(async()=>{b.click();await new Promise(r=>setTimeout(r,10))})}
 const pick=async f=>{const i=document.querySelector('input[type=file]');Object.defineProperty(i,'files',{value:[f],configurable:true});await act(async()=>{i.dispatchEvent(new Event('change',{bubbles:true}));await new Promise(r=>setTimeout(r,25))})}
 await render(props);assert.match(document.body.textContent,/ملفاتي المحفوظة/);assert.equal(document.querySelectorAll('.sr-open-document').length,1);assert.equal(document.querySelector('.sr-launcher-hero'),null);assert.equal(document.querySelector('.sr-launcher-tips'),null);assert.equal(document.querySelector('progress'),null);assert.equal(document.querySelector('.sr-library-summary').dir,'ltr');assert.match(document.body.textContent,/ملفاتك تبقى على جهازك/)
 const f=new File(['local only'],'test.txt',{type:'text/plain',lastModified:1234})
 await pick(f);assert.equal(m.saves.length,0);assert.equal(reader.lastProps.localFile,f);assert.equal(reader.lastProps.sharedVocabularyEnabled,true)
 await click('حفظ الملف');assert.equal(m.saves.length,1);assert.match(document.body.textContent,/الملف محفوظ/);assert.equal(reader.lastProps.localFile,f)
 await click('رجوع للقائمة');assert.match(document.body.textContent,/test.txt/);assert.equal(revoked.length,1)
 await click('فتح test.txt');assert.equal(m.opens.length,1);assert.equal(await reader.lastProps.localFile.text(),'local only');assert.equal(reader.lastProps.fileSaved,true)
 await click('رجوع للقائمة');await click('حذف test.txt');assert.equal(m.deletes.length,0);assert.match(document.body.textContent,/الأصلي دون تغيير/)
 await click('إلغاء');assert.equal(m.deletes.length,0)
 await render({...props,uid:other});assert.doesNotMatch(document.body.textContent,/test.txt/)
 await render({...props,offlineOnly:true});assert.match(document.body.textContent,/test.txt/)
 await click('حذف test.txt');await click('حذف من المكتبة');assert.equal(m.deletes.length,1);assert.doesNotMatch(document.body.textContent,/test.txt/);assert.equal(await f.text(),'local only')
 await render({...props,uid:'offline-guest',offlineOnly:true});assert.match(document.body.textContent,/سجل الدخول/);await pick(f);assert.equal(reader.lastProps.onSaveFile,undefined)
 console.log('PASS compact ReaderLauncher UI, single action, no redundant cards, LTR storage summary; mocked device storage: explicit save, no auto upload, local reopen, URL release, confirmation delete, original unchanged, account isolation, offline availability, guest isolation and sharing prop preserved')
}finally{if(root)await act(async()=>root.unmount());URL.revokeObjectURL=oldRevoke;for(const f of files)unlinkSync(fileURLToPath(f));dom.window.close()}

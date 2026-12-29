import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import ts from 'typescript'
import {JSDOM} from 'jsdom'
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','localStorage','HTMLElement','Event','MouseEvent','InputEvent','CustomEvent'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
let network=[]
globalThis.fetch=async(url)=>{network.push(String(url));if(!String(url).startsWith('/pdf-studio/')&&!String(url).startsWith('/pdf-assets/standard_fonts/'))throw Error('external request');return new Response(fs.readFileSync(path.join('public',String(url))))}
const {act,createElement:h}=await import('react'),{createRoot}=await import('react-dom/client')
const out=path.resolve('tests/.qa-studio-mods');fs.mkdirSync(out,{recursive:true});fs.symlinkSync(path.resolve('src/vendor'),path.join(out,'vendor'),'dir')
const names=['pdfStudioModel','pdfStudioLayout','pdfStudioRender','pdfStudioLocal','StableField','PdfStudioScreen']
for(const name of names){
 const source=fs.readFileSync('src/'+name+(name==='PdfStudioScreen'||name==='StableField'?'.tsx':'.ts'),'utf8')
 const transformed=source.replace(/import ['"][^'"]+\.css['"];?/g,'').replace(/from ['"]\.\/([a-zA-Z][a-zA-Z0-9]+)['"]/g,(_m,n)=>"from './"+n+".mjs'")
 fs.writeFileSync(path.join(out,name+'.mjs'),ts.transpileModule(transformed,{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText)
}
fs.writeFileSync(path.join(out,'mobileBack.mjs'),'export const registerMobileBack=()=>()=>{}')
fs.writeFileSync(path.join(out,'pdfStudioStorage.mjs'),`
let files=[];export {files};export async function listStudioDocuments(uid){return files.filter(f=>f.uid===uid).map(x=>({...x,blob:undefined,doc:undefined}))}
export async function saveStudioDocument(uid,file,doc,pages){const r={id:'r'+files.length,uid,title:doc.title,filename:file.name,size:file.size,blob:file,doc,pages,createdAt:Date.now()};files.push(r);return r}
export async function openStudioDocument(uid,id){return files.find(f=>f.uid===uid&&f.id===id)}
export async function deleteStudioDocument(uid,id){files=files.filter(f=>f.uid!==uid||f.id!==id)}
`)
const root=createRoot(document.getElementById('root'))
try{
 const {default:Screen}=await import('./.qa-studio-mods/PdfStudioScreen.mjs'),store=await import('./.qa-studio-mods/pdfStudioStorage.mjs')
 await act(async()=>{root.render(h(Screen,{uid:'a'}));await new Promise(r=>setTimeout(r,250))})
 const btn=(text)=>[...document.querySelectorAll('button')].find(x=>x.textContent.includes(text))
 const click=async el=>{assert(el);await act(async()=>el.click())}
 const settle=async()=>await act(async()=>new Promise(r=>setTimeout(r,500)))
 await settle();assert(document.querySelector('.pds-direct-paper'));assert(document.querySelector('.pds-editor-top'));assert(document.querySelector('.pds-format-bar'));assert(!document.querySelector('.pds-hero'))
 const tool=(label)=>document.querySelector('[aria-label="'+label+'"]')
 const text=document.querySelector('[aria-label="نص المستند"]');assert(text)
 await act(async()=>{text.focus();text.value='السلام عليكم English';text.dispatchEvent(new InputEvent('input',{bubbles:true,data:'م'}))})
 await click(tool('نص عريض'));await click(tool('نص مائل'));await click(tool('تسطير'));await click(tool('تمييز النص'))
 assert.equal(tool('نص عريض').getAttribute('aria-pressed'),'true');assert.equal(tool('تسطير').getAttribute('aria-pressed'),'true')
 await click(tool('تراجع'));assert.equal(tool('تمييز النص').getAttribute('aria-pressed'),'false');await click(tool('إعادة'));assert.equal(tool('تمييز النص').getAttribute('aria-pressed'),'true')
 for(const label of ['صندوق نصي','شكل هندسي','رمز','خريطة / مخطط']){await click(tool('إضافة عنصر'));await click(btn(label));await click(tool('إغلاق'))}
 assert.equal(document.querySelectorAll('.pds-direct-block').length,5)
 await click(tool('إعدادات الصفحة'));assert(document.querySelector('.pds-palette'));await click(document.querySelector('[aria-label="خلفية #e3f2f8"]'));await click(tool('إغلاق'))
 await click(tool('معاينة PDF'));await settle();assert(document.querySelector('.pds-paper').getAttribute('src').startsWith('data:image/svg+xml'));const svg=decodeURIComponent(document.querySelector('.pds-paper').getAttribute('src'));assert(svg.includes('skewX(-11)')&&svg.includes('#fff2a8'))
 await click(tool('حفظ ومشاركة PDF'));await settle()
 assert.equal(store.files.length,1);const blob=store.files[0].blob;const bytes=Buffer.from(await blob.arrayBuffer());assert(bytes.subarray(0,5).equals(Buffer.from('%PDF-')));assert(bytes.includes(Buffer.from('2 Tr'))&&bytes.includes(Buffer.from('1 0 0.194 1')))
 assert(document.body.textContent.includes('تم حفظ PDF داخل Student'))
 await click(tool('القائمة'));await click(btn('ملفاتي'));await settle();assert(document.querySelector('.pds-saved-row'))
 await click([...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='فتح'));await click(btn('فتح الملف'));await settle();assert(document.body.textContent.includes('تم فتح الملف المحفوظ محلياً'))
 await click(tool('القائمة'));await click(btn('ملفاتي'));await settle()
 await click(document.querySelector('[aria-label="حذف الملف"]'));await click([...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='حذف'));await settle();assert.equal(store.files.length,0)
 assert(network.length>0&&network.every(u=>u.startsWith('/pdf-')))
 console.log('PASS mounted immersive PDF editor: direct writing, bold/italic/underline/highlight, undo/redo, add blocks, actual vector preview and PDF export, library save/open/delete, local fonts (storage mock; IndexedDB separately tested)')
}finally{await act(async()=>root.unmount());dom.window.close();fs.rmSync(out,{recursive:true,force:true})}

import assert from 'node:assert/strict'
import ts from 'typescript'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL,fileURLToPath} from 'node:url'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<button id="origin">صورة المحادثة</button><div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const key of ['window','document','navigator','HTMLElement','Event','MouseEvent','KeyboardEvent'])Object.defineProperty(globalThis,key,{value:key==='window'?dom.window:dom.window[key],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const React=await import('react'),{createRoot}=await import('react-dom/client'),{act,createElement:h}=React
const files=[]
function compile(file){const dest=new URL('.image-ui-'+process.pid+'-'+file+'.mjs',import.meta.url);const source=readFileSync(new URL('../src/'+file+'.tsx',import.meta.url),'utf8');writeFileSync(dest,ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText.replace(/import ['"]\.\/chat-image\.css['"]\s*;?/g,''));files.push(dest);return dest}
const {LocalImageDraft,ChatImageViewer}=await import(compile('ChatImageUI').href),{ChatMediaPreview}=await import(compile('ChatMediaPreview').href)
const root=createRoot(document.getElementById('root'))
const click=async label=>{const node=document.querySelector('button[aria-label="'+label+'"]');assert.ok(node,label);await act(async()=>node.click())}
let opened=0,cancelled=0,closed=0,downloaded=0,read=0,retried=0,refreshed=0
const events=[]
try{
 const photo=new File(['image bytes'],'lecture.jpg',{type:'image/jpeg'})
 await act(async()=>root.render(h(LocalImageDraft,{file:photo,busy:false,onCancel:()=>cancelled++})))
 assert.ok(document.querySelector('.student-image-draft-thumb img'));assert.match(document.body.textContent,/lecture\.jpg/)
 await click('إلغاء إرفاق الصورة');assert.equal(cancelled,1)
 await act(async()=>root.render(h(LocalImageDraft,{file:photo,busy:true,onCancel:()=>cancelled++})))
 await click('إلغاء إرفاق الصورة');assert.equal(cancelled,1)
 const resolve=async ref=>{events.push(ref);return 'https://private.example/signed'}
 await act(async()=>root.render(h(ChatMediaPreview,{kind:'image',reference:'beta-chat-private://direct/a/b/c.jpg',name:'lecture',resolve,onOpen:()=>opened++})))
 assert.deepEqual(events,['beta-chat-private://direct/a/b/c.jpg']);assert.equal(document.querySelector('.dm-photo-button img').src,'https://private.example/signed')
 await click('عرض الصورة بملء الشاشة');assert.equal(opened,1);assert.equal(document.querySelector('.dm-photo-button a'),null)
 await act(async()=>root.render(null));document.getElementById('origin').focus()
 const props={url:'https://private.example/signed',name:'lecture.jpg',caption:'شرح القاعدة',onClose:()=>closed++,onDownload:async()=>downloaded++,onRetry:async()=>{retried++},onReadText:()=>read++}
 await act(async()=>root.render(h(ChatImageViewer,props)))
 assert.ok(document.body.querySelector('.student-image-viewer[role="dialog"]'));assert.equal(document.activeElement.getAttribute('aria-label'),'إغلاق عارض الصور')
 assert.equal(document.querySelector('.student-image-viewer img').src,props.url);assert.match(document.querySelector('.student-image-caption').textContent,/شرح القاعدة/)
 await act(async()=>document.querySelector('.student-image-viewer img').dispatchEvent(new Event('load')))
 await click('تكبير الصورة');assert.match(document.querySelector('.student-image-canvas').style.width,/150%/)
 await click('تصغير الصورة');assert.match(document.querySelector('.student-image-canvas').style.width,/100%/)
 await click('تكبير الصورة');await click('إعادة حجم الصورة');assert.match(document.querySelector('.student-image-canvas').style.width,/100%/)
 await click('تنزيل الصورة');assert.equal(downloaded,1)
 await act(async()=>document.querySelector('.student-image-ocr').click());assert.equal(read,1)
 await act(async()=>document.querySelector('.student-image-viewer img').dispatchEvent(new Event('error')))
 assert.match(document.querySelector('.student-image-view-fallback').textContent,/تعذر عرض الصورة/)
 await act(async()=>document.querySelector('.student-image-view-fallback button').click());assert.equal(retried,1);assert.ok(document.querySelector('.student-image-viewer img'))
 await act(async()=>document.querySelector('.student-image-viewer').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})));assert.equal(closed,1)
 await click('إغلاق عارض الصور');assert.equal(closed,2)
 await act(async()=>root.render(null));assert.equal(document.activeElement.id,'origin')
 // Actual composer uses existing upload/caption send, and the shared Android back handler closes viewer/draft before chat.
 const stage=readFileSync(new URL('../src/StageMessages.tsx',import.meta.url),'utf8')
 assert.match(stage,/api\.sendMessage\(me,id,text,file,quote\?\.id/);assert.match(stage,/imageDraft\?'إرسال الصورة':'إرسال'/);assert.match(stage,/imageDraft\?'أضف وصفاً للصورة \(اختياري\)'/);assert.match(stage,/onDownload=\{\(\)=>viewFile\(view\.msg,true\)\}/);assert.match(stage,/if\(view\)\{setView\(null\);return true\}/);assert.match(stage,/file\?\.type\.startsWith\('image\/'\)&&!busy/)
 console.log('PASS: actual React image draft (cancel/disabled), lazy authorized thumbnail, internal full screen viewer zoom/reset, download, text reader action, retry after failure, keyboard close, focus return; composer preserves caption upload and back priority.')
}finally{await act(async()=>root.unmount());for(const f of files)unlinkSync(fileURLToPath(f));dom.window.close()}

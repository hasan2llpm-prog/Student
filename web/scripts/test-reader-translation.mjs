// Actual React reader + shared translator and actual normalized cache module.
// External providers, extraction worker, local speech and vocabulary storage are mocked.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL,fileURLToPath} from 'node:url'
import ts from 'typescript'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','HTMLElement','Event','MouseEvent','localStorage'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
if(process.env.STUDENT_FAKE_IDB){const idb=await import(pathToFileURL(process.env.STUDENT_FAKE_IDB).href);globalThis.indexedDB=idb.indexedDB}
class IO {constructor(fn){this.fn=fn}observe(){queueMicrotask(()=>this.fn([{isIntersecting:true}]))}disconnect(){}}
globalThis.IntersectionObserver=IO;globalThis.ResizeObserver=class{observe(){}disconnect(){}}
globalThis.fetch=async()=>new Response('file contents')
const longLine='alpha '.repeat(120)+'lastword '+'omega '.repeat(120)
class Worker {postMessage(){queueMicrotask(()=>this.onmessage({data:{sections:[{title:'text',lines:['bank keeps savings','serendipity matters','مرحبا بالعالم','pending stable',longLine]}]}}))}terminate(){}}
globalThis.Worker=Worker
const React=await import('react'),{createRoot}=await import('react-dom/client'),{act,createElement:h}=React
const suffix=String(process.pid),name=x=>'.reader-test-'+suffix+'-'+x+'.mjs',files=[]
function save(key,code){const u=new URL(name(key),import.meta.url);writeFileSync(u,code);files.push(u);return u}
function compile(file,key,patch=s=>s){return save(key,patch(ts.transpileModule(readFileSync(new URL('../src/'+file,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText))}
const path=k=>'./'+name(k)
const stub=save('stub',`
export const calls=[],captures=[],memory=new Map(),held=new Map()
export let fail=false,hold=false,flags=[{feature_key:'translation_gemini',state:'active'},{feature_key:'translation_mymemory',state:'active'},{feature_key:'personal_translation_words',state:'active'},{feature_key:'reader_ocr',state:'active'}]
export const setFail=v=>fail=v,setHold=v=>hold=v,setFlags=v=>flags=v
export const baselineVocabulary=async()=>[{rank:1,word:'bank',meaning_ar:'dictionary wrong sense',part_of_speech:'noun',level:'A1'}]
export const getStored=async k=>k==='preview-flags'?flags:memory.get(k)
export const putStored=async(k,v)=>{memory.set(k,v)}
export const previewVocabulary=baselineVocabulary,usePreviewFlags=()=>({flags,now:Date.now()}),actualState=f=>f?.state||'active'
export const isNative=false,nativeTranslate=async()=>{throw Error('not_native')},personalAccount=u=>u.startsWith('0000'),capturePersonalWord=async(u,t,a,s)=>{if(!s?.aborted)captures.push({u,t,a});return false},playStudentSpeech=()=>{},stopStudentSpeech=()=>{},disposeStudentSpeech=()=>{},registerMobileBack=()=>()=>{}
export const translateChatText=async()=>{throw Error('OLD TRANSLATOR SHOULD NEVER BE CALLED')}
export const GlobalWorkerOptions={},getDocument=()=>{throw Error('not PDF')},imageDimensions=()=>({width:4,height:4}),ReaderOcr=class{async recognize(){return ['ocr example']}async dispose(){}},splitOcrSections=lines=>[{title:'OCR',lines}]
export const production={functions:{async invoke(provider,{body,signal}){calls.push({provider,body,signal});if(hold&&body.text==='pending')return new Promise(r=>held.set(body.text,r));if(fail)return{data:{ok:false,error:'TRANSLATION_PROVIDER_UNAVAILABLE'}};return{data:{ok:true,engine:provider.includes('gemini')?'Gemini':'MyMemory',answer:'answer '+body.text}}}}}
`)
compile('myMemoryTranslation.ts','memorytranslation')
const cache=compile('myMemoryCache.ts','cache',s=>s.replace(/from ['"]\.\/vocabularyCache['"]/g,`from '${path('stub')}'`).replace(/from ['"]\.\/myMemoryTranslation['"]/g,`from '${path('memorytranslation')}'`))
const engine=compile('originalTranslation.ts','engine',s=>s.replace(/from ['"]\.\/(productionClient|mobileRuntime|vocabularyCache)['"]/g,`from '${path('stub')}'`).replace(/from ['"]\.\/myMemoryTranslation['"]/g,`from '${path('memorytranslation')}'`).replace(/from ['"]\.\/myMemoryCache['"]/g,`from '${path('cache')}'`))
const reader=compile('StageFileReader.tsx','reader',s=>s.replace(/import pdfWorker from ['"][^'"]+['"];?/,'const pdfWorker=""').replace(/import ['"]\.\/reader\.css['"];?/,'').replace(/from ['"]pdfjs-dist\/legacy\/build\/pdf\.mjs['"]/g,`from '${path('stub')}'`).replace(/from ['"]\.\/(vocabularyCache|previewAdminApi|chatTranslation|personalVocabulary|studentSpeech|mobileBack|readerOcr)['"]/g,`from '${path('stub')}'`).replace(/from ['"]\.\/originalTranslation['"]/g,`from '${path('engine')}'`))
let root
try {
 const service=await import(stub.href),shared=await import(engine.href),{saveMyMemory}=await import(cache.href),Reader=(await import(reader.href)).default
 const uid='00000000-0000-0000-0000-000000000001'
 await saveMyMemory(uid,'bank','cached bank from shared engine','en','ar')
 // Same main-engine cache is reused when later tapping a word in reader.
 const main=await shared.translateOriginal({uid,text:'  serendipity ',source:'en',mode:'auto',allowMobile:true,geminiEnabled:true,myMemoryEnabled:true});assert.equal(main.answer,'answer serendipity')
 // Flush the actual cache writes before opening the reader.
 await saveMyMemory(uid,'serendipity',main.answer,'en','ar')
 const props={url:'https://localhost/file.txt',name:'document.txt',uid,productionMode:true,speechEnabled:false,onClose(){}}
 root=createRoot(document.getElementById('root'))
 const render=async p=>await act(async()=>{root.render(h(Reader,p));await new Promise(r=>setTimeout(r,5))})
 await render(props)
 const word=s=>[...document.querySelectorAll('.sr-text button')].find(b=>b.textContent===s)
 const popup=()=>document.querySelector('.sr-word-pop')
 async function clickWord(s){assert.ok(word(s),'word '+s);await act(async()=>{word(s).click();await new Promise(r=>setTimeout(r,35))})}
 const first=service.calls.length
 await clickWord('bank');assert.match(popup().textContent,/cached bank from shared engine/);assert.doesNotMatch(popup().textContent,/dictionary wrong sense/);assert.equal(service.calls.length,first)
 await clickWord('serendipity');assert.match(popup().textContent,/answer serendipity/);assert.equal(service.calls.length,first)
 // Only selected word transmitted. Explicit line action transmits the exact line.
 await clickWord('مرحبا');assert.equal(service.calls.at(-1).body.source,'ar');assert.equal(service.calls.at(-1).body.target,'en');assert.equal(service.calls.at(-1).body.text,'مرحبا')
 await act(async()=>{document.querySelector('.sr-line-button').click();await new Promise(r=>setTimeout(r,35))});assert.equal(service.calls.at(-1).body.text,'مرحبا بالعالم');assert.match(popup().textContent,/answer مرحبا بالعالم/)
 // A long extracted line is clipped around the selected word and no whole paragraph leaves the app.
 await clickWord('lastword');await act(async()=>{document.querySelector('.sr-line-button').click();await new Promise(r=>setTimeout(r,35))});assert.ok(service.calls.at(-1).body.text.length<=500);assert.match(service.calls.at(-1).body.text,/lastword/);assert.ok(!service.captures.some(c=>c.t.includes(' ')))
 // Stale response cannot replace the next selected word or save the wrong word.
 service.setHold(true);await clickWord('pending');await clickWord('stable')
 const stale=service.calls.find(c=>c.body.text==='pending');assert.equal(stale.signal.aborted,true)
 await act(async()=>service.held.get('pending')?.({data:{ok:true,engine:'Gemini',answer:'late response'}}));assert.match(popup().textContent,/answer stable/);assert.doesNotMatch(popup().textContent,/late response/);assert.ok(!service.captures.some(c=>c.t==='pending'))
 service.setHold(false)
 // Offline mode uses shared cache and never calls external provider.
 const before=service.calls.length;await render({...props,offlineOnly:true});await clickWord('bank');assert.equal(service.calls.length,before);assert.match(popup().textContent,/cached bank/)
 await clickWord('keeps');assert.equal(service.calls.length,before)
 // Server flags: disable both providers, no calls, cached dictionary override remains useful.
 service.setFlags([{feature_key:'translation_gemini',state:'hidden'},{feature_key:'translation_mymemory',state:'hidden'},{feature_key:'personal_translation_words',state:'hidden'}])
 const fresh='00000000-0000-0000-0000-000000000002';service.memory.set('preview-dictionary-overrides',[{rank:1,word:'bank',meaning_ar:'admin dictionary override',level:'A1',part_of_speech:'noun'}])
 await render({...props,uid:fresh,offlineOnly:false});await clickWord('bank');assert.match(popup().textContent,/admin dictionary override/);await clickWord('keeps');assert.equal(service.calls.length,before)
 // An enabled Gemini but disabled backup never calls MyMemory even if primary fails.
 service.setFail(true);await assert.rejects(shared.translateOriginal({uid:fresh,text:'unknown candidate',source:'en',mode:'auto',allowMobile:true,geminiEnabled:true,myMemoryEnabled:false}));assert.equal(service.calls.at(-1).provider,'student-translate-gemini')
 assert.ok(!service.calls.some(c=>c.body.text==='unknown candidate'&&c.provider==='student-translate'))
 // Chat image preview enters the same OCR reader and translation path.
 service.setFail(false);service.setFlags([{feature_key:'translation_gemini',state:'active'},{feature_key:'translation_mymemory',state:'active'},{feature_key:'reader_ocr',state:'active'}])
 await render({...props,uid:fresh,url:'https://localhost/photo.png',name:'photo.png',initialImageOcr:true})
 await act(async()=>await new Promise(r=>setTimeout(r,70)))
 await clickWord('ocr');assert.equal(service.calls.at(-1).body.text,'ocr');assert.match(popup().textContent,/answer ocr/)
 console.log('PASS actual reader + shared translator: cache-first, word/line privacy, Arabic, explicit context, bounded selection, stale cancel, offline mode, provider flags, dictionary overrides, OCR words')
} finally {if(root)await act(async()=>root.unmount());for(const f of files)unlinkSync(fileURLToPath(f));dom.window.close()}

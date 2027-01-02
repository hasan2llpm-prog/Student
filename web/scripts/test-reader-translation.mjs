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
class Worker {postMessage(){queueMicrotask(()=>this.onmessage({data:{sections:[{title:'text',lines:['bank keeps savings','serendipity matters','مرحبا بالعالم','pending stable',longLine,'name@example.com abc123 secret_word https://site.test (paucity), ordinary']}]}}))}terminate(){}}
globalThis.Worker=Worker
const React=await import('react'),{createRoot}=await import('react-dom/client'),{act,createElement:h}=React
const suffix=String(process.pid),name=x=>'.reader-test-'+suffix+'-'+x+'.mjs',files=[]
function save(key,code){const u=new URL(name(key),import.meta.url);writeFileSync(u,code);files.push(u);return u}
function compile(file,key,patch=s=>s){return save(key,patch(ts.transpileModule(readFileSync(new URL('../src/'+file,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText))}
const path=k=>'./'+name(k)
const stub=save('stub',`
export const calls=[],captures=[],sharedCaptures=[],speechCalls=[],speechCallbacks=[],memory=new Map(),held=new Map()
export let holdSpeech=false;export const setHoldSpeech=value=>holdSpeech=value;export const finishSpeech=index=>speechCallbacks[index]?.end();export const boundarySpeech=(index,offset)=>speechCallbacks[index]?.boundary?.(offset)
export let fail=false,hold=false,flags=[{feature_key:'translation_gemini',state:'active'},{feature_key:'translation_mymemory',state:'active'},{feature_key:'personal_translation_words',state:'active'},{feature_key:'reader_ocr',state:'active'},{feature_key:'shared_student_vocabulary',state:'active'}]
export const setFail=v=>fail=v,setHold=v=>hold=v,setFlags=v=>flags=v
export const baselineVocabulary=async()=>[{rank:1,word:'bank',meaning_ar:'dictionary wrong sense',part_of_speech:'noun',level:'A1'}]
export const getStored=async k=>k==='preview-flags'?flags:memory.get(k)
export const putStored=async(k,v)=>{memory.set(k,v)}
export const previewVocabulary=baselineVocabulary,usePreviewFlags=()=>({flags,now:Date.now()}),actualState=f=>f?.state||'active'
export const isNative=false,nativeTranslate=async()=>{throw Error('not_native')},personalAccount=u=>u.startsWith('0000'),capturePersonalWord=async(u,t,a,s)=>{if(!s?.aborted)captures.push({u,t,a});return false},prepareStudentSpeech=()=>{},playStudentSpeech=(text,accent,rate,onEnd,onError,onBoundary)=>{speechCalls.push({text,accent,rate});speechCallbacks.push({end:onEnd,error:onError,boundary:onBoundary});if(!holdSpeech)queueMicrotask(onEnd)},stopStudentSpeech=()=>{},disposeStudentSpeech=()=>{},registerMobileBack=()=>()=>{}
export const captureSharedWord=async(u,t,s)=>{if(!s?.aborted)sharedCaptures.push({u,t});return false},SharedVocabularyConsent=()=>null
export const translateChatText=async()=>{throw Error('OLD TRANSLATOR SHOULD NEVER BE CALLED')}
export const pdfReads=[],pdfInputs=[];export let realPdf=false;export const useRealPdf=()=>realPdf=true;export const GlobalWorkerOptions={},getDocument=options=>{pdfInputs.push(options.data.byteLength);if(realPdf)return globalThis.testRealPdf(options);return ({promise:Promise.resolve({numPages:3,async getPage(n){pdfReads.push(n);return {getViewport:({scale=1}={})=>({width:600*scale,height:800*scale}),render:()=>({promise:Promise.resolve(),cancel(){}}),async getTextContent(){return {items:[{str:'Full page '+n+' reading',hasEOL:true}]}},cleanup(){}}}}),async destroy(){}})},imageDimensions=()=>({width:4,height:4}),ReaderOcr=class{async recognize(){return ['ocr example']}async dispose(){}},splitOcrSections=lines=>[{title:'OCR',lines}]
export const production={functions:{async invoke(provider,{body,signal}){calls.push({provider,body,signal});if(hold&&body.text==='pending')return new Promise(r=>held.set(body.text,r));if(fail)return{data:{ok:false,error:'TRANSLATION_PROVIDER_UNAVAILABLE'}};return{data:{ok:true,engine:provider.includes('gemini')?'Gemini':'MyMemory',answer:'answer '+body.text}}}}}
`)
compile('myMemoryTranslation.ts','memorytranslation')
const cache=compile('myMemoryCache.ts','cache',s=>s.replace(/from ['"]\.\/vocabularyCache['"]/g,`from '${path('stub')}'`).replace(/from ['"]\.\/myMemoryTranslation['"]/g,`from '${path('memorytranslation')}'`))
const engine=compile('originalTranslation.ts','engine',s=>s.replace(/from ['"]\.\/(productionClient|mobileRuntime|vocabularyCache)['"]/g,`from '${path('stub')}'`).replace(/from ['"]\.\/myMemoryTranslation['"]/g,`from '${path('memorytranslation')}'`).replace(/from ['"]\.\/myMemoryCache['"]/g,`from '${path('cache')}'`))
compile('readerNarration.ts','narration')
const reader=compile('StageFileReader.tsx','reader',s=>s.replace(/import pdfWorker from ['"][^'"]+['"];?/,'const pdfWorker=""').replace(/import ['"]\.\/reader\.css['"];?/,'').replace(/from ['"]pdfjs-dist\/legacy\/build\/pdf\.mjs['"]/g,`from '${path('stub')}'`).replace(/from ['"]\.\/(vocabularyCache|previewAdminApi|chatTranslation|personalVocabulary|studentSpeech|mobileBack|readerOcr|sharedVocabulary|SharedVocabularyScreen)['"]/g,`from '${path('stub')}'`).replace(/from ['"]\.\/originalTranslation['"]/g,`from '${path('engine')}'`).replace(/from ['"]\.\/readerNarration['"]/g,`from '${path('narration')}'`))
let root
try {
 const service=await import(stub.href),shared=await import(engine.href),{saveMyMemory}=await import(cache.href),Reader=(await import(reader.href)).default
 const uid='00000000-0000-0000-0000-000000000001'
 await saveMyMemory(uid,'bank','cached bank from shared engine','en','ar')
 // Same main-engine cache is reused when later tapping a word in reader.
 const main=await shared.translateOriginal({uid,text:'  serendipity ',source:'en',mode:'auto',allowMobile:true,geminiEnabled:true,myMemoryEnabled:true});assert.equal(main.answer,'answer serendipity')
 // Flush the actual cache writes before opening the reader.
 await saveMyMemory(uid,'serendipity',main.answer,'en','ar')
 const props={url:'https://localhost/file.txt',name:'document.txt',uid,productionMode:true,speechEnabled:false,sharedVocabularyEnabled:true,onClose(){}}
 root=createRoot(document.getElementById('root'))
 const render=async p=>await act(async()=>{root.render(h(Reader,p));await new Promise(r=>setTimeout(r,5))})
 await render(props)
 const word=s=>[...document.querySelectorAll('.sr-text button')].find(b=>b.textContent===s)
 const popup=()=>document.querySelector('.sr-word-pop')
 async function clickWord(s){assert.ok(word(s),'word '+s);await act(async()=>{word(s).click();await new Promise(r=>setTimeout(r,35))})}
 const first=service.calls.length
 await clickWord('bank');assert.match(popup().textContent,/cached bank from shared engine/);assert.doesNotMatch(popup().textContent,/dictionary wrong sense/);assert.equal(service.calls.length,first)
 await clickWord('serendipity');assert.match(popup().textContent,/answer serendipity/);assert.equal(service.calls.length,first);assert.deepEqual(service.sharedCaptures.map(c=>c.t),['bank','serendipity']);assert.match(document.body.textContent,/دون اسم أو نص الملف/)
 // Only selected word transmitted. Explicit line action transmits the exact line.
 await clickWord('مرحبا');assert.equal(service.calls.at(-1).body.source,'ar');assert.equal(service.calls.at(-1).body.target,'en');assert.equal(service.calls.at(-1).body.text,'مرحبا')
 await act(async()=>{document.querySelector('.sr-line-button').click();await new Promise(r=>setTimeout(r,35))});assert.equal(service.calls.at(-1).body.text,'مرحبا بالعالم');assert.match(popup().textContent,/answer مرحبا بالعالم/)
 assert.deepEqual(service.sharedCaptures.map(c=>c.t),['bank','serendipity'])
 // Reader derives dictionary candidate only from an explicitly tapped standalone token.
 for(const fragment of ['name','example','com','abc','secret','word','site'])await clickWord(fragment)
 assert.deepEqual(service.sharedCaptures.map(c=>c.t),['bank','serendipity'])
 await clickWord('paucity');assert.equal(service.sharedCaptures.at(-1).t,'paucity')
 await render({...props,sharedVocabularyEnabled:false});await clickWord('ordinary');assert.equal(service.sharedCaptures.at(-1).t,'paucity')
 await render({...props,sharedVocabularyEnabled:undefined});await clickWord('paucity');assert.equal(service.sharedCaptures.at(-1).t,'paucity')
 const activeFlags=service.flags;service.setFlags(activeFlags.filter(f=>f.feature_key!=='shared_student_vocabulary'));const beforeHidden=service.sharedCaptures.length
 await render({...props,sharedVocabularyEnabled:undefined});await clickWord('ordinary');assert.equal(service.sharedCaptures.length,beforeHidden);assert.doesNotMatch(document.body.textContent,/دون اسم أو نص الملف/)
 service.setFlags(activeFlags);await render(props)
 // A long extracted line is clipped around the selected word and no whole paragraph leaves the app.
 await clickWord('lastword');await act(async()=>{document.querySelector('.sr-line-button').click();await new Promise(r=>setTimeout(r,35))});assert.ok(service.calls.at(-1).body.text.length<=500);assert.match(service.calls.at(-1).body.text,/lastword/);assert.ok(!service.captures.some(c=>c.t.includes(' ')))
 // Stale response cannot replace the next selected word or save the wrong word.
 service.setHold(true);await clickWord('pending');await clickWord('stable')
 const stale=service.calls.find(c=>c.body.text==='pending');assert.equal(stale.signal.aborted,true)
 await act(async()=>service.held.get('pending')?.({data:{ok:true,engine:'Gemini',answer:'late response'}}));assert.match(popup().textContent,/answer stable/);assert.doesNotMatch(popup().textContent,/late response/);assert.ok(!service.captures.some(c=>c.t==='pending'));assert.ok(!service.sharedCaptures.some(c=>c.t==='pending'));assert.equal(service.sharedCaptures.at(-1).t,'stable')
 service.setHold(false)
 // Offline mode uses shared cache and never calls external provider.
 const before=service.calls.length,beforeSharing=service.sharedCaptures.length;await render({...props,offlineOnly:true});await clickWord('bank');assert.equal(service.calls.length,before);assert.match(popup().textContent,/cached bank/)
 await clickWord('keeps');assert.equal(service.calls.length,before);assert.equal(service.sharedCaptures.length,beforeSharing)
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
 // Entire text, both British speeds, not only the currently visible page or word.
 await render({...props,speechEnabled:true,uid:fresh});await act(async()=>await new Promise(r=>setTimeout(r,30)));
 for(const [label,rate] of [['طبيعي',1],['بطيء',.72]]){service.speechCalls.length=0;await act(async()=>{[...document.querySelectorAll('.sr-read-aloud button')].find(b=>b.textContent.includes(label)).click();await new Promise(r=>setTimeout(r,50))});assert.ok(service.speechCalls.length>3);assert.ok(service.speechCalls.every(c=>c.accent==='british'&&c.rate===rate));assert.match(service.speechCalls.map(c=>c.text).join(' '),/bank keeps savings/);assert.match(service.speechCalls.map(c=>c.text).join(' '),/lastword/)}
 await render({...props,speechEnabled:true,uid:fresh,url:'https://localhost/document.pdf',name:'document.pdf'});await act(async()=>await new Promise(r=>setTimeout(r,30)));service.speechCalls.length=0;await act(async()=>{[...document.querySelectorAll('.sr-read-aloud button')].find(b=>b.textContent.includes('طبيعي')).click();await new Promise(r=>setTimeout(r,30))});assert.deepEqual(service.speechCalls.map(c=>c.text),['Full page 1 reading','Full page 2 reading','Full page 3 reading']);
 // Actual ongoing narration controls: finish pages one and two, switch the
 // active third page to slow speed, then pause/resume at a reported boundary.
 service.setHoldSpeech(true);service.speechCalls.length=0;service.speechCallbacks.length=0;
 const waitReader=()=>new Promise(r=>setTimeout(r,12));
 const rateButton=label=>[...document.querySelectorAll('.sr-read-aloud button')].find(b=>b.textContent.trim()===label);
 await act(async()=>{rateButton('طبيعي').click();await waitReader()});
 assert.deepEqual(service.speechCalls.map(c=>c.text),['Full page 1 reading']);
 await act(async()=>{service.finishSpeech(0);await waitReader()});await act(async()=>{service.finishSpeech(1);await waitReader()});
 assert.deepEqual(service.speechCalls.map(c=>c.text),['Full page 1 reading','Full page 2 reading','Full page 3 reading']);
 await act(async()=>{rateButton('بطيء').click();await waitReader()});
 assert.equal(service.speechCalls.at(-1).text,'Full page 3 reading');assert.equal(service.speechCalls.at(-1).rate,.72);
 assert.match(document.querySelector('.sr-read-aloud [role=status]').textContent,/3 \/ 3/);
 // Late completion/boundary from cancelled speech must not advance the cursor.
 await act(async()=>{service.finishSpeech(2);service.boundarySpeech(2,12);await waitReader()});assert.equal(service.speechCalls.length,4);
 await act(async()=>{service.boundarySpeech(3,'Full page 3 '.length);document.querySelector('[aria-label="إيقاف القراءة مؤقتاً"]').click();await waitReader()});
 assert.match(document.querySelector('.sr-read-aloud [role=status]').textContent,/متوقف مؤقتاً/);
 // Changing speed while paused retains the cursor and stays silent.
 await act(async()=>{rateButton('طبيعي').click();await waitReader()});assert.equal(service.speechCalls.length,4);
 await act(async()=>{document.querySelector('[aria-label="استمرار القراءة"]').click();await waitReader()});
 assert.deepEqual(service.speechCalls.at(-1),{text:'reading',accent:'british',rate:1});
 await act(async()=>{rateButton('بطيء').click();await waitReader()});assert.deepEqual(service.speechCalls.at(-1),{text:'reading',accent:'british',rate:.72});
 await act(async()=>{service.finishSpeech(3);service.finishSpeech(4);await waitReader()});assert.equal(service.speechCalls.length,6);
 await act(async()=>{service.finishSpeech(5);await waitReader()});assert.equal(document.querySelector('[aria-label="إيقاف القراءة مؤقتاً"]'),null);
 assert.equal(service.speechCalls.filter(c=>c.text==='Full page 1 reading').length,1);
 assert.equal(service.speechCalls.filter(c=>c.text==='Full page 2 reading').length,1);
 service.setHoldSpeech(false);
 // Actual toolbar: search all pages and jump to the exact matching page, settings are live.
 const click=async selector=>{await act(async()=>{const b=document.querySelector(selector);assert.ok(b,selector);b.click();await new Promise(r=>setTimeout(r,10))})}
 await click('[aria-label="بحث داخل الملف"]');const searchInput=document.querySelector('[aria-label="البحث في النص"]');const setter=Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype,'value').set;await act(async()=>{setter.call(searchInput,'page 3');searchInput.dispatchEvent(new dom.window.Event('input',{bubbles:true}));await new Promise(r=>setTimeout(r,5))});await click('.sr-search-panel button[type=submit]');assert.equal(document.querySelectorAll('.sr-search-results button').length,1);assert.match(document.querySelector('.sr-search-results button').textContent,/Full page 3 reading/);await click('.sr-search-results button');assert.equal(document.querySelector('.sr-page-nav select').value,'3');await click('[aria-label="الصفحة السابقة"]');assert.equal(document.querySelector('.sr-page-nav select').value,'2');await click('[aria-label="أدوات القارئ"]');await act(async()=>{[...document.querySelectorAll('.sr-tool-options button')].find(b=>b.textContent.trim()==='ليلي').click()});assert.ok(document.querySelector('.sr-reader.sr-night'));await act(async()=>{[...document.querySelectorAll('.sr-tool-options button')].find(b=>b.textContent==='A+').click()});assert.equal(document.querySelector('.sr-reader').style.getPropertyValue('--reader-font'),'20px');await act(async()=>{[...document.querySelectorAll('.sr-tool-footer button')].find(b=>b.textContent.includes('وضع التركيز')).click()});assert.ok(document.querySelector('.sr-focus'));assert.equal(document.querySelector('.sr-page-nav'),null);
 const {readDocumentAloud}=await import(path('narration'));let seen=[],pages=[];const ctl=new AbortController();const result=await readDocumentAloud({count:3,load:async i=>{pages.push(i);return ['first page','second page','third page'][i]},speak:async t=>seen.push(t),signal:ctl.signal,onProgress(){},onUnreadable(){}});assert.deepEqual(pages,[0,1,2]);assert.deepEqual(seen,['first page','second page','third page']);assert.equal(result.spoken,3);
 const cancel=new AbortController();await assert.rejects(readDocumentAloud({count:3,load:async i=>'text '+i,speak:async()=>cancel.abort(),signal:cancel.signal,onProgress(){},onUnreadable(){}}),{name:'AbortError'});
 // Pause while extracting page two, keeping the completed first page.
 const {newNarrationCursor,narrationChunks}=await import(path('narration'));const cursor=newNarrationCursor(),extractAbort=new AbortController();
 let releaseExtract;const extractReady=new Promise(r=>releaseExtract=r),loaded=[],played=[];
 const extracting=readDocumentAloud({count:3,cursor,load:async i=>{loaded.push(i);if(i===1)await extractReady;return 'page '+(i+1)},speak:async t=>played.push(t),signal:extractAbort.signal,onProgress(){},onUnreadable(){}});
 await new Promise(r=>setTimeout(r,0));assert.deepEqual(played,['page 1']);extractAbort.abort();releaseExtract();await assert.rejects(extracting,{name:'AbortError'});
 await readDocumentAloud({count:3,cursor,load:async i=>{loaded.push(i);return 'page '+(i+1)},speak:async t=>played.push(t),signal:new AbortController().signal,onProgress(){},onUnreadable(){}});
 assert.deepEqual(loaded,[0,1,1,2]);assert.deepEqual(played,['page 1','page 2','page 3']);assert.equal(cursor.page,3);
 // Native no-boundary fallback is bounded and loses no words when phrases are joined.
 const sentence='one two three four five six seven eight nine ten eleven twelve thirteen';
 const phrases=narrationChunks(sentence);assert.equal(phrases.join(' '),sentence);assert.ok(phrases.every(t=>t.split(' ').length<=6&&t.length<=72));
 // Original mode should use the phone's actual high-density screen, still capped.
 const oldDpr=Object.getOwnPropertyDescriptor(window,'devicePixelRatio'),oldWidth=Object.getOwnPropertyDescriptor(HTMLElement.prototype,'clientWidth');
 Object.defineProperty(window,'devicePixelRatio',{configurable:true,value:3});Object.defineProperty(HTMLElement.prototype,'clientWidth',{configurable:true,get(){return 360}});
 await render({...props,url:'https://localhost/original-quality.pdf',name:'original-quality.pdf'});await act(async()=>await new Promise(r=>setTimeout(r,60)));
 await click('[aria-label="أدوات القارئ"]');await act(async()=>{[...document.querySelectorAll('.sr-tool-options button')].find(b=>b.textContent.trim()==='الأصل').click();await new Promise(r=>setTimeout(r,50))});const originalCanvas=document.querySelector('.sr-canvas-wrap canvas');assert.equal(originalCanvas.width,1080);assert.ok(Math.abs(originalCanvas.height-1440)<=1);
 if(oldDpr)Object.defineProperty(window,'devicePixelRatio',oldDpr);else delete window.devicePixelRatio;if(oldWidth)Object.defineProperty(HTMLElement.prototype,'clientWidth',oldWidth);else delete HTMLElement.prototype.clientWidth;
 // A local file is read directly, without a blob-URL network fetch after the Android picker returns.
 const previousFetch=globalThis.fetch;globalThis.fetch=async()=>{throw Error('local PDF must not require fetch')}
 const local=new File([new Uint8Array([37,80,68,70])],'local.pdf',{type:'application/pdf'});
 await render({...props,url:'blob:https://localhost/local-reader-test',name:'local.pdf',localFile:local});await act(async()=>await new Promise(r=>setTimeout(r,50)));assert.equal(service.pdfInputs.at(-1),4);assert.ok(document.querySelector('.sr-page'));assert.doesNotMatch(document.querySelector('.sr-scroll').textContent,/local PDF must not require fetch/)
 // Optionally verify the reader with an owner-supplied real PDF, never bundled into the release.
 if(process.env.STUDENT_READER_TEST_PDF){const lib=await import('pdfjs-dist/legacy/build/pdf.mjs');globalThis.testRealPdf=options=>lib.getDocument({...options,standardFontDataUrl:undefined,cMapUrl:undefined,wasmUrl:undefined});service.useRealPdf();const file=new File([readFileSync(process.env.STUDENT_READER_TEST_PDF)],'sample.pdf',{type:'application/pdf'});await render({...props,url:'blob:https://localhost/actual-test',localFile:file,name:'sample.pdf'});await act(async()=>await new Promise(r=>setTimeout(r,1500)));assert.ok(document.querySelectorAll('.sr-page').length>0);assert.ok(document.querySelectorAll('.sr-text button').length>0);assert.equal(document.querySelector('.sr-scroll [role=alert]'),null);console.log('PASS owner-supplied real PDF through local reader UI')}
 globalThis.fetch=previousFetch
 console.log('PASS actual reader + automatic dictionary sharing and translator: selected standalone word only, rejects identifier fragments, feature/opt-out entry wiring, no line or offline sharing, cache-first, word/line privacy, Arabic, explicit context, bounded selection, stale cancel, offline mode, provider flags, dictionary overrides, OCR words, full multipage narration, live speed changes, pause/resume cursor, stale callback cancellation')
} finally {if(root)await act(async()=>root.unmount());for(const f of files)unlinkSync(fileURLToPath(f));dom.window.close()}

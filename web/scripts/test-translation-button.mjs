// Test the real React translation view and stable input, with provider calls stubbed.
// STUDENT_JSDOM=/path/to/jsdom/lib/api.js node scripts/test-translation-button.mjs
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL,fileURLToPath} from 'node:url'
import ts from 'typescript'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','HTMLElement','HTMLInputElement','HTMLTextAreaElement','InputEvent','CompositionEvent','Event','MouseEvent'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const React=await import('react'),{createRoot}=await import('react-dom/client')
const {act,createElement:h}=React
const suffix=String(process.pid),name=x=>'.translation-test-'+suffix+'-'+x+'.mjs',files=[]
function save(name,code){const u=new URL(name,import.meta.url);writeFileSync(u,code);files.push(u);return u}
function compile(code){return ts.transpileModule(code,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText}
const stub=save(name('stub'),`
export const calls=[];let resolve;
export const captureSharedWord=async()=>false,SharedVocabularyConsent=()=>null;
export const isNative=false, personalAutoSave=()=>true,personalAccount=()=>true,setPersonalAutoSave=()=>{},capturePersonalWord=async()=>false,registerMobileBack=()=>()=>{},baselineVocabulary=async()=>[],suggestions=()=>[],acceptSuggestion=(a,b)=>a+b,dictionaryWord=()=>null,detectLanguage=t=>/[؀-ۿ]/.test(t)?'ar':'en',opposite=l=>l==='ar'?'en':'ar',prepareOfflineModels=async()=>false,offlineModelReady=()=>false,onModelState=()=>()=>{},translationMobileData=()=>true,setTranslationMobileData=()=>{},contextCard=async()=>({text:'',online:false}),playStudentSpeech=()=>{},stopStudentSpeech=()=>{},disposeStudentSpeech=()=>{};
let hold=false;export function setHold(v){hold=v}
export async function translateOriginal(o){calls.push(o);if(hold)return new Promise(r=>{resolve=r});return {answer:'translated '+o.text,engine:'Online',cached:false}}
export const release=answer=>resolve?.({answer,engine:'Online',cached:false})
`)
save(name('field'),compile(readFileSync(new URL('../src/StableField.tsx',import.meta.url),'utf8')))
let src=compile(readFileSync(new URL('../src/OriginalTranslationScreen.tsx',import.meta.url),'utf8')).replace(/import '\.\/original-translation\.css';?\n/g,'').replace(/from ['"]\.\/StableField['"]/g,"from './"+name('field')+"'").replace(/from ['"]\.\/(?:personalVocabulary|mobileRuntime|mobileBack|vocabularyCache|originalTranslation|studentSpeech|sharedVocabulary|SharedVocabularyScreen)['"]/g,"from './"+name('stub')+"'")
const component=save(name('component'),src)
let root
try{
 const Screen=(await import(component.href)).default,service=await import(stub.href)
 root=createRoot(document.getElementById('root'))
 const me='00000000-0000-0000-0000-000000000001',props={me,speechEnabled:false}
 await act(async()=>root.render(h(Screen,props)))
 const textarea=()=>document.querySelector('textarea'), btn=()=>document.querySelector('.tr-submit')
 function type(v,composing=false,sendEvent=true){const t=textarea();Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,v);if(sendEvent)t.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',isComposing:composing,data:v}))}
 async function click(){await act(async()=>btn().click())}
 // Android input with no compositionend, even while still focused.
 await act(async()=>{textarea().focus();textarea().dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));type('Despite the weather',true)})
 assert.equal(btn().disabled,false)
 await click();assert.equal(service.calls.at(-1).text,'Despite the weather');assert.match(document.body.textContent,/translated Despite the weather/);assert.equal(btn().getAttribute('aria-busy'),'false')
 // A pasted DOM buffer that did not dispatch a React event still translates.
 await act(async()=>type('Direct buffer text',false,false));await click();assert.equal(service.calls.at(-1).text,'Direct buffer text')
 // A late duplicate compositionend and feature flag refresh must not abort.
 await act(async()=>{type('Final candidate',true);service.setHold(true)})
 await click();const pending=service.calls.at(-1);assert.equal(btn().getAttribute('aria-busy'),'true')
 await act(async()=>{textarea().dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'Final candidate'}));root.render(h(Screen,{...props,geminiEnabled:true,personalVocabularyEnabled:true}))})
 assert.equal(pending.signal.aborted,false)
 await act(async()=>service.release('final answer'));assert.match(document.body.textContent,/final answer/);assert.equal(btn().getAttribute('aria-busy'),'false')
 // A running request can be cancelled and restarted on the same text.
 await act(async()=>type('Retry text'));await click();const retry=service.calls.at(-1);await click();assert.equal(retry.signal.aborted,true);assert.equal(btn().getAttribute('aria-busy'),'false')
 service.setHold(false);await click();assert.match(document.body.textContent,/translated Retry text/);assert.equal(btn().disabled,false)
 // Never lock the UI on a provider that does not return.
 const originalTimeout=window.setTimeout;window.setTimeout=(fn,delay,...args)=>originalTimeout(fn,delay>=14000?15:delay,...args)
 await act(async()=>{type('Slow request');service.setHold(true)});await click();await act(async()=>new Promise(r=>setTimeout(r,35)));assert.equal(btn().getAttribute('aria-busy'),'false');assert.match(document.body.textContent,/استغرقت الترجمة/)
 window.setTimeout=originalTimeout
 console.log('PASS: missing compositionend, live DOM paste, flags, cancellation/retry and watchdog; translation button stays responsive')
}finally{if(root)await act(async()=>root.unmount());for(const f of files)unlinkSync(fileURLToPath(f));dom.window.close()}

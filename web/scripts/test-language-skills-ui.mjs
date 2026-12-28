import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL,fileURLToPath} from 'node:url'
import ts from 'typescript'
import {readingForSequence,listeningForSequence} from '../src/languageSkillsContent.ts'
const {JSDOM}=await import(pathToFileURL(process.env.STUDENT_JSDOM).href)
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','localStorage','HTMLElement','HTMLInputElement','HTMLTextAreaElement','InputEvent','CompositionEvent','Event','MouseEvent'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const React=await import('react'),{createRoot}=await import('react-dom/client'),{act,createElement:h}=React
const files=[],name=x=>'.ls-test-'+process.pid+'-'+x+'.mjs'
function save(n,code){const u=new URL(n,import.meta.url);writeFileSync(u,code);files.push(u);return u}
function compile(f){return ts.transpileModule(readFileSync(new URL('../src/'+f,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText}
const stub=save(name('stub'),`
export let progress={reading:3,listening:5,writing:0,speaking:0}
export let requests=[],spoken=[],saved=[],back
const cache=new Map()
export const getStored=async k=>cache.get(k)
export const putStored=async(k,v)=>cache.set(k,v)
export const production={from:()=>({select(){return this},eq(){return this},order(){return this},limit(){return Promise.resolve({data:saved.map(r=>({content_id:r.p_content_id,title:r.p_title,subtitle:r.p_subtitle}))})}}),channel:()=>({on(){return this},subscribe(){return this}}),removeChannel:async()=>{}}
export async function rpc(name,args){requests.push({name,args});const section=args.p_section_key;if(name==='student_saved_upsert_v292'){saved.push(args);return null}
 if(name==='student_learning_progress_complete_v210'){if(args.p_expected_sequence!==progress[section])throw Error('stale');progress[section]++}
 const completed_units=progress[section];return {section_key:section,sequence_index:Math.min(completed_units,249),completed_units,total_units:250,progress_percent:completed_units/2.5}}
export const registerMobileBack=f=>{back=f;return()=>{back=null}}
export const playStudentSpeech=(text,accent)=>spoken.push({text,accent})
export const disposeStudentSpeech=()=>{}
export const canRecognize=async()=>true
export const recognizeSpokenEnglish=()=>({result:Promise.resolve('I practise English every day and speak with my friends.'),cancel(){}});
`)
save(name('field'),compile('StableField.tsx'))
save(name('progress'),compile('languageSkillsProgress.ts').replace(/from ['"]\.\/(?:productionClient|vocabularyCache)['"]/g,"from './"+name('stub')+"'"))
const file=save(name('component'),compile('LanguageSkillsScreen.tsx').replace(/import ['"]\.\/language-skills\.css['"];?\n/g,'').replace(/from ['"]\.\/(?:mobileBack|studentSpeech|placementSpeech)['"]/g,"from './"+name('stub')+"'").replace(/from ['"]\.\/StableField['"]/g,"from './"+name('field')+"'").replace(/from ['"]\.\/languageSkillsProgress['"]/g,"from './"+name('progress')+"'").replace(/from ['"]\.\/languageSkillsContent['"]/g,"from '../src/languageSkillsContent.ts'"))
let root
try{
 const m=await import(stub.href),Screen=(await import(file.href)).default
 const notice=[],props={uid:'user1',notice:t=>notice.push(t),speechEnabled:true}
 root=createRoot(document.getElementById('root'))
 await act(async()=>root.render(h(Screen,props)))
 const buttons=()=>[...document.querySelectorAll('button')]
 const click=async t=>{const b=buttons().find(b=>b.textContent.includes(t));assert(b,t);await act(async()=>b.click())}
 await click('Reading');assert.match(document.body.textContent,/3 \/ 250/);assert.match(document.body.textContent,/B2/)
 await click('إظهار الترجمة');assert(document.querySelector('.ls-translation'));await click('UK');assert.equal(m.spoken.at(-1).accent,'british')
 for(const q of readingForSequence(3).questions)await click(q.options[q.correctIndex])
 await click('إكمال الدرس');assert.equal(m.progress.reading,4);assert.match(document.body.textContent,/4 \/ 250/)
 await act(async()=>{assert(m.back())});await click('Listening');assert.match(document.body.textContent,/5 \/ 250/)
 await click('US طبيعي');assert.equal(m.spoken.at(-1).accent,'american')
 await click(listeningForSequence(5).question.options[listeningForSequence(5).question.correctIndex]);await click('ذكرني');assert.equal(m.saved[0].p_content_id,listeningForSequence(5).id)
 Object.defineProperty(navigator,'onLine',{value:false,configurable:true});await act(async()=>window.dispatchEvent(new Event('offline')))
 assert(buttons().find(x=>x.textContent.includes('إكمال الدرس')).disabled);assert.equal(m.progress.listening,5)
 Object.defineProperty(navigator,'onLine',{value:true,configurable:true});await act(async()=>window.dispatchEvent(new Event('online')))
 await act(async()=>m.back());await click('محفوظات الاستماع');await click(listeningForSequence(5).title);assert.match(document.body.textContent,new RegExp(listeningForSequence(5).title));assert(!buttons().some(b=>b.textContent.includes('إكمال الدرس')));await act(async()=>m.back());await act(async()=>m.back());await click('Writing')
 const input=document.querySelector('textarea'),text=Array(80).fill('English').join(' ')+'.'
 await act(async()=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,text);input.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:text}))})
 assert.equal(input.value,text);await click('فحص سريع');assert.match(document.body.textContent,/الطول مناسب/);await click('إكمال الدرس');assert.equal(m.progress.writing,1)
 await act(async()=>m.back());await click('Speaking');await click('تحدث الآن');assert.match(document.body.textContent,/I practise English/);await click('مراجعة المحاولة');assert.match(document.body.textContent,/ملاحظات محلية/);await click('إكمال الدرس');assert.equal(m.progress.speaking,1)
 await act(async()=>m.back());await act(async()=>root.render(h(Screen,{...props,speechEnabled:false})));assert(!buttons().some(x=>x.textContent.includes('Listening')||x.textContent.includes('Speaking')))
 console.log('PASS actual React screens and progress hook: old sequence, correct answers, both accents, reminder, offline protection, writing, speaking transcript, admin speech gate and back routing')
}finally{if(root)await act(async()=>root.unmount());for(const f of files)unlinkSync(fileURLToPath(f));dom.window.close()}

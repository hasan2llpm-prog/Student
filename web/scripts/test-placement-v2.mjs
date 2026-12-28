// Tests against actual question generator & scoring, and actual mounted React entry point.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL,fileURLToPath} from 'node:url'
import ts from 'typescript'
import {placementBank} from '../src/placementBank.v2.ts'
import {createDiagnostic,scoreDiagnostic,compareSpokenText,writingFeedback} from '../src/placementDiagnostic.ts'
const levels=['A1','A2','B1','B2','C1','C2']
let form=createDiagnostic()
for(let k=0;k<75;k++){
 assert.equal(form.length,32);assert.equal(new Set(form.map(q=>q.id)).size,32)
 for(const l of levels)for(const s of ['grammar','vocabulary','writing','reading','listening'])assert.equal(form.filter(q=>q.level===l&&q.skill===s).length,1)
 for(const q of form){assert(q.accepted.length>0);if(q.options)assert(q.options.includes(q.accepted[0]));if(q.skill==='image')assert(q.image);if(q.skill==='listening')assert(q.audio)}
 const correct=form.map(q=>({id:q.id,value:q.accepted[0]}));assert.equal(scoreDiagnostic(correct).overall_level,'C2');assert.equal(scoreDiagnostic(correct).placement_score,100)
 const incorrect=form.map(q=>({id:q.id,value:'nonsense'}));assert.equal(scoreDiagnostic(incorrect).overall_level,'A1');assert.equal(scoreDiagnostic(incorrect).placement_score,0)
 const partial=form.map(q=>({id:q.id,value:q.skill==='listening'?null:q.accepted[0]}));assert.equal(scoreDiagnostic(partial).skills.listening.attempted,0);assert.equal(scoreDiagnostic(partial).attempted,26)
 assert.throws(()=>scoreDiagnostic(correct.slice(1)));assert.throws(()=>scoreDiagnostic(correct.map((a,i)=>i===1?correct[0]:a)))
 for(let b=0;b<6;b++){const limited=form.map(q=>({id:q.id,value:levels.indexOf(q.level)<=b?q.accepted[0]:'nonsense'}));assert.equal(scoreDiagnostic(limited).overall_level,levels[b])}
 const next=createDiagnostic(form.map(q=>q.id));const used=new Set(form.map(q=>q.id));assert.equal(next.filter(q=>used.has(q.id)).length,0);form=next
}
assert.equal(placementBank.length,66)
assert.deepEqual(writingFeedback('i recieved a freind. hello hello').repeats,['hello']);assert(writingFeedback('i saw a freind').corrections.includes('freind → friend'));assert.equal(writingFeedback('i saw a freind').lowercaseStarts,1)
assert.equal(compareSpokenText('Hello world!','hello world'),100);assert.equal(compareSpokenText('My favourite subject is English.','my favorite subject is English'),100);assert.equal(compareSpokenText('I like English.','I like'),67);assert.equal(compareSpokenText('I like English.',''),0)
// Server key parity: generated SQL contains exactly the same accepted answers/identifiers.
const sql=readFileSync(new URL('../../production-migration/student-placement-diagnostic-v2.sql',import.meta.url),'utf8')
const bank=JSON.parse(sql.match(/bank constant jsonb:='(.*?)';/s)[1].replace(/''/g,"'"))
assert.deepEqual(bank,placementBank.map(({id,level,skill,accepted})=>({id,level,skill,accepted})))
const native=readFileSync(new URL('../android/app/src/main/java/com/studentiraq/app/capacitorpreview/StudentRecognitionPlugin.java',import.meta.url),'utf8');assert.match(native,/permissionCall==null\|\|call==null\|\|!permissionCall.getCallbackId/);assert.match(native,/permissionCancelled\|\|destroyed/);assert.match(native,/if\(cancelled\)\{call.reject\("cancelled"\);return/);assert.match(native,/handleOnPause\(\).*if\(current!=null\)/);assert.match(native,/cancelPendingPermission\(\);end\(/);assert.match(native,/if\(permissionCall!=null\)permissionCancelled=true/)
console.log('PASS: 75 randomized balanced diagnostic forms, scoring, retake variation, server key parity, speech transcript edit distance, native permission callback guards')
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','localStorage','HTMLElement','HTMLInputElement','HTMLTextAreaElement','InputEvent','CompositionEvent','Event','MouseEvent'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const React=await import('react'),{createRoot}=await import('react-dom/client')
const {act,createElement:h}=React
const suffix=String(process.pid),name=x=>'.placement-test-'+suffix+'-'+x+'.mjs',files=[]
function save(n,code){const u=new URL(n,import.meta.url);writeFileSync(u,code);files.push(u);return u}
function compile(code){return ts.transpileModule(code,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText}
const stub=save(name('stub'),`
export default ()=>null;
export const registerMobileBack=()=>()=>{},canRecognize=async()=>true,stopStudentSpeech=()=>{},playStudentSpeech=(t,a,r,done)=>done();
export const placementSpeechError=()=> 'اسمح باستخدام الميكروفون';
let count=0;export const recognizeSpokenEnglish=()=>{let resolve,reject;const result=new Promise((a,b)=>{resolve=a;reject=b});const attempt=++count;if(attempt===1)queueMicrotask(()=>reject(Error('permission_denied')));return {result,finish:async()=>resolve('I usually study English in the evening.'),cancel:()=>reject(Error('cancelled'))}}
`)
const variants=[['StableField.tsx','field'],['PlacementPicture.tsx','picture'],['PlacementSpeakingFeedback.tsx','speaking']]
for(const [file,alias] of variants)save(name(alias),compile(readFileSync(new URL('../src/'+file,import.meta.url),'utf8')).replace(/from ['"]\.\/placementPronunciation['"]/g,"from '../src/placementPronunciation.ts'"))
let source=compile(readFileSync(new URL('../src/PlacementScreen.tsx',import.meta.url),'utf8')).replace(/import '\.\/placement\.css';?\n/g,'').replace(/from ['"]\.\/(?:placementSpeech|studentSpeech|mobileBack)['"]/g,"from './"+name('stub')+"'").replace(/from ['"]\.\/StableField['"]/g,"from './"+name('field')+"'").replace(/from ['"]\.\/PlacementPicture['"]/g,"from './"+name('picture')+"'").replace(/from ['"]\.\/(placementDiagnostic|placementQuestions)['"]/g,"from '../src/$1.ts'")
source=source.replace(/from ['"]\.\/PlacementCertificatePanel['"]/g,"from './"+name('stub')+"'").replace(/from ['"]\.\/PlacementSpeakingFeedback['"]/g,"from './"+name('speaking')+"'")
const component=save(name('component'),source)
let root,submitted
try{
 const Screen=(await import(component.href)).default
 root=createRoot(document.getElementById('root'))
 const props={result:null,pending:false,loading:false,submit:async a=>{submitted=a;const score=scoreDiagnostic(a);return {...score,placement_completed_at:'2026-12-26T00:00:00Z'}},onWords:()=>{},onGames:()=>{}}
 await act(async()=>root.render(h(Screen,props)))
 const buttons=()=>[...document.querySelectorAll('button')]
 const click=async (text)=>{const b=buttons().find(b=>b.textContent.includes(text));assert(b,text);await act(async()=>b.click())}
 await click('ابدأ الاختبار')
 let observed=[]
 for(let i=0;i<32;i++){
  const prompt=document.querySelector('.pl-question h2')?.textContent,level=document.querySelector('.pl-skill small')?.textContent
  const qid=JSON.parse(localStorage.getItem('student-placement-last-form-v2'))[i],q=placementBank.find(q=>q.id===qid)
  assert.equal(prompt,q.prompt);assert.equal(level,q.level);observed.push(q.id)
  if(q.skill==='image')assert(document.querySelector('svg.pl-picture'))
  if(q.skill==='listening'){assert(buttons().find(b=>b.textContent===q.accepted[0]).disabled);await click('استمع للمقطع')}
  if(q.options){const option=buttons().find(b=>b.textContent===q.accepted[0]);assert(option,q.id);await act(async()=>option.click())}
  else{const input=document.querySelector('input');await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,q.accepted[0]);input.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',isComposing:true,data:q.accepted[0]}))});await click('التالي')}
 }
 assert.match(document.body.textContent,/الكتابة الحرة/);const textarea=document.querySelector('textarea');await act(async()=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(textarea,'I study English every day.');textarea.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:'I study English every day.'}))});await click('التالي')
 await click('استمع للنطق النموذجي');await click('ابدأ التحدث والتقييم');assert.match(document.body.textContent,/اسمح باستخدام الميكروفون/);assert.doesNotMatch(document.body.textContent,/تطابق الكلمات: /);
 await click('ابدأ التحدث والتقييم');assert.match(document.body.textContent,/اقرأ الجملة الآن بصوت واضح/);await click('إلغاء التسجيل');assert.doesNotMatch(document.body.textContent,/تطابق الكلمات: /);
 await click('ابدأ التحدث والتقييم');await click('إنهاء التسجيل والتقييم');assert.match(document.body.textContent,/تطابق الكلمات: /);assert.match(document.body.textContent,/تحليل التعرّف كلمة بكلمة/);await click('التالي');await click('ابدأ التحدث والتقييم');await click('إنهاء التسجيل والتقييم');await click('عرض النتيجة');assert.equal(scoreDiagnostic(submitted).placement_score,100);assert.match(document.body.textContent,/تفاصيل الاختبار/)
 await act(async()=>root.render(h(Screen,{...props,result:{...scoreDiagnostic(submitted),placement_completed_at:'2026-12-26T00:00:00Z'}})));await click('إعادة الاختبار');assert.equal(observed.filter(id=>JSON.parse(localStorage.getItem('student-placement-last-form-v2')).includes(id)).length,0)
 console.log('PASS: mounted PlacementScreen completed 35 activities, image and listening paths, writing through live IME buffer, real transcript path stubbed, repeat form and canonical submit')
}finally{if(root)await act(async()=>root.unmount());for(const f of files)unlinkSync(fileURLToPath(f));dom.window.close()}

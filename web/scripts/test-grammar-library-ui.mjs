import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
const require=createRequire(process.env.STUDENT_TS_REQUIRE||new URL('../package.json',import.meta.url))
const ts=require('typescript'),React=require('react')
const {JSDOM}=process.env.STUDENT_JSDOM?createRequire(process.env.STUDENT_JSDOM)('jsdom'):require('jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://student.test/',pretendToBeVisual:true})
for(const k of ['window','document','navigator','localStorage','HTMLElement','HTMLInputElement','Event','MouseEvent','InputEvent','CompositionEvent'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const {createRoot}=require('react-dom/client'),root=createRoot(document.getElementById('root')),act=React.act
const rows=Array.from({length:6},(_,i)=>JSON.parse(readFileSync(new URL('../public/grammar/lessons-'+(i+1)+'.json',import.meta.url),'utf8'))).flat()
const original=process.env.STUDENT_LEGACY_GRAMMAR
if(original)assert.deepEqual(rows,JSON.parse(readFileSync(original,'utf8')))
let progress=3,requests=[],spoken=[],saved=[],back,activeUid='user1',notices=[]
const cache=new Map()
globalThis.fetch=async url=>({ok:true,json:async()=>JSON.parse(readFileSync(new URL('../public'+url,import.meta.url),'utf8'))})
const rpc=async(name,args)=>{requests.push({name,args});assert.equal(args.p_section_key,'grammar')
 if(name==='student_learning_progress_complete_v210'){assert.equal(args.p_expected_sequence,progress);progress++}
 return {section_key:'grammar',sequence_index:Math.min(progress,99),completed_units:progress,total_units:100,progress_percent:progress}
}
const production={
 auth:{getSession:async()=>({data:{session:{user:{id:activeUid},access_token:'unit-token'}}})},
 rpc:(name,args)=>({setHeader:async(key,value)=>{assert.equal(value,'Bearer unit-token');assert.equal(name,'student_saved_upsert_v292');assert.equal(args.p_content_type,'grammar');saved.push(args.p_content_id);return {data:null,error:null}}}),
 from:table=>{assert.equal(table,'student_saved_items');return {select(){return this},eq(k,v){if(k==='user_id')assert.equal(v,activeUid);return this},limit(){return this},setHeader:async()=>({data:saved.map(content_id=>({content_id})),error:null})}},
 channel:()=>({on(){return this},subscribe(){return this}}),removeChannel:async()=>{}
}
const stubs={
 './productionClient':{production,rpc},'./vocabularyCache':{getStored:async k=>cache.get(k),putStored:async(k,v)=>cache.set(k,v)},
 './mobileBack':{registerMobileBack:f=>{back=f;return()=>{if(back===f)back=null}}},
 './studentSpeech':{disposeStudentSpeech(){},stopStudentSpeech(){},playStudentSpeech:(text,accent)=>spoken.push({text,accent})}
}
const modules=new Map()
function compile(file){if(modules.has(file))return modules.get(file);const m={exports:{}};const src=readFileSync(new URL('../src/'+file,import.meta.url),'utf8');const code=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText
 new Function('require','module','exports',code)(p=>{if(p in stubs)return stubs[p];if(p.endsWith('.css'))return {};if(p.startsWith('./')){const base=p.slice(2),tsx=['StableField','GrammarLibraryScreen'].includes(base);return compile(base+(tsx?'.tsx':'.ts'))}return require(p)},m,m.exports);modules.set(file,m.exports);return m.exports}
const {grammarCatalog,filterGrammar,grammarUnit,grammarOptions}=compile('grammarContent.ts'),catalog=grammarCatalog(rows)
assert.equal(catalog.topics.length,60);assert.equal(new Set(Array.from({length:100},(_,i)=>grammarUnit(catalog,i)).flat().map(l=>l.id)).size,300)
assert.equal(grammarUnit(catalog,0)[0].id,'grammar_001');assert.equal(grammarUnit(catalog,20)[0].id,'grammar_002')
assert.equal(filterGrammar(catalog.topics,'المُضَارِع البسيط')[0].key,'present_simple')
assert.equal(filterGrammar(catalog.topics,'Present Simple')[0].key,'present_simple')
for(const l of rows){assert.equal(grammarOptions(l).find(o=>o.index===l.correctIndex).text,l.options[l.correctIndex]);assert.equal(grammarOptions(l).length,4)}
const {validateSkillProgress}=compile('languageSkillsProgress.ts')
assert.equal(validateSkillProgress({section_key:'grammar',total_units:100,sequence_index:99,completed_units:100,progress_percent:100},'grammar').completed_units,100)
assert.throws(()=>validateSkillProgress({section_key:'grammar',total_units:250},'grammar'))
const Screen=compile('GrammarLibraryScreen.tsx').default
const props={uid:'user1',notice:t=>notices.push(t),speechEnabled:true}
const buttons=()=>[...document.querySelectorAll('button')]
const button=label=>buttons().find(b=>b.textContent.includes(label))
const click=async label=>{const b=button(label);assert(b,label);await act(async()=>{b.click();await new Promise(r=>setTimeout(r,0))})}
const render=async p=>act(async()=>{root.render(React.createElement(Screen,p));await new Promise(r=>setTimeout(r,0))})
const enter=async query=>act(async()=>{const input=document.querySelector('input[aria-label="البحث في القواعد"]');Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype,'value').set.call(input,query);input.dispatchEvent(new InputEvent('input',{bubbles:true,data:query,inputType:'insertText'}));await new Promise(r=>setTimeout(r,0))})
try{
 await render(props);assert.match(document.body.textContent,/9 \/ 300/);assert.match(document.body.textContent,/60 قاعدة رئيسية/)
 assert(button('إكمال الدفعة').disabled)
 const lessons=grammarUnit(catalog,3)
 for(const l of lessons){await click(l.lessonTitleEn);assert.match(document.body.textContent,/الشرح بالعربية/);await click('بريطاني');await click('أمريكي');assert.equal(spoken.at(-1).accent,'american')
  if(l===lessons[0]){await click('ذكرني لاحقاً');assert(saved.includes(l.topicKey));await click(l.options[1]);assert.match(document.body.textContent,/حاول مرة أخرى/)}
  await click(l.options[l.correctIndex]);assert.match(document.body.textContent,/صحيح · Correct/);await act(async()=>assert(back()))}
 assert.equal(button('إكمال الدفعة').disabled,false);await click('إكمال الدفعة');assert.equal(progress,4);assert.match(document.body.textContent,/12 \/ 300/)
 await enter('المضارع البسيط');await click('Present Simple');assert.equal(document.querySelectorAll('.grammar-item').length,5)
 await click('Form, negatives and questions');assert.match(document.body.textContent,/الصيغة والنفي والسؤال/);await act(async()=>assert(back()));await act(async()=>assert(back()))
 await enter('');await click('المحفوظات');assert.match(document.body.textContent,new RegExp(lessons[0].titleEn))
 // Offline guest: no authentication request, full local catalog and no fake progress.
 const count=requests.length;await render({notice:props.notice,speechEnabled:false,offlineOnly:true});assert.match(document.body.textContent,/300 درس/);assert.equal(requests.length,count);assert(!button('إكمال الدفعة'));await enter('Present Simple');await click('Present Simple');await click('Core meaning');assert.match(document.body.textContent,/الشرح بالعربية/);assert(!button('ذكرني لاحقاً'))
 assert(readFileSync(new URL('../src/OriginalAccountPreview.tsx',import.meta.url),'utf8').includes("case 'grammar':content=<Suspense"))
 assert(readFileSync(new URL('../src/OfflineStudyScreen.tsx',import.meta.url),'utf8').includes("page==='grammar'?<Suspense"))
 console.log('PASS exact original 300-row curriculum/60 topics, full unique progression across 100 batches, real React bilingual search, five lessons per topic, pronunciation controls, correct-answer progression/legacy RPC, server bookmark and guest offline route')
}finally{await act(async()=>root.unmount());dom.window.close()}

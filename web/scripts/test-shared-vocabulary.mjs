import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL,fileURLToPath} from 'node:url'
import ts from 'typescript'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','localStorage','HTMLElement','HTMLInputElement','InputEvent','CompositionEvent','Event','MouseEvent','CustomEvent'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const lexicon=readFileSync(new URL('../public/shared-dictionary-v1.txt',import.meta.url),'utf8');globalThis.fetch=async url=>{assert.equal(url,'/shared-dictionary-v1.txt');return {ok:true,text:async()=>lexicon}}
const React=await import('react'),{createRoot}=await import('react-dom/client'),{act,createElement:h}=React
const files=[],name=x=>'.sv-test-'+process.pid+'-'+x+'.mjs'
function save(n,code){const u=new URL(n,import.meta.url);writeFileSync(u,code);files.push(u);return u}
function compile(f){return ts.transpileModule(readFileSync(new URL('../src/'+f,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText}
const stub=save(name('stub'),`
export const uid='00000000-0000-0000-0000-000000000001'
export let preference=null;export const submitted=[],calls=[],spoken=[],remembered=[]
export const personalAccount=id=>id===uid
export const baselineVocabulary=async()=>Array.from({length:5000},(_,i)=>({word:i===0?'hello':'oxford'+i}))
const rows=[{word:'anagram',meaning_ar:'جناس',created_at:'2027-01-01T00:00:00Z'},{word:'anaesthetic',meaning_ar:'مخدر',created_at:'2027-01-01T00:00:00Z'}]
export const production={
 auth:{getSession:async()=>({data:{session:{user:{id:uid},access_token:'mock'}}})},
 functions:{invoke:async(name,opts)=>{submitted.push({name,body:opts.body});return {data:{status:'added'}}}},
 from:(table)=>({select(){return this},eq(){return this},order(){return this},ilike(c,q){this.query=q;return this},range(a,b){calls.push({table,a,b});return Promise.resolve({data:rows.filter(x=>!this.query||x.word.startsWith(this.query.replace('%','')))})},maybeSingle:async()=>({data:preference===null?null:{enabled:preference}}),upsert:async row=>{preference=row.enabled;return {data:null}}})
}
`)
save(name('field'),compile('StableField.tsx'))
save(name('words'),compile('personalVocabularyWords.ts'))
const api=save(name('api'),compile('sharedVocabulary.ts').replace(/from ['"]\.\/(?:productionClient|vocabularyCache|personalVocabulary)['"]/g,"from './"+name('stub')+"'").replace(/from ['"]\.\/personalVocabularyWords['"]/g,"from './"+name('words')+"'"))
const component=save(name('component'),compile('SharedVocabularyScreen.tsx').replace(/import ['"]\.\/shared-vocabulary\.css['"];?\n/g,'').replace(/from ['"]\.\/StableField['"]/g,"from './"+name('field')+"'").replace(/from ['"]\.\/sharedVocabulary['"]/g,"from './"+name('api')+"'"))
let root
try{
 const m=await import(stub.href),a=await import(api.href),Screen=(await import(component.href)).default
 const props={uid:m.uid,speech:true,notice:()=>{},say:(word,accent)=>m.spoken.push({word,accent}),saved:{loading:false,has:w=>m.remembered.includes(w),hasPersonal:w=>w==='anaesthetic',save:async w=>m.remembered.push(w)}}
 assert.equal(await a.captureSharedWord(m.uid,'inventedsecretwordxyz'),false);assert.equal(m.submitted.length,0)
 root=createRoot(document.getElementById('root'))
 await act(async()=>{root.render(h(Screen,props));await new Promise(r=>setTimeout(r,10))});await act(async()=>new Promise(r=>setTimeout(r,10)))
 assert.match(document.body.textContent,/مفردات الطلاب/);assert.match(document.body.textContent,/anagram/);assert.match(document.body.textContent,/جناس/)
 const checkbox=()=>document.querySelector('input[type=checkbox]')
 assert.equal(checkbox().checked,true);assert.equal(m.preference,null);assert.match(document.body.textContent,/تُضاف تلقائياً/)
 assert.equal(await a.captureSharedWord(m.uid,' Anagram '),true);assert.deepEqual(m.submitted[0],{name:'student-shared-vocabulary',body:{word:'anagram'}})
 for(const reject of ['a sentence','hello','mail@example.com','123','https://a.com','inventedsecretwordxyz'])assert.equal(await a.captureSharedWord(m.uid,reject),false)
 assert.equal(m.submitted.length,1)
 const american=[...document.querySelectorAll('button')].find(x=>x.textContent.includes('American'));await act(async()=>american.click());assert.deepEqual(m.spoken[0],{word:'anagram',accent:'american'})
 const remind=[...document.querySelectorAll('button[aria-label="ذكرني لاحقاً"]')];assert.equal(remind.length,2);assert.equal(remind[1].disabled,true);await act(async()=>remind[0].click());assert.deepEqual(m.remembered,['anagram']);assert.equal(remind[0].disabled,true)
 await act(async()=>checkbox().click());assert.equal(m.preference,false);assert.equal(await a.captureSharedWord(m.uid,'anagram'),false);assert.equal(m.submitted.length,1)
 assert(m.calls.every(x=>x.table==='student_shared_vocab_words_v1'&&x.b-x.a===29))
 console.log('PASS shared vocabulary real UI/API: everyone can read, default on for verified public dictionary only, optional stop, normalized fresh word only, no private source text, Oxford exclusion, pronunciation and saved/reminder states, bounded pagination')
}finally{if(root)await act(async()=>root.unmount());for(const f of files)unlinkSync(fileURLToPath(f));dom.window.close()}

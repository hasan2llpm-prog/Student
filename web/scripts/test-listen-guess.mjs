// Test real Oxford bank, engine callback safety, and actual entertainment entry.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,rmSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {randomUUID} from 'node:crypto'
import ts from 'typescript'
import {createListenGuessDeck,playFivePronunciations} from '../src/listenGuess.ts'
const bank=JSON.parse(readFileSync(new URL('../public/chat-dictionary.json',import.meta.url),'utf8'))
for(const level of ['A1','A2','B1','B2','C1','C2']){
 const deck=createListenGuessDeck(bank,level),seen=new Set()
 for(let i=0;i<deck.size;i++){const q=deck.next();assert.equal(q.options.length,3);assert.equal(new Set(q.options).size,3);assert.equal(q.options[q.correct],q.meaning);assert(!seen.has(q.word));seen.add(q.word)}
 assert.equal(seen.size,deck.size)
}
let concurrent=0,calls=[],count=[],stopCount=0
const ok=(word,accent,rate,end)=>{assert.equal(concurrent++,0);calls.push(word);setTimeout(()=>{concurrent--;end()},1)}
await playFivePronunciations('student','american',new AbortController().signal,ok,()=>stopCount++,n=>count.push(n),0,100)
assert.deepEqual(calls,Array(5).fill('student'));assert.deepEqual(count,[1,2,3,4,5]);assert.equal(stopCount,0)
calls=[];count=[];await assert.rejects(playFivePronunciations('student','american',new AbortController().signal,(w,a,r,end,error)=>{calls.push(w);error('failed');end()},()=>stopCount++,n=>count.push(n),0,100),/speech_failed/)
assert.equal(calls.length,1);assert.equal(count.length,0)
calls=[];const abort=new AbortController();const cancelled=playFivePronunciations('student','american',abort.signal,(w,a,r,end)=>{calls.push(w);setTimeout(end,20)},()=>stopCount++,n=>count.push(n),0,100)
abort.abort();await assert.rejects(cancelled,/cancelled/);await new Promise(r=>setTimeout(r,25));assert.equal(calls.length,1);assert.equal(count.length,0)
await assert.rejects(playFivePronunciations('student','american',new AbortController().signal,()=>{},()=>stopCount++,()=>{},0,5),/speech_timeout/)
console.log('PASS: all six level pools cycle without repeated words, three unique meaning alternatives, exactly five sequential successful completions, error/end race, cancellation and watchdog')
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','HTMLElement','Event','MouseEvent'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const React=await import('react'),{createRoot}=await import('react-dom/client');const {act,createElement:h,StrictMode}=React
const prefix='.listen-guess-'+randomUUID()+'-',name=x=>prefix+x+'.mjs',files=[]
function save(n,code){const u=new URL(n,import.meta.url);writeFileSync(u,code);files.push(u);return u}
function compile(file){return ts.transpileModule(readFileSync(new URL('../src/'+file,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText.replace(/import ['"]\.\/[^'"]+\.css['"];?\n/g,'')}
const fakeBank=[{rank:1,word:'apple',meaning_ar:'تفاحة',level:'A1'},{rank:2,word:'chair',meaning_ar:'كرسي',level:'A1'},{rank:3,word:'school',meaning_ar:'مدرسة',level:'A1'},{rank:4,word:'bird',meaning_ar:'طائر',level:'A1'}]
const stub=save(name('stub'),`
export default ()=>null;
export const groupLobby=async()=>[],subscribeGroupGames=()=>()=>{};
export {readGameHistory,rememberGameWords,spacedGameHistory} from "../src/gameHistory.ts";
const words=${JSON.stringify(fakeBank)};export const AccountName=()=>null,useCosmeticNames=()=>({}),StableInput=()=>null,baselineVocabulary=async()=>words,getStored=async()=>[],previewVocabulary=async()=>words,actualState=f=>f?.state||'active',countdown=()=>'',visualImages={},lookupGameImage=async()=>null,
matchLobby=async()=>[],inviteMatch=async()=>{},respondMatch=async()=>{},getMatch=async()=>{},answerMatch=async()=>{},subscribeGames=()=>()=>{},gameError=()=>'',searchGamePeers=async()=>[],registerMobileBack=()=>()=>{},imageUrl=()=>null,
startVerifiedBot=async()=>{throw Error('must not call server for practice')},getVerifiedBot=async()=>{},answerVerifiedBot=async()=>{},cancelVerifiedBot=async()=>{},generateLevelQuestions=()=>[],generateQuestions=()=>[];
export const speechCalls=[];export let fail=false;export const failSpeech=x=>{fail=x};
export function playStudentSpeech(w,a,r,done,error){speechCalls.push(w);if(fail){error('failed');done();return}setTimeout(done,2)}
export const disposeStudentSpeech=()=>{},stopStudentSpeech=()=>{};
`)
const feedback=save(name('feedback'),compile('AnswerPronunciation.tsx').replace(/from ['"]\.\/studentSpeech['"]/g,"from './"+name('stub')+"'"))
const practice=save(name('practice'),compile('ListenGuessGame.tsx').replace(/from ['"]\.\/AnswerPronunciation['"]/g,"from './"+name('feedback')+"'").replace(/from ['"]\.\/gameHistory['"]/g,"from '../src/gameHistory.ts'").replace(/from ['"]\.\/listenGuess['"]/g,"from '../src/listenGuess.ts'").replace(/from ['"]\.\/(studentSpeech|vocabularyCache)['"]/g,"from './"+name('stub')+"'"))
const hub=save(name('hub'),compile('StageGameHubs.tsx').replace(/from ['"]\.\/AnswerPronunciation['"]/g,"from './"+name('feedback')+"'").replace(/from ['"]\.\/ListenGuessGame['"]/g,"from './"+name('practice')+"'").replace(/from ['"]\.\/(?!\.listen-guess-)[^'"]+['"]/g,"from './"+name('stub')+"'"))
let root
try{
 const Game=(await import(hub.href)).default,svc=await import(stub.href)
 root=createRoot(document.getElementById('root'));const base={kind:'entertainment',productionMode:true,me:'id',offlineOnly:true,levelPreference:'A1',speechEnabled:true,flags:[{feature_key:'game_listen_guess',state:'active'}]}
 await act(async()=>root.render(h(StrictMode,null,h(Game,base))))
 const byText=t=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===t)
 assert.match(document.body.textContent,/اسمع وخمّن المعنى/)
 await act(async()=>byText('ابدأ اللعب').click());assert(!fakeBank.some(w=>document.querySelector('.lg-word')?.textContent.includes(w.word)))
 svc.failSpeech(true)
 await act(async()=>byText('ابدأ').click());assert.match(document.body.textContent,/تعذر إكمال النطق/);assert.equal(svc.speechCalls.length,1);assert.equal(document.querySelectorAll('.lg-practice .gh-options button').length,0)
 svc.failSpeech(false)
 await act(async()=>byText('أعد الاستماع').click())
 await act(async()=>new Promise(r=>setTimeout(r,1800)))
 const target=svc.speechCalls.at(-1);assert.deepEqual(svc.speechCalls.slice(1),Array(5).fill(target))
 const options=[...document.querySelectorAll('.lg-practice .gh-options button')];assert.equal(options.length,3)
 const correct=fakeBank.find(w=>w.word===target).meaning_ar
 await act(async()=>options.find(b=>b.textContent===correct).click())
 assert.match(document.querySelector('.lg-word').textContent,new RegExp(target));assert.match(document.body.textContent,/إجابة صحيحة/);assert.match(document.querySelector('.lg-word').textContent,new RegExp(correct))
 await act(async()=>new Promise(r=>setTimeout(r,5350)))
 const target2=svc.speechCalls.at(-1);assert.notEqual(target2,target);assert.deepEqual(svc.speechCalls.slice(-5),Array(5).fill(target2));assert(svc.speechCalls.slice(6,-5).every(word=>word===target))
 const wrong=[...document.querySelectorAll('.lg-practice .gh-options button')].find(b=>b.textContent!==fakeBank.find(w=>w.word===target2).meaning_ar)
 await act(async()=>wrong.click());assert.match(document.body.textContent,/إجابة غير صحيحة/);assert.match(document.querySelector('.lg-word').textContent,new RegExp(target2))
 const n=svc.speechCalls.length;await act(async()=>byText('إيقاف').click());await act(async()=>new Promise(r=>setTimeout(r,3600)));assert.equal(svc.speechCalls.length,n);assert(!document.querySelector('.lg-practice'))
 await act(async()=>root.render(h(StrictMode,null,h(Game,{...base,flags:[{feature_key:'game_listen_guess',state:'hidden'}]}))));assert.equal(byText('ابدأ اللعب'),undefined)
 console.log('PASS: actual entertainment card, hidden English word, retry, five repetitions, exactly three options, correct & incorrect reveal, automatic next distinct word, exit clears timer, flag hidden')
}finally{if(root)await act(async()=>root.unmount());for(const f of files)rmSync(f,{force:true});dom.window.close()}

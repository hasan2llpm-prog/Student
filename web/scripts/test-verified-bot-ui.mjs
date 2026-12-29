// Actual StageGameHubs entry point; transport and existing unrelated UI stubbed.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import ts from 'typescript'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','HTMLElement','Event','MouseEvent'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const React=await import('react'),{createRoot}=await import('react-dom/client');const {act,createElement:h,StrictMode}=React
const prefix='.verified-bot-'+process.pid+'-',name=x=>prefix+x+'.mjs',files=[]
function save(n,code){const u=new URL(n,import.meta.url);writeFileSync(u,code);files.push(u);return u}
const stub=save(name('stub'),`
export default ()=>null;
export {readGameHistory,rememberGameWords,spacedGameHistory} from "../src/gameHistory.ts";
export const groupLobby=async()=>[],subscribeGroupGames=()=>()=>{};
export const AccountName=()=>null,useCosmeticNames=()=>({}),StableInput=()=>null,baselineVocabulary=async()=>[],getStored=async()=>[],previewVocabulary=async()=>[],actualState=f=>f?.state||'active',countdown=()=>'',visualImages={},lookupGameImage=async()=>null,
matchLobby=async()=>[],inviteMatch=async()=>{},respondMatch=async()=>{},getMatch=async()=>{},answerMatch=async()=>{},subscribeGames=()=>()=>{},gameError=()=>'',searchGamePeers=async()=>[],playStudentSpeech=()=>{},disposeStudentSpeech=()=>{},stopStudentSpeech=()=>{},registerMobileBack=()=>()=>{},imageUrl=()=>null;
export const logs=[];let failStart=false;
export const fail=v=>{failStart=v};
const question=position=>({prompt:'Question '+position,options:['Wrong','Right'],kind:'choice',seconds:20,position});
export const generateLevelQuestions=()=>[{...question(0),word:'local',meaning:'local',correct:0}];export const generateQuestions=generateLevelQuestions;
let round;
export async function startVerifiedBot(mode){logs.push('start');if(failStart)throw Error();round={id:'verified',status:'active',mode,position:0,score:0,bot_score:0,question:question(0),answers:[],server_now:new Date().toISOString(),ends_at:new Date(Date.now()+60000).toISOString(),question_ends_at:new Date(Date.now()+20000).toISOString()};return round}
export async function answerVerifiedBot(id,p,a){logs.push({id,p,a});const correct=false; // server intentionally disagrees with selected answer
 const answer={position:p,correct,word:'server-key',meaning:'answer',correct_index:0,answer:a};
 round={...round,status:'finished',position:10,score:0,bot_score:1,question:null,answers:[answer],server_now:new Date().toISOString()};return round}
export const getVerifiedBot=async()=>round,cancelVerifiedBot=async id=>{logs.push({cancel:id})};
`)
const feedback=save(name('feedback'),ts.transpileModule(readFileSync(new URL('../src/AnswerPronunciation.tsx',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText.replace(/from ['"]\.\/studentSpeech['"]/g,"from './"+name('stub')+"'"))
let code=ts.transpileModule(readFileSync(new URL('../src/StageGameHubs.tsx',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText
code=code.replace(/import ['"]\.\/[^'"]+\.css['"];?\n/g,'').replace(/from ['"]\.\/AnswerPronunciation['"]/g,"from './"+name('feedback')+"'").replace(/from ['"]\.\/(?!\.verified-bot-)[^'"]+['"]/g,"from './"+name('stub')+"'")
const component=save(name('component'),code)
let root
try{
 const Game=(await import(component.href)).default,svc=await import(stub.href)
 root=createRoot(document.getElementById('root'));const notices=[],base={kind:'challenges',productionMode:true,me:'id',notice:v=>notices.push(v),speechEnabled:false}
 await act(async()=>root.render(h(StrictMode,null,h(Game,{...base,flags:[{feature_key:'game_verified_bot',state:'active'}]}))))
 assert.equal(svc.logs.some(x=>x?.cancel==='verified'),false);const buttons=()=>[...document.querySelectorAll('button')]
 const byText=t=>buttons().find(b=>b.textContent.includes(t))
 await act(async()=>byText('ضد بوت').click())
 assert.equal(svc.logs[0],'start');assert.equal(svc.logs.some(x=>x?.cancel==='verified'),false);assert.match(document.body.textContent,/Question 0/)
 await act(async()=>byText('Right').click())
 assert.deepEqual(svc.logs[1],{id:'verified',p:0,a:'1'})
 await act(async()=>new Promise(r=>setTimeout(r,1300)))
 assert.match(document.body.textContent,/حظاً أوفر/);assert.match(document.body.textContent,/server-key/)
 await act(async()=>byText('العودة للألعاب').click())
 await act(async()=>root.render(h(StrictMode,null,h(Game,{...base,flags:[]}))))
 await act(async()=>byText('ضد بوت').click())
 assert.equal(svc.logs.filter(x=>x==='start').length,1);assert.match(document.body.textContent,/Question 0/)
 await act(async()=>buttons().find(b=>b.getAttribute('aria-label')==='رجوع').click())
 svc.fail(true)
 await act(async()=>root.render(h(StrictMode,null,h(Game,{...base,flags:[{feature_key:'game_verified_bot',state:'active'}]}))))
 await act(async()=>byText('ضد بوت').click())
 assert.equal(svc.logs.filter(x=>x==='start').length,2);assert.match(notices.at(-1),/الجولة المحلية/);assert.match(document.body.textContent,/Question 0/)
 console.log('PASS: mounted game hub selects verified round only with flag, sends raw answer to server, honors server result, supports missing-RPC local fallback')
}finally{if(root)await act(async()=>root.unmount());for(const f of files)unlinkSync(f);dom.window.close()}

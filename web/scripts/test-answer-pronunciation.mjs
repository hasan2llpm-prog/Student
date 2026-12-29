// Mount the actual game hub for local bot, server bot, and friend matches.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import ts from 'typescript'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','HTMLElement','Event','MouseEvent'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const {act,createElement:h,StrictMode}=await import('react'),{createRoot}=await import('react-dom/client')
const prefix='.answer-test-'+process.pid+'-',name=x=>prefix+x+'.mjs',files=[]
function save(n,code){const u=new URL(n,import.meta.url);writeFileSync(u,code);files.push(u);return u}
function compile(filename){return ts.transpileModule(readFileSync(new URL('../src/'+filename,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText.replace(/import ['"]\.\/[^'"]+\.css['"];?\n/g,'')}
const stub=save(name('stub'),`
export default ()=>null;
export {readGameHistory,rememberGameWords,spacedGameHistory} from "../src/gameHistory.ts";
export const groupLobby=async()=>[],subscribeGroupGames=()=>()=>{};
export const AccountName=()=>null,useCosmeticNames=()=>({}),StableInput=()=>null,baselineVocabulary=async()=>[],getStored=async()=>[],previewVocabulary=async()=>[],actualState=f=>f?.state||'active',countdown=()=>'',visualImages={},lookupGameImage=async()=>null,
matchLobby=async()=>[],inviteMatch=async()=>{},respondMatch=async()=>{},subscribeGames=()=>()=>{},gameError=()=>'',searchGamePeers=async()=>[],registerMobileBack=()=>()=>{},imageUrl=()=>null;
export const speechCalls=[];export function playStudentSpeech(word,accent,rate,end,error){speechCalls.push({word,end,error})}export const stopStudentSpeech=()=>{},disposeStudentSpeech=()=>{};
const q=(position)=>({prompt:'Question '+position,options:['Right','Wrong'],kind:'choice',seconds:20,position});
const local=position=>({...q(position),word:'local-'+position,meaning:'meaning',correct:0});
export const generateQuestions=()=>[local(0),local(1)],generateLevelQuestions=generateQuestions;
let round;
const deadlines=()=>({server_now:new Date().toISOString(),ends_at:new Date(Date.now()+60000).toISOString(),question_ends_at:new Date(Date.now()+20000).toISOString()});
export async function startVerifiedBot(mode){round={id:'verified',status:'active',mode,position:0,score:0,bot_score:0,question:q(0),answers:[],...deadlines()};return round}
export async function answerVerifiedBot(id,p,a){const answer={position:p,correct:a==='0',word:'server-'+p,meaning:'meaning',correct_index:0,answer:a};round={...round,status:p===0?'active':'finished',position:p+1,question:p===0?q(1):null,answers:[...round.answers,answer],...deadlines()};return round}
export const getVerifiedBot=async()=>round,cancelVerifiedBot=async()=>{};
let match={id:'friend',inviter_id:'me',invitee_id:'peer',inviter_name:'Me',invitee_name:'Peer',mode:'duel',status:'active',inviter_score:0,invitee_score:0,questions:[q(0),q(1)],my_answers:[],...deadlines()};
export const matchInitial=match,getMatch=async()=>match;
export async function answerMatch(id,p,a){match={...match,status:p===0?'active':'finished',questions:p===0?[q(0),q(1)]:[],my_answers:[...match.my_answers,{position:p,correct:a==='0',word:'friend-'+p,meaning:'meaning',correct_index:0,answer:a}]};return match}
`)
const feedback=save(name('feedback'),compile('AnswerPronunciation.tsx').replace(/from ['"]\.\/studentSpeech['"]/g,"from './"+name('stub')+"'"))
const hub=save(name('hub'),compile('StageGameHubs.tsx').replace(/from ['"]\.\/AnswerPronunciation['"]/g,"from './"+name('feedback')+"'").replace(/from ['"]\.\/(?!\.answer-test-)[^'"]+['"]/g,"from './"+name('stub')+"'"))
let root
const delay=ms=>act(async()=>new Promise(r=>setTimeout(r,ms)))
const body=()=>document.body.textContent
const button=t=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim().includes(t))
const click=async t=>act(async()=>button(t).click())
try{
 const Game=(await import(hub.href)).default,svc=await import(stub.href)
 root=createRoot(document.getElementById('root'))
 async function mount(props,key){await act(async()=>root.render(h(StrictMode,null,h(Game,{key,kind:'challenges',me:'me',speechEnabled:true,...props}))))}
 const finish=async()=>{await act(async()=>svc.speechCalls.at(-1).end());await delay(1350)}
 // Every mode shares QuestionView; wrong and correct both pronounce, no 650ms cut-off.
 await mount({productionMode:false},'local')
 await click('ضد بوت');await click('Wrong')
 assert.match(body(),/local-0/);assert.equal(svc.speechCalls.at(-1).word,'local-0');assert.equal(document.querySelector('.gh-options .correct').textContent,'Right')
 await delay(2400);assert.match(body(),/Question 0/);assert(!body().includes('Question 1'))
 await finish();assert.match(body(),/Question 1/)
 await click('Right');assert.equal(svc.speechCalls.at(-1).word,'local-1');await delay(2400);assert.match(body(),/Question 1/)
 await finish();assert.match(body(),/جولة جديدة/)
 await mount({productionMode:true,flags:[{feature_key:'game_verified_bot',state:'active'}]},'verified')
 await click('ضد بوت');await click('Wrong');assert.equal(svc.speechCalls.at(-1).word,'server-0')
 await delay(1400);assert.match(body(),/Question 0/)
 const first=svc.speechCalls.at(-1);await act(async()=>{first.error('failed');first.end()});await delay(1400);assert.match(body(),/تعذر تشغيل النطق/);assert.match(body(),/Question 0/);
 await click('إعادة النطق');assert.equal(svc.speechCalls.at(-1).word,'server-0');await finish();assert.match(body(),/Question 1/)
 await click('Right');await delay(1400);assert.match(body(),/Question 1/);await finish();assert.match(body(),/جولة جديدة/)
 await mount({productionMode:true,initialMatch:svc.matchInitial},'friend');assert.match(body(),/Question 0/)
 await click('Right');await delay(1400);assert.equal(svc.speechCalls.at(-1).word,'friend-0');assert.match(body(),/Question 0/);await finish();assert.match(body(),/Question 1/)
 await click('Wrong');await delay(1400);assert.match(body(),/friend-1/);assert.match(body(),/Question 1/);await finish();assert.match(body(),/العودة للألعاب/)
 console.log('PASS: local bot, verified bot and friend; correct/wrong reveal, slow completion, error+end race, retry and final answer holding across server completion')
}finally{if(root)await act(async()=>root.unmount());for(const f of files)unlinkSync(f);dom.window.close()}

import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import ts from 'typescript'
import {JSDOM} from 'jsdom'
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','HTMLElement','Event','MouseEvent','InputEvent','CustomEvent'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const {act,createElement:h}=await import('react'),{createRoot}=await import('react-dom/client')
const prefix='.group-ui-'+process.pid+'-',name=x=>prefix+x+'.mjs',files=[]
function save(n,code){const u=new URL(n,import.meta.url);writeFileSync(u,code);files.push(u);return u}
function compile(filename){return ts.transpileModule(readFileSync(new URL('../src/'+filename,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText}
const rewrite=(code,links={})=>code.replace(/import ['"][^'"]+\.css['"];?/g,'').replace(/from ['"]\.\/([^'"]+)['"]/g,(_m,path)=>"from './"+name(links[path]||'stub')+"'")
const stub=save(name('stub'),`
import React from 'react'
export const calls=[],callbacks=new Set()
export let me='a'
export const current={id:'group',mode:'guess',host_id:'a',status:'waiting',my_state:'joined',players:[{id:'a',name:'مضيف',avatar_url:'https://example.test/a.png',seat:1,state:'joined',ready:false,answered:0,score:0}],questions:[],my_answers:[],server_now:new Date().toISOString(),expires_at:new Date(Date.now()+300000).toISOString(),starts_at:null,ends_at:null}
const people=['b','c','d'].map((id,i)=>({id,username:id,full_name:'صديق '+id,avatar_url:'https://example.test/'+id+'.png',online:true,seat:i+2,state:'invited',ready:false,answered:0,score:0,name:'صديق '+id}))
const clone=()=>structuredClone({...current,server_now:new Date().toISOString()})
export function update(f){f(current);for(const cb of callbacks)cb()}
export const groupLobby=async()=>[],subscribeGroupGames=(id,fn)=>{callbacks.add(fn);return()=>callbacks.delete(fn)}
export async function groupAction(action,id,opts){calls.push([action,id,opts]);if(action==='invite')current.players.push(people.find(p=>p.id===opts.peer));if(action==='ready'){current.players[0].ready=true;if(current.players.filter(p=>p.state==='joined').every(p=>p.ready)){current.status='active';current.starts_at=new Date().toISOString();current.ends_at=new Date(Date.now()+60000).toISOString();current.questions=[{position:0,prompt:'Question!',kind:'choice',options:['Wrong','Right'],seconds:15}]}}if(action==='answer'){current.players[0].score=1;current.players[0].answered=1;current.my_answers=[{position:0,correct:true,word:'Right',meaning:'صحيح',correct_index:1,answer:'1'}];current.status='finished'}return clone()}
export const production={rpc:()=>({abortSignal:async()=>({data:people,error:null})}),channel:()=>({on(){return this},subscribe(){return this}}),removeChannel:()=>{}}
export const imageUrl=s=>s??'',isNative=false
export const searchGamePeers=async term=>people.filter(p=>p.username.startsWith(term)),gameError=e=>e.message
export const AccountName=p=>React.createElement('span',null,p.name),useCosmeticNames=()=>({})
export const actualState=f=>f?.state||'active',countdown=()=>'',baselineVocabulary=async()=>[],actualStateUnused=()=>{}
export const getStored=async()=>[],previewVocabulary=async()=>[],generateQuestions=()=>[],generateLevelQuestions=()=>[],visualImages={},lookupGameImage=async()=>null
export const matchLobby=async()=>[],inviteMatch=async()=>{},respondMatch=async()=>{},getMatch=async()=>{},answerMatch=async()=>{},subscribeGames=()=>()=>{}
export const playStudentSpeech=()=>{},disposeStudentSpeech=()=>{},stopStudentSpeech=()=>{},startVerifiedBot=async()=>{},getVerifiedBot=async()=>{},answerVerifiedBot=async()=>{},cancelVerifiedBot=async()=>{}
export const readGameHistory=()=>[],rememberGameWords=()=>{},spacedGameHistory=()=>[],registerMobileBack=()=>()=>{}
export default ()=>null
`)
save(name('stable'),compile('StableField.tsx'))
save(name('active'),rewrite(compile('ActiveNowStrip.tsx')).replace(/from ['"]@capacitor\/app['"]/g,"from './"+name('native')+"'"))
save(name('native'),'export const App={addListener:async()=>({remove(){}}),getState:async()=>({isActive:true})}')
save(name('group'),rewrite(compile('GroupGamePanel.tsx'),{StableField:'stable',ActiveNowStrip:'active'}))
const component=save(name('main'),rewrite(compile('StageGameHubs.tsx'),{StableField:'stable',ActiveNowStrip:'active',GroupGamePanel:'group'}))
let root
try{
 const Screen=(await import(component.href)).default,svc=await import(stub.href)
 root=createRoot(document.getElementById('root'))
 const flags=['game_hub','game_group_friends','game_friend_invites','active_now_games','game_guess','game_duel','game_context','game_listen'].map(feature_key=>({feature_key,state:'active'}))
 const notice=()=>{},render=async()=>{await act(async()=>root.render(h(Screen,{kind:'challenges',productionMode:true,me:'a',flags,notice,speechEnabled:false})))}
 const click=async(el)=>{assert(el);await act(async()=>el.click());await act(async()=>new Promise(r=>setTimeout(r,25)))}
 const btn=s=>[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===s)
 await render()
 await click(btn('ضد صديق'))
 assert.equal(svc.calls[0][0],'create')
 assert(document.querySelector('.gg-board'))
 assert.match(document.querySelector('.gg-invite-picker').textContent,/نشط الآن/)
 assert.equal(document.querySelectorAll('.gg-seat').length,4)
 const peer=document.querySelector('.gg-invite-picker [aria-label="تحدي صديق b"]')
 await click(peer)
 assert(svc.calls.some(c=>c[0]==='invite'&&c[2].peer==='b'))
 assert.match(document.querySelector('.gg-seat-2').textContent,/بانتظار القبول/)
 await act(async()=>svc.update(r=>{r.players[1].state='joined';r.players[1].ready=true}))
 await click(btn('مستعد'))
 assert.equal(svc.current.status,'active')
 assert.match(document.querySelector('.gg-center').textContent,/Question!/)
 assert(document.querySelector('.gg-seat-1 img'));assert(document.querySelector('.gg-seat-2 img'))
 assert.equal(document.querySelectorAll('.gg-points').length,2)
 await click(btn('Right'))
 assert.equal(svc.current.players[0].score,1)
 assert.match(document.querySelector('.gg-center').textContent,/الإجابة صحيحة|إجابة صحيحة/)
 assert.equal(document.querySelector('.gg-seat-1 .gg-points').textContent,'1')
 console.log('PASS actual challenge hub, real ActiveNowStrip, invite, ready and auto-start with two, player names/photos/corners/score and correct feedback')
}finally{if(root)await act(async()=>root.unmount());for(const f of files)unlinkSync(f);dom.window.close()}

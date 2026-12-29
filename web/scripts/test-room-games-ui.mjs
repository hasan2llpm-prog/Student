import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import ts from 'typescript'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','HTMLElement','Event','MouseEvent','InputEvent','CustomEvent'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const {act,createElement:h,StrictMode}=await import('react'),{createRoot}=await import('react-dom/client')
const prefix='.room-game-test-'+process.pid+'-',name=x=>prefix+x+'.mjs',files=[]
function save(n,code){const u=new URL(n,import.meta.url);writeFileSync(u,code);files.push(u);return u}
function compile(filename){return ts.transpileModule(readFileSync(new URL('../src/'+filename,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText}
const stub=save(name('stub'),`
import React from 'react'
export const calls=[],channels=[],notices=[],rooms=[{id:'r1',name:'غرفة الاختبار',room_code:7,created_by:'owner',is_private:true,member_count:2,seat_count:1,cover_path:'cover',owner_name:'مدير',owner_avatar_url:null,channel_epoch:1,mic_approval_required:true}]
export const members=[{room_id:'r1',user_id:'owner',display_name:'مدير',avatar_url:null,seat:0,muted:false,is_owner:true,is_moderator:false,audio_identity:'owner:1'},{room_id:'r1',user_id:'me',display_name:'طالب',avatar_url:null,seat:null,muted:false,is_owner:false,is_moderator:false,audio_identity:'me:1'}]
let req=[]
export const ChromeAvatar=p=>React.createElement('span',{className:'nl-avatar'},p.name), imageUrl=()=>undefined,RoomGifts=()=>null
export const adminError=e=>e.message,getFollowStatus=async()=> 'not_following'
export let visible=true
export function setDecorationVisibility(value){visible=value}
export async function rpc(name,args){
 calls.push([name,args]);
 if(name==='student_cosmetic_names_v1')return Object.fromEntries(args.p_users.map(id=>[id,id==='owner'?{font:'bold',name:{kind:'gradient',color1:'#eab308',color2:'#e11d48'},sticker:{kind:'sticker',color1:'#ef4444',sticker:'VIP'},frame:{kind:'frame',color1:'#9333ea',color2:'#a855f7'},verification_visible:visible,verification:{is_verified:true}}:{font:'heavy',name:{kind:'solid',color1:'#22c55e'},frame:{kind:'frame',color1:'#22c55e'},verification_visible:false,verification:{is_verified:true}}]));
 if(name==='student_verification_xp_levels_v1')return args.p_users.map(id=>({user_id:id,level:id==='owner'?5:2,total:500,joined_at:null}));
 throw Error('unexpected rpc '+name)
}

export const production={channel(topic){const c={topic,events:[],on(kind,filter,cb){this.events.push({kind,filter,cb});return this},subscribe(cb){this.subscribeCallback=cb;queueMicrotask(()=>cb?.('SUBSCRIBED'));return this},track:async()=>{},presenceState:()=>Object.fromEntries(members.map(m=>[m.user_id,[{}]]))};channels.push(c);return c},removeChannel:async(c)=>{c.removed=true}}
export const voiceTopic=r=>'room_v3_'+r.id+'_'+r.channel_epoch
export const listVoiceRooms=async()=>rooms.slice(),getVoiceRoom=async()=>({...rooms[0]}),voiceRoster=async()=>members.map(x=>({...x})),listMicRequests=async()=>req.slice()
export const createVoiceRoom=async()=>rooms[0],joinVoiceRoom=async(id,pwd)=>{calls.push(['join',id,pwd]);if(pwd!=='good'&&rooms[0].created_by!=='me')throw Error('رمز خطأ');return members[1]}
export const heartbeatVoiceRoom=async()=>members[1],leaveVoiceRoom=async()=>{calls.push(['leaveDb']);return true}
export const setMicPolicy=async()=>rooms[0],updateVoiceRoom=async(id,n)=>({...rooms[0],name:n})
export const roomCoverUrl=r=>r.cover_path?'https://localhost/'+r.cover_path:''
export const listManagedRoomIds=async()=>members[1].is_moderator?['r1']:[]
export const listRoomModerators=async()=>members.filter(x=>x.is_moderator).map(x=>({room_id:'r1',user_id:x.user_id,display_name:x.display_name}))
export async function setRoomModerator(id,target,enabled){calls.push(['moderator',target,enabled]);const m=members.find(x=>x.user_id===target);if(m)m.is_moderator=enabled;return m&&{...m}}
export async function uploadRoomCover(room,uid,file){calls.push(['cover',uid,file.name]);rooms[0].cover_path='updated.jpg';return {...rooms[0]}}
export async function removeRoomCover(){rooms[0].cover_path=null;return {...rooms[0]}}

export async function seatVoiceRoom(id,seat){calls.push(['seat',seat]);if(seat===null){req=[];return members[1]}req=[{room_id:id,user_id:'me',seat,created_at:'now'}];return {pending:true,room_id:id,user_id:'me',seat}}
export const roomError=e=>e.message
export async function sendRoomText(id,body){calls.push(['send',body]);if(failSend)throw Error('network');const mid='m'+calls.filter(c=>c[0]==='send').length;for(const c of channels)for(const x of c.events)if(x.filter.event==='chat'&&!c.removed)x.cb({payload:{id:mid,body,user_id:'me',display_name:'طالب',created_at:'now'}});return {id:mid,body,user_id:'me',display_name:'طالب',created_at:'now'}}
export const voiceInstances=[];export let failAutoPath=false;export const failPrimary=v=>{failAutoPath=v};export let failSend=false;export const setFailSend=v=>{failSend=v}
export const voiceAction=async(action)=>{calls.push([action]);if(action==='token')return {url:'wss://test',token:'test',can_publish:false};if(action==='seat_sync'){const v=voiceInstances.at(-1);const allowed=members.find(m=>m.user_id==='me')?.seat!=null&&!members.find(m=>m.user_id==='me')?.muted;if(v)setTimeout(()=>{v.localParticipant.permissions.canPublish=allowed;v.handlers.ParticipantPermissionsChanged?.({},v.localParticipant)},40);return {applied:true,can_publish:allowed}}return {applied:true}}
export const RoomEvent=new Proxy({}, {get:(_,k)=>k}), ConnectionState={Connected:'connected',Reconnecting:'reconnecting',SignalReconnecting:'signalReconnecting'},Track={Kind:{Audio:'audio'},Source:{Microphone:'microphone'}},DisconnectReason={CLIENT_INITIATED:1,DUPLICATE_IDENTITY:2,PARTICIPANT_REMOVED:3,ROOM_DELETED:4},AudioPresets={speech:{maxBitrate:20000}}
export default ()=>null
export const baselineVocabulary=async()=>[],getStored=async()=>[],previewVocabulary=async()=>[],actualState=f=>f?.state||'active',countdown=()=>'',visualImages={},lookupGameImage=async()=>null
export const groupLobby=async()=>[],subscribeGroupGames=()=>()=>{}
export const matchLobby=async()=>[],inviteMatch=async()=>{},respondMatch=async()=>{},getMatch=async id=>({id,mode:'odd',status:'active',inviter_id:'me',invitee_id:'owner',invitee_name:'friend',inviter_score:0,invitee_score:0,ends_at:new Date(Date.now()+60000).toISOString(),my_answers:[],questions:[{prompt:'Friend question',options:['Wrong','Right'],position:0,kind:'choice',seconds:20}]}),answerMatch=async()=>{},subscribeGames=()=>()=>{},gameError=()=>'',searchGamePeers=async()=>[],playStudentSpeech=()=>{},disposeStudentSpeech=()=>{},stopStudentSpeech=()=>{}
const question={prompt:'Room question',options:['Wrong','Right'],kind:'choice',seconds:20,position:0}
export const generateLevelQuestions=()=>[{...question,word:'local',meaning:'local',correct:0}],generateQuestions=generateLevelQuestions
let round;
export async function startVerifiedBot(mode){calls.push(['game-start',mode]);round={id:'verified',status:'active',mode,position:0,score:0,bot_score:0,question,answers:[],server_now:new Date().toISOString(),ends_at:new Date(Date.now()+60000).toISOString(),question_ends_at:new Date(Date.now()+20000).toISOString()};return round}
export const getVerifiedBot=async()=>round,cancelVerifiedBot=async id=>{calls.push(['game-cancel',id])}
export const setRoomBackground=async()=>{};
export {readGameHistory,rememberGameWords,spacedGameHistory} from "../src/gameHistory.ts";
export const answerVerifiedBot=async()=>round
export class Room{constructor(){voiceInstances.push(this);this.handlers={};this.remoteParticipants=new Map();this.state='disconnected';this.localParticipant={permissions:{canPublish:false},isMicrophoneEnabled:false,getTrackPublication:()=>this.pub,setMicrophoneEnabled:async enabled=>{calls.push(['microphone',enabled]);if(enabled&&!this.localParticipant.permissions.canPublish)throw Error('not allowed');this.localParticipant.isMicrophoneEnabled=enabled;this.pub=enabled?{isMuted:false,track:{mediaStreamTrack:{readyState:'live',enabled:true}}}:undefined;return this.pub}};this.canPlaybackAudio=false;this.audioAttempts=0}on(event,cb){this.handlers[event]=cb;return this}async connect(url,token,options){calls.push(['connect',options?.rtcConfig?.iceTransportPolicy]);if(failAutoPath&&options?.rtcConfig?.iceTransportPolicy==='all')throw Error('primary failed');this.state='connected';this.handlers.ConnectionStateChanged?.('connected')}async disconnect(){calls.push(['disconnect']);this.state='disconnected';this.localParticipant.isMicrophoneEnabled=false;this.pub=undefined}async startAudio(){if(this.audioAttempts++<1)throw Error('autoplay blocked');this.canPlaybackAudio=true;this.handlers.AudioPlaybackStatusChanged?.()}}
`)
const stripCss=s=>s.replace(/import ['"][^'"]+\.css['"];?/g,'')
const rewrite=(code,links={})=>stripCss(code).replace(/from ['"](?:\/|\.\/)([^'"]+)['"]/g,(_m,path)=>"from './"+name(links[path]||'stub')+"'").replace(/from ['"]livekit-client['"]/g,"from './"+name('stub')+"'")
save(name('stable'),compile('StableField.tsx'))
save(name('audio'),rewrite(compile('roomAudioTransport.ts')))
save(name('receiver'),rewrite(compile('roomAudioReceiver.ts')))
save(name('refresh'),compile('stableRefresh.ts'))
save(name('search'),compile('searchText.ts'))
save(name('verified'),stripCss(compile('VerifiedBadge.tsx')))
save(name('xp'),rewrite(compile('VerificationXpProfile.tsx')))
save(name('nameDecor'),compile('nameDecorationStyles.ts'))
save(name('cosmetics'),rewrite(compile('StudentCosmetics.tsx'),{StableField:'stable',VerifiedBadge:'verified',stableRefresh:'refresh',mobileBack:'back',nameDecorationStyles:'nameDecor'}))
save(name('back'),compile('mobileBack.ts'))
save(name('feedback'),rewrite(compile('AnswerPronunciation.tsx')))
save(name('game'),rewrite(compile('StageGameHubs.tsx'),{StableField:'stable',StudentCosmetics:'cosmetics',AnswerPronunciation:'feedback',mobileBack:'back'}))
save(name('controls'),rewrite(compile('RoomGameControls.tsx'),{StageGameHubs:'game',mobileBack:'back'}))
const component=save(name('component'),rewrite(compile('StageVoiceRooms.tsx'),{StableField:'stable',roomAudioTransport:'audio',roomAudioReceiver:'receiver',StudentCosmetics:'cosmetics',VerificationXpProfile:'xp',stableRefresh:'refresh',searchText:'search',RoomGameControls:'controls',mobileBack:'back'}))
let root
try{
 const Screen=(await import(component.href)).default,svc=await import(stub.href),{dispatchMobileBack}=await import('./'+name('back'))
 root=createRoot(document.getElementById('root'))
 svc.members[1].seat=1
 const events=[],notices=[],flag=key=>({feature_key:key,state:'active'})
 const props={uid:'me',notice:s=>notices.push(s),onRoomSessionChange:s=>events.push(s),games:{flags:[flag('game_hub'),flag('entertainment'),flag('game_verified_bot')],now:Date.now(),levelPreference:'A1',speechEnabled:false}}
 const render=async(p=props)=>{await act(async()=>root.render(h(Screen,p)))}
 const click=async(b)=>{assert(b);await act(async()=>b.click())}
 const textBtn=text=>[...document.querySelectorAll('button')].find(b=>b.textContent.includes(text))
 await render();await click(textBtn('غرفة الاختبار'))
 const input=document.querySelector('input[type=password]');assert(input)
 await act(async()=>{input.value='good';input.dispatchEvent(new InputEvent('input',{bubbles:true,data:'good'}))})
 await act(async()=>input.closest('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})))
 await act(async()=>new Promise(r=>setTimeout(r,40)))
 const room=document.querySelector('.vr-stage');assert(room);assert(events.includes(true))
 await click(document.querySelector('[aria-label="فتح الميكروفون"]'))
 await act(async()=>new Promise(r=>setTimeout(r,200)))
 assert(svc.calls.some(c=>c[0]==='microphone'&&c[1]===true))
 const counts=()=>[svc.calls.filter(c=>c[0]==='connect').length,svc.calls.filter(c=>c[0]==='disconnect').length,svc.calls.filter(c=>c[0]==='leave').length]
 const before=counts(),roomChannels=svc.channels.filter(c=>c.topic.startsWith('room_v3_')&&!c.removed)
 await click(document.querySelector('[aria-label="ألعاب الغرفة"]'))
 assert(document.querySelector('.vr-games-sheet'));assert.equal(document.querySelector('.vr-stage'),room)
 assert.match(document.querySelector('.vr-games-head').textContent,/الصوت متصل/)
 assert(document.querySelector('.gh-page .gh-list'));assert.equal(document.querySelector('[aria-label="كتم ميكروفون الغرفة"]').getAttribute('aria-pressed'),'true')
 await click(document.querySelector('[aria-label="كتم ميكروفون الغرفة"]'));assert(svc.calls.some(c=>c[0]==='microphone'&&c[1]===false))
 await click(document.querySelector('[aria-label="فتح ميكروفون الغرفة"]'));await act(async()=>new Promise(r=>setTimeout(r,160)))
 await click(textBtn('ضد بوت'));assert.match(document.querySelector('.vr-games-body').textContent,/Room question/)
 assert(svc.calls.some(c=>c[0]==='game-start'))
 assert.deepEqual(counts(),before);assert(roomChannels.every(c=>!c.removed))
 // Native back first returns to the game hub, then closes only its portal.
 await act(async()=>{assert(dispatchMobileBack())})
 assert(document.querySelector('.vr-games-sheet'));assert(document.querySelector('.gh-list'))
 await act(async()=>{assert(dispatchMobileBack())})
 assert(!document.querySelector('.vr-games-sheet'));assert.equal(document.querySelector('.vr-stage'),room)
 assert.deepEqual(counts(),before)
 await click(document.querySelector('[aria-label="ألعاب الغرفة"]'));await click(textBtn('التسلية التعليمية'));assert.match(document.querySelector('.vr-games-body').textContent,/الكلمة الدخيلة/)
 await click(document.querySelector('[aria-label="العودة إلى الغرفة"]'));assert(!document.querySelector('.vr-games-sheet'))
 assert.deepEqual(counts(),before)
 // Accepted online friend match routes to existing live game without leaving.
 let consumed=0
 await render({...props,games:{...props.games,initialMatch:{id:'friend-match',mode:'odd',status:'active'},onInitialMatchOpened:()=>consumed++}})
 assert.equal(consumed,1);assert(document.querySelector('.vr-games-sheet'));assert.match(document.querySelector('.vr-games-body').textContent,/Friend question/);assert.deepEqual(counts(),before)
 await render(props);await click(document.querySelector('[aria-label="العودة إلى الغرفة"]'))
 assert(!document.querySelector('.vr-games-sheet'));assert.deepEqual(counts(),before)
 // Turning off room_games closes the overlay without touching room audio.
 await click(document.querySelector('[aria-label="ألعاب الغرفة"]'))
 await render({...props,games:{...props.games,flags:[...props.games.flags,{feature_key:'room_games',state:'hidden'}]}})
 assert(!document.querySelector('.vr-games-sheet'));assert(!document.querySelector('[aria-label="ألعاب الغرفة"]'));assert.equal(document.querySelector('.vr-stage'),room);assert.deepEqual(counts(),before)
 await click(document.querySelector('[aria-label="مغادرة الغرفة"]'));assert(!document.querySelector('.vr-stage'));assert(svc.calls.some(c=>c[0]==='leave'))
 // Initial primary failure switches to a fresh token and actual relay ICE options.
 svc.failPrimary(true)
 await click(textBtn('غرفة الاختبار'));const pwd=document.querySelector('input[type=password]');await act(async()=>{pwd.value='good';pwd.dispatchEvent(new InputEvent('input',{bubbles:true,data:'good'}))});await act(async()=>pwd.closest('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})))
 await act(async()=>new Promise(r=>setTimeout(r,450)));await act(async()=>new Promise(r=>setTimeout(r,250)));assert(svc.calls.some(c=>c[0]==='connect'&&c[1]==='relay'));assert.match(document.querySelector('.vr-connection').textContent,/مسار احتياطي/)
 await click(document.querySelector('[aria-label="مغادرة الغرفة"]'))
 console.log('PASS: actual voice room and existing game hub render; bot round startup, accepted online friend match, category tabs, microphone toggle while playing, native back game hub -> room, flag off; voice stays connected/room presence not removed until explicit leave')
}finally{if(root)await act(async()=>root.unmount());for(const f of files)unlinkSync(f);dom.window.close()}

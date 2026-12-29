import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import ts from 'typescript'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','HTMLElement','Event','MouseEvent','InputEvent','CustomEvent'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.requestAnimationFrame=dom.window.requestAnimationFrame.bind(dom.window);globalThis.cancelAnimationFrame=dom.window.cancelAnimationFrame.bind(dom.window);globalThis.IS_REACT_ACT_ENVIRONMENT=true
const {act,createElement:h,StrictMode}=await import('react'),{createRoot}=await import('react-dom/client')
const prefix='.room-ui-test-'+process.pid+'-',name=x=>prefix+x+'.mjs',files=[]
function save(n,code){const u=new URL(n,import.meta.url);writeFileSync(u,code);files.push(u);return u}
function compile(filename){return ts.transpileModule(readFileSync(new URL('../src/'+filename,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText}
const stub=save(name('stub'),`
export default ()=>null;
import React from 'react'
export const calls=[],channels=[],notices=[],rooms=[{id:'r1',name:'غرفة الاختبار',room_code:7,created_by:'owner',is_private:true,member_count:2,seat_count:1,cover_path:'cover',owner_name:'مدير',owner_avatar_url:null,channel_epoch:1,mic_approval_required:true,background_theme:'amber_lounge'}]
export const members=[{room_id:'r1',user_id:'owner',display_name:'مدير',avatar_url:null,seat:0,muted:false,is_owner:true,is_moderator:false,audio_identity:'owner:1'},{room_id:'r1',user_id:'me',display_name:'طالب',avatar_url:null,seat:null,muted:false,is_owner:false,is_moderator:false,audio_identity:'me:1'}]
let req=[]
export const ChromeAvatar=p=>React.createElement('span',{className:'nl-avatar'},p.name), imageUrl=()=>undefined,RoomGifts=()=>null
export const registerMobileBack=()=>()=>{},adminError=e=>e.message,getFollowStatus=async()=> 'not_following'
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
export const setRoomBackground=async(id,theme)=>{calls.push(['setRoomBackground',id,theme]);rooms[0].background_theme=theme;return {...rooms[0]}}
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
save(name('back'),compile('mobileBack.ts'))
save(name('cosmetics'),rewrite(compile('StudentCosmetics.tsx'),{StableField:'stable',VerifiedBadge:'verified',stableRefresh:'refresh',mobileBack:'back',nameDecorationStyles:'nameDecor'}))
const component=save(name('component'),rewrite(compile('StageVoiceRooms.tsx'),{StableField:'stable',roomAudioTransport:'audio',roomAudioReceiver:'receiver',StudentCosmetics:'cosmetics',VerificationXpProfile:'xp',stableRefresh:'refresh',searchText:'search',mobileBack:'back'}))
let root
try{
 const Screen=(await import(component.href)).default,svc=await import(stub.href)
 root=createRoot(document.getElementById('root'))
 await act(async()=>root.render(h(StrictMode,null,h(Screen,{uid:'me',notice:s=>svc.notices.push(s)}))))
 const find=(text)=>[...document.querySelectorAll('button')].find(b=>b.textContent.includes(text))
 const click=async(b)=>{assert(b);await act(async()=>b.click())}
 const type=async(input,value)=>{await act(async()=>{input.value=value;input.dispatchEvent(new InputEvent('input',{bubbles:true,data:value}))})}
 assert(document.querySelector('.vr-card-grid .vr-room-card .vr-card-cover img'));assert.match(document.querySelector('.vr-card-meta').textContent,/11 من 12/)
 assert.equal(document.querySelector('.vr-card-caption .vr-room-number b').textContent,'007')
 for(const q of ['007','#007','٧','۰۰۷','اختبار']){
  await type(document.querySelector('[aria-label="بحث الغرف"]'),q);assert(document.querySelector('.vr-room-card'),q);
 }
 await type(document.querySelector('[aria-label="بحث الغرف"]'),'008');assert(!document.querySelector('.vr-room-card'))
 await click(document.querySelector('[aria-label="مسح البحث"]'));assert(document.querySelector('.vr-room-card'))
 await type(document.querySelector('[aria-label="بحث الغرف"]'),'غير مطابق');assert(!document.querySelector('.vr-room-card'))
 await click(document.querySelector('[aria-label="مسح البحث"]'));assert(document.querySelector('.vr-room-card'))
 await click(find('إدارتي'));assert(!document.querySelector('.vr-room-card'))
 await click(find('الغرف'));assert(document.querySelector('.vr-room-card'))
 await click(find('غرفة الاختبار'))
 let input=document.querySelector('input[type=password]');assert(input)
 await type(input,'nope')
 await act(async()=>input.closest('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})))
 assert(svc.notices.includes('رمز خطأ'));assert(document.querySelector('input[type=password]'))
 await type(input,'good')
 await act(async()=>input.closest('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})))
 await act(async()=>new Promise(r=>setTimeout(r,30)))
 assert(document.querySelector('.vr-stage.vr-premium-stage'));assert.equal(document.querySelector('.vr-stage').dataset.roomTheme,'amber_lounge');assert(document.querySelector('.vr-stage-bottom .vr-audience'));assert.equal(document.querySelector('.vr-title-caption .vr-room-number b').textContent,'007');assert.equal(document.querySelectorAll('.vr-seat').length,12);assert(!svc.calls.some(c=>c[0]==='leave'))
 assert(document.querySelector('[aria-label="فتح الميكروفون"]').disabled)
 const seat=document.querySelector('.vr-seat')
 assert(seat.querySelector('.scos-avatar-frame'));assert(seat.querySelector('.scos-name-gradient.scos-font-bold'));assert(seat.querySelector('[aria-label="ملصق زينة VIP"]'));assert(seat.querySelector('.verified-badge'));assert(seat.querySelector('.vc-level-number'))
 assert(document.querySelector('.vr-owner-name .scos-name-gradient'));assert(document.querySelector('.vr-title>.scos-avatar-frame'))
 await click(document.querySelector('[aria-label="المتواجدون"]'))
 const list=[...document.querySelectorAll('.vr-member')];assert.equal(list.length,2)
 assert(list[0].querySelector('.verified-badge'));assert(list[1].querySelector('.scos-font-heavy'));assert(list[1].querySelector('.vc-level-number'));assert(!list[1].querySelector('.verified-badge'))
 await click(document.querySelector('.vr-dialog [aria-label="إغلاق"]'))
 const before=svc.calls.filter(c=>c[0]==='student_cosmetic_names_v1').length

 await click(find('تفعيل السماع'));assert(!find('تفعيل السماع'));const audio=document.querySelector('[aria-label="كتم سماع الغرفة"]');await click(audio);assert(document.querySelector('[aria-label="تفعيل سماع الغرفة"]'));await click(document.querySelector('[aria-label="تفعيل سماع الغرفة"]'));assert(document.querySelector('[aria-label="كتم سماع الغرفة"]'))
 await click(document.querySelector('[aria-label="الجلوس في المقعد 2"]'))
 assert(find('إلغاء طلب الصعود'));assert(svc.notices.some(x=>x.includes('طلب الصعود')))
 await click(find('إلغاء طلب الصعود'));assert(!find('إلغاء طلب الصعود'))
 input=document.querySelector('[aria-label="رسالة للغرفة"]');await type(input,'رسالة تعليمية');await act(async()=>input.closest('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));assert.match(document.querySelector('.vr-chat').textContent,/رسالة تعليمية/);assert.equal(input.value,'');assert.equal(document.querySelectorAll('.vr-bubble').length,1)
 assert(document.querySelector('.vr-bubble .scos-font-heavy'));assert(document.querySelector('.vr-bubble>.scos-avatar-frame'));assert(document.querySelector('.vr-bubble .vc-level-number'));assert(!document.querySelector('.vr-bubble .verified-badge'))
 assert.equal(svc.calls.filter(c=>c[0]==='student_cosmetic_names_v1').length,before)
 // A transient Realtime reconnect must not block authenticated chat RPC.
 const chatChannel=svc.channels.find(c=>!c.removed&&c.topic.startsWith('room_v3_'))
 await act(async()=>{chatChannel.subscribeCallback?.('CHANNEL_ERROR');input.value='أ';input.closest('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))})
 assert(svc.calls.some(c=>c[0]==='send'&&c[1]==='أ'));assert(document.querySelector('.vr-bubble-body[dir="auto"]'));assert.equal(input.value,'')
 // A failed send is retained separately, and recovering it cannot overwrite new typing.
 svc.setFailSend(true);await act(async()=>{input.value='قديم';input.closest('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))});svc.setFailSend(false)
 assert(find('استعادة النص'));await type(input,'جديد');await click(find('استعادة النص'));assert.equal(input.value,'قديم\nجديد')

 await act(async()=>{svc.setDecorationVisibility(false);window.dispatchEvent(new Event('student-cosmetic-changed'))})
 assert(!document.querySelector('.vr-seat .verified-badge'));assert(document.querySelector('.vr-seat .scos-name-gradient'))

 await click(document.querySelector('[aria-label="مغادرة الغرفة"]'));assert(!document.querySelector('.vr-stage'));assert(svc.calls.some(c=>c[0]==='leave'))
 // New owner session: actual owner-only cover and moderator controls.
 svc.rooms[0].created_by='me';svc.members[0].is_owner=false;svc.members[1].is_owner=true
 await act(async()=>{for(const c of svc.channels)if(!c.removed)for(const ev of c.events)if(ev.filter.table==='student_rooms_v3')ev.cb({});await new Promise(r=>setTimeout(r,220))})
 await click(find('غرفة الاختبار'));await act(async()=>new Promise(r=>setTimeout(r,30)))
 assert(document.querySelector('.vr-stage'));assert(document.querySelector('[aria-label="إعدادات الغرفة"]'))
 await click(document.querySelector('[aria-label="إعدادات الغرفة"]'))
 const blue=document.querySelector('[aria-label="ليل أزرق"]');assert(blue);await click(blue);assert(svc.calls.some(c=>c[0]==='setRoomBackground'&&c[1]==='r1'&&c[2]==='midnight_blue'));assert.equal(document.querySelector('.vr-stage').dataset.roomTheme,'midnight_blue');const photoInput=document.querySelector('input[type=file]');assert(photoInput)
 const photo=new dom.window.File(['x'],'room.jpg',{type:'image/jpeg'});Object.defineProperty(photoInput,'files',{value:[photo],configurable:true})
 await act(async()=>photoInput.dispatchEvent(new Event('change',{bubbles:true})));assert(svc.calls.some(c=>c[0]==='cover'&&c[1]==='me'));assert(document.querySelector('.vr-cover-settings img').src.endsWith('updated.jpg'))
 await click(find('إدارة المشرفين'));await act(async()=>new Promise(r=>setTimeout(r,10)))
 await click(find('تعيين مشرف'));assert(svc.calls.some(c=>c[0]==='moderator'&&c[1]==='owner'&&c[2]===true))
 await click(find('إزالة'));assert(svc.calls.some(c=>c[0]==='moderator'&&c[1]==='owner'&&c[2]===false))
 await click(document.querySelector('.vr-dialog [aria-label="إغلاق"]'))
 await click(document.querySelector('[aria-label="مغادرة الغرفة"]'))
 // Delegated moderator must not manage the room, its owner, or other moderators.
 svc.rooms[0].created_by='owner';svc.members[0].is_owner=true;svc.members[1].is_owner=false;svc.members[1].is_moderator=true
 svc.members.push({room_id:'r1',user_id:'ordinary',display_name:'عضو عادي',avatar_url:null,seat:3,muted:false,is_owner:false,is_moderator:false,audio_identity:'ordinary:1'},{room_id:'r1',user_id:'anothermod',display_name:'مشرف آخر',avatar_url:null,seat:4,muted:false,is_owner:false,is_moderator:true,audio_identity:'anothermod:1'})
 await act(async()=>{for(const c of svc.channels)if(!c.removed)for(const ev of c.events)if(ev.filter.table==='student_rooms_v3')ev.cb({});await new Promise(r=>setTimeout(r,220))})
 await click(find('غرفة الاختبار'));input=document.querySelector('input[type=password]');await type(input,'good')
 await act(async()=>input.closest('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})))
 await act(async()=>new Promise(r=>setTimeout(r,30)))
 assert(!document.querySelector('[aria-label="إعدادات الغرفة"]'));assert(!document.querySelector('.vr-theme-picker'));assert.equal(document.querySelector('.vr-stage').dataset.roomTheme,'midnight_blue');assert(document.querySelector('[aria-label="مدير"]').disabled);assert(document.querySelector('[aria-label="مشرف آخر"]').disabled)
 await click(document.querySelector('[aria-label="عضو عادي"]'));assert(find('كتم الصوت'));assert(find('طرد العضو'));assert(!find('تعيين مشرف'));assert(!find('إزالة الإشراف'))
 await click(find('كتم الصوت'));assert(svc.calls.some(c=>c[0]==='mute'))
 await click(document.querySelector('[aria-label="مغادرة الغرفة"]'))
 console.log('PASS: mounted actual room component with mocked Supabase/LiveKit transport; private password validation, 12 seats, listener mic disabled, autoplay control, owner-approval request/cancel, broadcast chat, leave and StrictMode cleanup; real shared cosmetic names, frame, font, gradient, sticker, verification visibility and XP across seat/header/member sheet/chat, no per-message re-fetch; actual gallery search/filter/cover/seat counts and stable padded ID in card/header (Arabic/Persian digits, bare and hash-prefixed number) and owner cover upload + moderator grant/revocation, delegated moderator only ordinary-user controls.')
}finally{if(root)await act(async()=>root.unmount());for(const f of files)unlinkSync(f);dom.window.close()}

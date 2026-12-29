import {useEffect,useState,useRef,useCallback,type FormEvent} from 'react'
import {AudioLines,DoorOpen,ImagePlus,Lock,Mic,MicOff,Plus,Radio,Search,Send,Settings2,Shield,Users,Volume2,VolumeX,X,ArrowDownCircle,Clock3,Crown} from 'lucide-react'
import {Room,RoomEvent,Track,ConnectionState,DisconnectReason,type RemoteTrack,type RemoteTrackPublication,type RemoteParticipant,type Participant} from 'livekit-client'
import {production,imageUrl,rpc} from './productionClient'
import {registerMobileBack} from './mobileBack'
import {StableInput,StableTextarea} from './StableField'
import {actualRoomMic,ensureRoomMicPermission,nextVoicePath,roomAudioCapture,roomAudioPublish,terminalVoiceDisconnect,voiceConnectionOptions,waitVoice,type VoicePath} from './roomAudioTransport'
import {RoomAudioReceiver} from './roomAudioReceiver'
import {ChromeAvatar} from './StudentChrome'
import {AccountName,CosmeticFrame,useCosmeticNames} from './StudentCosmetics'
import {VerificationLevel,type XpProfileState} from './VerificationXpProfile'
import {mergeConfirmed} from './stableRefresh'
import {getFollowStatus} from './followActions'
import {matchesSearch,normalizeSearch} from './searchText'
import {createVoiceRoom,joinVoiceRoom,listVoiceRooms,getVoiceRoom,voiceRoster,heartbeatVoiceRoom,leaveVoiceRoom,seatVoiceRoom,updateVoiceRoom,sendRoomText,listMicRequests,setMicPolicy,setRoomBackground,listManagedRoomIds,listRoomModerators,setRoomModerator,roomCoverUrl,uploadRoomCover,removeRoomCover,voiceAction,voiceTopic,roomError,type VoiceRoom,type VoiceMember,type RoomMessage,type VoiceToken,type MicRequest,type VoiceModerator,type RoomBackground} from './roomsApi'
import {RoomGifts} from './RoomGifts'
import RoomInvitePrompt from './RoomInvitePrompt'
import RoomGameControls,{type RoomGamesConfig} from './RoomGameControls'
import './voice-rooms.css'
import './voice-rooms-premium.css'

const roomThemes:{key:RoomBackground;label:string}[]=[
 {key:'amber_lounge',label:'صالة ذهبية'},{key:'midnight_blue',label:'ليل أزرق'},{key:'emerald_lounge',label:'زمردية'},{key:'royal_violet',label:'بنفسجي ملكي'}
]
const validTheme=(value:unknown):RoomBackground=>roomThemes.some(x=>x.key===value)?value as RoomBackground:'amber_lounge'
const exiting=new Map<string,Promise<unknown>>()
function releaseRoom(id:string){const prior=exiting.get(id);if(prior)return prior;const work=voiceAction('leave',id).catch(()=>leaveVoiceRoom(id)).catch(()=>{});exiting.set(id,work);void work.finally(()=>{if(exiting.get(id)===work)exiting.delete(id)});return work}
type Entered={room:VoiceRoom;member:VoiceMember}
type Props={uid:string;notice:(s:string)=>void;giftsEnabled?:boolean;invitationsEnabled?:boolean;inviteRoomId?:string|null;onInviteConsumed?:()=>void;games?:RoomGamesConfig;onRoomSessionChange?:(active:boolean)=>void}
type PublicHost={id:string;full_name:string|null;username:string|null;avatar_url:string|null}
type XpRow=XpProfileState&{user_id:string}
function useRoomXp(ids:string[]){
 const key=[...new Set(ids)].sort().join(','),[levels,setLevels]=useState<Record<string,XpProfileState>>({})
 useEffect(()=>{let live=true,inflight=false;const users=key?key.split(','):[]
   setLevels(old=>mergeConfirmed(old,users,[]))
   async function refresh(){if(!users.length||inflight)return;inflight=true;try{
    const values:Record<string,XpProfileState>={};const rows=await rpc<XpRow[]>('student_verification_xp_levels_v1',{p_users:users})
    for(const row of rows||[])if(users.includes(row.user_id)&&Number.isSafeInteger(row.level)&&row.level>=0&&Number.isFinite(row.total)&&row.total>=0)values[row.user_id]=row
    if(live)setLevels(old=>mergeConfirmed(old,users,[{ids:users,value:values}]))
   }catch(e){if(live&&/42501|PGRST301|permission denied|not authenticated|unauthorized/i.test((e as {message?:string;code?:string})?.message+' '+(e as {code?:string})?.code))setLevels(old=>mergeConfirmed(old,users,[{ids:users,value:{}}]))}finally{inflight=false}}
   void refresh();const focus=()=>{if(document.visibilityState!=='hidden')void refresh()};window.addEventListener('focus',focus);window.addEventListener('student-cosmetic-changed',focus);const timer=window.setInterval(focus,60000);return()=>{live=false;window.removeEventListener('focus',focus);window.removeEventListener('student-cosmetic-changed',focus);clearInterval(timer)}
 },[key])
 return levels
}
function usePublicRoomHost(id:string,needed:boolean){
 const [data,setData]=useState<PublicHost|null>(null)
 useEffect(()=>{if(!needed)return;let live=true;const controller=new AbortController()
  void(async()=>{try{if(await getFollowStatus(id)==='blocked'||!live)return;const r=await production.from('profiles').select('id,full_name,username,avatar_url').eq('id',id).abortSignal(controller.signal).maybeSingle();if(live&&!r.error&&r.data?.id===id)setData(r.data as PublicHost)}catch{}})()
  return()=>{live=false;controller.abort()}
 },[id,needed])
 return data?.id===id?data:null
}
function roomNumber(code:number){return Number.isInteger(code)&&code>=1&&code<=999?String(code).padStart(3,'0'):''}
function matchesRoom(query:string,room:VoiceRoom){
 const q=normalizeSearch(query).replace(/^#\s*/u,'')
 const code=roomNumber(room.room_code)
 // Full padded ids match exactly; shorter number queries can find a number
 // with or without its leading zeroes. Arabic/Persian digits normalize too.
 if(code&&/^\d{1,3}$/.test(q)&&Number(q)===room.room_code)return true
 return matchesSearch(q,room.name,room.owner_name,code)
}
function RoomNumberBadge({room}:{room:VoiceRoom}){
 const code=roomNumber(room.room_code)
 return code?<span className="vr-room-number" aria-label={'رقم الغرفة '+code}><span aria-hidden="true">#</span><b dir="ltr">{code}</b></span>:null
}
function RoomCover({room}:{room:VoiceRoom}){
 const primary=roomCoverUrl(room),fallback=imageUrl(room.owner_avatar_url),[failed,setFailed]=useState<string[]>([])
 const src=[primary,fallback].find(url=>!!url&&!failed.includes(url))
 return <div className="vr-card-cover">{src?<img key={src} src={src} alt={'صورة '+room.name} loading="lazy" onError={()=>setFailed(old=>[...old,src])}/>:<span aria-label={'رمز '+room.name}>{room.name.trim().slice(0,1)||'غ'}</span>}</div>
}
export default function StageVoiceRooms({uid,notice,giftsEnabled=false,invitationsEnabled=false,inviteRoomId,onInviteConsumed,games,onRoomSessionChange}:Props){
 const [rooms,setRooms]=useState<VoiceRoom[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[current,setCurrent]=useState<Entered|null>(null),[form,setForm]=useState<'create'|VoiceRoom|null>(null),[name,setName]=useState(''),[password,setPassword]=useState(''),[privateRoom,setPrivateRoom]=useState(false),[busy,setBusy]=useState(false),[query,setQuery]=useState(''),[managedOnly,setManagedOnly]=useState(false),[managed,setManaged]=useState<string[]>([]),[managedError,setManagedError]=useState(false)
 const active=useRef(true),pending=useRef(false),inviteHandled=useRef('')
 const reload=useCallback(async()=>{try{const rows=await listVoiceRooms();if(!active.current)return;setRooms(rows);setError('')}catch(e){if(active.current)setError(roomError(e))}finally{if(active.current)setLoading(false)}},[])
 useEffect(()=>{active.current=true;let timerUpdate:number|undefined;void reload();const schedule=()=>{clearTimeout(timerUpdate);timerUpdate=window.setTimeout(()=>void reload(),180)};const loadManaged=()=>void listManagedRoomIds(uid).then(ids=>{if(active.current){setManaged(ids);setManagedError(false)}}).catch(()=>{if(active.current)setManagedError(true)});loadManaged();const c=production.channel('voice-room-list-'+uid).on('postgres_changes',{event:'*',schema:'public',table:'student_rooms_v3'},schedule).on('postgres_changes',{event:'*',schema:'public',table:'student_rooms_v3_moderators',filter:'user_id=eq.'+uid},loadManaged).subscribe(status=>{if(status==='SUBSCRIBED'){schedule();loadManaged()}});const timer=window.setInterval(()=>{void reload();loadManaged()},30000);return()=>{active.current=false;clearInterval(timer);clearTimeout(timerUpdate);void production.removeChannel(c)}},[uid,reload])
 function closeForm(){if(!pending.current){setForm(null);setPassword('')}}
 function openForm(f:'create'|VoiceRoom){setName('');setPassword('');setPrivateRoom(false);setForm(f)}
 async function enter(target:'create'|VoiceRoom,pwd:string|null){if(pending.current)return;pending.current=true;setBusy(true);try{let room:VoiceRoom,member:VoiceMember|null;if(target==='create'){room=await createVoiceRoom(name.trim(),pwd);member=await heartbeatVoiceRoom(room.id)}else{room=target;await exiting.get(room.id);member=await joinVoiceRoom(room.id,pwd)}if(!member)throw Error('expired');if(!active.current){void leaveVoiceRoom(room.id).catch(()=>{});return}setCurrent({room,member});setForm(null);setPassword('')}catch(e){if(active.current)notice(roomError(e))}finally{pending.current=false;if(active.current)setBusy(false)}}
 useEffect(()=>{if(!inviteRoomId||inviteHandled.current===inviteRoomId||current||pending.current)return;inviteHandled.current=inviteRoomId;void(async()=>{try{const target=await getVoiceRoom(inviteRoomId);if(!active.current)return;if(!target||target.is_private){notice('لم تعد الغرفة عامة أو متاحة.');return}await enter(target,null)}catch(e){if(active.current)notice(roomError(e))}finally{if(active.current)onInviteConsumed?.()}})()},[inviteRoomId,current])
 function closeRoom(){setCurrent(null);void reload()}
 useEffect(()=>{onRoomSessionChange?.(!!current);return()=>onRoomSessionChange?.(false)},[!!current,onRoomSessionChange])
 useEffect(()=>registerMobileBack(()=>{if(form){closeForm();return true}return false},65),[form])
 const visibleRooms=rooms.filter(r=>(!managedOnly||r.created_by===uid||managed.includes(r.id))&&matchesRoom(query,r))
 if(current)return <VoiceRoomScreen key={current.room.id} entered={current} uid={uid} notice={notice} giftsEnabled={giftsEnabled} invitationsEnabled={invitationsEnabled} games={games} onExit={closeRoom}/>
 return <section className="vr-list vr-gallery" dir="rtl"><header className="vr-gallery-top"><div className="vr-gallery-tabs" role="group" aria-label="تصفية الغرف"><button type="button" aria-pressed={!managedOnly} onClick={()=>setManagedOnly(false)}>الغرف</button><button type="button" aria-pressed={managedOnly} onClick={()=>setManagedOnly(true)}>إدارتي</button></div><button type="button" className="vr-create" disabled={busy} onClick={()=>openForm('create')}><Plus size={17}/> إنشاء غرفة</button></header>
 <label className="vr-gallery-search"><Search size={18}/><StableInput aria-label="بحث الغرف" placeholder="ابحث بالاسم أو الرقم" value={query} onChange={e=>setQuery(e.target.value)} />{query&&<button type="button" aria-label="مسح البحث" onClick={()=>setQuery('')}><X size={17}/></button>}</label>
 {error&&<div role="alert" className="vr-error">{error}<button onClick={()=>void reload()}>إعادة المحاولة</button></div>}{managedOnly&&managedError&&<p className="vr-managed-error">تعذر جلب الغرف التي تشرف عليها. تظهر غرفك الخاصة فقط.</p>}
 {loading?<p role="status">جاري تحميل الغرف…</p>:!visibleRooms.length&&!error?<div className="vr-empty"><Radio/><p>{query?'لا توجد غرف تطابق البحث.':managedOnly?'ليست لديك غرف تديرها.':'لا توجد غرف نشطة الآن.'}</p>{!query&&!managedOnly&&<button onClick={()=>openForm('create')}>إنشاء غرفة</button>}</div>:<div className="vr-card-grid">{visibleRooms.map((room,i)=><button key={room.id} disabled={busy} className={'vr-room-card vr-card-'+(i%4)} onClick={()=>room.is_private&&room.created_by!==uid?openForm(room):void enter(room,null)}><div className="vr-cover-shell"><RoomCover room={room}/><span className="vr-count"><i className={room.member_count>0?'online':''}/>{room.member_count} الآن</span>{room.is_private&&<span className="vr-lock" aria-label="خاصة"><Lock size={14}/></span>}</div><div className="vr-card-caption"><span className="vr-card-title">{room.name}</span><RoomNumberBadge room={room}/></div><small className="vr-card-meta"><Mic size={15}/>{Number.isInteger(room.seat_count)?Math.max(0,12-room.seat_count)+' من 12 متاحة':'مقاعد صوتية'}</small></button>)}</div>}
 {form&&<div className="vr-dialog" onClick={closeForm}><form onClick={e=>e.stopPropagation()} onSubmit={e=>{e.preventDefault();void enter(form,form==='create'&&!privateRoom?null:password)}}><header><h3>{form==='create'?'إنشاء غرفة':'دخول '+form.name}</h3><button type="button" aria-label="إغلاق" onClick={closeForm}><X/></button></header>{form==='create'&&<><label>اسم الغرفة<StableInput required maxLength={80} value={name} onChange={e=>setName(e.target.value)}/></label><label className="vr-check"><input type="checkbox" checked={privateRoom} onChange={e=>setPrivateRoom(e.target.checked)}/> قفل بكلمة مرور</label></>}{(form!=='create'||privateRoom)&&<label>كلمة المرور<StableInput type="password" required minLength={4} maxLength={128} value={password} onChange={e=>setPassword(e.target.value)}/></label>}<button className="vr-primary" disabled={busy}>{busy?'جاري الاتصال…':form==='create'?'إنشاء':'دخول'}</button></form></div>}
 </section>
}
function VoiceRoomScreen({entered,uid,notice,onExit,giftsEnabled,invitationsEnabled,games}:{entered:Entered;uid:string;notice:Props['notice'];onExit:()=>void;giftsEnabled:boolean;invitationsEnabled:boolean;games?:RoomGamesConfig}){
 const [room,setRoom]=useState(entered.room),[members,setMembers]=useState<VoiceMember[]>([entered.member]),[requests,setRequests]=useState<MicRequest[]>([]),[chat,setChat]=useState<RoomMessage[]>([]),[present,setPresent]=useState<Set<string>|null>(null),[liveMics,setLiveMics]=useState<Set<string>>(new Set()),[draft,setDraft]=useState(''),[speakers,setSpeakers]=useState<Set<string>>(new Set()),[audioBlocked,setAudioBlocked]=useState(false),[listenMuted,setListenMuted]=useState(false),[connected,setConnected]=useState(false),[textReady,setTextReady]=useState(false),[mic,setMic]=useState(false),[busy,setBusy]=useState(false),[voiceError,setVoiceError]=useState(''),[retry,setRetry]=useState(0),[settings,setSettings]=useState(false),[peopleOpen,setPeopleOpen]=useState(false),[target,setTarget]=useState<VoiceMember|null>(null),[newName,setNewName]=useState(room.name),[newPassword,setNewPassword]=useState(''),[newPrivate,setNewPrivate]=useState(room.is_private),[mods,setMods]=useState<VoiceModerator[]>([]),[modsError,setModsError]=useState(false),[moderatorsOpen,setModeratorsOpen]=useState(false)
 const lk=useRef<Room|null>(null),audioHost=useRef<HTMLDivElement|null>(null),chatHost=useRef<HTMLDivElement|null>(null),closing=useRef(false),mounted=useRef(true),sending=useRef(false),locked=useRef(false),unmountTimer=useRef<number|undefined>(undefined),previousPresence=useRef<Set<string>|null>(null),previousMembers=useRef(new Set([entered.member.user_id]))
 const listenMutedRef=useRef(false),receiverRef=useRef<RoomAudioReceiver|null>(null),[audioRoute,setAudioRoute]=useState<'media'|'webAudio'>('media')
 const composeRef=useRef<HTMLTextAreaElement|null>(null),[textSending,setTextSending]=useState(false),[unsent,setUnsent]=useState('')
 const [voicePhase,setVoicePhase]=useState<'connecting'|'reconnecting'|'connected'|'offline'|'error'>('connecting'),[voicePath,setVoicePath]=useState<VoicePath>('auto'),[micPending,setMicPending]=useState(false)
 const rosterEdit=useRef(0),previousSeat=useRef(entered.member.seat),transport=useRef<VoicePath>('auto'),attempts=useRef(0),disconnecting=useRef<Promise<unknown>>(Promise.resolve()),micWanted=useRef(false),micOp=useRef<Promise<void>|null>(null),micEpoch=useRef(0),seatSyncPending=useRef<{voice:Room;key:string;promise:Promise<{applied:boolean;can_publish:boolean}>}|null>(null)

 const me=members.find(x=>x.user_id===uid),meRef=useRef(me);meRef.current=me
 const owner=room.created_by===uid,moderator=me?.is_moderator===true,staff=owner||moderator
 const canControl=(m:VoiceMember)=>m.user_id!==uid&&!m.is_owner&&(owner||(moderator&&!m.is_moderator))
 const leave=useCallback(()=>{if(closing.current)return;closing.current=true;micWanted.current=false;micEpoch.current++;const voice=lk.current;lk.current=null;void voice?.disconnect();void releaseRoom(room.id);onExit()},[room.id,onExit])
 const leaveRef=useRef(leave);leaveRef.current=leave
 useEffect(()=>{mounted.current=true;clearTimeout(unmountTimer.current);return()=>{mounted.current=false;unmountTimer.current=window.setTimeout(()=>{if(!mounted.current&&!closing.current){closing.current=true;void lk.current?.disconnect();void releaseRoom(room.id)}},0)}},[room.id])
 useEffect(()=>{let live=true,running=false,queued=false;const refresh=async()=>{if(!live)return;if(running){queued=true;return}running=true;const edit=rosterEdit.current;try{const [next,roster,req]=await Promise.all([getVoiceRoom(room.id),voiceRoster(room.id),listMicRequests(room.id)]);if(!live||closing.current)return;if(edit!==rosterEdit.current){queued=true;return}if(!next||!roster.some(x=>x.user_id===uid)){notice('انتهت الغرفة أو لم تعد عضواً فيها.');leaveRef.current();return}setRoom(next);setMembers(roster);setRequests(req);const newIds=new Set(roster.map(m=>m.user_id));const departed=[...previousMembers.current].filter(id=>!newIds.has(id));previousMembers.current=newIds;if(departed.length)setChat(old=>old.filter(m=>!departed.includes(m.user_id)))}catch{}finally{running=false;if(queued&&live){queued=false;void refresh()}}};void refresh();const c=production.channel('voice-roster-'+room.id+'-'+uid).on('postgres_changes',{event:'*',schema:'public',table:'student_rooms_v3',filter:'id=eq.'+room.id},()=>void refresh()).on('postgres_changes',{event:'*',schema:'public',table:'student_rooms_v3_members',filter:'room_id=eq.'+room.id},()=>void refresh()).on('postgres_changes',{event:'*',schema:'public',table:'student_rooms_v3_mic_requests',filter:'room_id=eq.'+room.id},()=>void refresh()).subscribe(status=>{if(status==='SUBSCRIBED')void refresh()});const beat=async()=>{try{const member=await heartbeatVoiceRoom(room.id);if(!live)return;if(!member){notice('انتهت عضويتك في الغرفة.');leaveRef.current();return}void refresh()}catch{}};const timer=window.setInterval(beat,30000);const fast=()=>{if(document.visibilityState==='visible')void beat()};document.addEventListener('visibilitychange',fast);return()=>{live=false;clearInterval(timer);document.removeEventListener('visibilitychange',fast);void production.removeChannel(c)}},[room.id,uid,notice])
 const refreshMods=useCallback(async()=>{try{const rows=await listRoomModerators(room.id);if(mounted.current){setMods(rows);setModsError(false)}}catch{if(mounted.current)setModsError(true)}},[room.id])
 useEffect(()=>{if(!owner||!moderatorsOpen)return;void refreshMods();const channel=production.channel('voice-room-mods-'+room.id).on('postgres_changes',{event:'*',schema:'public',table:'student_rooms_v3_moderators',filter:'room_id=eq.'+room.id},()=>void refreshMods()).subscribe();return()=>{void production.removeChannel(channel)}},[owner,moderatorsOpen,room.id,refreshMods])
 useEffect(()=>{if(target){const current=members.find(m=>m.user_id===target.user_id);if(!current||!canControl(current))setTarget(null);else if(current.muted!==target.muted||current.is_moderator!==target.is_moderator)setTarget(current)}},[members,staff,target])
 useEffect(()=>{let live=true;setTextReady(false);setPresent(null);previousPresence.current=null;const c=production.channel(voiceTopic(room),{config:{private:true,presence:{key:uid}}}).on('broadcast',{event:'chat'},e=>{const m=e.payload as RoomMessage;if(!live||!m||typeof m.id!=='string'||typeof m.user_id!=='string'||typeof m.body!=='string'||m.body.length>1500)return;setChat(old=>old.some(x=>x.id===m.id)?old:[...old.slice(-99),m])}).on('broadcast',{event:'gift_changed'},()=>{if(live)window.dispatchEvent(new CustomEvent('student-room-gift-changed',{detail:{roomId:room.id}}))}).on('presence',{event:'sync'},()=>{if(!live)return;const next=new Set(Object.keys(c.presenceState()));previousPresence.current=next;setPresent(next) }).subscribe(async status=>{if(!live)return;setTextReady(status==='SUBSCRIBED');if(status==='SUBSCRIBED')await c.track({user_id:uid,name:entered.member.display_name})});return()=>{live=false;void production.removeChannel(c)}},[room.id,room.channel_epoch,uid])
 const micAllowed=()=>{const member=meRef.current;return mounted.current&&!closing.current&&!!member&&member.seat!=null&&!member.muted}
 const syncSeat=(voice:Room)=>{
  const member=meRef.current,key=String(member?.seat??'none')+':'+String(!!member?.muted),previous=seatSyncPending.current
  if(previous?.voice===voice&&previous.key===key)return previous.promise
  const promise=(async()=>{if(previous?.voice===voice)await previous.promise.catch(()=>{});if(lk.current!==voice||closing.current)throw Error('voice_cancelled');return voiceAction<{applied:boolean;can_publish:boolean}>('seat_sync',room.id)})()
  seatSyncPending.current={voice,key,promise};void promise.finally(()=>{if(seatSyncPending.current?.promise===promise)seatSyncPending.current=null}).catch(()=>{})
  return promise
 }
 async function openMicrophone(voice:Room){
  if(micOp.current){await micOp.current.catch(()=>{});if(!micWanted.current||lk.current!==voice||actualRoomMic(voice))return}
  const ticket=++micEpoch.current,valid=()=>lk.current===voice&&voice.state===ConnectionState.Connected&&micAllowed()&&micWanted.current&&micEpoch.current===ticket
  if(!valid())return
  setMicPending(true)
  const work=(async()=>{
   try{
    await ensureRoomMicPermission(voice,()=>syncSeat(voice),valid)
    if(!valid())return
    const publication=await voice.localParticipant.setMicrophoneEnabled(true,roomAudioCapture,roomAudioPublish)
    if(!valid()){await voice.localParticipant.setMicrophoneEnabled(false).catch(()=>{});return}
    if(!publication||!actualRoomMic(voice))throw Error('voice_publish_failed')
    if(mounted.current)setMic(true)
   }catch(e){
    if(valid()){micWanted.current=false;setMic(false);notice(roomError(e));await voice.localParticipant.setMicrophoneEnabled(false).catch(()=>{})}
   }finally{if(mounted.current&&micEpoch.current===ticket)setMicPending(false)}
  })()
  micOp.current=work;try{await work}finally{if(micOp.current===work)micOp.current=null}
 }
 function retryVoice(){attempts.current=0;transport.current=nextVoicePath(transport.current);setVoiceError('');setRetry(x=>x+1)}
 useEffect(()=>{
  let live=true,failed=false,initial=true,terminal=false;let timer:number|undefined,watchdog:number|undefined,stableTimer:number|undefined
  const abort=new AbortController(),path=transport.current,voice=new Room({adaptiveStream:false,dynacast:false,audioCaptureDefaults:roomAudioCapture,publishDefaults:roomAudioPublish}),receiver=new RoomAudioReceiver(()=>audioHost.current,blocked=>{if(valid()&&!listenMutedRef.current)setAudioBlocked(blocked)},()=>{if(valid()&&voice.state===ConnectionState.Connected)recover()})
  receiverRef.current=receiver;receiver.setMuted(listenMutedRef.current);setAudioRoute('media')
  lk.current=voice;setVoicePath(path);setConnected(false);setVoiceError('');setMic(false);setMicPending(false);setVoicePhase(navigator.onLine?(attempts.current?'reconnecting':'connecting'):'offline')
  function clearWatch(){clearTimeout(watchdog);watchdog=undefined}
  function valid(){return live&&!closing.current&&lk.current===voice}
  function recover(){
   if(!valid()||terminal||failed)return;failed=true;clearWatch();clearTimeout(stableTimer);setConnected(false);setMic(false);setLiveMics(new Set());setSpeakers(new Set())
   if(!navigator.onLine){setVoicePhase('offline');return}
   if(attempts.current>=3){setVoicePhase('error');setVoiceError('تعذّر اتصال الصوت. جرّب إعادة الاتصال أو تحقق من الشبكة.');return}
   attempts.current++;transport.current=nextVoicePath(path);setVoicePhase('reconnecting');setVoiceError('')
   timer=window.setTimeout(()=>{if(valid())setRetry(x=>x+1)},attempts.current===1?300:Math.min(2000,attempts.current*500))
  }
  function armWatch(ms:number){if(watchdog!==undefined)return;watchdog=window.setTimeout(()=>{watchdog=undefined;if(valid()&&voice.state!==ConnectionState.Connected)recover()},ms)}
  function mics(){if(valid())setLiveMics(new Set([...voice.remoteParticipants.values()].filter(p=>p.isMicrophoneEnabled).map(p=>p.identity)))}
  function micStatus(){if(valid())setMic(actualRoomMic(voice))}
  function reconcile(){if(valid()&&voice.state===ConnectionState.Connected){receiver.reconcile(voice);mics()}}
  function attach(track:RemoteTrack,publication:RemoteTrackPublication,_p:RemoteParticipant){if(valid()){receiver.attach(track,publication);mics()}}
  function detach(track:RemoteTrack){receiver.detach(track);mics()}
  function playback(){if(!valid())return;void voice.startAudio().then(()=>{if(valid()){receiver.afterStart();setAudioBlocked(receiver.route==='media'&&!voice.canPlaybackAudio)}}).catch(()=>{if(valid()){receiver.afterStart();if(!listenMutedRef.current&&receiver.route==='media')setAudioBlocked(true)}})}
  const audioWatch=window.setInterval(()=>{reconcile();if(valid()&&voice.state===ConnectionState.Connected&&!failed)void receiver.checkInbound(voice)},2000)
  const visible=()=>{if(document.visibilityState==='visible'){reconcile();if(!listenMutedRef.current){if(receiver.route==='media')playback();else receiver.afterStart()}}}
  document.addEventListener('visibilitychange',visible)
  function settled(){
   if(!valid()||failed)return;initial=false;clearWatch();setConnected(true);setVoicePhase('connected');setVoiceError('');setAudioBlocked(!voice.canPlaybackAudio);mics();micStatus()
   clearTimeout(stableTimer);stableTimer=window.setTimeout(()=>{if(valid()&&voice.state===ConnectionState.Connected)attempts.current=0},30000)
   // Try listening independently. Never wait for autoplay before opening a mic.
   reconcile();playback()
   if(micWanted.current&&micAllowed()&&!actualRoomMic(voice))void openMicrophone(voice)
  }
  voice.on(RoomEvent.TrackSubscribed,attach).on(RoomEvent.TrackUnsubscribed,detach)
   .on(RoomEvent.TrackPublished,reconcile).on(RoomEvent.TrackUnpublished,reconcile).on(RoomEvent.TrackSubscriptionFailed,reconcile).on(RoomEvent.TrackSubscriptionPermissionChanged,reconcile)
   .on(RoomEvent.TrackMuted,()=>{reconcile();micStatus()}).on(RoomEvent.TrackUnmuted,()=>{reconcile();micStatus()})
   .on(RoomEvent.ParticipantConnected,reconcile).on(RoomEvent.ParticipantDisconnected,reconcile)
   .on(RoomEvent.ActiveSpeakersChanged,(p:Participant[])=>{if(valid())setSpeakers(new Set(p.map(x=>x.identity)))})
   .on(RoomEvent.AudioPlaybackStatusChanged,()=>{if(valid()){receiver.afterStart();if(receiver.route==='media'&&!listenMutedRef.current)setAudioBlocked(!voice.canPlaybackAudio)}})
   .on(RoomEvent.ConnectionStateChanged,state=>{if(!valid()||failed)return;if(state===ConnectionState.Connected){settled()}else if(state===ConnectionState.Reconnecting){setConnected(false);setVoicePhase('reconnecting');setMic(false);armWatch(12000)}else if(state===ConnectionState.SignalReconnecting){setVoicePhase('reconnecting');armWatch(12000)}})
   .on(RoomEvent.Reconnected,settled)
   .on(RoomEvent.Disconnected,reason=>{if(!valid()||failed)return;if(terminalVoiceDisconnect(reason)){terminal=true;clearWatch();setConnected(false);setMic(false);setVoicePhase('error');micWanted.current=false;setVoiceError(reason===DisconnectReason.DUPLICATE_IDENTITY?'الغرفة مفتوحة من جهاز آخر.':'انقطع الاتصال بالغرفة. أعد الدخول إذا كنت مخولاً.');return}if(!initial)recover()})
   .on(RoomEvent.ParticipantPermissionsChanged,(_previous,participant)=>{if(!valid()||participant!==voice.localParticipant)return;if(voice.localParticipant.permissions?.canPublish===false&&voice.localParticipant.isMicrophoneEnabled){micWanted.current=false;micEpoch.current++;setMicPending(false);void voice.localParticipant.setMicrophoneEnabled(false).catch(()=>{})}micStatus()})
   .on(RoomEvent.LocalTrackPublished,micStatus).on(RoomEvent.LocalTrackUnpublished,micStatus)
   .on(RoomEvent.MediaDevicesError,()=>{if(valid()&&micWanted.current&&!actualRoomMic(voice)){setMic(false);notice('تعذر الوصول إلى الميكروفون. تحقق من الإذن ثم أعد المحاولة.')}})
  function online(){if(!valid()||terminal)return;if(voice.state===ConnectionState.Connected&&!failed){settled();return}clearTimeout(timer);if(failed||!initial){attempts.current=0;transport.current=nextVoicePath(path);setRetry(x=>x+1)}}
  function offline(){if(valid()){setVoicePhase('offline');setConnected(false);setMic(false)}}
  window.addEventListener('online',online);window.addEventListener('offline',offline)
  void(async()=>{
   try{
    await disconnecting.current.catch(()=>{});if(!valid())return
    if(!navigator.onLine){recover();return}
    armWatch(20000)
    const data=await voiceAction<VoiceToken>('token',room.id,undefined,abort.signal);if(!valid()||failed)return
    await voice.connect(data.url,data.token,voiceConnectionOptions(path))
    if(!valid()||failed){void voice.disconnect();return}
    if(initial)settled()
   }catch(e){
    if(!valid()||failed)return
    const msg=String((e as Error)?.message||'');if(msg.includes('audio_capacity_reached')){terminal=true;notice(roomError(e));leaveRef.current()}
    else if(/access_denied|auth_required|not authenticated/.test(msg)){terminal=true;clearWatch();setVoicePhase('error');setVoiceError(roomError(e))}
    else recover()
   }
  })()
  return()=>{live=false;abort.abort();clearTimeout(timer);clearWatch();clearTimeout(stableTimer);window.removeEventListener('online',online);window.removeEventListener('offline',offline);micEpoch.current++;seatSyncPending.current=null;if(lk.current===voice)lk.current=null;disconnecting.current=Promise.race([voice.disconnect().catch(()=>{}),waitVoice(2500)]);clearInterval(audioWatch);document.removeEventListener('visibilitychange',visible);receiver.close();if(receiverRef.current===receiver)receiverRef.current=null}
 },[room.id,retry])
 useEffect(()=>{
  const voice=lk.current
  const before=previousSeat.current;previousSeat.current=me?.seat??null
  if(me?.muted||me?.seat==null){micWanted.current=false;micEpoch.current++;setMic(false);setMicPending(false);if(voice?.localParticipant.isMicrophoneEnabled)void voice.localParticipant.setMicrophoneEnabled(false).catch(()=>{});if(connected&&voice&&before!=null&&me?.seat==null)void syncSeat(voice).catch(()=>{});return}
  if(connected&&voice){if(!voice.localParticipant.permissions?.canPublish)void syncSeat(voice).catch(()=>{});if(micWanted.current&&!actualRoomMic(voice))void openMicrophone(voice)}
 },[me?.muted,me?.seat,connected,room.id])
 useEffect(()=>{if(chatHost.current)chatHost.current.scrollTop=chatHost.current.scrollHeight},[chat])
 useEffect(()=>{let frame=0;const adjust=()=>{if(document.activeElement!==composeRef.current)return;window.cancelAnimationFrame(frame);frame=window.requestAnimationFrame(()=>{if(chatHost.current)chatHost.current.scrollTop=chatHost.current.scrollHeight})};window.addEventListener('resize',adjust);window.visualViewport?.addEventListener('resize',adjust);return()=>{window.cancelAnimationFrame(frame);window.removeEventListener('resize',adjust);window.visualViewport?.removeEventListener('resize',adjust)}},[])
 useEffect(()=>registerMobileBack(()=>{if(target){setTarget(null);return true}if(moderatorsOpen){setModeratorsOpen(false);return true}if(settings){setSettings(false);return true}if(peopleOpen){setPeopleOpen(false);return true}leaveRef.current();return true},80),[target,settings,peopleOpen,moderatorsOpen])
 async function action(fn:()=>Promise<unknown>){if(locked.current)return;locked.current=true;setBusy(true);try{await fn()}catch(e){notice(roomError(e))}finally{locked.current=false;if(mounted.current)setBusy(false)}}
 async function claim(seat:number|null){await action(async()=>{if(!me)return;if(seat===null){micWanted.current=false;micEpoch.current++;setMicPending(false);if(lk.current?.localParticipant.isMicrophoneEnabled)await lk.current.localParticipant.setMicrophoneEnabled(false);setMic(false)}const updated=await seatVoiceRoom(room.id,seat);if('pending' in updated){setRequests(old=>[...old.filter(x=>x.user_id!==uid),{room_id:room.id,user_id:uid,seat:updated.seat,created_at:new Date().toISOString()}]);notice('تم إرسال طلب الصعود إلى مالك الغرفة.');return}rosterEdit.current++;setMembers(old=>old.map(x=>x.user_id===uid?updated:x));setRequests(old=>old.filter(x=>x.user_id!==uid))})}
 async function toggleMic(){const voice=lk.current;if(!voice||!connected||!micAllowed()||micPending)return;if(!listenMutedRef.current&&receiverRef.current?.route==='media')void voice.startAudio().catch(()=>{}).finally(()=>receiverRef.current?.afterStart());if(micWanted.current||actualRoomMic(voice)){micWanted.current=false;micEpoch.current++;setMicPending(false);setMic(false);await voice.localParticipant.setMicrophoneEnabled(false).catch(e=>notice(roomError(e)));return}micWanted.current=true;await openMicrophone(voice)}
 async function enableAudio(){const voice=lk.current,receiver=receiverRef.current;if(!voice||!receiver)return;try{receiver.reconcile(voice);if(receiver.route==='media')await voice.startAudio();receiver.afterStart();setAudioBlocked(receiver.route==='media'&&!voice.canPlaybackAudio)}catch{if(receiver===receiverRef.current){receiver.afterStart();notice('اضغط مجدداً لتفعيل الصوت.')}}}
 async function toggleListening(){
   const next=audioBlocked?false:!listenMutedRef.current;listenMutedRef.current=next;setListenMuted(next);receiverRef.current?.setMuted(next)
   if(!next)await enableAudio()
 }
 async function repairListening(){
   const receiver=receiverRef.current,voice=lk.current;if(!receiver||!voice)return
   receiver.reconcile(voice);const ok=await receiver.alternate();if(receiverRef.current!==receiver)return
   setAudioRoute(receiver.route);if(ok){setAudioBlocked(false);if(receiver.route==='media'&&!listenMutedRef.current)await enableAudio();notice(receiver.route==='webAudio'?'تم تفعيل المسار البديل للسماع.':'تم تفعيل مسار السماع الأساسي.')}else{notice('تعذر تفعيل المسار البديل. أعد اتصال الصوت إذا استمرت المشكلة.');await enableAudio()}
 }
 async function send(e:FormEvent){e.preventDefault();const field=composeRef.current,body=(field?.value??draft).trim();if(!body||sending.current||unsent)return;if(body.length>500){notice('الرسالة طويلة؛ الحد 500 حرف.');return}sending.current=true;setTextSending(true);if(field)field.value='';setDraft('');try{const sent=await sendRoomText(room.id,body);if(!sent?.id)throw Error('تعذر تأكيد الرسالة');if(mounted.current)setChat(old=>old.some(m=>m.id===sent.id)?old:[...old.slice(-99),sent])}catch(e){if(mounted.current){setUnsent(body);notice(roomError(e))}}finally{sending.current=false;if(mounted.current)setTextSending(false)}}
 function recoverText(){const field=composeRef.current;if(!unsent)return;const current=field?.value??draft;const next=current?unsent+'\n'+current:unsent;if(next.length>500){notice('احفظ النص الحالي أو اختصره أولاً لاستعادة الرسالة السابقة.');return}setDraft(next);if(field){field.value=next;field.focus()}setUnsent('')}
 async function moderation(kind:'kick'|'mute'|'unmute'){if(!target||!canControl(target))return;await action(async()=>{const r=await voiceAction<{applied:boolean}>(kind,room.id,target.user_id);if(r.applied===false)throw Error('voice unavailable');setTarget(null)})}
 const host=members.find(x=>x.user_id===room.created_by)
 const publicHost=usePublicRoomHost(room.created_by,!host)
 const hostName=host?.display_name||publicHost?.full_name||publicHost?.username||room.owner_name
 const hostAvatar=host?.avatar_url||publicHost?.avatar_url||room.owner_avatar_url
 const onlineMembers=members.filter(m=>m.user_id===uid||!m.expires_at||Date.parse(m.expires_at)>Date.now());const listeners=onlineMembers.filter(x=>x.seat==null);const myRequest=requests.find(x=>x.user_id===uid)
 // One bounded batch per distinct roster, not per seat/message. Server verifies cosmetic visibility.
 const accountIds=[...new Set([...onlineMembers.map(m=>m.user_id),...(hostName?[room.created_by]:[]),...(moderatorsOpen?mods.map(m=>m.user_id):[])])]
 const decorations=useCosmeticNames(accountIds),levels=useRoomXp(accountIds)
 const named=(id:string,name:string,size=12)=><span className="vr-account-name" title={name}><AccountName userId={id} name={name} decoration={decorations[id]} size={size}/><VerificationLevel xp={levels[id]}/></span>
 const avatar=(id:string,name:string,url?:string|null)=><CosmeticFrame decoration={decorations[id]}><ChromeAvatar name={name} src={imageUrl(url)}/></CosmeticFrame>

 return <section className="vr-stage vr-premium-stage" dir="rtl" data-room-theme={validTheme(room.background_theme)}>
 <header className="vr-stage-head"><div className="vr-title">{avatar(room.created_by,hostName||room.name,hostAvatar)}<span className="vr-title-details"><div className="vr-title-caption"><strong>{room.name}</strong><RoomNumberBadge room={room}/></div>{hostName&&<div className="vr-owner-name">{named(room.created_by,hostName,13)}</div>}<small>{room.is_private?<Lock size={12}/>:<Radio size={12}/>} {room.is_private?'غرفة خاصة':'غرفة عامة'}</small></span></div><button className="vr-people-counter" type="button" onClick={()=>setPeopleOpen(true)} aria-label="المتواجدون"><Users size={19}/><span><b>{onlineMembers.length}/25</b><small>الآن</small></span></button>{owner&&<button type="button" aria-label="إعدادات الغرفة" onClick={()=>{setNewName(room.name);setNewPrivate(room.is_private);setNewPassword('');setSettings(true)}}><Settings2 size={20}/></button>}<button className="vr-exit-control" type="button" aria-label="مغادرة الغرفة" onClick={leave}><DoorOpen size={20}/></button></header>
 <div className="vr-connection" role="status"><span className={connected?'online':''}/>{voicePhase==='connected'?(voicePath==='relay'?'الصوت متصل · مسار احتياطي':'الصوت متصل'):voicePhase==='offline'?'بانتظار الإنترنت':voicePhase==='error'?'الصوت غير متصل':voicePhase==='reconnecting'?'إعادة اتصال الصوت…':'جاري اتصال الصوت'}{!textReady&&' · جارٍ ربط استقبال الدردشة'}</div>
 {voiceError&&<div className="vr-stage-alert" role="alert">{voiceError}<button onClick={retryVoice}>إعادة الاتصال</button></div>}
 
 <div className="vr-seats" aria-label="مقاعد الصوت">{Array.from({length:12},(_,i)=>{const m=onlineMembers.find(x=>x.seat===i),reserved=onlineMembers.some(x=>x.seat===i),active=m&&speakers.has(m.audio_identity);return m?<div className="vr-seat" key={i}><button type="button" className={'vr-seat-circle '+(active?'speaking ':'')+(m.is_owner?'vr-owner-seat':'')} disabled={!canControl(m)||busy} onClick={()=>setTarget(m)} aria-label={m.display_name+(active?' · يتحدث':'')}>{m.is_owner&&<Crown className="vr-seat-crown" size={15} aria-hidden="true"/>}{avatar(m.user_id,m.display_name,m.avatar_url)}<span className="vr-mic-badge">{m.muted||(m.user_id===uid?!mic:!liveMics.has(m.audio_identity))?<MicOff size={12}/>:<Mic size={12}/>}</span></button><div className="vr-seat-name">{named(m.user_id,m.display_name)}</div>{m.is_owner?<em>المالك</em>:m.is_moderator?<em>مشرف</em>:null}</div>:<div key={i} className="vr-seat"><button type="button" className="vr-seat-circle vr-vacant" onClick={()=>void claim(i)} disabled={busy||!me||me.muted||!!myRequest||reserved} aria-label={'الجلوس في المقعد '+(i+1)}><MicOff size={25}/></button><small>{myRequest?.seat===i?'طلب معلّق':reserved?'إعادة الاتصال':'مقعد '+(i+1)}</small></div>})}</div>
 <div className="vr-stage-bottom"><div className="vr-audience" aria-label="أدوات الغرفة"><div className="vr-tools-scroll">
    {games&&<RoomGameControls config={games} uid={uid} notice={notice} connected={connected} mic={mic} micDisabled={!connected||me?.seat==null||me.muted||busy||micPending} onMic={()=>void toggleMic()}/>}
    {listeners.length>0&&<button type="button" className="vr-listener-control" onClick={()=>setPeopleOpen(true)}><Users size={18}/><span>{listeners.length} مستمع</span></button>}
    {me?.seat!=null&&<button type="button" className="vr-seat-leave" disabled={busy} onClick={()=>void claim(null)}><ArrowDownCircle size={19}/><span>ترك المقعد</span></button>}
    {myRequest&&<button type="button" className="vr-seat-leave" disabled={busy} onClick={()=>void claim(null)}><X size={18}/><span>إلغاء طلب الصعود</span></button>}
    {staff&&requests.some(r=>{const p=members.find(m=>m.user_id===r.user_id);return !!p&&canControl(p)})&&<button type="button" className="vr-mic-requests" onClick={()=>setPeopleOpen(true)}><Clock3 size={19}/><span>طلبات الصعود ({requests.length})</span></button>}
    <button type="button" className={'vr-audio-control '+(audioBlocked?'vr-audio-needed':'')} disabled={!connected} aria-label={audioBlocked?'تفعيل السماع':listenMuted?'تفعيل سماع الغرفة':'كتم سماع الغرفة'} aria-pressed={connected&&!audioBlocked&&!listenMuted} onClick={()=>void toggleListening()}>{audioBlocked||listenMuted?<VolumeX size={20}/>:<Volume2 size={20}/>}<span>{audioBlocked?'تفعيل السماع':listenMuted?'السماع مكتوم':'السماع'}</span></button>
    <button type="button" className="vr-audio-control" disabled={!connected} onClick={()=>void repairListening()} aria-label="تبديل مسار السماع"><AudioLines size={20}/><span>{audioRoute==='webAudio'?'السماع البديل':'إصلاح السماع'}</span></button>
    </div>{giftsEnabled&&<RoomGifts roomId={room.id} me={uid} members={onlineMembers.map(m=>({id:m.user_id,name:m.display_name}))} notice={notice}/>}
 </div><div className="vr-chat" ref={chatHost} role="log" aria-live="polite">{chat.map(m=><div key={m.id} className={'vr-bubble '+(m.user_id===uid?'vr-own-bubble':'')}>{avatar(m.user_id,m.display_name,members.find(x=>x.user_id===m.user_id)?.avatar_url)}<div className="vr-bubble-text"><div className="vr-bubble-name">{named(m.user_id,m.display_name)}</div><div className="vr-bubble-body" dir="auto">{m.body}</div></div></div>)}{!chat.length&&<p>ابدأ المحادثة مع المتواجدين.</p>}</div></div>
 {micPending&&<div className="vr-mic-pending" role="status">جارٍ تفعيل الميكروفون…</div>}
 {unsent&&<div className="vr-chat-unsent" role="status">تعذر تأكيد إرسال الرسالة <button type="button" onClick={recoverText}>استعادة النص</button><button type="button" onClick={()=>setUnsent('')}>تجاهل</button></div>}
 <form className="vr-compose" onSubmit={send}><button type="button" disabled={!connected||me?.seat==null||me.muted||busy||micPending} onClick={()=>void toggleMic()} aria-label={mic?'كتم الميكروفون':'فتح الميكروفون'}>{mic?<Mic/>:<MicOff/>}</button><StableTextarea ref={composeRef} value={draft} rows={1} maxLength={500} dir="auto" placeholder="اكتب للغرفة…" onInput={e=>setDraft(e.currentTarget.value)} aria-label="رسالة للغرفة" onFocus={()=>window.requestAnimationFrame(()=>{if(chatHost.current)chatHost.current.scrollTop=chatHost.current.scrollHeight})}/><button type="submit" disabled={textSending||!!unsent} aria-label="إرسال"><Send size={20}/></button></form>
 <RoomInvitePrompt enabled={invitationsEnabled} room={room} uid={uid} members={onlineMembers} speakers={speakers} liveMics={liveMics} mic={mic} connected={connected} covered={!!(settings||peopleOpen||target||moderatorsOpen)} notice={notice}/>
 <div ref={audioHost} className="vr-audio-media" aria-hidden="true"/>
 {peopleOpen&&<div className="vr-dialog" onClick={()=>setPeopleOpen(false)}><section onClick={e=>e.stopPropagation()}><header><h3>المتواجدون ({members.length}/25)</h3><button aria-label="إغلاق" onClick={()=>setPeopleOpen(false)}><X/></button></header>{staff&&requests.filter(r=>{const p=members.find(m=>m.user_id===r.user_id);return !!p&&canControl(p)}).map(r=><div className="vr-request" key={r.user_id}><strong>{named(r.user_id,members.find(m=>m.user_id===r.user_id)?.display_name||'عضو')} · مقعد {r.seat+1}</strong><button disabled={busy} onClick={()=>void action(async()=>{const result=await voiceAction<{applied:boolean}>('approve_mic',room.id,r.user_id);if(result.applied===false)throw Error('voice unavailable');setRequests(old=>old.filter(x=>x.user_id!==r.user_id))})}>قبول</button><button disabled={busy} onClick={()=>void action(async()=>{const result=await voiceAction<{applied:boolean}>('decline_mic',room.id,r.user_id);if(result.applied===false)throw Error('voice unavailable');setRequests(old=>old.filter(x=>x.user_id!==r.user_id))})}>رفض</button></div>)}{onlineMembers.map(m=><button className="vr-member" key={m.user_id} disabled={!canControl(m)} onClick={()=>{setPeopleOpen(false);setTarget(m)}}>{avatar(m.user_id,m.display_name,m.avatar_url)}<span className="vr-member-details">{named(m.user_id,m.display_name,14)}<small>{m.is_owner?'مالك':m.is_moderator?'مشرف':m.seat==null?'مستمع':'متحدث'}</small></span></button>)}</section></div>}
 {target&&canControl(target)&&<div className="vr-dialog" onClick={()=>setTarget(null)}><section onClick={e=>e.stopPropagation()}><header><h3>{named(target.user_id,target.display_name,15)}</h3><button aria-label="إغلاق" onClick={()=>setTarget(null)}><X/></button></header><button className="vr-action" disabled={busy} onClick={()=>void moderation(target.muted?'unmute':'mute')}><VolumeX/> {target.muted?'السماح بالميكروفون':'كتم الصوت'}</button>{owner&&<button className="vr-action" disabled={busy} onClick={()=>void action(async()=>{const updated=await setRoomModerator(room.id,target.user_id,!target.is_moderator);if(updated)setMembers(old=>old.map(x=>x.user_id===updated.user_id?updated:x));setTarget(null)})}><Shield/> {target.is_moderator?'إزالة الإشراف':'تعيين مشرف'}</button>}<button className="vr-action vr-danger" disabled={busy} onClick={()=>void moderation('kick')}><DoorOpen/> طرد العضو</button></section></div>}
 {settings&&owner&&<div className="vr-dialog" onClick={()=>!busy&&setSettings(false)}><form onClick={e=>e.stopPropagation()} onSubmit={e=>{e.preventDefault();void action(async()=>{const next=await updateVoiceRoom(room.id,newName,newPassword||null,newPrivate);setRoom(next);setSettings(false)})}}><header><h3>إعدادات الغرفة</h3><button type="button" aria-label="إغلاق" onClick={()=>setSettings(false)}><X/></button></header><div className="vr-cover-settings"><RoomCover room={room}/><label className="vr-cover-pick"><ImagePlus size={18}/> تغيير صورة الغرفة<input type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" disabled={busy} onChange={e=>{const file=e.target.files?.[0];e.currentTarget.value='';if(file)void action(async()=>{setRoom(await uploadRoomCover(room,uid,file));notice('تم تحديث صورة الغرفة.')})}}/></label>{room.cover_path&&<button type="button" disabled={busy} onClick={()=>void action(async()=>{setRoom(await removeRoomCover(room,uid));notice('تم إزالة الصورة.')})}>إزالة صورة الغرفة</button>}</div>{room.background_theme!==undefined&&<fieldset className="vr-theme-picker"><legend>خلفية الغرفة</legend><small>تتغير الخلفية لجميع المتواجدين عند اختيارها.</small><div>{roomThemes.map(t=><button type="button" key={t.key} data-room-theme={t.key} aria-pressed={validTheme(room.background_theme)===t.key} aria-label={t.label} disabled={busy} onClick={()=>void action(async()=>{setRoom(await setRoomBackground(room.id,t.key));notice('تم تحديث خلفية الغرفة للجميع.')})}><span aria-hidden="true"/><b>{t.label}</b></button>)}</div></fieldset>}<button type="button" className="vr-action" onClick={()=>{setSettings(false);setModeratorsOpen(true)}}><Shield size={18}/> إدارة المشرفين</button><label>الاسم<StableInput required maxLength={80} value={newName} onChange={e=>setNewName(e.target.value)}/></label><label className="vr-check"><input type="checkbox" checked={newPrivate} onChange={e=>setNewPrivate(e.target.checked)}/> غرفة خاصة</label>{newPrivate&&<label>كلمة مرور جديدة<StableInput type="password" minLength={4} maxLength={128} required={!room.is_private} value={newPassword} onChange={e=>setNewPassword(e.target.value)}/></label>}<label className="vr-check"><input type="checkbox" checked={room.mic_approval_required} disabled={busy} onChange={e=>{const required=e.target.checked;void action(async()=>{setRoom(await setMicPolicy(room.id,required))})}}/> طلب موافقة المالك للصعود</label><button disabled={busy} className="vr-primary">حفظ</button><button type="button" className="vr-action vr-danger" disabled={busy} onClick={()=>void action(async()=>{if(!window.confirm('إغلاق الغرفة لجميع الأعضاء؟'))return;const r=await voiceAction<{applied:boolean}>('close',room.id);if(r.applied===false)throw Error('voice unavailable');leaveRef.current()})}>إغلاق الغرفة للجميع</button></form></div>}
 {moderatorsOpen&&owner&&<div className="vr-dialog" onClick={()=>!busy&&setModeratorsOpen(false)}><section onClick={e=>e.stopPropagation()}><header><h3>المشرفون ({mods.length}/5)</h3><button type="button" aria-label="إغلاق" onClick={()=>setModeratorsOpen(false)}><X/></button></header><p>اختر عضواً متواجداً لتعيينه. يستطيع المشرف تنظيم الميكروفونات وطرد الأعضاء فقط.</p>{modsError&&<button type="button" onClick={()=>void refreshMods()}>تعذر جلب القائمة · إعادة المحاولة</button>}{mods.map(m=><div className="vr-request" key={m.user_id}><strong>{named(m.user_id,m.display_name||members.find(x=>x.user_id===m.user_id)?.display_name||('مشرف '+m.user_id.slice(0,8)))}</strong><button type="button" disabled={busy} onClick={()=>void action(async()=>{const updated=await setRoomModerator(room.id,m.user_id,false);if(updated)setMembers(old=>old.map(x=>x.user_id===updated.user_id?updated:x));await refreshMods()})}>إزالة</button></div>)}{onlineMembers.filter(m=>!m.is_owner&&!m.is_moderator&&m.user_id!==uid&&!mods.some(x=>x.user_id===m.user_id)).map(m=><div className="vr-request" key={m.user_id}><strong>{named(m.user_id,m.display_name)}</strong><button type="button" disabled={busy||mods.length>=5} onClick={()=>void action(async()=>{const updated=await setRoomModerator(room.id,m.user_id,true);if(updated)setMembers(old=>old.map(x=>x.user_id===updated.user_id?updated:x));await refreshMods()})}>تعيين مشرف</button></div>)}{!mods.length&&!onlineMembers.some(m=>!m.is_owner&&m.user_id!==uid)&&!modsError&&<p>لا يوجد أعضاء متاحون للتعيين الآن.</p>}</section></div>}
 </section>
}

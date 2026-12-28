import {useEffect,useRef,useState} from 'react'
import {Mic,Send,X} from 'lucide-react'
import {registerMobileBack} from './mobileBack'
import {voiceAction,roomError,type VoiceRoom,type VoiceMember} from './roomsApi'

type Props={enabled:boolean;room:VoiceRoom;uid:string;members:VoiceMember[];speakers:Set<string>;liveMics:Set<string>;mic:boolean;connected:boolean;covered:boolean;notice:(s:string)=>void}
type Result={status:'sent'|'no_recipients'|'cooldown'|'not_enough_speakers'|'not_public_owner'|'unavailable';count:number}
const seen=new Set<string>()
function offered(key:string){
 if(seen.has(key))return true
 try{return sessionStorage.getItem(key)==='1'}catch{return false}
}
function markOffered(key:string){
 if(seen.size>=100)seen.delete(seen.values().next().value!)
 seen.add(key);try{sessionStorage.setItem(key,'1')}catch{}
}
export default function RoomInvitePrompt({enabled,room,uid,members,speakers,liveMics,mic,connected,covered,notice}:Props){
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[tick,setTick]=useState(0),sending=useRef(false),heard=useRef(new Map<string,number>()),session=useRef('')
 const me=members.find(m=>m.user_id===uid),key=me?.audio_identity?'student-room-invite:'+room.id+':'+me.audio_identity:''
 const eligible=enabled&&connected&&room.created_by===uid&&!room.is_private&&!!me?.is_owner&&Date.parse(me.expires_at)>Date.now()
 const canTalk=(m:VoiceMember)=>m.seat!==null&&!m.muted&&Date.parse(m.expires_at)>Date.now()&&(m.user_id===uid?mic:liveMics.has(m.audio_identity))
 useEffect(()=>{
  if(key!==session.current){session.current=key;heard.current.clear();setOpen(false)}
  if(!eligible){setOpen(false);heard.current.clear();return}
  // Track actual recent speaker activity rather than counting silent mic seats.
  const now=Date.now(),valid=new Set(members.filter(canTalk).map(m=>m.audio_identity))
  for(const id of speakers)if(valid.has(id))heard.current.set(id,now)
  for(const [id,at] of heard.current)if(!valid.has(id)||now-at>20000)heard.current.delete(id)
  if(!covered&&key&&!offered(key)&&heard.current.size>=3){markOffered(key);setOpen(true)}
 },[eligible,key,members,speakers,liveMics,mic,covered,tick])
 useEffect(()=>{if(!eligible)return;const id=window.setInterval(()=>setTick(n=>n+1),2000);return()=>clearInterval(id)},[eligible])
 const close=()=>{if(!sending.current)setOpen(false)}
 useEffect(()=>registerMobileBack(()=>{if(!open)return false;close();return true},85),[open])
 async function send(){
  if(sending.current||!eligible||!open||heard.current.size<3)return
  sending.current=true;setBusy(true)
  try{
   const result=await voiceAction<Result>('invite',room.id)
   switch(result.status){
    case 'sent':notice('تم إرسال '+result.count+' دعوة لممارسة المحادثة بالإنجليزية.');break
    case 'no_recipients':notice('لا يوجد طلاب نشطون متاحون للدعوة حالياً.');break
    case 'cooldown':notice('أُرسلت دعوة مؤخراً؛ انتظر قبل إرسال دعوة أخرى.');break
    case 'not_enough_speakers':notice('لم يعد ثلاثة متحدثين بالصوت متاحين للدعوة.');break
    default:notice('الدعوة غير متاحة لهذه الغرفة حالياً.')
   }
  }catch(e){notice(roomError(e))}
  finally{sending.current=false;setBusy(false);setOpen(false)}
 }
 if(!open||!eligible||covered)return null
 return <div className="vr-dialog" onClick={close}><section className="vr-invite-dialog" role="alertdialog" aria-modal="true" aria-label="هل تريد دعوة البقية؟" onClick={e=>e.stopPropagation()}><header><Mic size={22}/><h3>هل تريد دعوة البقية؟</h3><button type="button" aria-label="إغلاق دعوة الغرفة" disabled={busy} onClick={close}><X/></button></header><p>أرسل دعوتك لممارسة المحادثة بالإنجليزية إلى ما يصل إلى 25 طالباً نشطاً خارج الغرف، مع اسمك واسم الغرفة.</p><button className="vr-primary" type="button" disabled={busy||heard.current.size<3} onClick={()=>void send()}><Send size={17}/> {busy?'جاري الإرسال…':'نعم، إرسال الدعوة'}</button><button type="button" className="vr-action" disabled={busy} onClick={close}>لا، شكراً</button></section></div>
}

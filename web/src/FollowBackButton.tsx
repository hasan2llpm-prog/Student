import {useEffect,useRef,useState} from 'react'
import {Check,Clock3,UserPlus} from 'lucide-react'
import {changeFollow,getFollowStatus,followChangeEvent,type FollowChange,type FollowStatus} from './followActions'
import './follow-back-button.css'
type Props={me:string;peer:string;notice:(s:string)=>void;label?:string}

export default function FollowBackButton({me,peer,notice,label='متابعة بالمثل'}:Props){
 const [status,setStatus]=useState<FollowStatus|'blocked'|null>(null),[busy,setBusy]=useState(false)
 const current=useRef(''),pending=useRef(false),live=useRef(false),revision=useRef(0)
 const key=me+':'+peer
 current.current=key
 useEffect(()=>{
   live.current=true;pending.current=false;setStatus(null);setBusy(false)
   if(!me||!peer||me===peer)return
   let active=true
   function refresh(){if(pending.current)return;const rev=++revision.current;void getFollowStatus(peer).then(x=>{if(active&&!pending.current&&revision.current===rev)setStatus(x)}).catch(()=>{})}
   function sync(e:Event){const detail=(e as CustomEvent<FollowChange>).detail;if(active&&detail?.me===me&&detail.peer===peer){revision.current++;setStatus(detail.status)}}
   refresh()
   window.addEventListener('focus',refresh);window.addEventListener(followChangeEvent,sync)
   return()=>{active=false;live.current=false;window.removeEventListener('focus',refresh);window.removeEventListener(followChangeEvent,sync)}
 },[me,peer])
 async function press(){
   if(!status||status==='blocked'||pending.current)return
   pending.current=true;revision.current++;setBusy(true)
   try{
     const result=await changeFollow(peer,status,me)
     if(live.current&&current.current===key){if(result.status)setStatus(result.status);else if(result.blocked)setStatus('blocked');notice(result.message)}
   }catch{if(live.current&&current.current===key)notice('تعذر تغيير المتابعة. تحقق من الاتصال.')}
   finally{if(current.current===key){pending.current=false;if(live.current)setBusy(false)}}
 }
 if(!status||status==='blocked'||!me||!peer||me===peer)return null
 return <button type="button" className={'sn-follow-back '+status} disabled={busy} onClick={e=>{e.stopPropagation();void press()}} aria-label={status==='following'?'إلغاء المتابعة':status==='requested'?'إلغاء طلب المتابعة':label}>
   {status==='following'?<Check size={13}/>:status==='requested'?<Clock3 size={13}/>:<UserPlus size={13}/>}
   {busy?'…':status==='following'?'تمت المتابعة':status==='requested'?'تم الطلب':label}
 </button>
}

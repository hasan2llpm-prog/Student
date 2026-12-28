import {useEffect,useRef,useState} from 'react'
import {Bot} from 'lucide-react'
import {production,rpc} from './productionClient'
import {followChangeEvent,getFollowStatus,type FollowChange} from './followActions'
/** This separate action obtains explicit permission; ordinary follow does not. */
export default function EducationBotFollowRequest({me,peer,notice}:{me:string;peer:string;notice:(s:string)=>void}){
 const [allowed,setAllowed]=useState(false),[following,setFollowing]=useState(false),[busy,setBusy]=useState(false),[done,setDone]=useState(false)
 const pending=useRef(false)
 useEffect(()=>{let live=true;setAllowed(false);setFollowing(false);setDone(false);pending.current=false
  void Promise.all([getFollowStatus(peer),production.from('student_preview_flags_v1').select('feature_key,state,launch_at').in('feature_key',['education_bots','education_bot_follow'])]).then(([status,r])=>{
   if(!live)return
   setFollowing(status==='following')
   if(!r.error)setAllowed((r.data??[]).filter(f=>f.state==='active'||f.state==='scheduled'&&Date.parse(f.launch_at||'')<=Date.now()).length===2)
  }).catch(()=>{})
  const onFollow=(e:Event)=>{const d=(e as CustomEvent<FollowChange>).detail;if(d?.me===me&&d.peer===peer){setFollowing(d.status==='following');if(d.status!=='following')setDone(false)}}
  window.addEventListener(followChangeEvent,onFollow)
  return()=>{live=false;window.removeEventListener(followChangeEvent,onFollow)}
 },[me,peer])
 if(!allowed||!following)return null
 const ask=async()=>{if(pending.current||done)return;pending.current=true;setBusy(true);try{
  await rpc('student_education_bot_follow_request_v1',{p_bot:peer});setDone(true);notice('تم طلب متابعة تعليمية متبادلة.')
 }catch{notice('المتابعة المتبادلة متاحة للحسابات العامة فقط عند تفعيل الخدمة.')}finally{pending.current=false;setBusy(false)}}
 return <button type="button" disabled={busy||done} onClick={()=>void ask()}><Bot size={17}/>{busy?'جاري الطلب…':done?'تم طلب المتابعة التعليمية':'اطلب متابعة تعليمية متبادلة'}</button>
}

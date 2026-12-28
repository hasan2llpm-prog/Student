import {useEffect,useRef,useState} from 'react'
import {Trophy} from 'lucide-react'
import {readGameActivityPreference,setGameActivityShared,type GameActivityPreference} from './gameActivity'
import './game-activity.css'

export default function GameActivityConsent({uid,notice}:{uid:string;notice:(s:string)=>void}){
 const [snapshot,setSnapshot]=useState<GameActivityPreference|null>(null)
 const [busy,setBusy]=useState(false),write=useRef<AbortController|null>(null)
 const [error,setError]=useState(false),[refresh,setRefresh]=useState(0)
 useEffect(()=>{
  const controller=new AbortController()
  setError(false);setSnapshot(null)
  void readGameActivityPreference(controller.signal).then(v=>{if(!controller.signal.aborted)setSnapshot(v)}).catch(()=>{if(!controller.signal.aborted)setError(true)})
  return()=>controller.abort()
 },[uid,refresh])
 useEffect(()=>()=>{write.current?.abort();write.current=null},[uid])
 async function toggle(){
  if(!snapshot?.eligible||busy||write.current)return
  const controller=new AbortController();write.current=controller;setBusy(true)
  const timeout=window.setTimeout(()=>controller.abort(),10000)
  try{
   const value=await setGameActivityShared(!snapshot.shared,controller.signal)
   if(write.current!==controller)return
   setSnapshot(value)
   notice(value.shared?'تم تفعيل مشاركة انتصاراتك في شريط الأخبار':'تم إيقاف مشاركة انتصاراتك')
  }catch{
   if(write.current!==controller)return
   notice('تعذر تغيير مشاركة انتصاراتك. تحقق من الاتصال وخصوصية الحساب.')
   setRefresh(n=>n+1)
  }finally{window.clearTimeout(timeout);if(write.current===controller){write.current=null;setBusy(false)}}
 }
 return <section className="gh-activity-consent">
  <Trophy size={20} aria-hidden="true"/>
  <div><strong>مشاركة الانتصارات</strong><small>{snapshot&&!snapshot.eligible?'متاحة للحسابات العامة فقط':'عرض انتصاراتك الموثقة في شريط أخبار الرئيسية'}</small></div>
  {error?<button type="button" onClick={()=>setRefresh(n=>n+1)}>إعادة المحاولة</button>:<button type="button" aria-pressed={snapshot?.shared===true} aria-label="مشاركة انتصاراتي في شريط الأخبار" disabled={!snapshot?.eligible||busy} onClick={()=>void toggle()}>{busy?'…':snapshot?.shared?'مفعّل':'متوقف'}</button>}
 </section>
}

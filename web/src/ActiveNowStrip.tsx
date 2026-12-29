import {useEffect,useState} from 'react'
import {App} from '@capacitor/app'
import type {VerificationFields} from './VerifiedBadge'
import {AccountName,useCosmeticNames} from './StudentCosmetics'
import {production,imageUrl} from './productionClient'
import {isNative} from './mobileRuntime'
import './active-now.css'

export type ActiveNowPeer=VerificationFields&{id:string;username:string;full_name:string|null;avatar_url:string|null;online:true}
export type ActiveNowSection='messages'|'games'

export function useActiveNow(uid:string|undefined,section:ActiveNowSection,enabled:boolean){
 const [rows,setRows]=useState<ActiveNowPeer[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(false),[owner,setOwner]=useState<string|null>(null)
 useEffect(()=>{
  let alive=true,nativeActive=!isNative,serial=0,request:AbortController|null=null,requestTimeout:number|undefined
  setRows([]);setOwner(null);setError(false);setLoading(enabled&&!!uid)
  if(!enabled||!uid)return
  const available=()=>nativeActive&&document.visibilityState==='visible'&&navigator.onLine
  const clear=()=>{serial++;request?.abort();request=null;if(requestTimeout)clearTimeout(requestTimeout);requestTimeout=undefined;if(alive){setRows([]);setError(false);setLoading(false)}}
  async function refresh(){
   if(!alive)return
   if(!available()){clear();return}
   if(request)return
   const ticket=++serial,controller=new AbortController();request=controller
   requestTimeout=window.setTimeout(()=>{if(alive&&request===controller){serial++;request=null;controller.abort();setRows([]);setError(true);setLoading(false)}},8000)
   try{
    const result=await production.rpc('student_preview_active_users_v1',{p_section:section,p_limit:16}).abortSignal(controller.signal)
    if(result.error)throw result.error
    if(alive&&ticket===serial&&available()){
     const data=Array.isArray(result.data)?result.data as ActiveNowPeer[]:[]
     setOwner(uid+':'+section);setRows(data.filter(p=>p?.online===true&&typeof p.id==='string'&&p.id!==uid&&typeof p.username==='string'&&!!p.username).slice(0,16));setError(false)
    }
   }catch{if(alive&&ticket===serial&&available()){setRows([]);setError(true)}}
   finally{if(request===controller){request=null;if(requestTimeout)clearTimeout(requestTimeout);requestTimeout=undefined}if(alive&&ticket===serial)setLoading(false)}
  }
  const update=()=>void refresh()
  const listener=isNative?App.addListener('appStateChange',({isActive})=>{nativeActive=isActive;update()}):null
  if(isNative)void App.getState().then(s=>{if(alive){nativeActive=s.isActive;update()}}).catch(()=>{if(alive){nativeActive=false;clear()}})
  window.addEventListener('online',update);window.addEventListener('offline',update);document.addEventListener('visibilitychange',update)
  const timer=window.setInterval(()=>{if(available())update();else clear()},5000);update()
  return()=>{alive=false;serial++;request?.abort();if(requestTimeout)clearTimeout(requestTimeout);clearInterval(timer);window.removeEventListener('online',update);window.removeEventListener('offline',update);document.removeEventListener('visibilitychange',update);if(listener)void listener.then(h=>h.remove()).catch(()=>{})}
 },[uid,section,enabled])
 return {rows:owner===uid+':'+section?rows:[],loading,error}
}
type Props={uid:string|undefined;section:ActiveNowSection;enabled:boolean;busy?:boolean;excludeIds?:ReadonlySet<string>;onSelect:(p:ActiveNowPeer)=>void|Promise<void>}
export default function ActiveNowStrip({uid,section,enabled,busy=false,excludeIds,onSelect}:Props){
 const {rows:allRows,loading,error}=useActiveNow(uid,section,enabled)
 const rows=excludeIds?allRows.filter(p=>!excludeIds.has(p.id)):allRows
 const decorations=useCosmeticNames(rows.map(p=>p.id),enabled&&!!uid)
 if(!enabled||!uid)return null
 return <section className="student-active-now" dir="rtl" aria-label="نشط الآن">
   <header><span className="student-active-dot" aria-hidden="true"/><strong>نشط الآن</strong><small>{section==='messages'?'ابدأ محادثة':'اختر خصماً للتحدي'}</small></header>
   {rows.length?<div className="student-active-row">{rows.map(p=>{
    const name=p.full_name||p.username;const uri=imageUrl(p.avatar_url)
    return <button key={p.id} type="button" disabled={busy} className="student-active-person" aria-label={(section==='messages'?'مراسلة ':'تحدي ')+name} onClick={()=>void onSelect(p)}>
      <span className="student-active-avatar"><span>{name.slice(0,1)||'S'}</span>{uri&&<img src={uri} alt="" loading="lazy" decoding="async" onError={e=>e.currentTarget.hidden=true}/>}<i className="student-active-dot" aria-label="متصل الآن"/></span>
      <span className="student-active-name"><b><AccountName userId={p.id} name={name} decoration={decorations[p.id]} person={p} size={13}/></b></span>
      <small className="student-active-username" dir="ltr">@{p.username}</small>
    </button>
   })}</div>:<p className="student-active-empty">{loading?'جارٍ تحديث المتصلين…':error?'تعذّر تحديث المتصلين.':!navigator.onLine?'أنت غير متصل.':'لا يوجد مستخدمون نشطون الآن.'}</p>}
 </section>
}

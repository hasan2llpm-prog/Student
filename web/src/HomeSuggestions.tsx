import {useCallback,useEffect,useRef,useState} from 'react'
import {Check,Clock3,MessageCircle,RefreshCw,UserPlus,Users} from 'lucide-react'
import {production,rpc,imageUrl} from './productionClient'
import VerifiedBadge,{type VerificationFields} from './VerifiedBadge'
import {changeFollow,followChangeEvent,type FollowChange,type FollowStatus as Status} from './followActions'
import './home-suggestions.css'

type Suggestion=VerificationFields&{id:string;full_name:string|null;username:string|null;avatar_url:string|null;is_private:boolean;follow_status:Status;common_reasons:string[]}
type Props={uid:string;notice:(s:string)=>void;onMessage?:(id:string)=>void|Promise<void>;onProfile?:(id:string)=>void}

function Avatar({person}:{person:Suggestion}){
 const [bad,setBad]=useState(false)
 const src=imageUrl(person.avatar_url)
 useEffect(()=>setBad(false),[src])
 return <span className="home-suggestion-avatar" aria-hidden="true">
   {src&&!bad?<img src={src} alt="" loading="lazy" onError={()=>setBad(true)}/>:((person.full_name||person.username||'؟').trim()[0]||'؟')}
 </span>
}
export default function HomeSuggestions({uid,notice,onMessage,onProfile}:Props){
 const [rows,setRows]=useState<Suggestion[]>([]),[loading,setLoading]=useState(true),[busy,setBusy]=useState<Set<string>>(()=>new Set())
 const active=useRef(false),generation=useRef(0),pending=useRef(new Set<string>()),currentUid=useRef(uid)
 currentUid.current=uid
 const refresh=useCallback(async()=>{
   const token=++generation.current
   try{
     const next=await rpc<Suggestion[]>('student_preview_follow_suggestions_v1',{p_limit:12})
     if(!active.current||token!==generation.current)return
     setRows(old=>{
       const oldMap=new Map(old.map(p=>[p.id,p]))
       return next.map(p=>pending.current.has(p.id)?oldMap.get(p.id)||p:p)
     })
   }catch{/* Keep any genuine rows already loaded; never fabricate profiles. */}
   finally{if(active.current&&token===generation.current)setLoading(false)}
 },[uid])
 useEffect(()=>{
   active.current=true;setRows([]);setLoading(true);pending.current=new Set();setBusy(new Set());void refresh()
   const onFocus=()=>void refresh()
   const timer=window.setInterval(()=>{if(document.visibilityState==='visible'&&!pending.current.size)void refresh()},30000)
   window.addEventListener('focus',onFocus);window.addEventListener('online',onFocus)
   const sync=(e:Event)=>{const d=(e as CustomEvent<FollowChange>).detail;if(active.current&&d?.me===uid){generation.current++;setRows(old=>old.map(p=>p.id===d.peer?{...p,follow_status:d.status}:p))}}
   window.addEventListener(followChangeEvent,sync)
   const channel=production.channel('preview-follow-suggestions-'+uid+'-'+Math.random().toString(36).slice(2))
     .on('postgres_changes',{event:'UPDATE',schema:'public',table:'profiles'},()=>{if(!pending.current.size)void refresh()}).subscribe()
   return()=>{active.current=false;generation.current++;window.clearInterval(timer);window.removeEventListener('focus',onFocus);window.removeEventListener('online',onFocus);window.removeEventListener(followChangeEvent,sync);void production.removeChannel(channel)}
 },[uid,refresh])
 async function toggle(p:Suggestion){
   if(pending.current.has(p.id))return
   const pendingSet=pending.current
   pendingSet.add(p.id);setBusy(new Set(pendingSet))
   try{
     const result=await changeFollow(p.id,p.follow_status,uid)
     if(!active.current||currentUid.current!==uid)return
     if(result.status)setRows(old=>old.map(row=>row.id===p.id?{...row,follow_status:result.status!}:row))
     else if(result.blocked)setRows(old=>old.filter(row=>row.id!==p.id))
     notice(result.message)
   }catch{if(active.current&&currentUid.current===uid)notice('تعذر تغيير المتابعة. تحقق من الاتصال.')}
   finally{pendingSet.delete(p.id);if(active.current&&currentUid.current===uid)setBusy(new Set(pendingSet))}
 }
 if(loading&&!rows.length)return null
 if(!rows.length)return null
 return <section className="home-suggestions" dir="rtl" aria-label="اقتراحات المتابعة">
   <header><h2><Users size={18}/> اقتراحات المتابعة</h2><button type="button" aria-label="تحديث الاقتراحات" onClick={()=>void refresh()}><RefreshCw size={17}/></button></header>
   <div className="home-suggestion-list">{rows.map(p=>{
     const name=p.full_name?.trim()||p.username?.trim()||'حساب Student'
     return <article key={p.id} className="home-suggestion-card">
       <button type="button" className="home-suggestion-identity" disabled={!onProfile} onClick={()=>onProfile?.(p.id)} aria-label={'فتح الملف الشخصي لـ '+name}>
         <Avatar person={p}/>
         <strong className="home-suggestion-name" title={name}><span>{name}</span><VerifiedBadge person={p} size={13}/></strong>
         {p.username&&<small className="home-suggestion-username" dir="ltr">@{p.username.replace(/^@/,'')}</small>}
       </button>
       <small className="home-suggestion-reason">{p.is_private?'حساب خاص':p.common_reasons?.[0]||'مقترح لك'}</small>
       <button type="button" className={'home-follow '+p.follow_status} disabled={busy.has(p.id)} onClick={()=>void toggle(p)} aria-label={p.follow_status==='following'?'إلغاء متابعة '+name:p.follow_status==='requested'?'إلغاء طلب متابعة '+name:'متابعة '+name}>
         {p.follow_status==='following'?<Check size={15}/>:p.follow_status==='requested'?<Clock3 size={15}/>:<UserPlus size={15}/>}
         {busy.has(p.id)?'…':p.follow_status==='following'?'تمت المتابعة':p.follow_status==='requested'?'تم الطلب':'متابعة'}
       </button>
       {onMessage&&<button className="home-suggestion-message" type="button" onClick={()=>void onMessage(p.id)} aria-label={'مراسلة '+name}><MessageCircle size={14}/> مراسلة</button>}
     </article>
   })}</div>
 </section>
}

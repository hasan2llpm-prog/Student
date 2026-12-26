import {useCallback,useEffect,useRef,useState} from 'react'
import {Check,Clock3,RefreshCw,UserPlus,Users,X} from 'lucide-react'
import {unchanged} from './stableRefresh'
import {production,rpc,imageUrl} from './productionClient'
import VerifiedBadge,{type VerificationFields} from './VerifiedBadge'
import {CosmeticName,useCosmeticNames} from './StudentCosmetics'
import {changeFollow,followChangeEvent,type FollowChange,type FollowStatus as Status} from './followActions'
import './home-suggestions.css'
import {isEducationalBot} from './educationBots'

type Suggestion=VerificationFields&{id:string;full_name:string|null;username:string|null;avatar_url:string|null;is_private:boolean;follow_status:Status;common_reasons:string[];online_until?:string|null}
type XpRow={user_id:string;level:number}
const dismissalKey=(uid:string)=>'student-home-suggestion-dismissals-v1:'+uid
function readDismissed(uid:string):string[]{
 try{const value=JSON.parse(localStorage.getItem(dismissalKey(uid))||'[]');return Array.isArray(value)?value.filter((v):v is string=>typeof v==='string').slice(-200):[]}catch{return []}
}

type Props={uid:string;notice:(s:string)=>void;onMessage?:(id:string)=>void|Promise<void>;onProfile?:(id:string)=>void;requireComplete?:boolean}

function Avatar({person,online,onUnavailable,strict}:{person:Suggestion;online:boolean;onUnavailable:()=>void;strict:boolean}){
 const [bad,setBad]=useState(false)
 const src=imageUrl(person.avatar_url)
 useEffect(()=>setBad(false),[src])
 return <span className={'home-suggestion-avatar'+(online?' online':'')} role="img" aria-label={online?'متصل الآن':'صورة الحساب'}>
   {src&&!bad?<img src={src} alt="" loading="eager" onError={()=>{setBad(true);onUnavailable()}}/>:strict?null:((person.full_name||person.username||'؟').trim()[0]||'؟')}
 </span>
}
export default function HomeSuggestions({uid,notice,onProfile,requireComplete=true}:Props){
 const [rows,setRows]=useState<Suggestion[]>([]),[loading,setLoading]=useState(true),[busy,setBusy]=useState<Set<string>>(()=>new Set())
 const [dismissals,setDismissals]=useState(()=>({uid,ids:readDismissed(uid)})),[xp,setXp]=useState<Record<string,number>>({}),[now,setNow]=useState(Date.now())
 const [photoReady,setPhotoReady]=useState<Record<string,string>>({});const active=useRef(false),generation=useRef(0),pending=useRef(new Set<string>()),currentUid=useRef(uid),readyPhotoRef=useRef(photoReady);readyPhotoRef.current=photoReady
 currentUid.current=uid
 const refresh=useCallback(async()=>{
   const token=++generation.current
   try{
     const next=await rpc<Suggestion[]>('student_preview_follow_suggestions_v1',{p_limit:24})
     if(!active.current||token!==generation.current)return
     // Preload new complete profiles before replacing the visible batch.
     // Keep the previous list mounted while network images arrive.
     const loaded=requireComplete?await Promise.all(next.filter(p=>!!imageUrl(p.avatar_url)&&!!p.full_name?.trim()).slice(0,24).map(p=>new Promise<[string,string]|null>(resolve=>{
       const src=imageUrl(p.avatar_url);if(!src){resolve(null);return}
       if(readyPhotoRef.current[p.id]===src){resolve([p.id,src]);return}
       const img=new Image();let done=false;const finish=(value:[string,string]|null)=>{if(done)return;done=true;clearTimeout(timer);img.onload=img.onerror=null;resolve(value)}
       const timer=window.setTimeout(()=>finish(null),1400);img.onload=()=>finish(img.naturalWidth?[p.id,src]:null);img.onerror=()=>finish(null);img.src=src;if(img.complete&&img.naturalWidth)finish([p.id,src])
     }))):[]
     if(!active.current||token!==generation.current)return
     setPhotoReady(old=>unchanged(old,{...old,...Object.fromEntries(loaded.filter((v):v is [string,string]=>!!v))}))
     setRows(old=>{
       const oldMap=new Map(old.map(p=>[p.id,p]))
       return unchanged(old,next.map(p=>pending.current.has(p.id)?oldMap.get(p.id)||p:p))
     })
   }catch{/* Keep any genuine rows already loaded; never fabricate profiles. */}
   finally{if(active.current&&token===generation.current)setLoading(false)}
 },[uid,requireComplete])
 useEffect(()=>{
   active.current=true;setRows([]);setPhotoReady({});setLoading(true);setDismissals({uid,ids:readDismissed(uid)});setXp({});pending.current=new Set();setBusy(new Set());void refresh()
   const onFocus=()=>void refresh()
   const timer=window.setInterval(()=>{if(document.visibilityState==='visible'&&!pending.current.size)void refresh()},15000)
   const clock=window.setInterval(()=>setNow(Date.now()),3000)
   const connectivity=()=>setNow(Date.now());window.addEventListener('offline',connectivity)
   window.addEventListener('focus',onFocus);window.addEventListener('online',onFocus)
   const sync=(e:Event)=>{const d=(e as CustomEvent<FollowChange>).detail;if(active.current&&d?.me===uid){generation.current++;setRows(old=>old.map(p=>p.id===d.peer?{...p,follow_status:d.status}:p))}}
   window.addEventListener(followChangeEvent,sync)
   let profileTimer:number|undefined;const schedule=()=>{if(profileTimer!==undefined||pending.current.size)return;profileTimer=window.setTimeout(()=>{profileTimer=undefined;void refresh()},600)};const channel=production.channel('preview-follow-suggestions-'+uid+'-'+Math.random().toString(36).slice(2))
     .on('postgres_changes',{event:'UPDATE',schema:'public',table:'profiles'},schedule).subscribe()
   return()=>{active.current=false;generation.current++;if(profileTimer!==undefined)clearTimeout(profileTimer);window.clearInterval(timer);window.clearInterval(clock);window.removeEventListener('offline',connectivity);window.removeEventListener('focus',onFocus);window.removeEventListener('online',onFocus);window.removeEventListener(followChangeEvent,sync);void production.removeChannel(channel)}
 },[uid,refresh])
 const dismissed=dismissals.uid===uid?dismissals.ids:[]
 const photoKey=rows.filter(p=>(p.full_name||'').trim().length>=2&&imageUrl(p.avatar_url)).map(p=>p.id+'|'+imageUrl(p.avatar_url)).join('\n')
 useEffect(()=>{if(!requireComplete||!photoKey)return;let live=true;const cancel: (()=>void)[]=[];for(const row of photoKey.split('\n')){const i=row.indexOf('|'),id=row.slice(0,i),src=row.slice(i+1);if(!src||readyPhotoRef.current[id]===src)continue;const img=new Image();const timeout=window.setTimeout(()=>{img.onload=null;img.onerror=null},7000);const cleanup=()=>{clearTimeout(timeout);img.onload=null;img.onerror=null};cancel.push(cleanup);img.onload=()=>{cleanup();if(live&&img.naturalWidth>0)setPhotoReady(old=>({...old,[id]:src}))};img.onerror=cleanup;img.src=src}return()=>{live=false;cancel.forEach(f=>f())}},[photoKey,requireComplete,uid])
 const visible=dismissals.uid===uid?rows.filter(p=>!dismissed.includes(p.id)&&(!requireComplete||((p.full_name||'').trim().length>=2&&!!imageUrl(p.avatar_url)&&photoReady[p.id]===imageUrl(p.avatar_url)))).slice(0,12):[]
 const batch=visible.map(p=>p.id).sort().join(',')
 const decorations=useCosmeticNames(visible.map(p=>p.id),true)
 useEffect(()=>{
   let live=true
   if(!batch){setXp({});return}
   void rpc<XpRow[]>('student_verification_xp_levels_v1',{p_users:batch.split(',')}).then(items=>{
     if(!live)return
     const levels:Record<string,number>={}
     for(const item of items||[])if(Number.isInteger(item.level)&&item.level>=0)levels[item.user_id]=item.level
     setXp(levels)
   }).catch(()=>{})
   return()=>{live=false}
 },[uid,batch])
 function dismiss(id:string){
   setDismissals(old=>{
     const ids=[...(old.uid===uid?old.ids:readDismissed(uid)).filter(v=>v!==id),id].slice(-200)
     try{localStorage.setItem(dismissalKey(uid),JSON.stringify(ids))}catch{}
     return {uid,ids}
   })
 }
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
 if(!visible.length)return null
 return <section className="home-suggestions" dir="rtl" aria-label="اقتراحات المتابعة">
   <header><h2><Users size={18}/> اقتراحات المتابعة</h2><button type="button" aria-label="تحديث الاقتراحات" onClick={()=>void refresh()}><RefreshCw size={17}/></button></header>
   <div className="home-suggestion-list">{visible.map(p=>{
     const name=p.full_name?.trim()||p.username?.trim()||'حساب Student'
     return <article key={p.id} className="home-suggestion-card">
       <button type="button" className="home-suggestion-dismiss" aria-label={'إخفاء اقتراح '+name} onClick={()=>dismiss(p.id)}><X size={14}/></button>
       <button type="button" className="home-suggestion-identity" disabled={!onProfile} onClick={()=>onProfile?.(p.id)} aria-label={'فتح الملف الشخصي لـ '+name}>
         <Avatar person={p} strict={requireComplete} onUnavailable={()=>setPhotoReady(old=>{const next={...old};delete next[p.id];return next})} online={navigator.onLine&&Boolean(p.online_until&&Date.parse(p.online_until)>now)}/>
         <strong className="home-suggestion-name" title={name}><CosmeticName userId={p.id} name={name} decoration={decorations[p.id]} fetch={false}/><VerifiedBadge person={decorations[p.id]?.verification??p} visible={decorations[p.id]?.verification_visible===true} size={14}/>{!isEducationalBot(p)&&xp[p.id]!==undefined&&<small dir="ltr" className="home-suggestion-level" aria-label={'المستوى '+xp[p.id]}>{xp[p.id]}</small>}</strong>
         {p.username&&<small className="home-suggestion-username" dir="ltr">@{p.username.replace(/^@/,'')}</small>}
       </button>
       <small className="home-suggestion-reason">{isEducationalBot(p)?'بوت تعليمي آلي':p.is_private?'حساب خاص':p.common_reasons?.[0]||'مقترح لك'}</small>
       <button type="button" className={'home-follow '+p.follow_status} disabled={busy.has(p.id)} onClick={()=>void toggle(p)} aria-label={p.follow_status==='following'?'إلغاء متابعة '+name:p.follow_status==='requested'?'إلغاء طلب متابعة '+name:'متابعة '+name}>
         {p.follow_status==='following'?<Check size={15}/>:p.follow_status==='requested'?<Clock3 size={15}/>:<UserPlus size={15}/>}
         {busy.has(p.id)?'…':p.follow_status==='following'?'تمت المتابعة':p.follow_status==='requested'?'تم الطلب':'متابعة'}
       </button>
     </article>
   })}</div>
 </section>
}

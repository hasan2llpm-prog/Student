import {useLayoutEffect,useRef,useState} from 'react'
import {Award,Pause,Play} from 'lucide-react'
import {useCertificateAchievements} from './certificateAchievements'
import './home-certificate-achievements.css'

/** Achievement announcements are deliberately inline below suggestions, never
 * part of the fixed news or APK invitation ticker. Every row comes from the
 * private-by-default certificate publication RPC, with no mock placeholders. */
export default function HomeCertificateAchievements({uid,enabled=true}:{uid:string;enabled?:boolean}){
 const rows=useCertificateAchievements(uid,enabled)
 const signature=rows.map(x=>[x.certificateId,x.name,x.rating].join('|')).join('\n')
 const [paused,setPaused]=useState(false),[seconds,setSeconds]=useState(22)
 const first=useRef<HTMLDivElement>(null)
 useLayoutEffect(()=>{
  const group=first.current
  if(!group)return
  const size=()=>setSeconds(Math.max(14,group.scrollWidth/38))
  size()
  const observer=typeof ResizeObserver!=='undefined'?new ResizeObserver(size):null
  observer?.observe(group)
  return()=>observer?.disconnect()
 },[signature])
 if(!rows.length)return null
 const copies=rows.length===1?[...rows,...rows]:rows
 const headline=(r:typeof rows[number])=>'حصل '+r.name+' على شهادة Student بتقدير '+r.rating
 return <aside className="home-certificate-achievements" aria-label="إنجازات الطلاب" dir="rtl">
  <span className="home-certificate-award" aria-hidden="true"><Award size={20}/></span>
  <div className={'home-certificate-window'+(paused?' is-paused':'')} tabIndex={0} aria-label={rows.map(headline).join(' • ')}>
   <div className="home-certificate-track" key={signature} style={{animationDuration:seconds+'s'}} aria-hidden="true">
    {[0,1].map(copy=><div className="home-certificate-group" key={copy} ref={copy===0?first:undefined}>
     {copies.map((row,i)=><span className="home-certificate-headline" dir="rtl" key={row.certificateId+'-'+i}>حصل <bdi>{row.name}</bdi> على شهادة Student بتقدير <strong>{row.rating}</strong><span className="home-certificate-divider" aria-hidden="true">✦</span></span>)}
    </div>)}
   </div>
  </div>
  <button className="home-certificate-pause" type="button" aria-label={paused?'تشغيل شريط الإنجازات':'إيقاف شريط الإنجازات'} aria-pressed={paused} onClick={()=>setPaused(p=>!p)}>{paused?<Play size={14}/>:<Pause size={14}/>}</button>
 </aside>
}

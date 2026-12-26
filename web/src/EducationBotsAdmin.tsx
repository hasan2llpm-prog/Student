import {useEffect,useState} from 'react'
import {Bot,RefreshCw} from 'lucide-react'
import {rpc} from './productionClient'
import {adminError} from './previewAdminApi'
type Summary={daily_post_cap:number;ready:number;posts_today:number;replies_today:number;followbacks_today:number}
export default function EducationBotsAdmin({notice,enabled}:{notice:(s:string)=>void;enabled:boolean}){
 const [summary,setSummary]=useState<Summary|null>(null),[cap,setCap]=useState(5),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const load=async()=>{setBusy(true);try{const s=await rpc<Summary>('student_education_bot_admin_v1');setSummary(s);setCap(s.daily_post_cap);setError('')}catch(e){setError(adminError(e))}finally{setBusy(false)}}
 useEffect(()=>{if(enabled)void load()},[enabled])
 if(!enabled)return null
 const save=async()=>{setBusy(true);try{const s=await rpc<Summary>('student_education_bot_admin_v1',{p_daily_post_cap:cap});setSummary(s);setCap(s.daily_post_cap);notice('تم حفظ الحد اليومي للبوتات التعليمية')}catch(e){notice(adminError(e))}finally{setBusy(false)}}
 return <section className="ad-form"><div className="ad-form-head"><strong><Bot size={18}/> إدارة البوتات التعليمية</strong><button type="button" className="ad-text" disabled={busy} onClick={()=>void load()} aria-label="تحديث بيانات البوتات"><RefreshCw size={16}/></button></div>
 {error?<p role="alert">{error}</p>:summary?<><div className="ad-form-head"><span>الحسابات الجاهزة: {summary.ready}/50</span><span>الدروس اليوم: {summary.posts_today}</span></div><small>الردود: {summary.replies_today} · المتابعات المطلوبة: {summary.followbacks_today}</small><label>الحد اليومي للدروس المنشورة<select value={cap} onChange={e=>setCap(Number(e.target.value))}>{[1,2,3,4,5].map(n=><option key={n} value={n}>{n}</option>)}</select></label><button type="button" className="ad-primary" disabled={busy||cap===summary.daily_post_cap} onClick={()=>void save()}>حفظ الحد اليومي</button></>:<p role="status">جاري التحميل…</p>}
 <small>تُعرَف هذه الحسابات كبوتات تعليمية غير موثقة. لا إعجابات أو نقاط مصطنعة؛ الردود على الطلبات الصريحة فقط.</small></section>
}

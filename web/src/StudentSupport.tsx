import {useEffect,useRef,useState} from 'react'
import {ChevronLeft,Headphones,Mail,MessageCircle,RefreshCw,Search,Send,UserRound,X} from 'lucide-react'
import {rpc,imageUrl} from './productionClient'
import {getSettings,subscribeAdmin,type Settings} from './previewAdminApi'
import {isNative} from './mobileRuntime'
import {StableInput} from './StableField'
import {safeSupportLink} from './supportLinks'
import {AccountName,useCosmeticNames} from './StudentCosmetics'
import './student-support.css'
export type SupportPerson={id:string;full_name:string|null;username:string|null;avatar_url?:string|null;role?:string|null}
const name=(p:SupportPerson)=>p.full_name||p.username||'الدعم الفني'
function Avatar({person}:{person:SupportPerson}){const [bad,setBad]=useState(false);return <span className="support-avatar">{!bad&&imageUrl(person.avatar_url)?<img src={imageUrl(person.avatar_url)} alt="" onError={()=>setBad(true)}/>:name(person).slice(0,1)}</span>}
export default function StudentSupport({uid,allowMessages,onMessage,notice}:{uid:string;allowMessages:boolean;onMessage:(id:string)=>Promise<void>;notice:(s:string)=>void}){
 const [settings,setSettings]=useState<Settings|null>(null),[person,setPerson]=useState<SupportPerson|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(false),[busy,setBusy]=useState(false),[retry,setRetry]=useState(0)
 const lock=useRef(false);const decorations=useCosmeticNames([person?.id],true)
 useEffect(()=>{let live=true,epoch=0;const read=async()=>{const ticket=++epoch;try{const [s,p]=await Promise.all([getSettings(),allowMessages?rpc<SupportPerson|null>('student_preview_support_target_v1'):Promise.resolve(null)]);if(live&&ticket===epoch){setSettings(s);setPerson(p?.id===uid?null:p);setError(false)}}catch{if(live&&ticket===epoch)setError(true)}finally{if(live&&ticket===epoch)setLoading(false)}};void read();const stop=subscribeAdmin(()=>void read(),'student_preview_settings_v1');return()=>{live=false;stop()}},[uid,allowMessages,retry])
 async function chat(){if(!person||!allowMessages||lock.current)return;lock.current=true;setBusy(true);try{await onMessage(person.id)}catch{notice('تعذر فتح محادثة الدعم. استخدم إحدى وسائل التواصل الأخرى.')}finally{lock.current=false;setBusy(false)}}
 const telegram=safeSupportLink(settings?.support_telegram,'telegram'),whatsapp=safeSupportLink(settings?.support_whatsapp,'whatsapp'),email=settings?.support_email?.trim()||''
 return <section className="support-page" dir="rtl"><div className="support-hero"><Headphones size={26}/><div><h2>الدعم والتواصل</h2><p>اختر طريقة التواصل المناسبة لك.</p></div></div>{loading&&!settings?<p role="status">جارٍ تحميل خيارات الدعم…</p>:error&&!settings?<button className="support-row" type="button" onClick={()=>setRetry(x=>x+1)}><RefreshCw size={20}/> إعادة المحاولة</button>:<div className="support-card">
 {person&&allowMessages&&<button type="button" className="support-row" disabled={busy} onClick={()=>void chat()}><Avatar person={person}/><span><b>دعم داخل التطبيق</b><small>{<AccountName userId={person.id} name={name(person)} decoration={decorations[person.id]}/>}{person.username?' · @'+person.username:''}</small></span>{busy?<span>…</span>:<ChevronLeft size={18}/>}</button>}
 {whatsapp&&<a className="support-row" href={whatsapp} target={isNative?undefined:'_blank'} rel="noopener noreferrer"><span className="support-icon whatsapp"><MessageCircle size={22}/></span><span><b>واتساب</b><small>افتح محادثة الدعم</small></span><ChevronLeft size={18}/></a>}
 {telegram&&<a className="support-row" href={telegram} target={isNative?undefined:'_blank'} rel="noopener noreferrer"><span className="support-icon telegram"><Send size={22}/></span><span><b>تلغرام</b><small>راسلنا عبر تلغرام</small></span><ChevronLeft size={18}/></a>}
 {email&&/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)&&<a className="support-row" href={'mailto:'+email}><span className="support-icon"><Mail size={22}/></span><span><b>البريد الإلكتروني</b><small dir="ltr">{email}</small></span><ChevronLeft size={18}/></a>}
 {!person&&!telegram&&!whatsapp&&!email&&<p>خيارات الدعم غير متاحة حالياً.</p>}
 </div>}{error&&settings&&<p className="support-note">تعذر تحديث البيانات. جرّب إعادة فتح الصفحة.</p>}</section>
}
export function AdminSupportPicker({value,onChange,disabled=false}:{value:string|null;onChange:(id:string|null)=>void;disabled?:boolean}){
 const [query,setQuery]=useState(''),[choices,setChoices]=useState<SupportPerson[]>([]),[selected,setSelected]=useState<SupportPerson|null>(null),[loading,setLoading]=useState(false),[open,setOpen]=useState(false),[failed,setFailed]=useState(false)
 useEffect(()=>{let live=true;if(!value){setSelected(null);return}void rpc<SupportPerson[]>('student_preview_support_candidates_v1',{p_term:'',p_id:value}).then(rows=>{if(live)setSelected(rows?.[0]||null)}).catch(()=>{if(live)setSelected(null)});return()=>{live=false}},[value])
 useEffect(()=>{if(!open)return;let live=true;const timer=window.setTimeout(()=>{setLoading(true);setFailed(false);void rpc<SupportPerson[]>('student_preview_support_candidates_v1',{p_term:query,p_id:null}).then(rows=>{if(live)setChoices(rows||[])}).catch(()=>{if(live){setChoices([]);setFailed(true)}}).finally(()=>{if(live)setLoading(false)})},150);return()=>{live=false;clearTimeout(timer)}},[query,open])
 return <div className="support-admin-picker"><b>حساب الدعم داخل التطبيق</b><div className="support-admin-selected">{value?<><span>{selected?<>{name(selected)}{selected.username?' · @'+selected.username:''}</>:'الحساب المحدد'}</span><button className="ad-text" type="button" disabled={disabled} onClick={()=>{onChange(null);setSelected(null)}}><X size={16}/> إزالة</button></>:<small>لم يتم تحديد حساب للدعم.</small>}<button type="button" className="ad-outline" disabled={disabled} onClick={()=>setOpen(o=>!o)}><UserRound size={16}/> {open?'إغلاق البحث':'اختيار حساب'}</button></div>
 {open&&<div className="support-admin-results"><label><Search size={16}/><StableInput aria-label="ابحث عن حساب الدعم" value={query} onChange={e=>setQuery(e.currentTarget.value)} placeholder="الاسم أو اليوزر" disabled={disabled}/></label>{loading?<small>جارٍ البحث…</small>:failed?<small>تعذر جلب الحسابات.</small>:!choices.length?<small>لا توجد نتائج.</small>:choices.map(p=><button type="button" key={p.id} disabled={disabled} className="support-row" onClick={()=>{onChange(p.id);setSelected(p);setOpen(false);setQuery('')}}><Avatar person={p}/><span><b>{name(p)}</b><small>@{p.username} · {p.role==='admin'?'مدير':p.role==='moderator'?'مشرف':p.role==='support'?'دعم':p.role==='editor'?'محرر':'مستخدم'}</small></span><ChevronLeft size={16}/></button>)}</div>}
 </div>
}

import {useEffect,useRef,useState} from 'react'
import {Copy,Share2,RefreshCw,Ticket,Sparkles,UsersRound,UserRoundCheck,TrendingUp,Crown,ShieldCheck} from 'lucide-react'
import {StableInput} from './StableField'
import {getReferralSummary,referralSignupEnabled,type ReferralSummary} from './studentReferral'
import './student-referral.css'

// Safe authenticated lookup; no other user's private referral details are read.
export default function StudentReferralCard({uid,notice}:{uid:string;notice:(message:string)=>void}){
 const [data,setData]=useState<ReferralSummary|null>(null),[error,setError]=useState(false),[busy,setBusy]=useState(false),[retry,setRetry]=useState(0)
 const codeRef=useRef<HTMLInputElement>(null)
 useEffect(()=>{let live=true;setBusy(true);setData(null);setError(false);const load=()=>void getReferralSummary().then(r=>{if(live){setData(r);setError(false)}}).catch(()=>{if(live)setError(true)}).finally(()=>{if(live)setBusy(false)});load();window.addEventListener('online',load);return()=>{live=false;window.removeEventListener('online',load)}},[uid,retry])
 if(data?.enabled===false)return null
 async function copy(){
  if(!data?.enabled)return
  try{await navigator.clipboard.writeText(data.code);notice('تم نسخ رمز الإحالة')}catch{const el=codeRef.current;if(el){el.focus();el.select()}notice('اضغط مطولاً على الرمز لنسخه')}
 }
 async function share(){
  if(!data?.enabled)return
  if(navigator.share){try{await navigator.share({text:'رمز الإحالة الخاص بي في Student: '+data.code});return}catch(e){if((e as Error)?.name==='AbortError')return}}
  await copy()
 }
 const tone=data?.enabled?(data.official_kind==='owner'?'gold':data.official_kind==='staff'?'sapphire':data.premium_code===data.code?'violet':'jade'):'jade'
 const ticketLabel=data?.enabled?(data.official_kind==='owner'?'رمز الإدارة الدائم':data.official_kind==='staff'?'رمز الفريق الدائم':data.premium_code===data.code?'رمز مميز':'رمزك الشخصي'):'رمزك الشخصي'
 const TicketIcon=tone==='gold'?Crown:tone==='sapphire'?ShieldCheck:Sparkles
 return <section className="student-referral-card referral-personal" dir="rtl" aria-label="رمز الإحالة"><header className="referral-heading"><span className="referral-heading-icon"><Ticket size={19}/></span><div><strong>رمز الإحالة</strong><small>دعواتك ومكافآتك</small></div></header>
 {busy&&!data?<p role="status">جاري تحميل الرمز…</p>:error&&!data?<><p role="alert">تعذر تحميل الرمز. تحقق من الاتصال.</p><button type="button" className="student-referral-action" onClick={()=>setRetry(x=>x+1)}><RefreshCw size={16}/> إعادة المحاولة</button></>:data?.enabled?<><div className="student-referral-code"><div className="referral-ticket referral-personal-ticket" data-tone={tone}><div className="referral-ticket-mark"><TicketIcon size={19}/><span>{ticketLabel}</span><Ticket size={24} className="referral-ticket-watermark" aria-hidden="true"/></div><input aria-label="رمز الإحالة الخاص بك" ref={codeRef} value={data.code} readOnly inputMode="none" dir="ltr" className={data.code.length>12?'referral-long-code':''} onFocus={e=>e.currentTarget.select()}/></div><div className="referral-code-actions"><button type="button" className="student-referral-action referral-primary-action" aria-label="نسخ رمز الإحالة" onClick={()=>void copy()}><Copy size={17}/> نسخ الرمز</button><button type="button" className="student-referral-action" aria-label="مشاركة رمز الإحالة" onClick={()=>void share()}><Share2 size={17}/> مشاركة</button></div></div>{data.official_code&&data.standard_code!==data.code&&<div className="referral-original-code"><small>رمزك الأصلي ما زال صالحاً</small><b dir="ltr">{data.standard_code}</b>{data.premium_code&&data.premium_code!==data.code&&<><small>الرقم المميز السابق</small><b dir="ltr">{data.premium_code}</b></>}</div>}<div className="student-referral-stats"><div data-stat="registered"><UsersRound size={17}/><strong>{data.registered.toLocaleString('ar-IQ')}</strong><small>المسجلون</small></div><div data-stat="completed"><UserRoundCheck size={17}/><strong>{data.completed.toLocaleString('ar-IQ')}</strong><small>أكملوا التسجيل</small></div><div data-stat="xp"><TrendingUp size={17}/><strong dir="ltr">{data.xp.toLocaleString('ar-IQ')} XP</strong><small>نقاط الإحالات</small></div></div><small className="student-referral-hint">تحصل على النقاط بعد تأكيد البريد وإكمال الملف الشخصي للمدعو.</small></>:null}</section>
}

// Public RPC reveals only the enabled/disabled state. It does not enumerate
// referral owners or validate arbitrary codes before signup.
export function ReferralSignupField(){
 const[enabled,setEnabled]=useState(true)
 useEffect(()=>{let live=true;void referralSignupEnabled().then(v=>{if(live)setEnabled(v===true)}).catch(()=>{});return()=>{live=false}},[])
 return enabled?<label>رمز الإحالة (إلزامي)<StableInput name="referral_code" dir="ltr" inputMode="numeric" required autoComplete="off" maxLength={19} placeholder="أدخل رمز الشخص الذي دعاك"/></label>:null
}

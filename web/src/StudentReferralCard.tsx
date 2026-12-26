import {useEffect,useRef,useState} from 'react'
import {Copy,Share2,UsersRound,RefreshCw,Ticket} from 'lucide-react'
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
 return <section className="student-referral-card" dir="rtl" aria-label="رمز الإحالة"><header><Ticket size={19}/><strong>رمز الإحالة</strong></header>
 {busy&&!data?<p role="status">جاري تحميل الرمز…</p>:error&&!data?<><p role="alert">تعذر تحميل الرمز. تحقق من الاتصال.</p><button type="button" className="student-referral-action" onClick={()=>setRetry(x=>x+1)}><RefreshCw size={16}/> إعادة المحاولة</button></>:data?.enabled?<><div className="student-referral-code"><input aria-label="رمز الإحالة الخاص بك" ref={codeRef} value={data.code} readOnly inputMode="none" dir="ltr" onFocus={e=>e.currentTarget.select()}/><button type="button" className="student-referral-action" aria-label="نسخ رمز الإحالة" onClick={()=>void copy()}><Copy size={18}/> نسخ</button><button type="button" className="student-referral-action" aria-label="مشاركة رمز الإحالة" onClick={()=>void share()}><Share2 size={18}/></button></div>{data.official_kind&&<p><strong>{data.official_kind==='owner'?'رمز الإدارة الدائم':'رمز الفريق الدائم'}</strong></p>}{data.official_code&&data.standard_code!==data.code&&<p><small>رمزك الأصلي ما زال صالحاً: <b dir="ltr">{data.standard_code}</b>{data.premium_code&&data.premium_code!==data.code?' · الرقم المميز السابق: '+data.premium_code:''}</small></p>}<p><UsersRound size={17}/> سجّل عبر رمزك <b>{data.registered.toLocaleString('ar-IQ')}</b> · أكملوا التسجيل <b>{data.completed.toLocaleString('ar-IQ')}</b></p><small>شارك رمزك مع من ينشئ حساباً جديداً. مكافأتك من الإحالات: {data.xp.toLocaleString('ar-IQ')} XP بعد تأكيد البريد وإكمال الملف الشخصي.</small></>:null}</section>
}

// Public RPC reveals only the enabled/disabled state. It does not enumerate
// referral owners or validate arbitrary codes before signup.
export function ReferralSignupField(){
 const[enabled,setEnabled]=useState(true)
 useEffect(()=>{let live=true;void referralSignupEnabled().then(v=>{if(live)setEnabled(v===true)}).catch(()=>{});return()=>{live=false}},[])
 return enabled?<label>رمز الإحالة (إلزامي)<StableInput name="referral_code" dir="ltr" inputMode="numeric" required autoComplete="off" maxLength={19} placeholder="أدخل رمز الشخص الذي دعاك"/></label>:null
}

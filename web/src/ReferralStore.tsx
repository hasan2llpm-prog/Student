import {useEffect,useRef,useState} from 'react'
import {Ticket,LockKeyhole} from 'lucide-react'
import {referralCatalog,claimShortCode,type ShortReferralCode} from './studentReferral'
import './student-referral.css'
export default function ReferralStore({owner,notice}:{owner:boolean;notice:(message:string)=>void}){
 const [rows,setRows]=useState<ShortReferralCode[]|null>(null),[error,setError]=useState(false),[busy,setBusy]=useState(''),[reload,setReload]=useState(0);const alive=useRef(false)
 useEffect(()=>{alive.current=true;setError(false);void referralCatalog().then(r=>{if(alive.current)setRows(r)}).catch(()=>{if(alive.current)setError(true)});return()=>{alive.current=false}},[reload])
 async function claim(code:string){if(busy||!owner||!confirm('هل تريد تثبيت هذا الرقم المميز لحساب الإدارة؟ رقمك الأصلي يبقى صالحاً.'))return;setBusy(code);try{await claimShortCode(code);notice('تم تخصيص الرقم المميز لحسابك');setReload(x=>x+1)}catch{notice('تعذر تخصيص الرقم، ربما تم حجزه أو لديك رقم مميز سابقاً')}finally{setBusy('')}}
 return <section className="student-referral-card" dir="rtl"><header><Ticket size={19}/><strong>أرقام الإحالة المميزة</strong></header>{error?<><p>تعذر تحميل الأرقام.</p><button className="student-referral-action" onClick={()=>setReload(n=>n+1)}>إعادة المحاولة</button></>:rows===null?<p>جاري التحميل…</p>:rows.length?<div className="student-referral-short-grid">{rows.map(r=><article key={r.code}><b dir="ltr">{r.code}</b><small>{r.price_iqd==null?'السعر لم يحدد':r.price_iqd.toLocaleString('ar-IQ')+' د.ع'}</small>{owner?<button className="student-referral-action" disabled={!!busy} onClick={()=>void claim(r.code)}>اختيار مجاني للإدارة</button>:<small><LockKeyhole size={14}/> الشراء غير متاح حالياً</small>}</article>)}</div>:<p>لا توجد أرقام مميزة معروضة حالياً.</p>}</section>
}

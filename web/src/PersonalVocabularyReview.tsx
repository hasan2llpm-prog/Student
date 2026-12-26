import {useEffect,useState} from 'react'
import {Bookmark,CheckCircle2,Trash2,Volume2} from 'lucide-react'
import {usePersonalVocabulary,type PersonalWord} from './personalVocabulary'
import './personal-vocabulary.css'
type Props={uid:string;enabled:boolean;dueOnly?:boolean;query?:string;speech:boolean;say:(s:string,a:'american'|'british')=>void;notice:(s:string)=>void}
export default function PersonalVocabularyReview({uid,enabled,dueOnly=false,query='',speech,say,notice}:Props){
 const api=usePersonalVocabulary(uid,enabled),[limit,setLimit]=useState(10),[busy,setBusy]=useState(''),[now,setNow]=useState(Date.now())
 useEffect(()=>{const timer=window.setInterval(()=>setNow(Date.now()),60000);return()=>window.clearInterval(timer)},[])
 useEffect(()=>setLimit(10),[query])
 if(!enabled)return null
 const q=query.trim().toLowerCase()
 const rows=api.rows.filter(r=>(!dueOnly||Date.parse(r.next_review_at)<=now)&&(!q||r.word.toLowerCase().includes(q)||r.meaning_ar.includes(q))).sort((a,b)=>Date.parse(a.next_review_at)-Date.parse(b.next_review_at))
 async function action(row:PersonalWord,remove=false){if(busy)return;setBusy(row.word);try{if(remove)await api.remove(row);else await api.reviewed(row);notice(remove?'حُذفت الكلمة من مراجعتك الشخصية.':'تمت المراجعة؛ تعود الكلمة غداً.')}catch{notice('تعذر إتمام العملية؛ تحقق من الاتصال.')}finally{setBusy('')}}
 return <section className="pv-review"><header><Bookmark size={19}/><div><strong>{dueOnly?'كلماتك الجديدة للمراجعة اليوم':'كلماتك من الترجمة'}</strong><small>مراجعة شخصية منفصلة عن دفعة أكسفورد الرسمية</small></div><b>{rows.length}</b></header>{api.error&&<small role="status">{api.error}</small>}{api.loading&&!rows.length?<p>جاري استرجاع كلماتك…</p>:!rows.length?<p>{dueOnly?'لا كلمات شخصية مستحقة اليوم.':'الكلمات المترجمة الجديدة تظهر هنا تلقائياً.'}</p>:rows.slice(0,limit).map(row=><article className="pv-card" key={row.word}><div><b dir="ltr">{row.word}</b><strong>{row.meaning_ar}</strong><small>{row.pending?'بانتظار المزامنة':Date.parse(row.next_review_at)<=now?'مستحقة اليوم':'المراجعة القادمة: '+new Date(row.next_review_at).toLocaleDateString('ar-IQ')}</small></div><div className="pv-controls">{speech&&<><button onClick={()=>say(row.word,'american')} aria-label="النطق الأمريكي">🇺🇸 <Volume2 size={16}/></button><button onClick={()=>say(row.word,'british')} aria-label="النطق البريطاني">🇬🇧 <Volume2 size={16}/></button></>}{Date.parse(row.next_review_at)<=now&&<button disabled={!!busy||row.pending} onClick={()=>void action(row)} aria-label="تمت المراجعة"><CheckCircle2 size={19}/></button>}{!dueOnly&&<button disabled={!!busy} onClick={()=>void action(row,true)} aria-label="حذف الكلمة"><Trash2 size={17}/></button>}</div></article>)}{rows.length>limit&&<button className="ed-back" onClick={()=>setLimit(n=>n+10)}>المزيد</button>}</section>
}

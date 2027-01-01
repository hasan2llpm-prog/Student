import {useEffect,useRef,useState} from 'react'
import {Bell,CheckCircle2,RefreshCw,Search,Users,Volume2} from 'lucide-react'
import {StableInput} from './StableField'
import {sharedWordPage,useSharedVocabularyPreference,type SharedWord} from './sharedVocabulary'
import type {useOriginalSaved} from './originalLearning'
import './shared-vocabulary.css'
type Props={uid:string;notice:(s:string)=>void;saved:ReturnType<typeof useOriginalSaved>;speech:boolean;say:(s:string,a:'american'|'british')=>void}
export function SharedVocabularyConsent({uid,enabled=true}:{uid:string;enabled?:boolean}){
 const p=useSharedVocabularyPreference(uid,enabled)
 if(!enabled)return null
 return <div className="sv-consent"><label><input type="checkbox" checked={p.sharing} disabled={p.busy||!navigator.onLine} onChange={e=>void p.change(e.target.checked)}/><span><b>مشاركة الكلمات الجديدة تلقائياً</b><small>اختيارية: الكلمات الإنجليزية المفردة الموجودة في القاموس وغير الموجودة في الـ 5000، بعد ترجمتها يدوياً. تظهر للجميع دون اسم أو حساب أو نص خاص. يمكنك الإيقاف في أي وقت.</small></span></label>{p.error&&<small role="alert">{p.error}</small>}</div>
}
export default function SharedVocabularyScreen({uid,notice,saved,speech,say}:Props){
 const [query,setQuery]=useState(''),[rows,setRows]=useState<SharedWord[]>([]),[loading,setLoading]=useState(true),[more,setMore]=useState(false),[error,setError]=useState(''),[saving,setSaving]=useState('')
 const has=(word:string)=>saved.has(word)||saved.hasPersonal(word)
 const generation=useRef(0),offset=useRef(0),locked=useRef(false)
 async function page(reset:boolean){
  if(!reset&&locked.current)return
  const seq=reset?++generation.current:generation.current;locked.current=true;setLoading(true);setError('')
  const from=reset?0:offset.current
  try{const data=await sharedWordPage(uid,from,query);if(seq!==generation.current)return;offset.current=from+data.length
   setRows(old=>reset?data:[...new Map([...old,...data].map(w=>[w.word,w])).values()]);setMore(data.length===30)
  }catch{if(seq===generation.current)setError('تعذر تحميل مفردات الطلاب. تحقق من الاتصال.')}
  finally{if(seq===generation.current){locked.current=false;setLoading(false)}}
 }
 useEffect(()=>{setRows([]);setMore(false);const timer=window.setTimeout(()=>void page(true),query?250:0);const refresh=()=>{if(document.visibilityState==='visible'&&!locked.current)void page(true)};window.addEventListener('online',refresh);window.addEventListener('focus',refresh)
  return()=>{generation.current++;locked.current=false;clearTimeout(timer);window.removeEventListener('online',refresh);window.removeEventListener('focus',refresh)}},[uid,query])
 async function save(row:SharedWord){if(saving)return;setSaving(row.word);try{await saved.save(row.word);notice('تمت إضافة الكلمة للمحفوظات والمراجعة.')}catch{notice('تعذر الحفظ. تحقق من الإنترنت.')}finally{setSaving('')}}
 return <section className="sv-page"><header className="sv-heading"><Users size={24}/><div><b>مفردات الطلاب</b><small>كلمات تعليمية إضافية مشتركة بين الطلاب</small></div><button className="ed-icon" aria-label="تحديث المفردات" disabled={loading} onClick={()=>void page(true)}><RefreshCw size={19}/></button></header><SharedVocabularyConsent uid={uid}/><label className="ed-search"><Search size={19}/><StableInput value={query} placeholder="ابحث عن كلمة أو معنى" onChange={e=>setQuery(e.target.value)}/></label>{error&&<p role="alert">{error}</p>}{loading&&!rows.length?<p>جاري تحميل الكلمات…</p>:!rows.length&&!error?<p>لا توجد كلمات مطابقة حتى الآن.</p>:null}{rows.map(row=><article className="ed-translate-card ol-word" key={row.word}><div className="ol-word-head"><span className="ol-letter">{row.word[0].toUpperCase()}</span><div className="ol-word-title"><b dir="ltr">{row.word}</b><strong>{row.meaning_ar}</strong></div><button className={'ol-remind '+(has(row.word)?'saved':'')} aria-label="ذكرني لاحقاً" disabled={has(row.word)||saved.loading||!!saving} onClick={()=>void save(row)}>{has(row.word)?<CheckCircle2 size={17}/>:<Bell size={17}/>}<span>{has(row.word)?'محفوظة':'ذكرني لاحقاً'}</span></button></div>{speech&&<div className="ol-speech"><button onClick={()=>say(row.word,'american')}>🇺🇸 American <Volume2 size={16}/></button><button onClick={()=>say(row.word,'british')}>🇬🇧 British <Volume2 size={16}/></button></div>}</article>)}{more&&<button className="ed-primary" disabled={loading} onClick={()=>void page(false)}>{loading?'جاري التحميل…':'تحميل المزيد'}</button>}</section>
}

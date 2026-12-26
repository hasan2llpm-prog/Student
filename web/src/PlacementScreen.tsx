import {useState} from 'react'
import {Award,ArrowRight,CheckCircle2,RotateCw,BookOpen} from 'lucide-react'
import {placementQuestions,levels} from './placementQuestions'
import type {Placement} from './placementApi'
import {registerMobileBack} from './mobileBack'
import {useEffect} from 'react'
import './placement.css'
const label={A1:'مبتدئ',A2:'أساسي',B1:'متوسط',B2:'فوق المتوسط',C1:'متقدم',C2:'متقن تقديرياً'}
export default function PlacementScreen({result,pending,loading,submit,onWords,onGames}:{result:Placement|null;pending:boolean;loading:boolean;submit:(a:number[])=>Promise<Placement>;onWords:()=>void;onGames:()=>void}){
 const [started,setStarted]=useState(false),[answers,setAnswers]=useState<number[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const q=placementQuestions[answers.length]
 useEffect(()=>registerMobileBack(()=>{if(started&&!busy){setStarted(false);setAnswers([]);return true}return busy},45),[started,busy])
 async function answer(i:number){if(busy||!q)return;const next=[...answers,i];setAnswers(next);if(next.length!==placementQuestions.length)return;setBusy(true);try{await submit(next);setStarted(false)}catch{setError('تعذر حفظ النتيجة. أعد المحاولة.');setAnswers(answers)}finally{setBusy(false)}}
 return <section className="pl-page" dir="rtl">{started?<><header><button onClick={()=>{setStarted(false);setAnswers([])}} disabled={busy} aria-label="رجوع"><ArrowRight/></button><b>اختبر مستواك</b><small>{Math.min(answers.length+1,18)}/18</small></header><progress value={answers.length} max={18}/>{q?<article className="pl-question"><h2 dir="ltr">{q.prompt}</h2>{q.options.map((opt,i)=><button dir="ltr" key={opt} disabled={busy} onClick={()=>void answer(i)}>{opt}</button>)}</article>:<p>جاري حفظ النتيجة…</p>}</>:<><article className="pl-hero"><Award size={38}/><h2>{result?'مستواك التقديري':'اختبر مستواك'}</h2>{result&&<><strong dir="ltr" className="pl-level">{result.overall_level}</strong><b>{label[result.overall_level]}</b><small>النتيجة {result.placement_score}%{pending?' · بانتظار المزامنة':''}</small></>}<div className="pl-levels" dir="ltr">{levels.map(l=><span key={l} className={result?.overall_level===l?'active':''}>{l}</span>)}</div><p>{result?'تُخصَّص دفعات المفردات القادمة والألعاب حسب مستواك، ويبقى تقدمك السابق محفوظاً.':'اختبار قصير من 18 سؤالاً لتقدير مستواك من A1 إلى C2.'}</p>{result?.overall_level==='C2'&&<small>قاعدة مفردات أكسفورد الحالية تصل إلى C1، لذلك تُعرض أقرب مفردات متقدمة.</small>}<small>النتيجة تقديرية وليست شهادة CEFR رسمية.</small><button className="ed-primary" disabled={loading} onClick={()=>{setAnswers([]);setError('');setStarted(true)}}>{result?<RotateCw size={18}/>:<CheckCircle2 size={18}/>} {result?'إعادة الاختبار':'ابدأ الاختبار'}</button></article>{result&&<div className="pl-actions"><button onClick={onWords}><BookOpen size={18}/> مفردات مستواي</button><button onClick={onGames}><Award size={18}/> تحديات مستواي</button></div>}</>}{error&&<p role="alert">{error}</p>}</section>
}

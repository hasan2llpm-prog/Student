import {useEffect,useState,useRef} from 'react'
import {getOtaProgress,checkMobileUpdate,isNative,type UpdateProgress} from './mobileRuntime'
import UpdateProgressBar from './UpdateProgressBar'
type State=UpdateProgress&{sequence:number;pending:number;running:boolean}
export default function OtaUpdatePanel(){
 const [state,setState]=useState<State|null>(null),[busy,setBusy]=useState(false),[status,setStatus]=useState('');const lock=useRef(false),live=useRef(false);
 useEffect(()=>{live.current=true;let timer:number|undefined;const poll=async()=>{try{const s=await getOtaProgress();if(live.current)setState(s)}finally{if(live.current)timer=window.setTimeout(()=>void poll(),550)}};if(isNative)void poll();return()=>{live.current=false;clearTimeout(timer)}},[]);
 async function check(){if(lock.current)return;lock.current=true;setBusy(true);setStatus('');try{const r=await checkMobileUpdate(true);if(!live.current)return;setStatus(r.pending>r.sequence?'تم تنزيل التحديث. أغلق التطبيق كلياً وافتحه.':r.status==='retained'?'تعذر تنزيل التحديث. تحقق من الإنترنت وأعد المحاولة.':r.status==='wait'?'انتظر دقيقة ثم أعد الفحص.':'تستخدم أحدث واجهة متاحة.');const latest=await getOtaProgress();if(live.current)setState(latest)}catch{if(live.current)setStatus('تعذر التحقق من التحديث.')}finally{lock.current=false;if(live.current)setBusy(false)}}
 if(!isNative)return null;const pending=Boolean(state&&state.pending>state.sequence),running=busy||Boolean(state?.running)||['checking','preparing','downloading','verifying'].includes(state?.phase||'');
 return <section className="nl-tool"><button className="nl-outline" disabled={running||pending} onClick={()=>void check()}>{pending?'التحديث جاهز للتطبيق':running?'جاري التحديث…':'فحص تحديث الواجهة (OTA)'}</button>{running&&<UpdateProgressBar label="جاري فحص التحديث وتنزيل الملفات اللازمة…" progress={state}/>}<p role="status">{pending?'تم التنزيل. أغلق التطبيق كلياً وافتحه لتطبيق التحديث.':!running?status:''}</p></section>
}

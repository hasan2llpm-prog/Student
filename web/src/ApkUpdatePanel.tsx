import {useEffect,useState} from 'react'
import {checkApkUpdate,installApkUpdate,isStudentRelease,getApkProgress,type UpdateProgress} from './mobileRuntime'
import UpdateProgressBar from './UpdateProgressBar'
export default function ApkUpdatePanel({automatic=false}:{automatic?:boolean}){
 const [info,setInfo]=useState<{available:boolean;version:string;newVersion?:string}|null>(null),[busy,setBusy]=useState(false),[status,setStatus]=useState(''),[hide,setHide]=useState(false),[installing,setInstalling]=useState(false),[progress,setProgress]=useState<UpdateProgress|null>(null)
 async function check(){if(busy||!isStudentRelease)return;setBusy(true);try{const r=await checkApkUpdate();setInfo(r);setStatus(r.available?'إصدار جديد متاح للتثبيت':'تستخدم أحدث إصدار من التطبيق.')}catch{setStatus('تعذر فحص إصدار التطبيق. حاول لاحقاً.')}finally{setBusy(false)}}
 useEffect(()=>{if(isStudentRelease)void check()},[])
 useEffect(()=>{if(!installing)return;let live=true,timer:number|undefined;const poll=async()=>{try{const p=await getApkProgress();if(live){setProgress(p);timer=window.setTimeout(()=>void poll(),500)}}catch{/* Installed older shells have no byte counters; indeterminate bar remains valid. */}};void poll();return()=>{live=false;clearTimeout(timer)}},[installing])
 if(!isStudentRelease||automatic&&(!info?.available||hide))return null
 return <section className="nl-tool" role={automatic?'status':undefined} style={automatic?{position:'fixed',zIndex:2000,top:'max(env(safe-area-inset-top), 12px)',insetInline:12,boxShadow:'0 4px 22px #0004',padding:12,borderRadius:16}:undefined}><strong>{info?.available?'تحديث Student '+info.newVersion:'إصدار التطبيق '+(info?.version||'')}</strong>
 {!automatic&&<button className="nl-outline" disabled={busy} onClick={()=>void check()}>فحص تحديث التطبيق (APK)</button>}
 {info?.available&&<button className="nl-primary" disabled={busy} onClick={()=>{setBusy(true);setInstalling(true);setProgress(null);setStatus('جاري تنزيل التحديث والتحقق من التوقيع…');void installApkUpdate().then(()=>setStatus('أكمل التثبيت من نافذة Android.')).catch(e=>setStatus(e?.message||'تعذر تنزيل التحديث.')).finally(()=>{setBusy(false);setInstalling(false)})}}>{busy?'جاري التنزيل…':'تنزيل وتثبيت التحديث'}</button>}
 {busy&&<UpdateProgressBar progress={progress} label={installing?'جاري تنزيل تحديث التطبيق…':'جاري التحقق من إصدار التطبيق…'}/>} {!busy&&status&&<small role="status">{status}</small>}{automatic&&!busy&&<button className="nl-outline" onClick={()=>setHide(true)}>لاحقاً</button>}</section>
}

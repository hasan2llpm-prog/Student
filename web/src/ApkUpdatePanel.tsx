import {useEffect,useRef,useState} from 'react'
import {RefreshCw,Download,CheckCircle2,AlertCircle,Info} from 'lucide-react'
import {checkApkUpdate,installApkUpdate,isStudentRelease,getApkProgress,type UpdateProgress} from './mobileRuntime'
import UpdateProgressBar from './UpdateProgressBar'
type Result='idle'|'success'|'error'|'available'
export default function ApkUpdatePanel({automatic=false,compact=false,installedVersion}:{automatic?:boolean;compact?:boolean;installedVersion?:string|null}){
 const [info,setInfo]=useState<{available:boolean;version:string;newVersion?:string}|null>(null),[busy,setBusy]=useState(false),[status,setStatus]=useState(''),[result,setResult]=useState<Result>('idle'),[hide,setHide]=useState(false),[installing,setInstalling]=useState(false),[progress,setProgress]=useState<UpdateProgress|null>(null)
 const lock=useRef(false),live=useRef(true)
 async function check(){if(lock.current||!isStudentRelease)return;lock.current=true;setBusy(true);setStatus('');setProgress(null);try{const r=await checkApkUpdate();if(live.current){setInfo(r);setResult(r.available?'available':'success');setStatus(r.available?'إصدار '+(r.newVersion||'جديد')+' متاح للتثبيت.':'تستخدم أحدث إصدار من التطبيق.')}}catch{if(live.current){setInfo(null);setResult('error');setStatus('تعذر فحص إصدار التطبيق. تحقق من الإنترنت وأعد المحاولة.')}}finally{lock.current=false;if(live.current)setBusy(false)}}
 useEffect(()=>{live.current=true;if(isStudentRelease)void check();return()=>{live.current=false}},[])
 useEffect(()=>{if(!installing)return;let active=true,timer:number|undefined;const poll=async()=>{try{const p=await getApkProgress();if(active){setProgress(p);timer=window.setTimeout(()=>void poll(),500)}}catch{/* Installed older shells have no byte counters; indeterminate bar remains valid. */}};void poll();return()=>{active=false;clearTimeout(timer)}},[installing])
 async function install(){if(lock.current||!info?.available)return;lock.current=true;setBusy(true);setInstalling(true);setProgress(null);setStatus('');try{await installApkUpdate();if(live.current){setResult('success');setStatus('أكمل التثبيت من نافذة Android.')}}catch(e){if(live.current){const message=e instanceof Error?e.message:typeof e==='object'&&e!==null&&'message'in e?String(e.message):'';setResult('error');setStatus(/[\u0600-\u06ff]/.test(message)&&message.length<220?message:'تعذر تنزيل التحديث. تحقق من الإنترنت وحاول مجدداً.')}}finally{lock.current=false;if(live.current){setBusy(false);setInstalling(false)}}}
 if(!isStudentRelease||automatic&&(!info?.available||hide))return null
 const ResultIcon=result==='success'?CheckCircle2:result==='error'?AlertCircle:Info
 if(compact)return <div className="sab-actions">
   <button type="button" className="sab-check" disabled={busy} onClick={()=>void check()}><RefreshCw size={17} aria-hidden="true"/>فحص تحديث التطبيق (APK)</button>
   {info?.available&&<button type="button" className="sab-install" disabled={busy} onClick={()=>void install()}><Download size={17} aria-hidden="true"/>{installing?'جاري التنزيل…':'تنزيل وتثبيت التحديث'}</button>}
   {busy?<UpdateProgressBar progress={progress} label={installing?'جاري تنزيل تحديث التطبيق…':'جاري التحقق من إصدار التطبيق…'}/>:status?<p role="status" className="sab-result" data-state={result}><ResultIcon size={15} aria-hidden="true"/><span>{status}</span></p>:!installedVersion?<p className="sab-result" role="status">رقم الإصدار غير متاح حالياً.</p>:null}
 </div>
 return <section className="nl-tool" role={automatic?'status':undefined} style={automatic?{position:'fixed',zIndex:2000,top:'max(env(safe-area-inset-top), 12px)',insetInline:12,boxShadow:'0 4px 22px #0004',padding:12,borderRadius:16}:undefined}><strong>{info?.available?'تحديث Student '+info.newVersion:'إصدار التطبيق '+(info?.version||'')}</strong>
 {!automatic&&<button className="nl-outline" disabled={busy} onClick={()=>void check()}>فحص تحديث التطبيق (APK)</button>}
 {info?.available&&<button className="nl-primary" disabled={busy} onClick={()=>void install()}>{installing?'جاري التنزيل…':'تنزيل وتثبيت التحديث'}</button>}
 {busy&&<UpdateProgressBar progress={progress} label={installing?'جاري تنزيل تحديث التطبيق…':'جاري التحقق من إصدار التطبيق…'}/>} {!busy&&status&&<small role="status">{status}</small>}{automatic&&!busy&&<button className="nl-outline" onClick={()=>setHide(true)}>لاحقاً</button>}</section>
}

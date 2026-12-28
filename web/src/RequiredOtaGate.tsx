import {useEffect,useRef,useState,type ReactNode} from 'react'
import {App} from '@capacitor/app'
import {checkMobileUpdate,getOtaProgress,markMobileReady,type UpdateProgress} from './mobileRuntime'
import UpdateProgressBar from './UpdateProgressBar'
import './required-ota-gate.css'

type OtaState=UpdateProgress&{sequence:number;pending:number;running:boolean}
type GateMode='checking'|'ready'|'retry'|'open'
const COOLDOWN_MS=65000
let bootCheck:Promise<{mode:GateMode;state:OtaState|null;retryAt:number}>|null=null
let lastAttempt=0,lastVerifiedCurrent=0
// Only the installed native updater verifies the signed release and decides what
// is installed. No unsigned remote flags, hard-coded revision, or fake percentage.
function startupCheck(){
 if(bootCheck)return bootCheck
 bootCheck=(async()=>{
  let state:OtaState|null=null
  try{
   // A signed bundle displaying this gate is healthy; commit its launch pointer
   // before the user could close the app to apply the following release.
   await markMobileReady()
   state=await getOtaProgress()
   if(state.pending>state.sequence&&state.sequence>0)return {mode:'ready' as const,state,retryAt:0}
   // Preserve genuinely offline study when no newer verified bundle is waiting.
   if(!navigator.onLine)return {mode:'open' as const,state,retryAt:0}
   if(state.sequence>0&&Date.now()-lastVerifiedCurrent<COOLDOWN_MS)return {mode:'open' as const,state,retryAt:0}
   lastAttempt=Date.now()
   const result=await checkMobileUpdate(true)
   state=await getOtaProgress()
   if((result.pending>result.sequence&&result.sequence>0)||(state.pending>state.sequence&&state.sequence>0))return {mode:'ready' as const,state,retryAt:0}
   if(result.status==='current'&&result.sequence>0){lastVerifiedCurrent=Date.now();return {mode:'open' as const,state,retryAt:0}}
   return {mode:'retry' as const,state,retryAt:lastAttempt+COOLDOWN_MS}
  }catch{return {mode:'retry' as const,state,retryAt:Math.max(Date.now(),lastAttempt+COOLDOWN_MS)}}
 })().finally(()=>{bootCheck=null})
 return bootCheck
}

export default function RequiredOtaGate({children}:{children:ReactNode}){
 const [mode,setMode]=useState<GateMode>('checking'),[progress,setProgress]=useState<OtaState|null>(null),[retryAt,setRetryAt]=useState(0),[now,setNow]=useState(Date.now())
 const mounted=useRef(false),busy=useRef(false)
 async function run(){if(busy.current)return;busy.current=true;setMode('checking');try{const result=await startupCheck();if(mounted.current){setProgress(result.state);setRetryAt(result.retryAt);setNow(Date.now());setMode(result.mode)}}finally{busy.current=false}}
 useEffect(()=>{mounted.current=true;void run();return()=>{mounted.current=false}},[])
 useEffect(()=>{if(mode!=='checking')return;let live=true,timer:number|undefined;async function poll(){try{const p=await getOtaProgress();if(live)setProgress(p)}finally{if(live)timer=window.setTimeout(()=>void poll(),400)}}void poll();return()=>{live=false;window.clearTimeout(timer)}},[mode])
 useEffect(()=>{if(mode!=='retry')return;const tick=()=>setNow(Date.now());tick();const timer=window.setInterval(tick,1000);return()=>window.clearInterval(timer)},[mode])
 if(mode==='open')return <>{children}</>
 const seconds=Math.max(0,Math.ceil((retryAt-now)/1000))
 return <main className="student-required-ota" dir="rtl" aria-label="تحديث Student الإلزامي"><section className="student-required-ota-card"><img src="/student-auth-brand.png" alt="Student"/><h1>تحديث Student</h1>{mode==='checking'?<><p>جاري فحص أحدث إصدار وتنزيل الملفات اللازمة. يرجى الانتظار قبل استخدام التطبيق.</p><UpdateProgressBar progress={progress} label="جاري التحقق من أحدث إصدار…"/></>:mode==='ready'?<><p>تم تنزيل أحدث تحديث والتحقق منه بنجاح.</p><progress aria-label="اكتمل التنزيل" max={100} value={100}/><strong dir="ltr">100%</strong><p>أغلق التطبيق كلياً من التطبيقات الأخيرة وافتحه لتفعيل التحديث.</p><button type="button" onClick={()=>void App.exitApp().catch(()=>{})}>إغلاق التطبيق</button></>:<><p role="alert">تعذر إكمال التحديث. تحقق من اتصال الإنترنت ثم أعد المحاولة. بياناتك محفوظة.</p><button type="button" disabled={seconds>0} onClick={()=>void run()}>{seconds>0?`إعادة المحاولة بعد ${seconds} ثانية`:'إعادة المحاولة'}</button></>}<small>لا حاجة لتنزيل APK. حسابك وبياناتك محفوظة.</small></section></main>
}

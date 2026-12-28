import {useEffect,useRef,useState,type ReactNode} from 'react'
import {App} from '@capacitor/app'
import {checkMobileUpdate,getOtaProgress,markMobileReady,type UpdateProgress} from './mobileRuntime'
import UpdateProgressBar from './UpdateProgressBar'
import './required-ota-gate.css'

type OtaState=UpdateProgress&{sequence:number;pending:number;running:boolean}
type GateMode='checking'|'ready'|'retry'|'open'
const COOLDOWN_MS=65000
const MAX_GATE_WAIT_MS=12000
const RESUME_SIGNED_SEQUENCE=2147483708 // signed OTA 67 or newer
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

// Keep the current verified interface usable if the network/native downloader
// stalls. A fully staged update still shows the native restart prompt.
async function boundedStartupCheck(){
 let timer:ReturnType<typeof setTimeout>|undefined
 const timeout=new Promise<{mode:GateMode;state:OtaState|null;retryAt:number}>(resolve=>{
  timer=setTimeout(async()=>{
   let p:OtaState|null=null
   try{p=await Promise.race([getOtaProgress(),new Promise<null>(r=>setTimeout(()=>r(null),1000))])}catch{}
   if(p&&p.pending>p.sequence&&p.sequence>0)resolve({mode:'ready',state:p,retryAt:0})
   else if(p&&p.sequence>=RESUME_SIGNED_SEQUENCE)resolve({mode:'open',state:p,retryAt:0})
   else resolve({mode:'retry',state:p,retryAt:Date.now()+COOLDOWN_MS})
  },MAX_GATE_WAIT_MS)
 })
 try{
  const result=await Promise.race([startupCheck(),timeout])
  return result.mode==='retry'&&result.state&&result.state.sequence>=RESUME_SIGNED_SEQUENCE?{...result,mode:'open' as const}:result
 }finally{if(timer!==undefined)clearTimeout(timer)}
}

export default function RequiredOtaGate({children}:{children:ReactNode}){
 const [mode,setMode]=useState<GateMode>('checking'),[progress,setProgress]=useState<OtaState|null>(null),[retryAt,setRetryAt]=useState(0),[now,setNow]=useState(Date.now())
 const mounted=useRef(false),busy=useRef(false)
 async function run(){if(busy.current)return;busy.current=true;setMode('checking');try{const result=await boundedStartupCheck();if(mounted.current){setProgress(result.state);setRetryAt(result.retryAt);setNow(Date.now());setMode(result.mode)}}finally{busy.current=false}}
 useEffect(()=>{mounted.current=true;void run();return()=>{mounted.current=false}},[])
 useEffect(()=>{if(mode!=='checking')return;let live=true,timer:number|undefined;async function poll(){try{const p=await getOtaProgress();if(live)setProgress(p)}finally{if(live)timer=window.setTimeout(()=>void poll(),400)}}void poll();return()=>{live=false;window.clearTimeout(timer)}},[mode])
 useEffect(()=>{if(mode!=='retry')return;const tick=()=>setNow(Date.now());tick();const timer=window.setInterval(tick,1000);return()=>window.clearInterval(timer)},[mode])
 if(mode==='open')return <>{children}</>
 const seconds=Math.max(0,Math.ceil((retryAt-now)/1000))
 return <main className="student-required-ota" dir="rtl" aria-label="تحديث Student الإلزامي"><section className="student-required-ota-card"><img src="/student-auth-brand.png" alt="Student"/><h1>تحديث Student</h1>{mode==='checking'?<><p>جاري فحص أحدث إصدار وتنزيل الملفات اللازمة. يرجى الانتظار قبل استخدام التطبيق.</p><UpdateProgressBar progress={progress} label="جاري التحقق من أحدث إصدار…"/></>:mode==='ready'?<><p>تم تنزيل أحدث تحديث والتحقق منه بنجاح.</p><progress aria-label="اكتمل التنزيل" max={100} value={100}/><strong dir="ltr">100%</strong><p>أغلق التطبيق كلياً من التطبيقات الأخيرة وافتحه لتفعيل التحديث.</p><button type="button" onClick={()=>void App.exitApp().catch(()=>{})}>إغلاق التطبيق</button></>:<><p role="alert">تعذر إكمال التحديث. تحقق من اتصال الإنترنت ثم أعد المحاولة. بياناتك محفوظة.</p><button type="button" disabled={seconds>0} onClick={()=>void run()}>{seconds>0?`إعادة المحاولة بعد ${seconds} ثانية`:'إعادة المحاولة'}</button></>}<small>لا حاجة لتنزيل APK. حسابك وبياناتك محفوظة.</small></section></main>
}

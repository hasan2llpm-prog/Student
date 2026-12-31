import {useEffect,useRef,useState,type ReactNode} from 'react'
import {App} from '@capacitor/app'
import {checkMobileUpdate,getOtaProgress,markMobileReady,type UpdateProgress} from './mobileRuntime'
import UpdateProgressBar from './UpdateProgressBar'
import './required-ota-gate.css'

type OtaState=UpdateProgress&{sequence:number;pending:number;running:boolean;nativeVersionName?:string}
type GateMode='checking'|'ready'|'retry'|'open'
type GateResult={mode:GateMode;state:OtaState|null;retryAt:number}
type Requirement={installed:number;target?:number;native?:string}
const COOLDOWN_MS=65000
const REQUIREMENT_KEY='student-ota-required-verified-v2'
let bootCheck:Promise<GateResult>|null=null
let lastAttempt=0,lastVerifiedCurrent:{sequence:number;at:number}|null=null
let requirement:Requirement|null=null
function readRequirement():Requirement|null{
 try{const r=JSON.parse(localStorage.getItem(REQUIREMENT_KEY)||'null');return r&&Number.isSafeInteger(r.installed)&&r.installed>0&&(!r.target||Number.isSafeInteger(r.target)&&r.target>r.installed)?r:null}catch{return null}
}
function saveRequirement(r:Requirement|null){requirement=r;try{if(r)localStorage.setItem(REQUIREMENT_KEY,JSON.stringify(r));else localStorage.removeItem(REQUIREMENT_KEY)}catch{}}
function knownRequirement(state:OtaState|null):Requirement|null{
 let r=requirement??readRequirement()
 if(r&&state?.sequence&&((r.native&&state.nativeVersionName&&state.nativeVersionName!==r.native)||(r.target?state.sequence>=r.target:state.sequence>r.installed))){saveRequirement(null);r=null}
 // Native only reaches preparing/downloading/verifying after signature, channel,
 // shell, sequence and file-list validation. Never derive a requirement from an
 // unsigned web request or from a percentage alone.
 if(state&&state.sequence>0&&(state.pending>state.sequence||['preparing','downloading','verifying'].includes(state.phase||''))){
  const target=state.pending>state.sequence?state.pending:r?.target
  const next={installed:state.sequence,...(target&&target>state.sequence?{target}:{}),...(state.nativeVersionName?{native:state.nativeVersionName}:{})}
  if(JSON.stringify(r)!==JSON.stringify(next))saveRequirement(next)
  r=next
 }
 return r
}
const staged=(s:OtaState|null)=>!!s&&s.sequence>0&&s.pending>s.sequence
const verifiedDownload=(s:OtaState|null)=>!!s&&['preparing','downloading','verifying'].includes(s.phase||'')
const ready=(state:OtaState|null):GateResult=>({mode:'ready',state,retryAt:0})
const open=(state:OtaState|null):GateResult=>({mode:'open',state,retryAt:0})
const retry=(state:OtaState|null):GateResult=>({mode:'retry',state,retryAt:Math.max(Date.now()+1000,lastAttempt+COOLDOWN_MS)})
function startupCheck(){
 if(bootCheck)return bootCheck
 bootCheck=(async()=>{
  let state:OtaState|null=null
  try{
   await markMobileReady()
   state=await getOtaProgress()
   const required=knownRequirement(state)
   if(staged(state))return ready(state)
   // Preserve genuine offline use only if no verified newer bundle is awaiting installation.
   if(!navigator.onLine&&!required&&!state.running&&!verifiedDownload(state))return open(state)
   if(!navigator.onLine&&!state.running)return retry(state)
   if(!required&&!state.running&&lastVerifiedCurrent?.sequence===state.sequence&&Date.now()-lastVerifiedCurrent.at<COOLDOWN_MS)return open(state)
   lastAttempt=Date.now()
   const result=await checkMobileUpdate(true)
   state=await getOtaProgress()
   const retained=knownRequirement(state)
   if(staged(state)||(result.sequence>0&&result.pending>result.sequence))return ready(state)
   // "current" comes from the native signature check, but a rejected bundle may
   // also return current; a previously verified required download cannot be
   // silently cleared until the installed sequence actually advances.
   if(result.status==='current'&&result.sequence>0&&state.sequence===result.sequence&&!retained&&!state.running&&!verifiedDownload(state)){
    lastVerifiedCurrent={sequence:result.sequence,at:Date.now()};return open(state)
   }
   if(!navigator.onLine&&!retained&&!state.running&&!verifiedDownload(state))return open(state)
   return retry(state)
  }catch{return retry(state)}
 })().finally(()=>{bootCheck=null})
 return bootCheck
}

export default function RequiredOtaGate({children}:{children:ReactNode}){
 const [mode,setMode]=useState<GateMode>('checking'),[progress,setProgress]=useState<OtaState|null>(null),[retryAt,setRetryAt]=useState(0),[now,setNow]=useState(Date.now()),[started,setStarted]=useState(Date.now())
 const mounted=useRef(false),busy=useRef(false),modeRef=useRef<GateMode>('checking'),lastRun=useRef(0),blockRun=useRef(true)
 const change=(next:GateMode)=>{modeRef.current=next;setMode(next)}
 async function run(block=true){
  if(busy.current)return;
  if(block){blockRun.current=true;if(modeRef.current!=='ready')change('checking')}
  busy.current=true;lastRun.current=Date.now();blockRun.current=block||modeRef.current!=='open';setStarted(Date.now())
  try{
   const result=await startupCheck()
   if(!mounted.current)return
   setProgress(result.state);setRetryAt(result.retryAt);setNow(Date.now())
   // A routine check during an active session shouldn't interrupt it if the
   // manifest cannot be reached and no signed update has been discovered.
   if(result.mode==='retry'&&!blockRun.current&&!knownRequirement(result.state)&&!verifiedDownload(result.state))return
   change(result.mode)
  }finally{busy.current=false}
 }
 useEffect(()=>{
  mounted.current=true;void run(true)
  const active=()=>{if(document.visibilityState==='visible'&&modeRef.current!=='ready'&&(modeRef.current==='retry'||Date.now()-lastRun.current>=COOLDOWN_MS))void run(modeRef.current!=='open')}
  const listener=App.addListener('appStateChange',({isActive})=>{if(isActive)active()})
  const online=()=>{if(modeRef.current!=='ready')void run(modeRef.current!=='open')}
  window.addEventListener('online',online);document.addEventListener('visibilitychange',active)
  const timer=window.setInterval(()=>{if(document.visibilityState==='visible'&&modeRef.current==='open'&&navigator.onLine&&Date.now()-lastRun.current>=COOLDOWN_MS)void run(false)},75000)
  return()=>{mounted.current=false;window.removeEventListener('online',online);document.removeEventListener('visibilitychange',active);clearInterval(timer);void listener.then(l=>l.remove()).catch(()=>{})}
 },[])
 useEffect(()=>{
  let live=true,timer:number|undefined
  async function poll(){
   try{
    const p=await getOtaProgress();if(!live)return
    setProgress(p);const required=knownRequirement(p)
    if(staged(p)){blockRun.current=true;change('ready')}
    else if(verifiedDownload(p)||p.running&&required){
     blockRun.current=true;change('checking');if(!busy.current&&p.running)void run(true)
    }else if(required&&modeRef.current==='open'){
     blockRun.current=true;setRetryAt(Date.now());change('retry')
    }
   }catch{}finally{if(live)timer=window.setTimeout(()=>void poll(),modeRef.current==='open'?2000:400)}
  }
  void poll();return()=>{live=false;window.clearTimeout(timer)}
 },[])
 useEffect(()=>{if(mode!=='retry')return;const timer=window.setTimeout(()=>{if(mounted.current&&modeRef.current==='retry'&&navigator.onLine)void run(true)},Math.max(1000,retryAt-Date.now()));return()=>window.clearTimeout(timer)},[mode,retryAt])
 useEffect(()=>{if(mode==='open'||mode==='ready')return;const tick=()=>setNow(Date.now());tick();const timer=window.setInterval(tick,1000);return()=>window.clearInterval(timer)},[mode])
 if(mode==='open')return <>{children}</>
 const seconds=Math.max(0,Math.ceil((retryAt-now)/1000)),slow=mode==='checking'&&now-started>12000
 return <main className="student-required-ota" dir="rtl" aria-label="تحديث Student الإلزامي"><section className="student-required-ota-card"><img src="/student-auth-brand.png" alt="Student"/><h1>تحديث Student</h1>
 {mode==='checking'?<><p>جاري التحقق من أحدث إصدار وتنزيل الملفات. لن تُفتح الواجهة حتى يكتمل التحديث.</p><UpdateProgressBar progress={progress} label="جاري التحقق من أحدث إصدار…"/>{slow&&<p role="status">قد يستغرق التحميل بعض الوقت مع الإنترنت الضعيف. انتظر اكتمال التحقق من الملفات.</p>}<button className="student-update-exit" type="button" onClick={()=>void App.exitApp().catch(()=>{})}>إغلاق التطبيق</button></>
 :mode==='ready'?<><p>تم تنزيل أحدث تحديث والتحقق منه بنجاح.</p><progress aria-label="اكتمل التنزيل" max={100} value={100}/><strong dir="ltr">100%</strong><p>أغلق التطبيق كلياً من التطبيقات الأخيرة وافتحه لتفعيل التحديث.</p><button type="button" onClick={()=>void App.exitApp().catch(()=>{})}>إغلاق التطبيق للتثبيت</button></>
 :<><p role="alert">تعذر إكمال التحديث. تحقق من الاتصال ثم أعد المحاولة. لن يتم تجاوز التحديث.</p><button type="button" disabled={seconds>0||busy.current} onClick={()=>void run(true)}>{seconds>0?`إعادة المحاولة بعد ${seconds} ثانية`:'إعادة المحاولة'}</button><button className="student-update-exit" type="button" onClick={()=>void App.exitApp().catch(()=>{})}>إغلاق التطبيق</button></>}
 <small>لا حاجة لتنزيل APK لتحديث الواجهة. حسابك وبياناتك محفوظة.</small></section></main>
}

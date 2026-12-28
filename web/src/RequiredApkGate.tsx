import {useEffect,useRef,useState,type ReactNode} from 'react'
import {App} from '@capacitor/app'
import {checkApkUpdate,installApkUpdate,getApkProgress,getOtaProgress,type UpdateProgress} from './mobileRuntime'
import UpdateProgressBar from './UpdateProgressBar'
import './required-ota-gate.css'
type Required={version:string;newVersion:string}
type Info={available:boolean;version:string;newVersion?:string}
// Only a native check of the signed APK metadata may establish a requirement.
// Persist it across a dropped connection, scoped to the exact installed version.
const CACHE='student-required-signed-apk-v1'
const VERIFY_TIMEOUT=8000
const versionPattern=/^\d{1,6}\.\d{1,6}\.\d{1,6}$/
// Browser's download manager is independent of the Android Student activity.
// Accept only a newer version from the native signed check; no arbitrary URL.
export function backgroundApkUrl(current:string,next:string){
 if(!versionPattern.test(current)||!versionPattern.test(next))return null
 const a=current.split('.').map(Number),b=next.split('.').map(Number)
 const different=b.findIndex((v,i)=>v!==a[i])
 if(different<0||b[different]<a[different])return null
 return 'https://github.com/hasan2llpm-prog/Student/releases/download/student-v'+next+'/Student.apk'
}
function readRequirement():Required|null{try{const r=JSON.parse(localStorage.getItem(CACHE)||'null');return r&&versionPattern.test(r.version)&&versionPattern.test(r.newVersion)?r:null}catch{return null}}
function saveRequirement(r:Required|null){try{if(r)localStorage.setItem(CACHE,JSON.stringify(r));else localStorage.removeItem(CACHE)}catch{}}
async function installedVersion(){try{const m=await getOtaProgress() as {nativeVersionName?:string};return m.nativeVersionName&&versionPattern.test(m.nativeVersionName)?m.nativeVersionName:'3.0.0'}catch{return '3.0.0'}}
let inFlight:Promise<Info>|null=null
function signedCheck(){if(!inFlight)inFlight=checkApkUpdate().finally(()=>{inFlight=null});return inFlight}
export default function RequiredApkGate({children}:{children:ReactNode}){
 const [mode,setMode]=useState<'checking'|'open'|'required'>('checking'),[required,setRequired]=useState<Required|null>(null),[busy,setBusy]=useState(false),[progress,setProgress]=useState<UpdateProgress|null>(null),[status,setStatus]=useState('')
 const mounted=useRef(false),checking=useRef(false)
 async function check(){
  if(checking.current)return;checking.current=true
  try{
   const native=await Promise.race([installedVersion(),new Promise<string>(r=>setTimeout(()=>r('3.0.0'),1000))])
   const cached=readRequirement();const retained=cached?.version===native?cached:null
   if(cached&&!retained)saveRequirement(null)
   if(!navigator.onLine){if(mounted.current){setRequired(retained);setMode(retained?'required':'open')}return}
   if(retained&&mounted.current){setRequired(retained);setMode('required')}
   let timer:ReturnType<typeof setTimeout>|undefined
   const checked=signedCheck().then(info=>{
    if(info.available&&info.newVersion&&versionPattern.test(info.version)&&versionPattern.test(info.newVersion)){
      const r={version:info.version,newVersion:info.newVersion};saveRequirement(r);return r
    }
    saveRequirement(null);return null
   })
   try {
    const result=await Promise.race([checked,new Promise<Required|null>(resolve=>{timer=setTimeout(()=>resolve(retained),VERIFY_TIMEOUT)})])
    if(mounted.current){setRequired(result);setMode(result?'required':'open')}
   }catch{if(mounted.current){setRequired(retained);setMode(retained?'required':'open')}}finally{if(timer)clearTimeout(timer)}
  }finally{checking.current=false}
 }
 useEffect(()=>{mounted.current=true;void check();const listener=App.addListener('appStateChange',({isActive})=>{if(isActive)void check()});return()=>{mounted.current=false;void listener.then(l=>l.remove())}},[])
 useEffect(()=>{if(!busy)return;let live=true,timer:number|undefined;async function poll(){try{const p=await getApkProgress();if(live)setProgress(p)}catch{}finally{if(live)timer=window.setTimeout(()=>void poll(),400)}}void poll();return()=>{live=false;clearTimeout(timer)}},[busy])
 if(mode==='open')return <>{children}</>
 const externalDownload=required?backgroundApkUrl(required.version,required.newVersion):null
 return <main className="student-required-ota" dir="rtl" aria-label="تحديث Student الإلزامي"><section className="student-required-ota-card"><img src="/student-auth-brand.png" alt="Student"/><h1>تحديث Student</h1>
 {mode==='checking'?<><p>جاري التحقق من نسخة التطبيق.</p><UpdateProgressBar label="جاري التحقق…"/></>:<><p>يلزم تحديث التطبيق إلى الإصدار <strong dir="ltr">{required?.newVersion}</strong> قبل المتابعة.</p><p>سيتم تثبيته فوق نسختك الحالية، وتبقى بيانات حسابك وتقدمك محفوظة.</p>{busy&&<UpdateProgressBar progress={progress} label="جاري تنزيل التحديث والتحقق من التوقيع…"/>}<button type="button" disabled={busy} aria-describedby="apk-internal-help" onClick={()=>{setBusy(true);setProgress(null);setStatus('');void installApkUpdate().then(()=>setStatus('أكمل التثبيت من نافذة Android.')).catch(e=>setStatus(typeof e?.message==='string'?e.message:'تعذر تنزيل التحديث. حاول مرة أخرى.')).finally(()=>setBusy(false))}}>{busy?'جاري التنزيل…':'تنزيل وتثبيت التحديث'}</button><small id="apk-internal-help">تنزيل داخلي: ابقَ داخل Student حتى يكتمل، ولا تغلق التطبيق أو تنتقل إلى تطبيق آخر.</small>{externalDownload&&<><a aria-label="تحميل بالخلفية عبر المتصفح" aria-describedby="apk-background-help" href={externalDownload} onClick={e=>{if(busy){e.preventDefault();setStatus('إذا توقف التنزيل الداخلي، أغلق Student وافتحه واختر التحميل بالخلفية.');return}setStatus('تابع تنزيل الملف في المتصفح. بعد اكتماله افتح Student.apk من التنزيلات وأكمل التثبيت.')}} style={{width:'100%',boxSizing:'border-box',border:'1px solid var(--j-primary,#9b5308)',borderRadius:13,minHeight:44,padding:'11px 8px',fontSize:14,fontWeight:700,color:'var(--j-primary,#9b5308)',background:'var(--j-panel,var(--surface,#fff))',textDecoration:'none',display:'grid',placeItems:'center',opacity:busy ? 0.6 : 1}} aria-disabled={busy||undefined}>تحميل بالخلفية (المتصفح)</a><small id="apk-background-help">تنزيل بالخلفية: يمكنك الخروج ومتابعة استخدام الهاتف. بعد اكتماله افتح الملف من تنزيلات المتصفح.</small></>}{status&&<p role="status">{status}</p>}<small>لا تحذف التطبيق الحالي. أندرويد يتحقق من توقيع النسخة قبل تثبيتها كتحديث.</small></>}</section></main>
}

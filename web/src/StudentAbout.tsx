import {useEffect,useState} from 'react'
import {App} from '@capacitor/app'
import {FileText,Shield,Smartphone,Layers,ChevronDown} from 'lucide-react'
import {isNative,isStudentRelease,mobileVersion} from './mobileRuntime'
import {getSettings,subscribeAdmin,type Settings} from './previewAdminApi'
import ApkUpdatePanel from './ApkUpdatePanel'
import OtaUpdatePanel from './OtaUpdatePanel'
import './student-about.css'

/** The actual Android shell and signed interface revisions are distinct. */
export default function StudentAbout(){
 const [settings,setSettings]=useState<Settings|null>(null)
 const [apkVersion,setApkVersion]=useState<string|null>(null)
 const [webVersion,setWebVersion]=useState<number|null>(null)
 const [apkRead,setApkRead]=useState(false),[webRead,setWebRead]=useState(false)
 useEffect(()=>{
  let live=true
  const read=()=>void getSettings().then(x=>{if(live)setSettings(x)}).catch(()=>{})
  read();const stop=subscribeAdmin(read,'student_preview_settings_v1')
  if(isStudentRelease)void App.getInfo().then(info=>{if(live)setApkVersion(info.version||null)}).catch(()=>{}).finally(()=>{if(live)setApkRead(true)})
  if(isNative)void mobileVersion().then(v=>{if(live&&Number.isSafeInteger(v)&&v>0)setWebVersion(v)}).catch(()=>{}).finally(()=>{if(live)setWebRead(true)})
  return()=>{live=false;stop()}
 },[])
 return <section className="student-about" dir="rtl" aria-label="معلومات وإصدارات تطبيق Student">
  <header className="sab-hero">
   <div className="sab-brand"><img src="/student-auth-brand.png" alt=""/><div><h2 dir="ltr">Student</h2><p>منصتك لتعلّم اللغة الإنجليزية</p></div></div>
   <span className="sab-hero-caption"><Shield size={14} aria-hidden="true"/>معلومات التطبيق والتحديثات</span>
  </header>
  {isStudentRelease&&<section className="sab-card" aria-label="إصدار التطبيق">
   <header className="sab-card-heading"><span className="sab-icon sab-icon-app"><Smartphone size={23} aria-hidden="true"/></span><div><h3>إصدار التطبيق</h3><p>النسخة المثبّتة على هاتفك</p></div><div className="sab-version"><strong dir="ltr">{apkVersion??(apkRead?'—':'…')}</strong><small>APK</small></div></header>
   <ApkUpdatePanel compact installedVersion={apkVersion}/>
  </section>}
  {isNative&&<section className="sab-card" aria-label="إصدار الواجهة">
   <header className="sab-card-heading"><span className="sab-icon sab-icon-web"><Layers size={23} aria-hidden="true"/></span><div><h3>إصدار الواجهة</h3><p>محتوى وميزات التطبيق</p></div><div className="sab-version"><strong dir="ltr">{webVersion??(webRead?'—':'…')}</strong><small>OTA</small></div></header>
   <OtaUpdatePanel compact/>
  </section>}
  {(settings?.terms||settings?.rules)&&<section className="sab-legal" aria-label="الشروط والسياسات">
   {settings.terms&&<details><summary><FileText size={17} aria-hidden="true"/><span>شروط الاستخدام</span><ChevronDown size={16} aria-hidden="true"/></summary><p>{settings.terms}</p></details>}
   {settings.rules&&<details><summary><Shield size={17} aria-hidden="true"/><span>قواعد التطبيق</span><ChevronDown size={16} aria-hidden="true"/></summary><p>{settings.rules}</p></details>}
  </section>}
  <footer className="sab-footer">تعلّم الإنجليزية مع Student</footer>
 </section>
}

import {useEffect,useRef,useState,type FormEvent,type MouseEvent} from 'react'
import {ArrowRight,CheckCircle2,Eye,EyeOff,KeyRound,LogIn,Mail,ShieldCheck,UserPlus} from 'lucide-react'
import * as api from './productionClient'
import {StableInput} from './StableField'
import {normalizeReferralCode,validReferralCode,referralSignupEnabled,validateReferralCode} from './studentReferral'
import {isStudentRelease} from './mobileRuntime'
import {registerMobileBack} from './mobileBack'
import {beginGoogle,googleAuthMessage,shouldOpenGoogleSignup,clearGoogleSignupRoute} from './studentGoogleAuth'
import './student-auth-flow.css'

type Panel='login'|'signup'|'email-recovery'|'admin-recovery'|'confirm-email'|'admin-done'

const usernamePattern=/^[a-z0-9_.]{1,64}$/
const recoveryCodePattern=/^[a-f0-9]{32}$/i
function field(form:FormData,name:string){return String(form.get(name)??'')}
function cleanUsername(value:string){return api.cleanEmail(value).replace(/^@/,'').toLowerCase()}
function Status({message,error=false}:{message:string;error?:boolean}){return message?<p className={'student-auth-status '+(error?'sa-error':'')} role={error?'alert':'status'}>{message}</p>:null}
function PasswordField({name='password',title='كلمة المرور',newPassword=false,showControl=true}:{name?:string;title?:string;newPassword?:boolean;showControl?:boolean}){
 const [show,setShow]=useState(false)
 return <label>{title}<div className="student-secret">
  <input name={name} type={show?'text':'password'} autoComplete={newPassword?'new-password':'current-password'} required minLength={newPassword?8:undefined} maxLength={128}/>
  {showControl&&<button type="button" onClick={()=>setShow(v=>!v)} aria-label={show?'إخفاء '+title:'إظهار '+title}>{show?<EyeOff size={19}/>:<Eye size={19}/>}</button>}
 </div></label>
}
function ReferralField(){
 const [enabled,setEnabled]=useState(true)
 useEffect(()=>{let active=true;void referralSignupEnabled().then(value=>{if(active)setEnabled(value===true)}).catch(()=>{});return()=>{active=false}},[])
 return enabled?<label>رمز الإحالة (إلزامي)<StableInput name="referral_code" dir="ltr" inputMode="numeric" required autoComplete="off" maxLength={19} placeholder="رمز الشخص الذي دعاك"/></label>:null
}
function GoogleAction({signup=false,enabled,busy,onClick}:{signup?:boolean;enabled:boolean;busy:boolean;onClick:(event:MouseEvent<HTMLButtonElement>)=>void}){
 const label=signup?'إنشاء حساب باستخدام Google':'تسجيل الدخول باستخدام Google'
 return <div className="sa-google-block">
  <div className="sa-google-separator"><span/>أو<span/></div>
  <button className="sa-google-button" type="button" disabled={busy||!enabled} onClick={onClick} aria-describedby={!enabled?'sa-google-pending':undefined}>
   <img src="/student-google-g.png" alt="" width="20" height="20" draggable={false}/>
   <span>{label}</span>
  </button>
  {!enabled&&<small className="sa-google-hint" id="sa-google-pending">قيد التفعيل</small>}
 </div>
}
function ConfirmSteps(){return <ol className="sa-steps">
 <li><span>1</span><div><b>افتح بريدك الإلكتروني</b><small>ابحث عن رسالة تأكيد Student، وتحقق من الرسائل غير المرغوب فيها (Spam) أيضاً.</small></div></li>
 <li><span>2</span><div><b>اضغط رابط تأكيد البريد</b><small>انتظر ظهور نتيجة التأكيد في المتصفح. لا تشارك الرابط مع أحد.</small></div></li>
 <li><span>3</span><div><b>ارجع إلى Student</b><small>اختر «تسجيل الدخول»، وأدخل البريد وكلمة المرور نفسها، ثم أكمل بيانات ملفك الشخصي.</small></div></li>
 </ol>}

export default function OriginalAuthScreen({onBack}:{onBack:()=>void}){
 const [panel,setPanel]=useState<Panel>(()=>shouldOpenGoogleSignup()?'signup':'login'),[loginId,setLoginId]=useState(''),[signupEmail,setSignupEmail]=useState(''),[recoveryEmail,setRecoveryEmail]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[isError,setIsError]=useState(false),[resendAfter,setResendAfter]=useState(0),[clock,setClock]=useState(Date.now())
 useEffect(()=>{clearGoogleSignupRoute()},[])
 const locked=useRef(false),[googleReady,setGoogleReady]=useState(false),[googleTestEmail,setGoogleTestEmail]=useState('')
 useEffect(()=>{if(!isStudentRelease)return;let live=true;void api.googleSignupAvailable().then(value=>{if(live)setGoogleReady(value)});return()=>{live=false}},[])
 const activeGoogleEmail=api.cleanEmail(panel==='signup'?signupEmail:panel==='login'?loginId:'').toLowerCase()
 useEffect(()=>{setGoogleTestEmail('');if(!isStudentRelease||googleReady||!api.validEmail(activeGoogleEmail))return;let live=true;const t=setTimeout(()=>void api.googleSignupAvailable(activeGoogleEmail).then(ok=>{if(live&&ok)setGoogleTestEmail(activeGoogleEmail)}),500);return()=>{live=false;clearTimeout(t)}},[activeGoogleEmail,googleReady])
 const googleVisible=googleReady||!!googleTestEmail&&googleTestEmail===activeGoogleEmail
 async function googleStart(form:HTMLFormElement|null,signup:boolean){if(busy||locked.current)return;const f=form?new FormData(form):new FormData();
  if(signup){
   const email=api.cleanEmail(field(f,'email'))
   if(!api.validEmail(email)){status('أدخل بريد Google الصحيح.',true);return}
   if(!validReferralCode(normalizeReferralCode(field(f,'referral_code')))){status('أدخل رمز الإحالة الصالح أولاً.',true);return}
   if(f.get('understood')!=='on'){status('أكّد قراءتك لشروط إنشاء الحساب.',true);return}
  }
  locked.current=true;setBusy(true);status('');try{await beginGoogle(signup?api.cleanEmail(field(f,'email')):api.validEmail(activeGoogleEmail)?activeGoogleEmail:'',field(f,'referral_code'),signup)}catch(e){status(googleAuthMessage(e),true)}finally{locked.current=false;setBusy(false)}}
 function status(text:string,error=false){setMessage(text);setIsError(error)}
 function switchTo(next:Panel){if(locked.current)return;status('');setPanel(next)}
 useEffect(()=>registerMobileBack(()=>{if(locked.current)return true;if(panel==='login')return false;switchTo('login');return true},25),[panel])
 useEffect(()=>{if(panel!=='confirm-email'||resendAfter<=Date.now())return;const timer=window.setInterval(()=>setClock(Date.now()),1000);return()=>clearInterval(timer)},[panel,resendAfter])
 async function run(action:()=>Promise<void>){if(locked.current)return;locked.current=true;setBusy(true);status('');try{await action()}catch(e){status(api.authMessage(e),true)}finally{locked.current=false;setBusy(false)}}
 async function login(e:FormEvent<HTMLFormElement>){e.preventDefault();const f=new FormData(e.currentTarget),raw=api.cleanEmail(field(f,'login')),password=field(f,'password'),isEmail=api.validEmail(raw),username=cleanUsername(raw);setLoginId(raw)
  if((!isEmail&&!usernamePattern.test(username))||!password){status('أدخل البريد الإلكتروني أو اليوزر وكلمة المرور.',true);return}
  await run(async()=>{const r=isEmail?await api.production.auth.signInWithPassword({email:raw,password}):await api.signInWithUsername(username,password);if(r.error)throw r.error})
 }
 async function signup(e:FormEvent<HTMLFormElement>){e.preventDefault();const f=new FormData(e.currentTarget),email=api.cleanEmail(field(f,'email')),password=field(f,'password'),confirmation=field(f,'confirm'),referral=normalizeReferralCode(field(f,'referral_code'));setSignupEmail(email)
  if(!api.validEmail(email)){status('أدخل بريداً إلكترونياً صحيحاً يمكنك الوصول إليه.',true);return}
  if(password.length<8||password.length>128||password!==confirmation){status('كلمة المرور من 8 أحرف على الأقل، ويجب أن تتطابق مع التأكيد.',true);return}
  if(referral&&!validReferralCode(referral)){status('أدخل رمز إحالة رقمي صالح.',true);return}
  if(f.get('understood')!=='on'){status('أكّد قراءتك لتعليمات إنشاء الحساب.',true);return}
  await run(async()=>{const required=await referralSignupEnabled();if(required&&(!validReferralCode(referral)||!await validateReferralCode(referral))){status('رمز الإحالة إلزامي. أدخل رمز دعوة صالحاً.',true);return}
   // Default Auth mail confirmation target remains the project's current authorized URL.
   const r=await api.production.auth.signUp({email,password,options:{data:{student_referral_policy:'v1',student_referral_code:referral}}})
   if(r.error)throw r.error
   if(!r.data.session){setLoginId(email);setResendAfter(Date.now()+60000);setClock(Date.now());setPanel('confirm-email')}
  })
 }
 async function resetEmail(e:FormEvent<HTMLFormElement>){e.preventDefault();const email=api.cleanEmail(field(new FormData(e.currentTarget),'email'));setRecoveryEmail(email);if(!api.validEmail(email)){status('أدخل البريد الإلكتروني الصحيح المرتبط بالحساب.',true);return}
  await run(async()=>{const r=await api.recovery.auth.resetPasswordForEmail(email,{redirectTo:api.RECOVERY_REDIRECT});if(r.error)throw r.error;status('إذا كان البريد مسجلاً، سيصلك رابط الاستعادة. افتح البريد أو Spam، واضغط الرابط لفتح Student وتعيين كلمة مرور جديدة، ثم ارجع لتسجيل الدخول.')})
 }
 async function resetCode(e:FormEvent<HTMLFormElement>){e.preventDefault();const f=new FormData(e.currentTarget),username=cleanUsername(field(f,'username')),code=field(f,'code').replace(/[-\s]/g,''),password=field(f,'password'),confirm=field(f,'confirm')
  if((!usernamePattern.test(username)&&!(username.length<=254&&api.validEmail(username)))||!recoveryCodePattern.test(code)){status('تحقق من اليوزر أو البريد الإلكتروني ورمز الإدارة.',true);return}
  if(password.length<8||password.length>128||password!==confirm){status('كلمة المرور من 8 أحرف على الأقل ويجب أن تتطابق.',true);return}
  await run(async()=>{try{await api.recoverWithAdminCode(username,code,password);setLoginId(username);setPanel('admin-done')}catch(e){status((e as Error)?.message||'تعذرت الاستعادة.',true)}})
 }
 async function resend(){if(!api.validEmail(signupEmail)||Date.now()<resendAfter)return;await run(async()=>{const r=await api.production.auth.resend({type:'signup',email:signupEmail});if(r.error)throw r.error;setResendAfter(Date.now()+60000);setClock(Date.now());status('تم طلب إعادة إرسال رسالة التأكيد. افحص بريدك ومجلد Spam.')})}
 const rootPanel=panel==='login'||panel==='signup',remaining=Math.max(0,Math.ceil((resendAfter-clock)/1000))
 return <main className="student-mobile-auth sa-screen" dir="rtl"><section className="student-auth-content sa-content">
  <header className="student-auth-brand"><img src="/student-auth-brand.png" alt="Student"/><h1>Student</h1><span>أهلاً بك</span></header>
  {rootPanel?<div className="student-auth-tabs sa-tabs" role="tablist" aria-label="نوع الحساب">
   <button type="button" role="tab" id="sa-login-tab" aria-controls="sa-login-panel" aria-selected={panel==='login'} disabled={busy} onClick={()=>switchTo('login')}><LogIn size={18}/> الحساب القديم</button>
   <button type="button" role="tab" id="sa-signup-tab" aria-controls="sa-signup-panel" aria-selected={panel==='signup'} disabled={busy} onClick={()=>switchTo('signup')}><UserPlus size={18}/> إنشاء حساب جديد</button>
  </div>:<button className="sa-return" type="button" onClick={()=>switchTo('login')} disabled={busy}><ArrowRight size={18}/> تسجيل الدخول</button>}
  {panel==='login'&&<section role="tabpanel" id="sa-login-panel" aria-labelledby="sa-login-tab" className="sa-panel">
   <div className="sa-intro"><h2>حساب Student الأصلي</h2><p>سجّل دخولك بحساب Student الحالي؛ بياناتك وتقدمك محفوظان.</p></div>
   <form className="student-auth-form" noValidate onSubmit={login}>
    <label>اليوزر أو البريد الإلكتروني<StableInput name="login" value={loginId} onChange={e=>setLoginId(e.currentTarget.value)} autoComplete="username" dir="ltr" autoCapitalize="none" spellCheck={false} required/></label>
    <PasswordField/><button className="student-auth-submit" type="submit" disabled={busy}>{busy?'جارٍ تسجيل الدخول…':'دخول'}</button>
    <Status message={message} error={isError}/>
   </form>
   <div className="sa-recovery"><h3>نسيت كلمة المرور؟</h3>
    <button type="button" disabled={busy} onClick={()=>{if(api.validEmail(loginId))setRecoveryEmail(loginId);switchTo('email-recovery')}}><span className="sa-recovery-icon"><Mail size={20}/></span><span><b>رابط استعادة بالبريد</b><small>إذا كان بإمكانك فتح بريدك الإلكتروني</small></span></button>
    <button type="button" disabled={busy} onClick={()=>switchTo('admin-recovery')}><span className="sa-recovery-icon"><KeyRound size={20}/></span><span><b>رمز استعادة من الإدارة</b><small>إذا تعذّر الوصول إلى بريدك</small></span></button>
   </div>
   {isStudentRelease&&<><GoogleAction enabled={googleVisible} busy={busy} onClick={()=>void googleStart(null,false)}/>{googleVisible&&<button className="student-auth-switch" type="button" disabled={busy} onClick={()=>switchTo('signup')}>جديد في Student؟ أنشئ حساباً باستخدام Google ورمز الإحالة</button>}</>}
  </section>}
  {panel==='signup'&&<section role="tabpanel" id="sa-signup-panel" aria-labelledby="sa-signup-tab" className="sa-panel">
   <div className="sa-intro"><h2>إنشاء حساب جديد</h2><p>هذا القسم للمستخدمين الجدد فقط. إذا لديك حساب قديم اختر تسجيل الدخول.</p></div>
   <form className="student-auth-form" noValidate onSubmit={signup}>
    <label>البريد الإلكتروني<StableInput name="email" type="email" value={signupEmail} onChange={e=>setSignupEmail(e.currentTarget.value)} dir="ltr" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} required/><small>استخدم بريداً يمكنك الوصول إليه لتأكيد الحساب واستعادته.</small></label>
    <PasswordField newPassword/><PasswordField name="confirm" title="تأكيد كلمة المرور" newPassword showControl={false}/><ReferralField/>
    <div className="sa-note"><b><ShieldCheck size={17}/> شروط الحساب الجديد</b><p>كلمة مرور من 8 أحرف على الأقل، تأكيد البريد، رمز إحالة صالح عند اشتراطه، ثم إكمال الاسم الحقيقي واليوزر الفريد والصورة والمحافظة والجنس والمدرسة ونوع الحساب. تُثبّت البيانات الأساسية لمدة 14 يوماً.</p></div>
    <details className="sa-instructions" open><summary>ماذا أفعل بعد إنشاء الحساب؟</summary><ConfirmSteps/></details>
    <label className="sa-check"><input name="understood" type="checkbox" required/><span>قرأت شروط إنشاء الحساب وتعليماته.</span></label>
    <button type="submit" className="student-auth-submit" disabled={busy}>{busy?'جارٍ إنشاء الحساب…':'إنشاء الحساب'}</button>{isStudentRelease&&<><GoogleAction signup enabled={googleVisible} busy={busy} onClick={e=>void googleStart(e.currentTarget.form,true)}/>{googleVisible&&<small className="sa-google-hint">لحساب Google: البريد ورمز الإحالة وتأكيد قراءة الشروط فقط.</small>}</>}<Status message={message} error={isError}/>
   </form>
  </section>}
  {panel==='email-recovery'&&<section className="sa-panel"><div className="sa-intro"><h2>استعادة عبر البريد</h2><p>أرسل رابط تغيير كلمة المرور إلى بريد حسابك الأصلي.</p></div><form className="student-auth-form" noValidate onSubmit={resetEmail}><label>البريد الإلكتروني<StableInput name="email" type="email" inputMode="email" value={recoveryEmail} onChange={e=>setRecoveryEmail(e.currentTarget.value)} dir="ltr" autoComplete="email" required autoCapitalize="none" spellCheck={false}/></label><button className="student-auth-submit" type="submit" disabled={busy}>{busy?'جارٍ الإرسال…':'إرسال رابط الاستعادة'}</button><Status message={message} error={isError}/></form><button className="student-auth-switch" type="button" disabled={busy} onClick={()=>switchTo('admin-recovery')}>لا أستطيع فتح البريد · رمز الإدارة</button></section>}
  {panel==='admin-recovery'&&<section className="sa-panel"><div className="sa-intro"><h2>استعادة برمز الإدارة</h2><p>اطلب رمزاً من الإدارة بعد التأكد من ملكية حسابك. صالح لمرة واحدة لمدة 10 دقائق.</p></div><form className="student-auth-form" noValidate onSubmit={resetCode}><label>اليوزر أو البريد الإلكتروني المسجل<StableInput name="username" autoComplete="username" dir="ltr" autoCapitalize="none" spellCheck={false} required/><small>إذا كان ملفك غير مكتمل ولا تملك يوزراً، استخدم البريد المسجل في الحساب.</small></label><label>رمز الاستعادة<StableInput name="code" dir="ltr" autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} required/></label><PasswordField title="كلمة المرور الجديدة" newPassword/><PasswordField name="confirm" title="تأكيد كلمة المرور" newPassword showControl={false}/><button className="student-auth-submit" type="submit" disabled={busy}>{busy?'جارٍ الاستعادة…':'استعادة الحساب'}</button><Status message={message} error={isError}/></form></section>}
  {panel==='confirm-email'&&<section className="sa-panel sa-confirm"><span className="sa-confirm-icon"><Mail size={30}/></span><div className="sa-intro"><h2>الخطوة التالية: تأكيد بريدك</h2><p>تم طلب إرسال رسالة تأكيد إلى البريد التالي:</p><b dir="ltr" className="sa-email">{signupEmail}</b></div><ConfirmSteps/><button className="student-auth-submit" type="button" disabled={busy} onClick={()=>switchTo('login')}>العودة إلى تسجيل الدخول</button><button type="button" className="student-auth-switch" disabled={busy||remaining>0} onClick={()=>void resend()}>{busy?'جارٍ الإرسال…':remaining>0?'إعادة إرسال الرابط بعد '+remaining+' ث':'لم يصلني الرابط · إعادة الإرسال'}</button><Status message={message} error={isError}/></section>}
  {panel==='admin-done'&&<section className="sa-panel sa-confirm"><span className="sa-confirm-icon"><CheckCircle2 size={32}/></span><div className="sa-intro"><h2>تم تغيير كلمة المرور</h2><p>ادخل باليوزر وكلمة المرور الجديدة. حسابك الأصلي يبقى كما هو.</p></div><button className="student-auth-submit" type="button" onClick={()=>switchTo('login')}>تسجيل الدخول</button></section>}
  {!isStudentRelease&&<button type="button" className="student-original-link" onClick={onBack}>حساب النسخة التجريبية</button>}
 </section></main>
}

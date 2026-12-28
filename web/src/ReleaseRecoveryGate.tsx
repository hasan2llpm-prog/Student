import {useEffect,useState,type ReactNode,type FormEvent} from 'react'
import {App} from '@capacitor/app'
import {receiveInviteLink} from './studentInvite'
import {recovery,authMessage} from './productionClient'
import {finishGoogle,googleAuthMessage,googleAuthOffersSignup,openGoogleSignupOnReturn} from './studentGoogleAuth'
let consumed=''
let pending:Promise<boolean>|null=null
export default function ReleaseRecoveryGate({children}:{children:ReactNode}){
 const [mode,setMode]=useState<'idle'|'loading'|'reset'|'error'>('idle'),[status,setStatus]=useState(''),[busy,setBusy]=useState(false),[googleMode,setGoogleMode]=useState(false),[offerSignup,setOfferSignup]=useState(false)
 useEffect(()=>{let live=true;const handle=async(raw:string)=>{if(!live)return;let u:URL;try{u=new URL(raw)}catch{return}
 if(u.protocol!=='student:'||u.hostname!=='reset-password')return;if(receiveInviteLink(raw))return;if(u.searchParams.get('flow')==='google'){setGoogleMode(true);setOfferSignup(false);setMode('loading');try{await finishGoogle(raw);if(live){setStatus('');setMode('idle')}}catch(e){if(live){setStatus(googleAuthMessage(e));setOfferSignup(googleAuthOffersSignup(e));setMode('error')}}return}setGoogleMode(false);setMode('loading');const q=new URLSearchParams(u.search);for(const [k,v] of new URLSearchParams(u.hash.slice(1)))q.set(k,v)
 try{if(raw!==consumed){consumed=raw;pending=(async()=>{if(q.get('type')!=='recovery'||!q.get('access_token')||!q.get('refresh_token'))throw Error('invalid')
 const r=await recovery.auth.setSession({access_token:q.get('access_token')!,refresh_token:q.get('refresh_token')!});if(r.error||!r.data.session)throw Error('invalid');return true})()}if(!pending||!await pending)throw Error('invalid')
 if(live)setMode('reset')}catch{if(live){setStatus('الرابط غير صالح أو انتهت صلاحيته. اطلب رابطاً جديداً.');setMode('error')}}}
 const listener=App.addListener('appUrlOpen',e=>void handle(e.url));void App.getLaunchUrl().then(e=>{if(e?.url)void handle(e.url)}).catch(()=>{});return()=>{live=false;void listener.then(h=>h.remove())}
 },[])
 async function save(e:FormEvent<HTMLFormElement>){e.preventDefault();if(busy)return;const f=new FormData(e.currentTarget),a=String(f.get('password')||''),b=String(f.get('confirm')||'');if(a.length<8||a!==b){setStatus('أدخل كلمة مرور من 8 أحرف على الأقل وتأكد من تطابقها.');return}setBusy(true);try{const r=await recovery.auth.updateUser({password:a});if(r.error)throw r.error;setMode('error');setStatus('تم تغيير كلمة المرور. يمكنك تسجيل الدخول بكلمة المرور الجديدة.');void recovery.auth.signOut({scope:'local'})}catch(e){setStatus(authMessage(e))}finally{setBusy(false)}}
 if(mode==='idle')return <>{children}</>
 return <main className="student-mobile-auth" dir="rtl"><section className="student-auth-content"><header className="student-auth-brand"><img src="/student-auth-brand.png" alt="Student"/><h1>{googleMode?'تسجيل Google':'استعادة كلمة المرور'}</h1></header>{mode==='loading'?<p>جاري التحقق…</p>:mode==='reset'?<form className="student-auth-form" onSubmit={save}><label>كلمة المرور الجديدة<input name="password" type="password" minLength={8} required autoComplete="new-password"/></label><label>تأكيد كلمة المرور<input name="confirm" type="password" minLength={8} required autoComplete="new-password"/></label><button className="student-auth-submit" disabled={busy}>{busy?'جاري الحفظ…':'حفظ كلمة المرور'}</button></form>:null}{status&&<p role="status" className="student-auth-status">{status}</p>}{googleMode&&mode==='error'&&offerSignup&&<button className="student-auth-submit" type="button" onClick={()=>{openGoogleSignupOnReturn();setMode('idle');setStatus('');setOfferSignup(false);setGoogleMode(false)}}>إنشاء حساب جديد</button>}<button className="student-auth-switch" disabled={busy} onClick={()=>{setMode('idle');setStatus('');if(!googleMode)void recovery.auth.signOut({scope:'local'});setGoogleMode(false)}}>العودة للتطبيق</button></section></main>
}

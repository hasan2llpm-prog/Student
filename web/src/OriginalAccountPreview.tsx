import {useMemo,useState,useRef,type FormEvent} from 'react'
import {createClient} from '@supabase/supabase-js'
import {ArrowRight,Eye,EyeOff,ShieldCheck,UserRound,MapPin,AtSign} from 'lucide-react'
import './stage-mobile-auth.css'

const PROD_URL="https://mlcbixsyizsuxxfjwrym.supabase.co"
const PROD_PUBLIC_KEY="sb_publishable_DDvBmb3o1x_VfArVUg-mzw_nbsR7rRA"
const PROFILE_SELECT='id,full_name,username,governorate,role,avatar_url'
type OriginalProfile={id:string;full_name:string|null;username:string|null;governorate:string|null;role:string|null;avatar_url:string|null}

// Explicit, in-memory production sign-in for the user's own profile ONLY.
// No persistence, staging token exchange, device registration, or production app writes.
function makeReadOnlyClient(){
 let ownId=''
 const guardedFetch:typeof fetch=async(input,init)=>{
  const u=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url)
  const method=(init?.method||(input instanceof Request?input.method:'GET')).toUpperCase()
  if(u.origin!==new URL(PROD_URL).origin)throw Error('العنوان غير مسموح')
  const login=u.pathname==='/auth/v1/token'&&method==='POST'&&u.searchParams.get('grant_type')==='password'
  const ownAuth=u.pathname==='/auth/v1/user'&&method==='GET'
  const logout=u.pathname==='/auth/v1/logout'&&method==='POST'&&u.searchParams.get('scope')==='local'
  const profile=u.pathname==='/rest/v1/profiles'&&method==='GET'&&!!ownId&&u.searchParams.get('id')==='eq.'+ownId&&u.searchParams.get('select')===PROFILE_SELECT
  if(!login&&!ownAuth&&!logout&&!profile)throw Error('وضع القراءة فقط')
  return fetch(input,init)
 }
 const client=createClient(PROD_URL,PROD_PUBLIC_KEY,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,storageKey:'student-original-readonly-preview'},global:{fetch:guardedFetch}})
 return {client,setOwnId:(id:string)=>{ownId=id}}
}
function safeAvatar(url:string|null|undefined){if(!url)return '';try{const parsed=new URL(url);return parsed.origin===new URL(PROD_URL).origin&&parsed.pathname.startsWith('/storage/v1/object/public/')?parsed.href:''}catch{return ''}}
function errorMessage(e:unknown){const msg=(e as Error)?.message?.toLowerCase()||'';if(msg.includes('invalid login')||msg.includes('invalid credentials'))return 'بيانات الحساب الأصلي غير صحيحة.';if(msg.includes('email not confirmed'))return 'أكد بريدك الإلكتروني أولاً.';if(msg.includes('network')||msg.includes('fetch'))return 'تحقق من اتصال الإنترنت.';if(msg.includes('rate limit'))return 'انتظر قليلاً ثم أعد المحاولة.';return 'تعذر إكمال الدخول للحساب الأصلي.'}
export default function OriginalAccountPreview({onBack}:{onBack:()=>void}){
 const {client,setOwnId}=useMemo(makeReadOnlyClient,[]),[email,setEmail]=useState(''),[password,setPassword]=useState(''),[show,setShow]=useState(false),[busy,setBusy]=useState(false),[status,setStatus]=useState(''),[profile,setProfile]=useState<OriginalProfile|null>(null),[authenticated,setAuthenticated]=useState(false);const inFlight=useRef(false)
 async function login(e:FormEvent<HTMLFormElement>){e.preventDefault();if(inFlight.current)return;const fields=new FormData(e.currentTarget);const actualPassword=String(fields.get('password')??password);const normalized=String(fields.get('email')??email).normalize('NFKC').replace(/[\s\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g,'');if(!normalized.includes('@')||!actualPassword){setStatus('أدخل البريد وكلمة المرور.');return}inFlight.current=true;setBusy(true);setStatus('');try{
  const auth=await client.auth.signInWithPassword({email:normalized,password:actualPassword});setPassword('');if(auth.error||!auth.data.user)throw auth.error||Error('login failed')
  const uid=auth.data.user.id;setOwnId(uid);setAuthenticated(true)
  const result=await client.from('profiles').select(PROFILE_SELECT).eq('id',uid).maybeSingle()
  if(result.error||!result.data||result.data.id!==uid){setStatus('نجح تسجيل الدخول، لكن تعذر عرض الملف الأصلي.');return}setProfile(result.data as OriginalProfile)
 }catch(e){setStatus(errorMessage(e));setPassword('')}finally{setBusy(false);inFlight.current=false}}
 async function exit(){if(busy)return;setBusy(true);if(authenticated)try{await client.auth.signOut({scope:'local'})}catch{/* Session is in memory only; never request global logout. */}setOwnId('');setPassword('');onBack()}
 return <main className="student-mobile-auth original-account" dir="rtl"><section className="student-auth-content"><button type="button" className="original-back" disabled={busy} onClick={()=>void exit()}><ArrowRight size={19}/> رجوع للاختبار</button><header className="student-auth-brand"><img src="/student-auth-logo.png" alt="Student"/><h1>الحساب الأصلي</h1><span>عرض فقط · لا تعديل</span></header>
 {authenticated?<><div className="original-profile">{profile?<><div className="original-avatar">{safeAvatar(profile.avatar_url)?<img src={safeAvatar(profile.avatar_url)} alt=""/>:<UserRound size={38}/>}</div><h2>{profile.full_name||'حساب Student'}</h2><div className="original-info"><AtSign size={18}/><span dir="ltr">@{profile.username||'—'}</span></div>{profile.governorate&&<div className="original-info"><MapPin size={18}/>{profile.governorate}</div>}<span className="original-badge"><ShieldCheck size={16}/> تم تسجيل الدخول بنجاح</span></>:<span className="original-badge"><ShieldCheck size={16}/> تم تسجيل الدخول</span>}{status&&<p className="student-auth-status" role="status">{status}</p>}</div><button className="student-auth-submit" type="button" disabled={busy} onClick={()=>void exit()}>إنهاء العرض</button><small className="student-auth-preview">لم نُعدّل ملفك أو نسجّل جهاز إشعارات.</small></>:<form className="student-auth-form" noValidate onSubmit={login}><label>بريد حسابك الأصلي<input name="email" required dir="ltr" type="email" inputMode="email" autoCapitalize="none" spellCheck={false} autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)}/></label><label>كلمة المرور<div className="student-secret"><input name="password" required type={show?'text':'password'} autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)}/><button type="button" onClick={()=>setShow(!show)} aria-label={show?'إخفاء كلمة المرور':'إظهار كلمة المرور'}>{show?<EyeOff size={19}/>:<Eye size={19}/>}</button></div></label><button className="student-auth-submit" disabled={busy}>{busy?'جاري التحقق…':'دخول للعرض فقط'}</button>{status&&<p className="student-auth-status" role="status">{status}</p>}</form>}</section></main>
}

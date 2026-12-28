import {getGoogleOAuth,forgetGoogleSession,googleSignupAvailable,GOOGLE_REDIRECT,PROD_URL,production,rpc} from './productionClient'
import {normalizeReferralCode,validReferralCode} from './studentReferral'
import {isStudentRelease} from './mobileRuntime'
const intentKey='student-google-registration-intent-v1'
type GoogleIntent={at:number;email:string;code:string}
function readIntent():GoogleIntent|null{
 try{const p=JSON.parse(localStorage.getItem(intentKey)||'null');return p&&typeof p.at==='number'&&p.at<=Date.now()&&Date.now()-p.at<10*60*1000&&typeof p.email==='string'&&typeof p.code==='string'?p:null}catch{return null}
}
const googleFailure='تعذر إكمال التسجيل بحساب Google. حاول مجدداً.'
class GoogleAuthError extends Error {
 constructor(message:string,readonly offerSignup=false){super(message)}
}
const signupRouteKey='student-google-open-signup-v1'
export const googleAuthOffersSignup=(error:unknown)=>error instanceof GoogleAuthError&&error.offerSignup
export function openGoogleSignupOnReturn(){try{sessionStorage.setItem(signupRouteKey,'1')}catch{}}
export function shouldOpenGoogleSignup(){try{return sessionStorage.getItem(signupRouteKey)==='1'}catch{return false}}
export function clearGoogleSignupRoute(){try{sessionStorage.removeItem(signupRouteKey)}catch{}}
function callbackFailure(url:URL,intent:GoogleIntent){
 const q=new URLSearchParams(url.search)
 // Supabase may return OAuth errors in a fragment. Never exchange a code or
 // accept tokens from that fragment; only use it to select fixed UI text.
 for(const [k,v] of new URLSearchParams(url.hash.slice(1)))if(!q.has(k))q.set(k,v)
 const description=(q.get('error_description')||'').toLowerCase()
 if(q.get('error')==='access_denied')return new GoogleAuthError('تم إلغاء تسجيل Google. يمكنك المحاولة مرة أخرى.')
 if(/student_google_referral_required|database error saving new user/.test(description)){
  return new GoogleAuthError(intent.code
   ?'تعذّر إنشاء الحساب. اختر بريد Google نفسه الذي كتبته وأعد المحاولة برمز إحالة صالح.'
   :'إذا كان هذا حسابك الأول في Student، اختر إنشاء حساب جديد وأدخل رمز الإحالة قبل المتابعة مع Google.',true)
 }
 return new GoogleAuthError(intent.code?'تعذر إكمال التسجيل. اختر بريد Google نفسه الذي كتبته وأعد المحاولة.':'تعذر الدخول بحساب Google. إذا كنت مستخدماً جديداً، اختر إنشاء حساب جديد وأدخل رمز الإحالة.',true)
}
export const googleAuthMessage=(error:unknown)=>error instanceof GoogleAuthError?error.message:googleFailure
export async function beginGoogle(email:string,rawCode:string,signup:boolean){
 const code=normalizeReferralCode(rawCode),clean=email.trim().toLowerCase()
 if(!isStudentRelease||!await googleSignupAvailable()&&(!clean||!await googleSignupAvailable(clean)))throw new GoogleAuthError('التسجيل بحساب Google غير متاح حالياً.')
 if(signup&&(!validReferralCode(code)||!await rpc<boolean>('student_google_signup_prepare_v1',{p_email:clean,p_code:code})))throw new GoogleAuthError('أدخل بريد Google ورمز إحالة صالحاً.')
 const old=await production.auth.getSession();if(old.data.session)throw new GoogleAuthError('سجّل الخروج أولاً.')
 const googleOAuth=getGoogleOAuth()
 localStorage.setItem(intentKey,JSON.stringify({at:Date.now(),email:clean,code:signup?code:''}))
 try{
  const r=await googleOAuth.auth.signInWithOAuth({provider:'google',options:{
   redirectTo:GOOGLE_REDIRECT,skipBrowserRedirect:true,
   queryParams:{prompt:'select_account',...(clean?{login_hint:clean}:{})}
  }})
  if(r.error||!r.data.url)throw new GoogleAuthError(googleFailure)
  const url=new URL(r.data.url)
  if(url.origin!==PROD_URL||url.pathname!=='/auth/v1/authorize')throw new GoogleAuthError(googleFailure)
  // Capacitor Android Bridge.launchIntent sends non-allowlisted HTTPS origins
  // through Android ACTION_VIEW, not the embedded WebView. Native test required.
  location.assign(url.href)
 }catch(e){localStorage.removeItem(intentKey);throw e}
}
let flight:Promise<void>|null=null,lastCallback=''
export function finishGoogle(raw:string){
 if(flight&&lastCallback===raw)return flight;
 lastCallback=raw;flight=complete(raw);return flight
}
async function complete(raw:string){
 const url=new URL(raw),intent=readIntent()
 if(url.protocol!=='student:'||url.hostname!=='reset-password'||url.searchParams.get('flow')!=='google')throw new GoogleAuthError(googleFailure)
 if(!intent)throw new GoogleAuthError('انتهت مدة محاولة تسجيل Google. ارجع إلى صفحة الدخول وحاول مجدداً.',true)
 const code=url.searchParams.get('code')
 localStorage.removeItem(intentKey)
 if(!code||url.hash||url.searchParams.get('error')){forgetGoogleSession();throw callbackFailure(url,intent)}
 let sessionTransferred=false;const googleOAuth=getGoogleOAuth()
 try{
  // Supabase checks the one-time authorization code against the PKCE verifier.
  // Treat the verified session as authoritative; ignore any tokens in links.
  const old=await production.auth.getSession();if(old.data.session)throw new GoogleAuthError('الحساب مفتوح بالفعل.')
  const r=await googleOAuth.auth.exchangeCodeForSession(code)
  if(r.error||!r.data.session||!r.data.user)throw new GoogleAuthError(googleFailure)
  if(intent.email&&r.data.user.email?.toLowerCase()!==intent.email)throw new GoogleAuthError('اختر حساب Google الذي أدخلت بريده.')
  const pending=await googleOAuth.rpc('student_google_referral_pending_v1')
  if(pending.error)throw new GoogleAuthError(googleFailure)
  if(pending.data===true){
   if(!validReferralCode(intent.code))throw new GoogleAuthError('أكمل التسجيل أولاً باستخدام رمز الإحالة.',true)
   const claim=await googleOAuth.rpc('student_google_referral_confirm_v1',{p_code:intent.code})
   if(claim.error||claim.data!==true)throw new GoogleAuthError('رمز الإحالة غير صالح. أعد التسجيل.',true)
  }
  const now=await production.auth.getSession();if(now.data.session)throw new GoogleAuthError('الحساب مفتوح بالفعل.')
  const transfer=await production.auth.setSession({access_token:r.data.session.access_token,refresh_token:r.data.session.refresh_token})
  if(transfer.error||!transfer.data.session)throw new GoogleAuthError(googleFailure)
  sessionTransferred=true
 }finally{
  // Do not call signOut after successful transfer (would revoke the same session).
  if(!sessionTransferred)await googleOAuth.auth.signOut({scope:'local'}).catch(()=>{})
  forgetGoogleSession()
 }
}

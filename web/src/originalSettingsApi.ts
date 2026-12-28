import {production,rpc,recovery,RECOVERY_REDIRECT,imageUrl} from './productionClient'
import {isNative} from './mobileRuntime'
import {originalPushEnabled,enableOriginalPush,disableOriginalPush} from './originalNativePush'
import type {VerificationFields} from './VerifiedBadge'

export type ThemeMode='light'|'dark'|'system'
// Reset the legacy dark-default preference once for OTA51. Only a choice
// made from Settings after this rollout is persisted under the new key.
const THEME_KEY='student-interface-theme-v2'
let themeChoice:ThemeMode|undefined
let bound=false
const darkMedia=()=>typeof window!=='undefined'&&typeof window.matchMedia==='function'?window.matchMedia('(prefers-color-scheme: dark)'):null
export function getStoredTheme():ThemeMode{
 if(themeChoice)return themeChoice
 try{const value=localStorage.getItem(THEME_KEY);if(value==='light'||value==='dark'||value==='system')return value}catch{}
 return 'light'
}
function renderTheme(){
 if(typeof document==='undefined')return
 const value=getStoredTheme(),theme=value==='system'?(darkMedia()?.matches?'dark':'light'):value
 document.documentElement.dataset.theme=theme
 document.documentElement.style.colorScheme=theme
}
/** Call once before mounting the root; the same web theme follows Android's system theme. */
export function applyStoredTheme(){
 renderTheme()
 if(!bound&&typeof window!=='undefined'){
   bound=true;const media=darkMedia()
   if(media?.addEventListener)media.addEventListener('change',()=>{if(getStoredTheme()==='system')renderTheme()})
   else media?.addListener(()=>{if(getStoredTheme()==='system')renderTheme()})
   window.addEventListener('storage',e=>{if(e.key===THEME_KEY){themeChoice=undefined;renderTheme()}})
 }
}
export function setStoredTheme(mode:ThemeMode){
 themeChoice=mode
 try{localStorage.setItem(THEME_KEY,mode)}catch{}
 applyStoredTheme()
}

export type Privacy='public'|'private'
export type AccountPreferences={privacy:Privacy;dailyReminder:boolean;roomInvites:boolean;privateMessagePreviews:boolean;email:string|null}
export type BlockedAccount=VerificationFields&{id:string;social_blocked:boolean;chat_blocked:boolean;name:string;username:string|null;avatar:string}
async function assertCurrent(uid:string){
 const r=await production.auth.getSession()
 if(r.error||r.data.session?.user.id!==uid)throw Error('انتهت جلسة الحساب.')
 return r.data.session.user
}
export async function readAccountPreferences(uid:string):Promise<AccountPreferences>{
 const user=await assertCurrent(uid)
 const [p,n]=await Promise.all([
   production.from('profiles').select('account_status').eq('id',uid).single(),
   production.from('student_notification_preferences').select('daily_learning_reminder,room_invites,private_message_previews').eq('user_id',uid).maybeSingle()
 ])
 if(p.error||n.error)throw Error('تعذر تحميل إعدادات الحساب.')
 if(!['public','private'].includes(p.data.account_status))throw Error('لم تُحدّد خصوصية الحساب.')
 return {privacy:p.data.account_status as Privacy,dailyReminder:n.data?.daily_learning_reminder??true,roomInvites:n.data?.room_invites??true,privateMessagePreviews:n.data?.private_message_previews??true,email:user.email??null}
}
export async function changePrivacy(uid:string,status:Privacy){
 await assertCurrent(uid)
 const result=await rpc<string>('set_account_status',{p_status:status})
 if(result!==status)throw Error('تعذر حفظ خصوصية الحساب.')
 return status
}
export async function changeDailyReminder(uid:string,enabled:boolean){
 await assertCurrent(uid)
 const r=await production.from('student_notification_preferences').upsert({user_id:uid,daily_learning_reminder:enabled},{onConflict:'user_id'}).select('daily_learning_reminder').single()
 if(r.error||r.data.daily_learning_reminder!==enabled)throw Error('تعذر حفظ تذكير التعلم.')
 return enabled
}
export async function changeRoomInvites(uid:string,enabled:boolean){
 await assertCurrent(uid)
 const r=await production.from('student_notification_preferences').upsert({user_id:uid,room_invites:enabled},{onConflict:'user_id'}).select('room_invites').single()
 if(r.error||r.data.room_invites!==enabled)throw Error('تعذر حفظ دعوات الغرف.')
 return enabled
}
export async function changePrivateMessagePreviews(uid:string,enabled:boolean){
 await assertCurrent(uid)
 const r=await production.from('student_notification_preferences').upsert({user_id:uid,private_message_previews:enabled},{onConflict:'user_id'}).select('private_message_previews').single()
 if(r.error||r.data.private_message_previews!==enabled)throw Error('تعذر حفظ معاينة الرسائل.')
 return enabled
}

export async function readPhonePush(uid:string){
 if(!isNative)return null
 if(!navigator.onLine)throw Error('تحقق من الاتصال لمعرفة حالة الإشعارات.')
 await assertCurrent(uid)
 return await originalPushEnabled(uid)
}
export async function changePhonePush(uid:string,enabled:boolean){
 await assertCurrent(uid)
 if(!isNative)throw Error('هذا الخيار متاح في تطبيق الهاتف.')
 if(enabled)await enableOriginalPush(uid)
 else await disableOriginalPush(uid)
 return enabled
}
export async function sendOwnPasswordReset(uid:string){
 await assertCurrent(uid)
 // Revalidate the authenticated identity and use its registered email only.
 const user=await production.auth.getUser()
 if(user.error||user.data.user?.id!==uid||!user.data.user.email)throw Error('تعذر معرفة بريد الحساب.')
 const result=await recovery.auth.resetPasswordForEmail(user.data.user.email,{redirectTo:RECOVERY_REDIRECT})
 if(result.error)throw Error('تعذر إرسال الرابط الآن. تحقق من الاتصال وحاول لاحقاً.')
}
type BlockRow={blocked_id:string;social_blocked:boolean;chat_blocked:boolean}
type BlockProfile=VerificationFields&{id:string;full_name:string|null;username:string|null;avatar_url:string|null}
export async function readBlockedAccounts(uid:string):Promise<BlockedAccount[]>{
 await assertCurrent(uid)
 const blocked=await rpc<BlockRow[]>('student_my_blocked_users_v1')
 if(!blocked.length)return []
 const result=await production.from('profiles').select('id,full_name,username,avatar_url,is_verified,verification_color,role').in('id',blocked.map(p=>p.blocked_id))
 if(result.error)throw Error('تعذر تحميل تفاصيل القائمة.')
 const profiles=new Map((result.data as BlockProfile[]).map(p=>[p.id,p]))
 return blocked.map(b=>{const p=profiles.get(b.blocked_id);return {id:b.blocked_id,name:p?.full_name?.trim()||p?.username?.trim()||'حساب غير متاح',username:p?.username??null,avatar:imageUrl(p?.avatar_url),is_verified:p?.is_verified,verification_color:p?.verification_color,role:p?.role,social_blocked:b.social_blocked,chat_blocked:b.chat_blocked}})
}
export async function removeOwnBlocks(uid:string,p:BlockedAccount){
 await assertCurrent(uid)
 if(p.id===uid)throw Error('لا يمكن إلغاء حظر حسابك.')
 // Canonical old social unblock; old chat blocks have a separate owner-RLS table.
 if(p.social_blocked)await rpc('student_unblock_user',{p_user:p.id})
 if(p.chat_blocked){
   const r=await production.from('chat_blocks').delete().eq('blocker_id',uid).eq('blocked_id',p.id)
   if(r.error)throw Error('تعذر إلغاء حظر المراسلات.')
 }
}

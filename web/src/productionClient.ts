import {createClient} from '@supabase/supabase-js'
import type {NoticeGroup} from './stageNotices'
export const PROD_URL='https://mlcbixsyizsuxxfjwrym.supabase.co'
const KEY='sb_publishable_DDvBmb3o1x_VfArVUg-mzw_nbsR7rRA'
// Separate from the Lab session. Only the public key ships.
export const production=createClient(PROD_URL,KEY,{auth:{storageKey:'student-original-live-v1',persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}})
export const recovery=createClient(PROD_URL,KEY,{auth:{storageKey:'student-recovery-ephemeral-v1',persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,flowType:'implicit'}})
export const RECOVERY_REDIRECT='student://reset-password'
// Separate PKCE client: only its verifier survives a process restart. Never
// alter the password/email recovery session's current implicit-flow behavior.
const googleStorageKey='student-google-pkce-v1',googleMemory=new Map<string,string>();
let googleClient:typeof production|undefined;
export function getGoogleOAuth(){return googleClient??=createClient(PROD_URL,KEY,{auth:{
 storageKey:googleStorageKey,flowType:'pkce',persistSession:true,autoRefreshToken:false,detectSessionInUrl:false,
 storage:{
  getItem:(key:string)=>key===googleStorageKey+'-code-verifier'?localStorage.getItem(key):googleMemory.get(key)??null,
  setItem:(key:string,value:string)=>{if(key===googleStorageKey+'-code-verifier')localStorage.setItem(key,value);else googleMemory.set(key,value)},
  removeItem:(key:string)=>{if(key===googleStorageKey+'-code-verifier')localStorage.removeItem(key);else googleMemory.delete(key)}
 }
}})}
export function forgetGoogleSession(){googleMemory.clear()}
export const GOOGLE_REDIRECT='student://reset-password?flow=google'
export async function googleSignupAvailable(email?:string){
 try{
  const [flag,settings]=await Promise.all([
   email?production.rpc('student_google_signup_test_ready_v1',{p_email:email}):production.rpc('student_google_signup_ready_v1'),
   fetch(PROD_URL+'/auth/v1/settings',{headers:{apikey:KEY},signal:AbortSignal.timeout(5000)}).then(r=>r.ok?r.json():null)
  ]);
  return !flag.error&&flag.data===true&&settings?.external?.google===true
 }catch{return false}
}

export type OriginalProfile={id:string;full_name:string|null;username:string|null;governorate:string|null;role:string|null;avatar_url:string|null}
export type OriginalThread={conversation_id:string;kind:string;title:string|null;avatar_url:string|null;last_message:string|null;last_message_at:string|null;unread_count:number;my_role:string;other_user_id:string|null;pinned_message_id:string|null}
export type OriginalMessage={id:string;conversation_id:string;sender_id:string;sender_name:string|null;body:string;message_type:string;media_url:string|null;file_name:string|null;created_at:string;deleted_at:string|null;read_count:number;reply_body:string|null}
export async function rpc<T>(name:string,args?:Record<string,unknown>):Promise<T>{const r=await production.rpc(name,args);if(r.error)throw r.error;return r.data as T}
export async function originalProfile(uid:string){const r=await production.from('profiles').select('id,full_name,username,governorate,role,avatar_url').eq('id',uid).single();if(r.error)throw r.error;return r.data as OriginalProfile}
export async function originalAdmin(){return (await rpc<boolean>('is_admin'))===true}
export async function threads(){return await rpc<OriginalThread[]>('student_get_conversations_beta_v2')??[]}
export async function messages(thread:string,before?:OriginalMessage){return await rpc<OriginalMessage[]>('student_get_messages_beta_v2',{p_conversation:thread,p_before:before?.created_at??null,p_before_id:before?.id??null,p_limit:20})??[]}
export function sendText(thread:string,text:string){const body=text.trim();if(!body)throw Error('empty message');return rpc<string>('student_send_text_chat_beta_v1',{p_conversation:thread,p_body:body,p_reply_to:null})}
export function markThread(thread:string){return rpc('student_mark_conversation_read',{p_conversation:thread})}
type RawNotice={id:string;group_key:string;kind:string;title:string;body:string|null;target_type:string|null;target_id:string|null;created_at:string;is_read:boolean;actor_count:number;actors?:{id:string;name:string;avatar_url:string|null}[];thumbnail_url:string|null;excerpt:string|null;comment_id:string|null;target_available:boolean|null;link?:string|null}
export function mapNotice(n:RawNotice):NoticeGroup{return {key:n.group_key,notification_id:n.id,kind:n.kind,title:n.title,body:n.excerpt||n.body,reference_type:['message','conversation','chat'].includes(n.target_type??'')?'chat':n.target_type,reference_id:n.target_id,metadata:{comment_id:n.comment_id,target_available:n.target_available,link:n.link},created_at:n.created_at,unread:!n.is_read,actor_count:n.actor_count,actors:(n.actors??[]).map(a=>({...a,username:null})),thumbnail:n.thumbnail_url}}
export async function notices(before?:NoticeGroup){
 const rows=(await rpc<RawNotice[]>('student_smart_notification_page_beta',{p_limit:15,p_before:before?.created_at??null,p_before_id:before?.notification_id??null})??[]).map(mapNotice);
 const ids=[...new Set(rows.flatMap(n=>n.actors.map(a=>a.id)))];
 if(ids.length){const r=await production.from('profiles').select('id,username,full_name,avatar_url,is_verified,verification_color,role').in('id',ids);if(!r.error){const lookup=new Map(r.data.map(a=>[a.id,a]));for(const n of rows)n.actors=n.actors.map(a=>{const p=lookup.get(a.id);return p?{...a,...p,name:p.full_name||p.username||a.name}:a})}}
 return rows;
}
// The existing event RPC is scoped to auth.uid() and returns only that user's
// visible notices. Never trust a notification payload to name an arbitrary post.
export async function noticeById(id:string):Promise<NoticeGroup|null>{
 if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id))return null
 const r=await production.rpc('student_smart_notification_events_beta').eq('event_id',id).maybeSingle()
 if(r.error||!r.data)return null
 const n=r.data as unknown as Omit<RawNotice,'id'|'actor_count'|'actors'|'thumbnail_url'|'excerpt'|'target_available'>&{event_id:string;actor_id:string|null;actor_name:string|null};return mapNotice({...n,id:n.event_id,actor_count:n.actor_id?1:0,actors:n.actor_id?[{id:n.actor_id,name:n.actor_name||'مستخدم',avatar_url:null}]:[],thumbnail_url:null,excerpt:null,target_available:null})
}
export const mentionNotice=noticeById // retain legacy callers
export function markNotice(group?:string,all=false){return rpc('student_smart_notification_mark_beta',{p_group_key:group??null,p_before:null,p_all:all})}
export function imageUrl(s:string|null|undefined){if(!s)return '';try{const u=new URL(s);return u.origin===PROD_URL&&u.pathname.startsWith('/storage/v1/object/public/')?u.href:''}catch{return ''}}
export function authMessage(e:unknown){const m=(e as Error)?.message?.toLowerCase()||'';if(m.includes('invalid login')||m.includes('invalid credentials'))return 'البريد أو كلمة المرور غير صحيحة.';if(m.includes('email not confirmed'))return 'أكد بريدك الإلكتروني أولاً.';if(m.includes('network')||m.includes('fetch'))return 'تحقق من اتصال الإنترنت.';if(m.includes('rate limit')||m.includes('too many'))return 'انتظر قليلاً ثم أعد المحاولة.';return 'تعذر إكمال العملية. حاول مجدداً.'}
export function cleanEmail(s:string){return s.normalize('NFKC').replace(/[\s\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g,'')}
export function validEmail(s:string){return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)}

// Username authentication uses the original Auth service through an isolated password-verifying endpoint.
export async function signInWithUsername(username:string,password:string){
 const result=await fetch(PROD_URL+'/functions/v1/student-username-login',{method:'POST',headers:{'Content-Type':'application/json',apikey:KEY},body:JSON.stringify({username,password}),signal:AbortSignal.timeout(25000)});
 if(result.status===429)throw Error('rate limit');
 if(result.status===400||result.status===401)throw Error('invalid credentials');
 if(!result.ok)throw Error('network');
 const data=await result.json();
 if(typeof data.access_token!=='string'||typeof data.refresh_token!=='string')throw Error('invalid credentials');
 return production.auth.setSession({access_token:data.access_token,refresh_token:data.refresh_token});
}

export async function recoverWithAdminCode(username:string,code:string,password:string){
 const r=await fetch(PROD_URL+'/functions/v1/student-account-recovery',{method:'POST',headers:{apikey:KEY,'Content-Type':'application/json'},body:JSON.stringify({username,code,password}),signal:AbortSignal.timeout(30000)});
 if(r.status===429)throw Error('محاولات كثيرة. انتظر خمس دقائق وحاول مجدداً.');
 if(r.status===401)throw Error('اليوزر أو البريد أو رمز الاستعادة غير صحيح، أو انتهت صلاحيته.');
 if(r.status===400)throw Error('تحقق من اليوزر أو البريد والرمز وكلمة المرور.');
 if(!r.ok)throw Error('تعذرت الاستعادة. اطلب رمزاً جديداً من الإدارة وحاول مجدداً.');
 const result=await r.json();if(result.ok!==true)throw Error('تعذرت الاستعادة.');
}

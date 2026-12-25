import {staging} from './stagingClient'
export type Person={id:string;username:string|null;full_name:string|null;avatar_url:string|null;profile_completed_at:string|null}
export type ChatKind='direct'|'group'|'channel'
export type Thread={id:string;kind:ChatKind;title:string|null;created_by:string;avatar_url:string|null;pinned_message_id:string|null;last_body:string|null;last_type:string|null;last_file_name:string|null;last_at:string;last_sender_id:string|null;unread_count:number;other_user_id:string|null;my_role:string;member_count:number;read_by_other:boolean;can_send:boolean}
export type Message={id:string;conversation_id:string;sender_id:string;body:string;message_type:string;media_url:string|null;file_name:string|null;file_size:number|null;reply_to:string|null;forwarded_from:string|null;edited_at:string|null;deleted_at:string|null;created_at:string}
export type Member={user_id:string;role:string;last_read_at:string|null;is_banned:boolean}
export type Activity={user_id:string;typing_until:string;seen_at:string}
const fields='id,conversation_id,sender_id,body,message_type,media_url,file_name,file_size,reply_to,forwarded_from,edited_at,deleted_at,created_at'
export const PAGE=20
export function messagePreview(m:Pick<Message,'body'|'file_name'|'message_type'>){return m.body||m.file_name||(m.message_type==='audio'?'تسجيل صوتي':'مرفق')}
export function sortMessages(ms:Message[]){return [...new Map(ms.map(m=>[m.id,m])).values()].sort((a,b)=>a.created_at.localeCompare(b.created_at)||a.id.localeCompare(b.id))}
export async function threads(){const {data,error}=await staging.rpc('lab_chat_threads');if(error)throw error;return (data??[]) as Thread[]}
export async function history(thread:string,before?:Message){let q=staging.from('chat_messages').select(fields).eq('conversation_id',thread).is('deleted_at',null).order('created_at',{ascending:false}).order('id',{ascending:false}).limit(PAGE);if(before)q=q.or(`created_at.lt.${before.created_at},and(created_at.eq.${before.created_at},id.lt.${before.id})`);const {data,error}=await q;if(error)throw error;return sortMessages((data??[]) as Message[])}
export async function message(thread:string,id:string){const {data,error}=await staging.from('chat_messages').select(fields).eq('conversation_id',thread).eq('id',id).is('deleted_at',null).maybeSingle();if(error)throw error;return data as Message|null}
export async function members(thread:string){const {data,error}=await staging.from('chat_members').select('user_id,role,last_read_at,is_banned').eq('conversation_id',thread).eq('is_banned',false);if(error)throw error;return (data??[]) as Member[]}
export async function activity(thread:string){const {data,error}=await staging.from('lab_chat_activity').select('user_id,typing_until,seen_at').eq('conversation_id',thread);if(error)throw error;return (data??[]) as Activity[]}
async function rpc(name:string,args:Record<string,unknown>){const {data,error}=await staging.rpc(name,args);if(error)throw error;return data}
export const createThread=(kind:ChatKind,title:string,peer:string|null)=>rpc('lab_create_thread',{thread_kind:kind,thread_title:title,peer}) as Promise<string>
export const invite=(thread:string,peer:string)=>rpc('lab_invite_thread',{thread,new_member:peer})
export const markRead=(thread:string,id:string)=>rpc('lab_chat_mark_read',{thread,through_message:id})
export const tick=(thread:string,typing:boolean)=>rpc('lab_chat_activity_tick',{thread,typing})
export const pin=(thread:string,id:string|null)=>rpc('lab_chat_pin',{thread,message:id})
export const manage=(id:string,operation:'edit'|'delete',body?:string)=>rpc('lab_chat_manage_message',{message:id,operation,new_body:body??null})
export async function attachmentUrl(path:string,download?:string){const {data,error}=await staging.storage.from('student-lab-chat').createSignedUrl(path,600,download?{download}:undefined);if(error)throw error;return data.signedUrl}
// Keep only bounded recent messages, scoped to the authenticated test account. No signed URLs.
type Cache={threads:Thread[];messages:Record<string,{at:number;rows:Message[]}>}
const cacheKey=(me:string)=>'student-lab-chat-cache-v2:'+me
function getCache(me:string):Cache{try{return JSON.parse(localStorage.getItem(cacheKey(me))??'null')??{threads:[],messages:{}}}catch{return {threads:[],messages:{}}}}
function saveCache(me:string,c:Cache){try{localStorage.setItem(cacheKey(me),JSON.stringify(c))}catch{/* quota and private browsing must not block chat */}}
export function cachedThreads(me:string){return getCache(me).threads}
export function cacheThreads(me:string,rows:Thread[]){const c=getCache(me);c.threads=rows.slice(0,150);const allowed=new Set(rows.map(r=>r.id));c.messages=Object.fromEntries(Object.entries(c.messages).filter(([id])=>allowed.has(id)));saveCache(me,c)}
export function cachedMessages(me:string,thread:string){return getCache(me).messages[thread]?.rows??[]}
export function cacheMessages(me:string,thread:string,rows:Message[]){const c=getCache(me);c.messages[thread]={at:Date.now(),rows:rows.slice(-PAGE)};c.messages=Object.fromEntries(Object.entries(c.messages).sort((a,b)=>b[1].at-a[1].at).slice(0,12));saveCache(me,c)}
export function clearChatCache(me:string){try{localStorage.removeItem(cacheKey(me))}catch{}}
async function compress(file:File){if(!/^image\/(jpeg|png|webp)$/.test(file.type)||file.size<500_000)return file;try{const image=await createImageBitmap(file);const ratio=Math.min(1,1600/Math.max(image.width,image.height));const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(image.width*ratio));canvas.height=Math.max(1,Math.round(image.height*ratio));const ctx=canvas.getContext('2d');if(!ctx){image.close();return file}ctx.drawImage(image,0,0,canvas.width,canvas.height);image.close();const blob=await new Promise<Blob|null>(r=>canvas.toBlob(r,'image/webp',.82));if(blob&&blob.size<file.size)return new File([blob],file.name.replace(/\.[^.]+$/,'')+'.webp',{type:'image/webp'});return file}catch{return file}}
export async function sendMessage(me:string,thread:string,body:string,file:File|null,replyTo:string|null,onPhase:(s:string)=>void){let media:string|null=null;let kind='text';let normalized:File|null=null;if(file){onPhase('تهيئة المرفق…');normalized=await compress(file);if(normalized.size<1||normalized.size>20*1024*1024)throw Error('حجم المرفق يجب ألا يتجاوز 20 MB');kind=normalized.type.startsWith('image/')?'image':normalized.type.startsWith('video/')?'video':normalized.type.startsWith('audio/')?'audio':'file';media=thread+'/'+me+'/'+crypto.randomUUID();onPhase('رفع المرفق…');const {error}=await staging.storage.from('student-lab-chat').upload(media,normalized,{contentType:normalized.type||'application/octet-stream'});if(error)throw error}onPhase('إرسال…');const {error}=await staging.from('chat_messages').insert({conversation_id:thread,sender_id:me,body:body.trim(),message_type:kind,media_url:media,file_name:normalized?.name.slice(0,255)??null,file_size:normalized?.size??null,reply_to:replyTo});if(error)throw error}
export type Reaction={message_id:string;user_id:string;reaction:string}
export async function reactions(ids:string[]){if(!ids.length)return [];const {data,error}=await staging.from('lab_chat_reactions').select('message_id,user_id,reaction').in('message_id',ids.slice(0,240));if(error)throw error;return (data??[]) as Reaction[]}
export const react=(id:string,emoji:string)=>rpc('lab_chat_react',{message:id,emoji})
export const forwardText=(source:string,destination:string)=>rpc('lab_chat_forward',{source_message:source,destination})
export const manageThread=(thread:string,operation:'rename'|'leave'|'remove',title?:string,member?:string)=>rpc('lab_chat_manage_thread',{thread,operation,new_title:title??null,target_member:member??null})
export async function forwardMessage(me:string,msg:Message,destination:string,phase:(s:string)=>void){if(!msg.media_url){await forwardText(msg.id,destination);return}phase('تجهيز المرفق الخاص…');const url=await attachmentUrl(msg.media_url);const res=await fetch(url);if(!res.ok)throw Error('تعذر قراءة المرفق');const blob=await res.blob();if(blob.size>20*1024*1024)throw Error('حجم المرفق كبير');await sendMessage(me,destination,msg.body,new File([blob],msg.file_name||'attachment',{type:blob.type||'application/octet-stream'}),null,phase)}

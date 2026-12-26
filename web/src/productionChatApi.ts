import {production,rpc,imageUrl,PROD_URL} from './productionClient'
import type {Thread,Message,Member,Activity,ChatKind,ChatOptions,PublicChat,Reaction,AuditEntry} from './stageChatApi'
import {PAGE,sortMessages,messagePreview} from './stageChatApi'
export {PAGE,sortMessages,messagePreview}
const NEW='student_preview_chat_'
const bucket='student-beta-chat-private-v1',prefix='beta-chat-private://'
const originalTables={conversation:'chat_conversations',members:'chat_members',messages:'chat_messages',typing:'student_chat_typing_beta',reactions:'student_message_reactions'}
export const tables=originalTables
type ThreadRow={conversation_id:string;kind:ChatKind;title:string|null;avatar_url:string|null;last_message:string|null;last_message_at:string|null;unread_count:number;my_role:string;other_user_id:string|null;last_sender_id:string|null;last_read_count:number;pinned_message_id:string|null}
type Row=Message & {read_count:number;sender_name:string|null;sender_username:string|null;reply_body:string|null}
const checked=(r:{data:unknown;error:unknown})=>{if(r.error)throw r.error;return r.data}
let threadLookup=new Map<string,Thread>(),messageLookup=new Map<string,Message>()
function remember(rows:Message[]){for(const m of rows)messageLookup.set(m.id,m);if(messageLookup.size>1000)messageLookup=new Map([...messageLookup].slice(-500))}
export async function threads(){try{const detailed=await rpc<Thread[]>(NEW+'threads');if(Array.isArray(detailed)){const rows=detailed.map(t=>({...t,unread_count:Number(t.unread_count)||0,member_count:Number(t.member_count)||0}));threadLookup=new Map(rows.map(t=>[t.id,t]));return rows}}catch{}const result=await rpc<ThreadRow[]>('student_get_conversations_beta_v2')??[];const rows:Thread[]=result.map(t=>({id:t.conversation_id,kind:t.kind,title:t.title,created_by:'',avatar_url:t.avatar_url,pinned_message_id:t.pinned_message_id,last_body:t.last_message,last_type:null,last_file_name:null,last_at:t.last_message_at??'',last_sender_id:t.last_sender_id,unread_count:Number(t.unread_count)||0,other_user_id:t.other_user_id,my_role:t.my_role,member_count:0,read_by_other:Number(t.last_read_count)>0,can_send:t.kind!=='channel'||['owner','admin'].includes(t.my_role)}));threadLookup=new Map(rows.map(t=>[t.id,t]));return rows}
export async function history(thread:string,before?:Message){try{const detail=await rpc<Message[]>(NEW+'history',{p_thread:thread,p_before:before?.created_at??null,p_before_id:before?.id??null,p_limit:PAGE});if(Array.isArray(detail)){const rows=sortMessages(detail);remember(rows);return rows}}catch{}const data=await rpc<Row[]>('student_get_messages_beta_v2',{p_conversation:thread,p_before:before?.created_at??null,p_before_id:before?.id??null,p_limit:PAGE})??[];const rows=sortMessages(data.filter(r=>!r.deleted_at).map(m=>({...m,forwarded_from:m.forwarded_from??null})));remember(rows);return rows}
const fields='id,conversation_id,sender_id,body,message_type,media_url,file_name,file_size,reply_to,forwarded_from,edited_at,deleted_at,created_at'
export async function message(thread:string,id:string){const r=await production.from('chat_messages').select(fields).eq('conversation_id',thread).eq('id',id).is('deleted_at',null).maybeSingle();const row=checked(r) as Omit<Message,'forwarded_from'>|null;const m=row?{...row,forwarded_from:(row as Message).forwarded_from??null}:null;if(m)remember([m]);return m}
export async function members(thread:string){const r=await production.from('chat_members').select('user_id,role,last_read_at,is_banned,muted_until,joined_at').eq('conversation_id',thread).order('joined_at',{ascending:true});return checked(r) as Member[]}
export async function activity(thread:string){
 try{return await rpc<Activity[]>('student_preview_chat_app_activity_v1',{p_thread:thread})??[]}catch{
  // Older deployments can still show genuine chat typing, but must never
  // masquerade conversation activity as an app-wide last-seen timestamp.
  const rows=await rpc<{user_id:string;expires_at:string}[]>('student_get_chat_typing_beta',{p_kind:'direct',p_thread:thread})??[];
  return rows.map(r=>({user_id:r.user_id,typing_until:r.expires_at,seen_at:null,online_until:null} satisfies Activity));
 }
}
export async function tick(thread:string,typing:boolean){await Promise.allSettled([rpc('student_set_chat_typing_beta',{p_kind:'direct',p_thread:thread,p_typing:typing}),rpc(NEW+'tick',{p_thread:thread,p_typing:typing})])}
export const markRead=(thread:string,_id:string)=>rpc('student_mark_conversation_read',{p_conversation:thread})
export const pin=(thread:string,id:string|null)=>rpc('student_pin_chat_beta',{p_kind:'direct',p_thread:thread,p_message:id})
export const manage=(id:string,operation:'edit'|'delete',body?:string)=>operation==='edit'?rpc('student_edit_message',{p_message:id,p_body:body??''}):rpc('student_delete_message',{p_message:id})
export const createThread=(kind:ChatKind,title:string,peer:string|null)=>kind==='direct'?rpc<string>('student_preview_chat_start_direct_v1',{p_other_user:peer}):rpc<string>(NEW+'create',{p_kind:kind,p_title:title,p_peer:peer})
export const invite=(thread:string,peer:string)=>rpc(NEW+'member',{p_thread:thread,p_target:peer,p_operation:'invite'})
export const moderateMember=(thread:string,member:string,operation:'promote'|'demote'|'mute'|'unmute'|'ban'|'unban')=>rpc(NEW+'member',{p_thread:thread,p_target:member,p_operation:operation})
export const manageThread=(thread:string,operation:'rename'|'leave'|'remove',title?:string,member?:string)=>operation==='leave'?rpc('student_leave_conversation',{p_conversation:thread}):operation==='remove'?rpc(NEW+'member',{p_thread:thread,p_target:member,p_operation:'remove'}):rpc(NEW+'rename',{p_thread:thread,p_title:title})
export const finishThread=(thread:string,operation:'delete'|'transfer',newOwner?:string)=>rpc(NEW+'finish',{p_thread:thread,p_operation:operation,p_target:newOwner??null})
export const clearBoth=(thread:string)=>rpc(NEW+'clear_both',{p_thread:thread})
export const discoverChats=(query:string)=>rpc<PublicChat[]>(NEW+'discover',{p_query:query})
export const joinPublic=(thread:string)=>rpc<string>(NEW+'join',{p_thread:thread})
export const reportMessage=(id:string,why:'spam'|'harassment'|'inappropriate'|'other')=>rpc('student_report_content_v1',{p_kind:'direct_message',p_target_id:id,p_reason:why})
export async function attachmentUrl(ref:string,download?:string){if(ref.startsWith(prefix+'direct/')){const path=ref.slice(prefix.length);const r=await production.storage.from(bucket).createSignedUrl(path,600,download?{download}:undefined);if(r.error)throw r.error;return r.data.signedUrl}const u=imageUrl(ref);if(!u)throw Error('المرفق غير متاح');if(download){const url=new URL(u);url.searchParams.set('download',download);return url.href}return u}
async function compress(file:File){if(!/^image\/(jpeg|png|webp)$/.test(file.type)||file.size<500000)return file;try{const image=await createImageBitmap(file),ratio=Math.min(1,1600/Math.max(image.width,image.height)),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(image.width*ratio));canvas.height=Math.max(1,Math.round(image.height*ratio));const ctx=canvas.getContext('2d');if(!ctx){image.close();return file}ctx.drawImage(image,0,0,canvas.width,canvas.height);image.close();const blob=await new Promise<Blob|null>(r=>canvas.toBlob(r,'image/webp',.82));return blob&&blob.size<file.size?new File([blob],file.name.replace(/\.[^.]+$/,'')+'.webp',{type:'image/webp'}):file}catch{return file}}
const extFor=(file:File)=>{const ext=file.name.split('.').at(-1)?.toLowerCase().replace(/[^a-z0-9]/g,'');if(ext&&ext.length<=8)return ext;return ({'image/jpeg':'jpg','image/png':'png','image/webp':'webp','video/mp4':'mp4','audio/webm':'webm','audio/mpeg':'mp3','application/pdf':'pdf','text/plain':'txt'} as Record<string,string>)[file.type.split(';')[0]]||'bin'}
export async function sendMessage(me:string,thread:string,body:string,file:File|null,replyTo:string|null,onPhase:(s:string)=>void){
 if(!file){onPhase('إرسال…');await rpc('student_send_text_chat_beta_v1',{p_conversation:thread,p_body:body.trim(),p_reply_to:replyTo});return}
 onPhase('تهيئة المرفق…');const f=await compress(file);if(f.size<1||f.size>20*1024*1024)throw Error('حجم المرفق يجب ألا يتجاوز 20 MB')
 const type=f.type.startsWith('image/')?'image':f.type.startsWith('video/')?'video':f.type.startsWith('audio/')?'audio':'file'
 const contentType=f.type.split(';')[0]||({'pdf':'application/pdf','txt':'text/plain','doc':'application/msword','ppt':'application/vnd.ms-powerpoint','docx':'application/vnd.openxmlformats-officedocument.wordprocessingml.document','pptx':'application/vnd.openxmlformats-officedocument.presentationml.presentation'} as Record<string,string>)[extFor(f)]||'application/octet-stream'
 let ready=await rpc<boolean>('student_private_chat_media_ready_beta_v1',{p_kind:'direct',p_thread:thread})
 if(!ready){await rpc('student_register_private_chat_media_beta_v1');ready=await rpc<boolean>('student_private_chat_media_ready_beta_v1',{p_kind:'direct',p_thread:thread})}
 if(!ready)throw Error('لا تملك صلاحية إرسال المرفقات في هذه المحادثة.')
 const object='direct/'+thread+'/'+me+'/'+crypto.randomUUID()+'.'+extFor(f)
 onPhase('رفع المرفق…');const upload=await production.storage.from(bucket).upload(object,f,{contentType,upsert:false});if(upload.error)throw upload.error
 try{onPhase('إرسال…');await rpc('student_send_private_chat_media_beta_v1',{p_kind:'direct',p_thread:thread,p_object:object,p_type:type,p_file_name:f.name.slice(0,255),p_file_size:f.size,p_reply_to:replyTo})}catch(e){await production.storage.from(bucket).remove([object]).catch(()=>{});throw e}
}
export async function forwardMessage(me:string,msg:Message,destination:string,phase:(s:string)=>void){if(!msg.media_url){await rpc(NEW+'forward',{p_message:msg.id,p_destination:destination});return}phase('تجهيز المرفق…');const url=await attachmentUrl(msg.media_url);const r=await fetch(url);if(!r.ok)throw Error('تعذر فتح المرفق');const body=await r.blob();await sendMessage(me,destination,msg.body,new File([body],msg.file_name||'attachment',{type:body.type}),null,phase)}
export async function reactions(ids:string[]){const known=ids.filter(id=>messageLookup.has(id));if(!known.length)return[];const result=await production.from('student_message_reactions').select('message_id,user_id,emoji').in('message_id',known.slice(0,240));return ((checked(result)??[]) as {message_id:string;user_id:string;emoji:string}[]).map(r=>({...r,reaction:r.emoji} satisfies Reaction))}
export async function react(id:string,emoji:string){const u=(await production.auth.getUser()).data.user;if(!u)throw Error('سجّل الدخول أولاً.');const r=await production.from('student_message_reactions').select('emoji').eq('message_id',id).eq('user_id',u.id).maybeSingle();if(r.error)throw r.error;await rpc('student_set_message_reaction_v181',{p_message:id,p_emoji:r.data?.emoji===emoji?'':emoji})}
export async function groupSettings(thread:string){const c=await rpc<{title:string;description:string|null;avatar_url:string|null;is_public:boolean}>('student_get_conversation',{p_conversation:thread});let options:ChatOptions={members_can_send:true,members_can_media:true,members_can_files:true,reactions_enabled:true};try{options=await rpc<ChatOptions>(NEW+'options',{p_thread:thread})??options}catch{}return {...c,options}}
export async function saveGroupSettings(me:string,thread:string,title:string,description:string,image:File|null,options:ChatOptions,isPublic=false){let avatar:string|null=null;if(image){const file=await compress(image);if(!file.type.startsWith('image/')||file.size>5*1024*1024)throw Error('اختر صورة أصغر من 5 MB');const path=me+'/'+crypto.randomUUID()+'.'+extFor(file);const r=await production.storage.from('avatars').upload(path,file,{contentType:file.type,upsert:false});if(r.error)throw r.error;avatar=production.storage.from('avatars').getPublicUrl(path).data.publicUrl}return rpc(NEW+'settings',{p_thread:thread,p_title:title,p_description:description,p_avatar:avatar,p_public:isPublic,p_send:options.members_can_send,p_media:options.members_can_media,p_files:options.members_can_files,p_reactions:options.reactions_enabled!==false})}
export async function conversationStats(thread:string){const [m,f]=await Promise.all([production.from('chat_messages').select('id',{count:'exact',head:true}).eq('conversation_id',thread).is('deleted_at',null),production.from('chat_messages').select('id',{count:'exact',head:true}).eq('conversation_id',thread).is('deleted_at',null).not('media_url','is',null)]);if(m.error)throw m.error;if(f.error)throw f.error;return {messages:m.count??0,files:f.count??0}}
export const chatAudit=(thread:string)=>rpc<AuditEntry[]>(NEW+'audit',{p_thread:thread})
export async function sharedFiles(thread:string){const r=await production.from('chat_messages').select(fields).eq('conversation_id',thread).is('deleted_at',null).not('media_url','is',null).order('created_at',{ascending:false}).limit(50);const rows=(checked(r) as Omit<Message,'forwarded_from'>[]).map(x=>({...x,forwarded_from:null}));remember(rows);return rows}
type Cache={threads:Thread[];messages:Record<string,{at:number;rows:Message[]}>}
const cacheKey=(me:string)=>'student-original-chat-v1:'+me
const read=(me:string):Cache=>{try{return JSON.parse(localStorage.getItem(cacheKey(me))||'null')??{threads:[],messages:{}}}catch{return{threads:[],messages:{}}}}
const write=(me:string,c:Cache)=>{try{localStorage.setItem(cacheKey(me),JSON.stringify(c))}catch{}}
export const cachedThreads=(me:string)=>read(me).threads
export function cacheThreads(me:string,rows:Thread[]){const c=read(me);c.threads=rows.slice(0,150);const allowed=new Set(rows.map(r=>r.id));c.messages=Object.fromEntries(Object.entries(c.messages).filter(([id])=>allowed.has(id)));write(me,c)}
export const cachedMessages=(me:string,thread:string)=>{const v=read(me).messages[thread]?.rows??[];remember(v);return v}
export function cacheMessages(me:string,thread:string,rows:Message[]){const c=read(me);c.messages[thread]={at:Date.now(),rows:rows.slice(-PAGE)};c.messages=Object.fromEntries(Object.entries(c.messages).sort((a,b)=>b[1].at-a[1].at).slice(0,12));write(me,c)}
export function clearChatCache(me:string){localStorage.removeItem(cacheKey(me));threadLookup.clear();messageLookup.clear()}
export const forwardText=(source:string,destination:string)=>rpc(NEW+'forward',{p_message:source,p_destination:destination})
export const probeAdvanced=()=>rpc<boolean>(NEW+'capabilities')
export async function sendOptimisticText(_me:string,thread:string,body:string,replyTo:string|null,operation:string){return rpc<string>('student_preview_send_text_v1',{p_conversation:thread,p_body:body.trim(),p_reply_to:replyTo,p_operation:operation})}
// Explicit desired reaction avoids an extra getUser/SELECT and is safe to retry.
export async function setReaction(id:string,emoji:string,previous?:string){await rpc('student_set_message_reaction_v181',{p_message:id,p_emoji:emoji})}

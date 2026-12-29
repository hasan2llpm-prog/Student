import {production,rpc} from './productionClient'

export type RoomBackground = 'amber_lounge'|'midnight_blue'|'emerald_lounge'|'royal_violet'
export type VoiceRoom = {id:string;name:string;room_code:number;created_by:string;is_private:boolean;created_at:string;last_opened_at:string;expires_at:string;member_count:number;channel_epoch:number;mic_approval_required:boolean;seat_count:number;cover_path:string|null;owner_name:string|null;owner_avatar_url:string|null;background_theme?:RoomBackground}
export type VoiceMember = {room_id:string;user_id:string;display_name:string;avatar_url:string|null;muted:boolean;seat:number|null;expires_at:string;is_owner:boolean;audio_identity:string;is_moderator:boolean}
export type RoomMessage = {id:string;user_id:string;display_name:string;body:string;created_at:string}
export type VoiceToken = {url:string;token:string;can_publish:boolean;room_role:string;identity:string;expires_at:string}
export const voiceTopic=(room:VoiceRoom)=>'room_v3_'+room.id+'_'+room.channel_epoch
const roomFields='id,name,room_code,created_by,is_private,created_at,last_opened_at,expires_at,member_count,channel_epoch,mic_approval_required,seat_count,cover_path,owner_name,owner_avatar_url'
const missingTheme=(e:{code?:string;message?:string}|null)=>!!e&&(/42703|PGRST204/.test(e.code||'')||/background_theme.*does not exist/i.test(e.message||''))
export async function listVoiceRooms(){let r=await production.from('student_rooms_v3').select(roomFields+',background_theme').order('created_at',{ascending:false}).limit(999);if(missingTheme(r.error))r=await production.from('student_rooms_v3').select(roomFields).order('created_at',{ascending:false}).limit(999) as typeof r;if(r.error)throw r.error;return (r.data||[]) as unknown as VoiceRoom[]}
export async function getVoiceRoom(id:string){let r=await production.from('student_rooms_v3').select(roomFields+',background_theme').eq('id',id).maybeSingle();if(missingTheme(r.error))r=await production.from('student_rooms_v3').select(roomFields).eq('id',id).maybeSingle() as typeof r;if(r.error)throw r.error;return r.data as unknown as VoiceRoom|null}
export const setRoomBackground=(id:string,theme:RoomBackground)=>rpc<VoiceRoom>('student_rooms_v3_set_background',{p_room_id:id,p_theme:theme})
export async function voiceRoster(roomId:string){const r=await production.from('student_rooms_v3_members').select('room_id,user_id,display_name,avatar_url,muted,seat,expires_at,is_owner,audio_identity,is_moderator').eq('room_id',roomId);if(r.error)throw r.error;return (r.data||[]) as VoiceMember[]}
export const createVoiceRoom=(name:string,password:string|null)=>rpc<VoiceRoom>('student_rooms_v3_create',{p_name:name,p_password:password})
export async function joinVoiceRoom(id:string,password:string|null){const member=await rpc<VoiceMember&{error?:string}>('student_rooms_v3_join',{p_room_id:id,p_password:password});if(member?.error)throw Error(member.error);return member}
export const heartbeatVoiceRoom=(id:string)=>rpc<VoiceMember|null>('student_rooms_v3_heartbeat',{p_room_id:id})
export const leaveVoiceRoom=(id:string)=>rpc<boolean>('student_rooms_v3_leave',{p_room_id:id})
export type MicRequest={room_id:string;user_id:string;seat:number;created_at:string}
export async function listMicRequests(id:string){const r=await production.from('student_rooms_v3_mic_requests').select('room_id,user_id,seat,created_at').eq('room_id',id);if(r.error)throw r.error;return (r.data||[]) as MicRequest[]}
export const setMicPolicy=(id:string,required:boolean)=>rpc<VoiceRoom>('student_rooms_v3_mic_policy',{p_room_id:id,p_required:required})
export const seatVoiceRoom=(id:string,seat:number|null)=>rpc<VoiceMember|{pending:true;room_id:string;user_id:string;seat:number}>('student_rooms_v3_seat',{p_room_id:id,p_seat:seat})
export const updateVoiceRoom=(id:string,name:string,password:string|null,isPrivate:boolean)=>rpc<VoiceRoom>('student_rooms_v3_update',{p_room_id:id,p_name:name,p_password:password,p_is_private:isPrivate})
export const sendRoomText=(id:string,body:string)=>rpc<RoomMessage>('student_rooms_v3_send',{p_room_id:id,p_body:body})
export async function voiceAction<T>(action:string,id:string,userId?:string,signal?:AbortSignal):Promise<T>{
 const {data:{session}}=await production.auth.getSession();if(!session)throw Error('not authenticated')
 const controller=new AbortController(),abort=()=>controller.abort();if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true})
 const timer=setTimeout(abort,action==='token'?12000:9000)
 try{
  const result=await production.functions.invoke('student-interactive-room-voice',{headers:{Authorization:'Bearer '+session.access_token},body:{action,room_id:id,...(userId?{user_id:userId}:{})},signal:controller.signal})
  if(controller.signal.aborted)throw Error(signal?.aborted?'voice_cancelled':'voice_timeout')
  if(result.error||result.data?.ok===false){let message=result.data?.error;try{message=message||((await result.error?.context?.json())?.error)}catch{};throw Error(typeof message==='string'?message:'voice unavailable')}
  return result.data as T
 }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort)}
}
export type VoiceModerator={room_id:string;user_id:string;created_at:string;granted_by:string;display_name?:string}
export async function listManagedRoomIds(uid:string){const r=await production.from('student_rooms_v3_moderators').select('room_id').eq('user_id',uid);if(r.error)throw r.error;return (r.data||[]).map(x=>String(x.room_id))}
export async function listRoomModerators(id:string){const r=await production.from('student_rooms_v3_moderators').select('room_id,user_id,created_at,granted_by').eq('room_id',id);if(r.error)throw r.error;const rows=(r.data||[]) as VoiceModerator[];if(!rows.length)return rows;const p=await production.from('profiles').select('id,full_name,username').in('id',rows.map(x=>x.user_id));if(p.error)return rows;return rows.map(x=>{const account=p.data?.find(a=>a.id===x.user_id);return {...x,display_name:account?.full_name||account?.username||undefined}})}
export const setRoomModerator=(id:string,target:string,enabled:boolean)=>rpc<VoiceMember|null>('student_rooms_v3_set_moderator',{p_room_id:id,p_target_id:target,p_enabled:enabled})
const coverBucket='student-room-covers'
export function roomCoverUrl(room:VoiceRoom){const path=room.cover_path;if(!path||!path.startsWith(room.id+'/'+room.created_by+'/')||!/^[-a-f0-9]+\/[-a-f0-9]+\/[-a-f0-9]+\.(webp|jpg|png)$/i.test(path))return '';return production.storage.from(coverBucket).getPublicUrl(path).data.publicUrl}
export async function compressRoomCover(file:File):Promise<Blob>{
 if(file.size<1||file.size>20*1024*1024||(!/^image\/(jpeg|png|webp)$/i.test(file.type)&&!(file.type===''&&/\.(jpe?g|png|webp)$/i.test(file.name))))throw Error('cover_invalid')
 let bitmap:ImageBitmap|undefined,img:HTMLImageElement|undefined,url:string|undefined
 try{
   try{bitmap=await createImageBitmap(file)}catch{url=URL.createObjectURL(file);img=new Image();await new Promise<void>((resolve,reject)=>{img!.onload=()=>resolve();img!.onerror=()=>reject(Error('cover_invalid'));img!.src=url!})}
   const source=bitmap||img;if(!source)throw Error('cover_invalid')
   const w=bitmap?.width||img?.naturalWidth||0,h=bitmap?.height||img?.naturalHeight||0;if(!w||!h)throw Error('cover_invalid')
   const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');if(!ctx)throw Error('cover_invalid')
   // Preserve aspect, cap dimensions, JPEG removes metadata and prevents active content.
   for(const max of [960,720,480]){const ratio=Math.min(1,max/Math.max(w,h));canvas.width=Math.max(1,Math.round(w*ratio));canvas.height=Math.max(1,Math.round(h*ratio));ctx.fillStyle='#20202a';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(source,0,0,canvas.width,canvas.height)
    for(const quality of [.86,.72,.56]){const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));if(blob&&blob.type==='image/jpeg'&&blob.size>0&&blob.size<=512*1024)return blob}
   }
   throw Error('cover_too_large')
 }catch(e){if(String((e as Error)?.message)==='cover_too_large')throw e;throw Error('cover_invalid')}
 finally{bitmap?.close();if(url)URL.revokeObjectURL(url)}
}
export async function uploadRoomCover(room:VoiceRoom,uid:string,file:File){
 if(room.created_by!==uid)throw Error('forbidden');const blob=await compressRoomCover(file)
 const path=room.id+'/'+uid+'/'+crypto.randomUUID()+'.jpg'
 const up=await production.storage.from(coverBucket).upload(path,blob,{contentType:'image/jpeg',upsert:false,cacheControl:'3600'});if(up.error)throw up.error
 // A failed response can be ambiguous; never delete a cover that might now be bound.
 try{const updated=await rpc<VoiceRoom>('student_rooms_v3_set_cover',{p_room_id:room.id,p_path:path});if(room.cover_path&&room.cover_path!==path)await production.storage.from(coverBucket).remove([room.cover_path]).catch(()=>{});return updated}
 catch(e){const current=await getVoiceRoom(room.id).catch(()=>null);if(current?.cover_path===path)return current;if(current)await production.storage.from(coverBucket).remove([path]).catch(()=>{});throw e}
}
export async function removeRoomCover(room:VoiceRoom,uid:string){if(room.created_by!==uid)throw Error('forbidden');const next=await rpc<VoiceRoom>('student_rooms_v3_set_cover',{p_room_id:room.id,p_path:null});if(room.cover_path)await production.storage.from(coverBucket).remove([room.cover_path]).catch(()=>{});return next}
export function roomError(e:unknown){const s=String((e as Error)?.message||'').toLowerCase();if(/voice_timeout/.test(s))return 'تأخر اتصال الصوت. يجري التحويل إلى مسار آخر.';if(/voice_seat_required/.test(s))return 'يجب أن تكون في مقعد صوتي مسموح به.';if(/voice_permission_sync/.test(s))return 'لم تتزامن صلاحية الميكروفون بعد. حاول فتحه مجدداً.';if(/voice_publish_failed/.test(s))return 'لم يصل صوت الميكروفون إلى الغرفة. تحقق من الإذن ثم أعد المحاولة.';if(/notreadable|notfounderror|overconstrained/.test(s))return 'الميكروفون غير متاح أو تستخدمه جهة أخرى. أغلقها وأعد المحاولة.';if(/room_theme_forbidden/.test(s))return 'يمكن لمالك الغرفة فقط تغيير الخلفية.';if(/room_theme_invalid/.test(s))return 'خلفية الغرفة غير متاحة.';if(/room_code_pool_exhausted/.test(s))return 'لا توجد أرقام غرف متاحة حالياً (999 غرفة). حاول لاحقاً.';if(/moderator.*limit|5 مشرف|خمسة مشرف/.test(s))return 'الحد الأقصى خمسة مشرفين لكل غرفة.';if(/cover_invalid/.test(s))return 'اختر صورة JPG أو PNG أو WebP صحيحة بحجم لا يتجاوز 20 MB.';if(/cover_too_large/.test(s))return 'تعذّر ضغط الصورة للحجم المسموح؛ اختر صورة أصغر.';if(/خمس دقائق|rate.limit/.test(s))return 'محاولات كثيرة. حاول مجدداً بعد خمس دقائق.';if(/وصل عدد الميكروفونات إلى الحد الأقصى/.test(s))return 'العدد مكتمل (99 متحدثاً). يمكنك الاستماع الآن.';if(/وصلت الغرف للحد الأقصى من المتواجدين|audio_capacity_reached/.test(s))return 'العدد مكتمل حالياً. حاول الدخول لاحقاً.';if(/99|global|الحد العام/.test(s))return 'العدد مكتمل (99 متحدثاً). يمكنك الاستماع الآن.';if(/25|ممتلئة|capacity|full room/.test(s))return 'العدد مكتمل (25 عضواً).';if(/one room|غرفة واحدة|existing room|لديك غرفة نشطة بالفعل/.test(s))return 'يمكنك إنشاء غرفة واحدة فقط لكل حساب.';if(/password|incorrect|رمز|كلمة المرور/.test(s))return 'كلمة مرور الغرفة غير صحيحة.';if(/seat|مقعد/.test(s))return 'هذا المقعد غير متاح الآن.';if(/notallowed|permission denied|microphone|mic|الميكروفون/.test(s))return 'تعذر الوصول إلى الميكروفون. تحقق من أذونات التطبيق.';if(/unauthor|forbidden|access_denied|kick|expired|عضوية/.test(s))return 'لم تعد عضويتك في الغرفة فعالة.';if(/network|fetch|offline/.test(s))return 'تحقق من اتصال الإنترنت ثم حاول مجدداً.';return 'تعذر إكمال العملية. حاول مجدداً.'}

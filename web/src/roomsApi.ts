import {production,rpc} from './productionClient'

export type VoiceRoom = {id:string;name:string;created_by:string;is_private:boolean;created_at:string;last_opened_at:string;expires_at:string;member_count:number;channel_epoch:number;mic_approval_required:boolean}
export type VoiceMember = {room_id:string;user_id:string;display_name:string;avatar_url:string|null;muted:boolean;seat:number|null;expires_at:string;is_owner:boolean;audio_identity:string}
export type RoomMessage = {id:string;user_id:string;display_name:string;body:string;created_at:string}
export type VoiceToken = {url:string;token:string;can_publish:boolean;room_role:string;identity:string;expires_at:string}
export const voiceTopic=(room:VoiceRoom)=>'room_v3_'+room.id+'_'+room.channel_epoch
export async function listVoiceRooms(){const r=await production.from('student_rooms_v3').select('id,name,created_by,is_private,created_at,last_opened_at,expires_at,member_count,channel_epoch,mic_approval_required').order('created_at',{ascending:false}).limit(100);if(r.error)throw r.error;return (r.data||[]) as VoiceRoom[]}
export async function getVoiceRoom(id:string){const r=await production.from('student_rooms_v3').select('id,name,created_by,is_private,created_at,last_opened_at,expires_at,member_count,channel_epoch,mic_approval_required').eq('id',id).maybeSingle();if(r.error)throw r.error;return r.data as VoiceRoom|null}
export async function voiceRoster(roomId:string){const r=await production.from('student_rooms_v3_members').select('room_id,user_id,display_name,avatar_url,muted,seat,expires_at,is_owner,audio_identity').eq('room_id',roomId);if(r.error)throw r.error;return (r.data||[]) as VoiceMember[]}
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
export async function voiceAction<T>(action:string,id:string,userId?:string):Promise<T>{
 const {data:{session}}=await production.auth.getSession();if(!session)throw Error('not authenticated')
 const result=await production.functions.invoke('student-interactive-room-voice',{headers:{Authorization:'Bearer '+session.access_token},body:{action,room_id:id,...(userId?{user_id:userId}:{})}})
 if(result.error||result.data?.ok===false){let message=result.data?.error;try{message=message||((await result.error?.context?.json())?.error)}catch{};throw Error(typeof message==='string'?message:'voice unavailable')}
 return result.data as T
}
export function roomError(e:unknown){const s=String((e as Error)?.message||'').toLowerCase();if(/خمس دقائق|rate.limit/.test(s))return 'محاولات كثيرة. حاول مجدداً بعد خمس دقائق.';if(/وصل عدد الميكروفونات إلى الحد الأقصى/.test(s))return 'العدد مكتمل (99 متحدثاً). يمكنك الاستماع الآن.';if(/وصلت الغرف للحد الأقصى من المتواجدين|audio_capacity_reached/.test(s))return 'العدد مكتمل حالياً. حاول الدخول لاحقاً.';if(/99|global|الحد العام/.test(s))return 'العدد مكتمل (99 متحدثاً). يمكنك الاستماع الآن.';if(/25|ممتلئة|capacity|full room/.test(s))return 'العدد مكتمل (25 عضواً).';if(/one room|غرفة واحدة|existing room|لديك غرفة نشطة بالفعل/.test(s))return 'يمكنك إنشاء غرفة واحدة فقط لكل حساب.';if(/password|incorrect|رمز|كلمة المرور/.test(s))return 'كلمة مرور الغرفة غير صحيحة.';if(/seat|مقعد/.test(s))return 'هذا المقعد غير متاح الآن.';if(/notallowed|permission denied|microphone|mic|الميكروفون/.test(s))return 'تعذر الوصول إلى الميكروفون. تحقق من أذونات التطبيق.';if(/unauthor|forbidden|kick|expired|عضوية/.test(s))return 'لم تعد عضويتك في الغرفة فعالة.';if(/network|fetch|offline/.test(s))return 'تحقق من اتصال الإنترنت ثم حاول مجدداً.';return 'تعذر إكمال العملية. حاول مجدداً.'}

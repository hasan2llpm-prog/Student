import {production} from './productionClient'
export type ReelComment={
 id:string;reel_id:string;parent_id:string|null;root_id:string|null;user_id:string;
 content:string;created_at:string;display_name:string;avatar_url:string|null;parent_name:string|null;
 likes_count:number;liked:boolean;replies_count:number
}
export type ReelCommentPage={rows:ReelComment[];total:number;has_more:boolean}
async function request<T>(name:string,args:Record<string,unknown>,signal?:AbortSignal):Promise<T>{
 const query=production.rpc(name,args)
 const r=await (signal?query.abortSignal(signal):query)
 if(r.error)throw r.error
 return r.data as T
}
export const commentPage=(reelId:string,root:string|null,before:string|null,signal?:AbortSignal)=>request<ReelCommentPage>('student_reel_v2_comment_page',{p_reel:reelId,p_root:root,p_before:before,p_limit:20},signal)
export const commentCreate=(reelId:string,body:string,requestId:string,parent:string|null,signal?:AbortSignal)=>request<ReelComment>('student_reel_v2_comment_create',{p_reel:reelId,p_content:body,p_request_id:requestId,p_parent:parent},signal)
export const commentLike=(reelId:string,id:string,liked:boolean,signal?:AbortSignal)=>request<ReelComment>('student_reel_v2_comment_like',{p_reel:reelId,p_comment:id,p_liked:liked},signal)
export const commentDelete=(reelId:string,id:string,signal?:AbortSignal)=>request<boolean>('student_reel_v2_comment_delete',{p_reel:reelId,p_comment:id},signal)
export const commentReport=(reelId:string,id:string,reason:string,signal?:AbortSignal)=>request<boolean>('student_reel_v2_comment_report',{p_reel:reelId,p_comment:id,p_reason:reason},signal)
export function commentError(error:unknown){
 const msg=String((error as {message?:string})?.message||'')
 if(msg.includes('limit'))return 'بلغت الحد المسموح اليوم. حاول لاحقاً.'
 if(msg.includes('unavailable')||msg.includes('invalid')||msg.includes('forbidden')||msg.includes('conflict'))return 'هذا التعليق أو الريل غير متاح. حدّث القائمة.'
 return 'تعذر إكمال العملية. تحقق من اتصالك وحاول مجدداً.'
}

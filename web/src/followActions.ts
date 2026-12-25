import {rpc} from './productionClient'
export type FollowStatus='not_following'|'following'|'requested'
export const followChangeEvent='student:follow-change'
export type FollowChange={me:string;peer:string;status:FollowStatus}
export async function getFollowStatus(peer:string){return rpc<FollowStatus|'blocked'>('student_preview_follow_status_v1',{p_user:peer})}
export async function changeFollow(peer:string,status:FollowStatus,me:string){
 const action=status==='following'?'unfollow':status==='requested'?'cancel_request':'follow'
 const result=await rpc<string>('student_preview_follow_action_v1',{p_user:peer,p_action:action})
 const next:FollowStatus|null=['followed','already_following'].includes(result)?'following':['request_sent','request_pending'].includes(result)?'requested':['unfollowed','not_following','request_cancelled','request_not_pending'].includes(result)?'not_following':null
 if(next&&typeof window!=='undefined')window.dispatchEvent(new CustomEvent<FollowChange>(followChangeEvent,{detail:{me,peer,status:next}}))
 return {status:next,message:next==='requested'?'تم إرسال طلب المتابعة':result==='request_cancelled'?'تم إلغاء طلب المتابعة':next==='following'?'تمت المتابعة':next==='not_following'?'تم إلغاء المتابعة':result==='blocked'?'هذا الحساب غير متاح للمتابعة.':'تعذر تغيير المتابعة.',blocked:result==='blocked'}
}

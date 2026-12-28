import {production} from './productionClient'
export type ReelLiker={user_id:string;display_name:string;avatar_url:string|null}
export type ReelLikerPage={rows:ReelLiker[];has_more:boolean;next_at:string|null;next_user:string|null}
export async function reelLikersPage(reelId:string,commentId:string|null,beforeAt:string|null,beforeUser:string|null,signal:AbortSignal):Promise<ReelLikerPage>{
 const r=await production.rpc('student_reel_v2_likers_page',{p_reel:reelId,p_comment:commentId,p_before_at:beforeAt,p_before_user:beforeUser,p_limit:30}).abortSignal(signal)
 if(r.error)throw r.error
 return r.data as ReelLikerPage
}

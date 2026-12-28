import {production} from './productionClient'
import type {GameMode} from './gameQuestions'
import type {PublicQuestion,MatchAnswer} from './previewGamesApi'
export type VerifiedBotRound={id:string;mode:GameMode;status:'active'|'finished'|'expired'|'abandoned';position:number;score:number;bot_score:number;question:PublicQuestion|null;answers:MatchAnswer[];question_ends_at:string;ends_at:string;server_now:string}
async function request<T>(name:string,args:Record<string,unknown>,timeout=5000):Promise<T>{
 const controller=new AbortController(),timer=window.setTimeout(()=>controller.abort(),timeout)
 try{const r=await production.rpc(name,args).abortSignal(controller.signal);if(r.error)throw r.error;return r.data as T}finally{clearTimeout(timer)}
}
export const startVerifiedBot=(mode:GameMode)=>request<VerifiedBotRound>('student_preview_start_bot_v1',{p_mode:mode},3500)
export const getVerifiedBot=(id:string)=>request<VerifiedBotRound>('student_preview_bot_snapshot_v1',{p_round:id})
export const answerVerifiedBot=(id:string,position:number,answer:string)=>request<VerifiedBotRound>('student_preview_bot_answer_v1',{p_round:id,p_position:position,p_answer:answer})
export const cancelVerifiedBot=(id:string)=>request<void>('student_preview_cancel_bot_v1',{p_round:id},2500)

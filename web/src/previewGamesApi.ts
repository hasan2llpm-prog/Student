import {production,rpc} from './productionClient'
import type {GameMode,GameQuestion} from './gameQuestions'
import type {VerificationFields} from './VerifiedBadge'
export type MatchStatus='pending'|'active'|'finished'|'declined'|'cancelled'|'expired'
export type MatchRow={id:string;mode:GameMode;status:MatchStatus;inviter_id:string;invitee_id:string;inviter_name:string;invitee_name:string;inviter_score:number;invitee_score:number;starts_at:string|null;ends_at:string|null;invite_expires_at:string;my_done:boolean;other_done:boolean}
export type PublicQuestion=Pick<GameQuestion,'prompt'|'options'|'kind'|'seconds'|'letters'|'hint'>&{position:number;audio_word?:string;visual_key?:string;visual_query?:string}
export type MatchAnswer={position:number;correct:boolean;word:string;meaning:string;correct_index:number|null;answer:string}
export type MatchSnapshot=MatchRow&{questions:PublicQuestion[];my_answers:MatchAnswer[]}
export type GamePeer=VerificationFields&{id:string;username:string;full_name:string|null;avatar_url:string|null;online:boolean}
export async function searchGamePeers(term:string,signal?:AbortSignal){let request=production.rpc('student_preview_game_search_v2',{p_term:term});if(signal)request=request.abortSignal(signal);const {data,error}=await request;if(error)throw error;return (data??[]) as GamePeer[]}
export const matchLobby=()=>rpc<MatchRow[]>('student_preview_game_lobby_v1')
export const inviteMatch=(mode:GameMode,username:string)=>rpc<MatchRow>('student_preview_game_invite_v1',{p_mode:mode,p_username:username.trim().replace(/^@/,'')})
export const respondMatch=(id:string,action:'accept'|'decline'|'cancel')=>rpc<MatchSnapshot>('student_preview_game_respond_v1',{p_match:id,p_action:action})
export const getMatch=(id:string)=>rpc<MatchSnapshot>('student_preview_game_snapshot_v1',{p_match:id})
export const answerMatch=(id:string,position:number,answer:string)=>rpc<MatchSnapshot>('student_preview_game_answer_v1',{p_match:id,p_position:position,p_answer:answer})
export function subscribeGames(uid:string,refresh:()=>void){const c=production.channel('preview-games-'+uid+'-'+Math.random().toString(36).slice(2)).on('postgres_changes',{event:'*',schema:'public',table:'student_preview_game_matches_v1',filter:'inviter_id=eq.'+uid},refresh).on('postgres_changes',{event:'*',schema:'public',table:'student_preview_game_matches_v1',filter:'invitee_id=eq.'+uid},refresh).subscribe();return()=>{void production.removeChannel(c)}}
export function gameError(e:unknown){const m=String((e as Error)?.message??'').toLowerCase();return m.includes('peer_offline')?'هذا المستخدم غير متصل الآن. اختر مستخدماً متصلاً.':m.includes('not_found')||m.includes('user_missing')||m.includes('account_missing')?'لم نجد هذا المستخدم. تأكد من اسم المستخدم.':m.includes('expired')?'انتهت مدة التحدي.':m.includes('already')||m.includes('pending')?'لديك تحدٍ قائم بالفعل.':m.includes('disabled')||m.includes('unavailable')?'اللعبة غير متاحة الآن.':!navigator.onLine?'تحدي المستخدم يحتاج اتصالاً بالإنترنت.':'تعذر تنفيذ العملية. حاول مرة أخرى.'}

import {production,rpc} from './productionClient'
import type {GameMode} from './gameQuestions'
import type {MatchAnswer,PublicQuestion} from './previewGamesApi'
export type GroupState='waiting'|'active'|'finished'|'cancelled'|'expired'
export type GroupPlayerState='invited'|'joined'|'left'|'declined'
export type GroupPlayer={id:string|null;name:string;avatar_url:string|null;seat:number;state:GroupPlayerState;ready:boolean;score:number;answered:number}
export type GroupLobbyRow={id:string;mode:GameMode;status:GroupState;host_id:string;my_state:GroupPlayerState;starts_at:string|null;player_count:number}
export type GroupSnapshot={id:string;mode:GameMode;status:GroupState;host_id:string;my_state:GroupPlayerState;players:GroupPlayer[];questions:PublicQuestion[];my_answers:MatchAnswer[];server_now:string;expires_at:string|null;starts_at:string|null;ends_at:string|null}
type Action='create'|'snapshot'|'invite'|'join'|'decline'|'ready'|'unready'|'leave'|'remove_invite'|'answer'
export const groupLobby=()=>rpc<GroupLobbyRow[]>('student_group_game_lobby_v1')
export function groupAction(action:Action,room?:string,options:{mode?:GameMode;peer?:string;position?:number;answer?:string}={}){
 return rpc<GroupSnapshot>('student_group_game_action_v1',{p_action:action,p_room:room??null,p_mode:options.mode??null,p_peer:options.peer??null,p_position:options.position??null,p_answer:options.answer??null})
}
export function subscribeGroupGames(uid:string,refresh:()=>void){const channel=production.channel('student-group-game-'+uid+'-'+Math.random().toString(36).slice(2)).on('postgres_changes',{event:'*',schema:'public',table:'student_group_game_signal_v1',filter:'user_id=eq.'+uid},refresh).subscribe();return()=>void production.removeChannel(channel)}

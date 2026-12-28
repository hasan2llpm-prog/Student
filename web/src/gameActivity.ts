import {useEffect,useState} from 'react'
import {production} from './productionClient'

const gameTitles:Record<string,string>={guess:'التخمين الذكي',duel:'المفردات',context:'سباق السياق',listen:'الاستماع والإملاء',odd:'الكلمة الدخيلة',wheel:'صائد الحروف',truefalse:'صح أم خطأ'}
type WinRow={winner_name?:unknown;mode?:unknown;opponent_kind?:unknown}
export type GameActivityPreference={eligible:boolean;shared:boolean}

export function gameActivityHeadlines(rows:unknown):string[]{
 if(!Array.isArray(rows))return []
 const result:string[]=[]
 for(const row of rows.slice(0,8) as WinRow[]){
  if(!row||typeof row.winner_name!=='string'||typeof row.mode!=='string'||!Object.hasOwn(gameTitles,row.mode)||(row.opponent_kind!=='friend'&&row.opponent_kind!=='bot'))continue
  // Real names remain React text. Strip controls/newlines that might disrupt bidi or
  // impersonate a second news headline. Only server events reach this formatter.
  const name=row.winner_name.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim().slice(0,80)
  if(name.length<2)continue
  const message='فاز '+name+' بجولة '+gameTitles[row.mode]+(row.opponent_kind==='bot'?' ضد بوت':' ضد مستخدم')
  if(!result.includes(message))result.push(message)
 }
 return result
}

const preference=(value:unknown):GameActivityPreference=>{
 const v=value as Partial<GameActivityPreference>|null
 if(!v||typeof v.eligible!=='boolean'||typeof v.shared!=='boolean')throw Error('invalid_game_activity_preference')
 return {eligible:v.eligible,shared:v.eligible&&v.shared}
}
export async function readGameActivityPreference(signal?:AbortSignal){
 let request=production.rpc('student_preview_game_activity_preference_v1')
 if(signal)request=request.abortSignal(signal)
 const {data,error}=await request
 if(error)throw error
 return preference(data)
}
export async function setGameActivityShared(shared:boolean,signal?:AbortSignal){
 let request=production.rpc('student_preview_game_set_activity_shared_v1',{p_shared:shared})
 if(signal)request=request.abortSignal(signal)
 const {data,error}=await request
 if(error)throw error
 return preference(data)
}

/** Fetch on the home tab only; never cache public activity across sign-outs or offline.
 * Short polling keeps the existing game-match realtime RLS completely unchanged. */
export function useRecentGameWins(uid:string|undefined,enabled:boolean):string[]{
 const [snapshot,setSnapshot]=useState<{uid:string;rows:string[]}|null>(null)
 useEffect(()=>{
  setSnapshot(null)
  if(!uid||!enabled)return
  let alive=true,request:AbortController|null=null
  const refresh=async()=>{
   if(!alive||request||!navigator.onLine||document.visibilityState==='hidden')return
   const controller=new AbortController()
   request=controller
   const deadline=window.setTimeout(()=>{if(request!==controller)return;request=null;controller.abort();if(alive)setSnapshot(null)},6000)
   try{
    const {data,error}=await production.rpc('student_preview_recent_game_wins_v1').abortSignal(controller.signal)
    if(error)throw error
    if(alive&&!controller.signal.aborted)setSnapshot({uid,rows:gameActivityHeadlines(data)})
   }catch{
    // Fail closed for names. An opt-out/revocation must not leave stale cached news.
    if(alive&&request===controller)setSnapshot(null)
   }finally{window.clearTimeout(deadline);if(request===controller)request=null}
  }
  const clear=()=>{request?.abort();request=null;setSnapshot(null)}
  const visibility=()=>{if(document.visibilityState==='hidden')clear();else void refresh()}
  const online=()=>void refresh()
  const tick=window.setInterval(online,20000)
  window.addEventListener('online',online);window.addEventListener('focus',online)
  window.addEventListener('offline',clear);document.addEventListener('visibilitychange',visibility)
  void refresh()
  return()=>{alive=false;request?.abort();window.clearInterval(tick);window.removeEventListener('online',online);window.removeEventListener('focus',online);window.removeEventListener('offline',clear);document.removeEventListener('visibilitychange',visibility)}
 },[uid,enabled])
 return enabled&&snapshot?.uid===uid?snapshot?.rows??[]:[]
}

import {useEffect,useRef} from 'react'
import {App} from '@capacitor/app'
import {isNative} from './mobileRuntime'
import {production,rpc} from './productionClient'

// A real foreground session renews a server-clock lease. Network loss/force close
// expires automatically. Each auth session is separate, so another device can stay online.
export const setGamePresence=(online:boolean)=>rpc<void>('student_preview_game_presence_v1',{p_online:online})
export function useGamePresence(uid?:string){
 useEffect(()=>{
  if(!uid)return
  // Native launch can be background (for example a push); wait for the
  // actual application state before recording a foreground heartbeat.
  let live=true,nativeActive=!isNative,running=false,queued=false,wasOnline=false
  const available=()=>nativeActive&&document.visibilityState==='visible'&&navigator.onLine
  const sync=async()=>{
   if(!live)return
   if(running){queued=true;return}
   const online=available()
   if(!online&&!wasOnline)return
   running=true
   try{
    const {data}=await production.auth.getSession()
    if(live&&data.session?.user.id===uid){await setGamePresence(online);wasOnline=online}
   }catch{/* The lease expires unless a heartbeat really reaches the server. */}
   finally{running=false;if(live&&queued){queued=false;void sync()}}
  }
  const update=()=>void sync()
  const native=isNative?App.addListener('appStateChange',({isActive})=>{nativeActive=isActive;update()}):null
  if(isNative)void App.getState().then(s=>{if(live){nativeActive=s.isActive;update()}}).catch(()=>{})
  document.addEventListener('visibilitychange',update);window.addEventListener('online',update);window.addEventListener('offline',update)
  const timer=window.setInterval(update,11000);update()
  return()=>{live=false;clearInterval(timer);document.removeEventListener('visibilitychange',update);window.removeEventListener('online',update);window.removeEventListener('offline',update);if(native)void native.then(h=>h.remove()).catch(()=>{})}
 },[uid])
}

// The waiting screen already follows the match row. The app-level observer also
// opens a just-accepted outgoing invitation if the inviter navigated elsewhere.
import {matchLobby,subscribeGames,type MatchRow} from './previewGamesApi'
export function useAcceptedGame(uid:string|undefined,open:(match:MatchRow)=>void){
 const callback=useRef(open);callback.current=open
 useEffect(()=>{
  if(!uid)return
  let live=true,pending=false
  const seen=new Set<string>()
  async function refresh(){if(!live||pending||!navigator.onLine||document.visibilityState!=='visible')return;pending=true
   try{const rows=await matchLobby();if(!live)return
    const candidates=rows.filter(r=>r.inviter_id===uid&&r.status==='active'&&!r.my_done&&r.starts_at&&!seen.has(r.id)&&Date.now()-Date.parse(r.starts_at)<22000&&Date.now()-Date.parse(r.starts_at)>-10000).sort((a,b)=>Date.parse(b.starts_at!)-Date.parse(a.starts_at!))
    if(candidates.length){candidates.forEach(r=>seen.add(r.id));callback.current(candidates[0])}
    if(seen.size>100){const active=new Set(rows.map(r=>r.id));for(const id of seen)if(!active.has(id))seen.delete(id)}
   }catch{}finally{pending=false}
  }
  const stop=subscribeGames(uid,()=>void refresh()),timer=window.setInterval(()=>void refresh(),8000),visible=()=>void refresh();void refresh();document.addEventListener('visibilitychange',visible);window.addEventListener('online',visible)
  return()=>{live=false;stop();clearInterval(timer);document.removeEventListener('visibilitychange',visible);window.removeEventListener('online',visible)}
 },[uid])
}

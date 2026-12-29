import {useEffect,useRef,useState} from 'react'
import {production} from './productionClient'
import type {Route} from './StudentChrome'

const sections=['reels','messages','community','rooms','game_hub','vocabulary','store','support','profile','admin'] as const
type BadgeSection=typeof sections[number]
export type SectionBadges=Partial<Record<BadgeSection,number>>
const visitable=new Set<string>(sections.filter(s=>s!=='messages'))
export const refreshSectionBadges=()=>window.dispatchEvent(new Event('student:section-badges-refresh'))
export function normalizeSectionBadges(data:unknown):SectionBadges{
 const next:SectionBadges={}
 if(data&&typeof data==='object')for(const key of sections){
  const val=(data as Record<string,unknown>)[key]
  if(typeof val==='number'&&Number.isFinite(val)&&val>0)next[key]=Math.min(100,Math.floor(val))
 }
 return next
}
export function badgeFor(badges:SectionBadges|undefined,route:Route):number{
 if(route==='menu')return Math.min(100,['community','support','profile','admin'].reduce((sum,key)=>sum+(badges?.[key as BadgeSection]||0),0))
 return badges?.[route as BadgeSection]||0
}
export function useSectionBadges(uid:string|undefined,enabled:boolean,activeRoute:Route,openAllowed:boolean){
 const [state,setState]=useState<{uid:string;badges:SectionBadges}|null>(null)
 const sectionRoute=activeRoute==='suggestions'?'support':activeRoute==='wallet'?'store':activeRoute
 const routeRef=useRef({route:sectionRoute,allowed:openAllowed})
 routeRef.current={route:sectionRoute,allowed:openAllowed}
 const requestRef=useRef<((visit?:boolean)=>void)|null>(null)
 useEffect(()=>{
  if(!uid||!enabled)return
  let alive=true,request:AbortController|null=null,queued=false,lastRequest=0,timer:number|undefined
  const pending=new Set<string>()
  const run=async()=>{
   if(!alive||!navigator.onLine||document.visibilityState!=='visible')return
   if(request){queued=true;return}
   const opened=pending.values().next().value as string|undefined
   if(routeRef.current.route==='reels'&&!opened)return
   const c=new AbortController();request=c;lastRequest=Date.now();let success=false
   const deadline=window.setTimeout(()=>c.abort(),6000)
   try{
    const r=await production.rpc('student_section_badges_v1',{p_open:opened??null}).abortSignal(c.signal)
    if(!alive||r.error||c.signal.aborted)return
    success=true;if(opened)pending.delete(opened)
    const next=normalizeSectionBadges(r.data)
    setState(old=>old?.uid===uid&&JSON.stringify(old.badges)===JSON.stringify(next)?old:{uid,badges:next})
   }catch{}finally{clearTimeout(deadline);request=null;if(alive&&success&&(queued||pending.size>0))schedule(false);queued=false}
  }
  const schedule=(visit=false)=>{
   if(visit){const {route,allowed}=routeRef.current;if(allowed&&visitable.has(route))pending.add(route)}
   if(timer!==undefined)clearTimeout(timer)
   timer=window.setTimeout(()=>{timer=undefined;void run()},Math.max(0,800-(Date.now()-lastRequest)))
  }
  requestRef.current=schedule
  // Realtime subscriptions are caller-scoped. A sanitized singleton signals public publication, with polling as a fallback.
  // Private media and post data never enter this channel.
  const channel=production.channel('student-section-badges-'+uid)
   .on('postgres_changes',{event:'*',schema:'public',table:'notifications',filter:'user_id=eq.'+uid},()=>schedule())
   .on('postgres_changes',{event:'*',schema:'public',table:'chat_members',filter:'user_id=eq.'+uid},()=>schedule())
   .on('postgres_changes',{event:'UPDATE',schema:'public',table:'student_section_badge_signal_v1'},()=>schedule())
   .subscribe(status=>{if(status==='SUBSCRIBED')schedule()})
  const wake=()=>schedule()
  const interval=window.setInterval(wake,20000)
  window.addEventListener('student:section-badges-refresh',wake)
  window.addEventListener('online',wake)
  window.addEventListener('focus',wake)
  document.addEventListener('visibilitychange',wake)
  schedule(true)
  return()=>{alive=false;requestRef.current=null;request?.abort();if(timer!==undefined)clearTimeout(timer);clearInterval(interval);window.removeEventListener('student:section-badges-refresh',wake);window.removeEventListener('online',wake);window.removeEventListener('focus',wake);document.removeEventListener('visibilitychange',wake);void production.removeChannel(channel)}
 },[uid,enabled])
 useEffect(()=>{requestRef.current?.(true)},[activeRoute,openAllowed])
 return enabled&&uid&&state?.uid===uid?state.badges:{}
}

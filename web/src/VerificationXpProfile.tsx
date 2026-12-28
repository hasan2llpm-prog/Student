import {useEffect,useState} from 'react'
import {rpc} from './productionClient'
import './verification-center.css'
export type XpProfileState={level:number;total:number;joined_at:string|null}
export function useVerificationXpProfile(id?:string){
 const [value,setValue]=useState<{id:string;result:XpProfileState}|null>(null)
 useEffect(()=>{if(!id)return;let live=true,fetching=false;const fetch=async()=>{if(fetching)return;fetching=true;try{const result=await rpc<XpProfileState>('student_verification_xp_level_v1',{p_user:id});if(live&&result&&Number.isSafeInteger(result.level)&&result.level>=0&&Number.isFinite(result.total)&&result.total>=0)setValue({id,result});else if(live)setValue(null)}catch{if(live)setValue(null)}finally{fetching=false}};void fetch();const refresh=()=>{if(document.visibilityState==='visible')void fetch()};window.addEventListener('focus',refresh);window.addEventListener('online',refresh);const timer=window.setInterval(refresh,30000);return()=>{live=false;window.removeEventListener('focus',refresh);window.removeEventListener('online',refresh);clearInterval(timer)}},[id])
 return value?.id===id?value?.result:null
}
export function VerificationLevel({xp}:{xp:XpProfileState|null|undefined}){return xp?<span className="vc-level-number" role="img" aria-label={'مستوى '+xp.level.toLocaleString('ar-IQ')} title={'المستوى '+xp.level.toLocaleString('ar-IQ')+' · '+xp.total.toLocaleString('ar-IQ')+' XP'}>{xp.level.toLocaleString('ar-IQ')}</span>:null}
export function joinedDate(xp:XpProfileState|null|undefined){
 if(!xp?.joined_at)return null
 const d=new Date(xp.joined_at)
 return Number.isNaN(+d)?null:d.toLocaleDateString('ar-IQ',{year:'numeric',month:'long',day:'numeric'})
}

import {useEffect,useState} from 'react'
import {production} from './productionClient'

export type CertificateAchievement={certificateId:string;name:string;rating:string}
type AchievementRow={certificate_id?:unknown;full_name?:unknown;level?:unknown;score?:unknown;rating?:unknown;published_at?:unknown}

const stripControls=(s:string)=>s.replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g,' ').replace(/\s+/g,' ').trim()
const ratingKey=(s:string)=>stripControls(s).replace(/[\u064b-\u065f\u0670]/g,'')
const ratings:Record<string,string>={'ضعيف':'ضعيف','متوسط':'متوسط','جيد':'جيد','جيد جدا':'جيد جداً','امتياز':'امتياز','ممتاز':'ممتاز'}
export function certificateAchievementRows(rows:unknown):CertificateAchievement[]{
 if(!Array.isArray(rows))return []
 const result:CertificateAchievement[]=[]
 const seen=new Set<string>()
 for(const row of (rows as AchievementRow[]).filter(x=>x&&typeof x==='object'&&typeof x.published_at==='string'&&Number.isFinite(Date.parse(x.published_at))).sort((a,b)=>Date.parse(String(b.published_at))-Date.parse(String(a.published_at))).slice(0,20)){
  if(typeof row.certificate_id!=='string'||!row.certificate_id||row.certificate_id.length>100||seen.has(row.certificate_id)||typeof row.full_name!=='string'||typeof row.rating!=='string'||typeof row.level!=='string'||!/^(A1|A2|B1|B2|C1|C2)$/.test(row.level)||typeof row.score!=='number'||!Number.isInteger(row.score)||row.score<0||row.score>100)continue
  const name=stripControls(row.full_name).slice(0,80),rating=ratings[ratingKey(row.rating)]
  if(name.length<2||!rating||!Object.hasOwn(ratings,ratingKey(row.rating)))continue
  seen.add(row.certificate_id)
  result.push({certificateId:row.certificate_id,name,rating})
  if(result.length>=8)break
 }
 return result
}

/** Only the authoritative, consent-filtered RPC returns certificate activity.
 * A public singleton revision row (no student details) triggers invalidation;
 * 20-second polling remains a fallback if Realtime is blocked by the device.
 * No names are cached or shown on offline/error/sign-out/route changes. */
export function useCertificateAchievements(uid:string|undefined,enabled:boolean){
 const [snapshot,setSnapshot]=useState<{uid:string;rows:CertificateAchievement[]}|null>(null)
 useEffect(()=>{
  setSnapshot(null)
  if(!uid||!enabled)return
  let alive=true,request:AbortController|null=null
  const clear=()=>{request?.abort();request=null;setSnapshot(null)}
  const refresh=async()=>{
   if(!alive||request||!navigator.onLine||document.visibilityState==='hidden')return
   const c=new AbortController()
   request=c
   const timeout=window.setTimeout(()=>{if(request===c){request=null;c.abort();if(alive)setSnapshot(null)}},6000)
   try{
    const {data,error}=await production.rpc('student_certificate_recent_v1').abortSignal(c.signal)
    if(error)throw error
    if(alive&&request===c&&!c.signal.aborted){
     const rows=certificateAchievementRows(data)
     setSnapshot(old=>old?.uid===uid&&JSON.stringify(old.rows)===JSON.stringify(rows)?old:{uid,rows})
    }
   }catch{if(alive&&request===c)setSnapshot(null)}
   finally{window.clearTimeout(timeout);if(request===c)request=null}
  }
  const invalidate=()=>{if(!alive)return;clear();void refresh()}
  const visible=()=>{if(document.visibilityState==='hidden')clear();else void refresh()}
  const poll=()=>void refresh()
  let channel:ReturnType<typeof production.channel>|undefined
  try{
   channel=production.channel('certificate-activity-'+Math.random().toString(36).slice(2))
      .on('postgres_changes',{event:'*',schema:'public',table:'student_certificate_activity_signal_v1'},invalidate)
      .subscribe()
  }catch{/* Optional signal; polling remains active. */}
  const timer=window.setInterval(poll,20000)
  window.addEventListener('online',poll);window.addEventListener('focus',poll);window.addEventListener('offline',clear)
  document.addEventListener('visibilitychange',visible)
  void refresh()
  return()=>{
   alive=false;request?.abort();window.clearInterval(timer)
   window.removeEventListener('online',poll);window.removeEventListener('focus',poll);window.removeEventListener('offline',clear)
   document.removeEventListener('visibilitychange',visible)
   if(channel)void production.removeChannel(channel).catch(()=>{})
  }
 },[uid,enabled])
 return enabled&&snapshot?.uid===uid?snapshot?.rows??[]:[]
}

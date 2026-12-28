import {useEffect,useRef,useState} from 'react'
import {production,rpc} from './productionClient'
import {getStored,putStored} from './vocabularyCache'
import type {Skill} from './languageSkillsContent'

export type StudySection=Skill|'grammar'
export type SkillProgress={section_key:StudySection;sequence_index:number;completed_units:number;total_units:number;progress_percent:number}
export function validateSkillProgress(value:unknown,section:StudySection):SkillProgress{
 const p=value as SkillProgress,total=section==='grammar'?100:250
 if(p?.section_key!==section||p.total_units!==total||!Number.isInteger(p.sequence_index)||p.sequence_index<0||p.sequence_index>=total||!Number.isInteger(p.completed_units)||p.completed_units<0||p.completed_units>total||p.sequence_index!==Math.min(p.completed_units,total-1)||!Number.isFinite(p.progress_percent)||p.progress_percent<0||p.progress_percent>100)throw Error('invalid_skill_progress')
 return p
}
export function useSkillProgress(uid:string,section:StudySection,localOnly=false){
 const [data,setData]=useState<SkillProgress|null>(null),[offline,setOffline]=useState(false),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const alive=useRef(false),epoch=useRef(0),lock=useRef(false),current=useRef<SkillProgress|null>(null),cacheKey='language-skills-v210:'+uid+':'+section
 function install(p:SkillProgress,cached:boolean){current.current=p;setData(p);setOffline(cached)}
 async function reload(){
  if(lock.current)return
  const t=++epoch.current
  setLoading(true);setError('')
  try{
   if(localOnly||!navigator.onLine)throw Error('offline')
   const p=validateSkillProgress(await rpc('student_learning_progress_get_v210',{p_section_key:section}),section)
   if(alive.current&&epoch.current===t){install(p,false);void putStored(cacheKey,p).catch(()=>{})}
  }catch{if(alive.current&&epoch.current===t){setOffline(true);setError('تعذر مزامنة تقدمك. تستطيع مراجعة آخر درس محفوظ دون فقدان التقدم.')}}
  finally{if(alive.current&&epoch.current===t)setLoading(false)}
 }
 useEffect(()=>{
  alive.current=true;let live=true;const t=++epoch.current
  current.current=null;setData(null);setOffline(false);setLoading(true);setError('')
  void getStored(cacheKey).then(x=>{if(live&&epoch.current===t){try{install(validateSkillProgress(x,section),true)}catch{}}}).catch(()=>{}).finally(()=>{if(live)void reload()})
  const focus=()=>{if(!localOnly&&document.visibilityState==='visible'&&navigator.onLine)void reload()}
  const disconnected=()=>{if(alive.current){epoch.current++;setOffline(true);setLoading(false);setBusy(false);setError('لا يوجد اتصال. تقدمك المحفوظ آمن.')}}
  let timer:number|undefined
  const channel=localOnly?null:production.channel('legacy-language-skill-'+uid+'-'+section).on('postgres_changes',{event:'*',schema:'public',table:'student_learning_progress_v24',filter:'user_id=eq.'+uid},(event)=>{if((event.new as {section_key?:string})?.section_key!==section)return;clearTimeout(timer);timer=window.setTimeout(focus,450)}).subscribe()
  window.addEventListener('online',focus);window.addEventListener('offline',disconnected);window.addEventListener('focus',focus)
  return()=>{live=false;alive.current=false;epoch.current++;clearTimeout(timer);window.removeEventListener('online',focus);window.removeEventListener('offline',disconnected);window.removeEventListener('focus',focus);if(channel)void production.removeChannel(channel)}
 },[uid,section,localOnly])
 async function complete(){
  const old=current.current
  if(localOnly||!old||offline||loading||lock.current||old.completed_units>=old.total_units||!navigator.onLine)return
  lock.current=true;setBusy(true);setError('');const t=++epoch.current
  try{const p=validateSkillProgress(await rpc('student_learning_progress_complete_v210',{p_section_key:section,p_expected_sequence:old.sequence_index}),section);if(alive.current&&epoch.current===t){install(p,false);void putStored(cacheKey,p).catch(()=>{})}}
  catch{if(alive.current&&epoch.current===t){setOffline(true);setError('قد يكون تقدمك محفوظاً على جهاز آخر. حدّث الدرس قبل المحاولة مجدداً.')}}
  finally{lock.current=false;if(alive.current){setBusy(false);if(epoch.current!==t&&!localOnly&&navigator.onLine)void reload()}}
 }
 return {data,offline,loading,busy,error,reload,complete}
}
export async function saveListeningLesson(id:string,title:string,level:string){
 await rpc('student_saved_upsert_v292',{p_content_type:'listening',p_content_id:id,p_title:title,p_subtitle:level,p_source:'english_listening',p_target:'english/listening',p_metadata:{reminder:true}})
}

export type SavedListening={content_id:string;title:string;subtitle:string|null}
export async function getSavedListening(uid:string):Promise<SavedListening[]>{
 const key='language-skills-saved:'+uid
 try{
  if(!navigator.onLine)throw Error('offline')
  const result=await production.from('student_saved_items').select('content_id,title,subtitle').eq('user_id',uid).eq('content_type','listening').order('updated_at',{ascending:false}).limit(250)
  if(result.error)throw result.error
  const rows=result.data??[];await putStored(key,rows).catch(()=>{});return rows
 }catch{const rows=await getStored(key).catch(()=>null);if(Array.isArray(rows))return rows as SavedListening[];throw Error('saved_unavailable')}
}

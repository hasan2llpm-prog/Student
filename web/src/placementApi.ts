import {useEffect,useRef,useState} from 'react'
import {rpc,production} from './productionClient'
import {getStored,putStored} from './vocabularyCache'
import {levels,type Level} from './placementQuestions'
import {scoreDiagnostic,type DiagnosticAnswer} from './placementDiagnostic'
export type Placement={overall_level:Level;grammar_level:Level;vocabulary_level:Level;placement_score:number;placement_completed_at:string;certificate_id?:string}
type Cache={result:Placement;pending?:number[]|DiagnosticAnswer[];attemptId?:string}
const key=(uid:string)=>'student-placement-v1:'+uid
const valid=(p:unknown):p is Placement=>!!p&&typeof p==='object'&&levels.includes((p as Placement).overall_level)&&typeof (p as Placement).placement_completed_at==='string'&&!!(p as Placement).placement_completed_at
const get=async()=>{const rows=await rpc<Placement[]>('student_get_my_english_profile');return valid(rows?.[0])?rows[0]:null}
const save=async(answers:number[]|DiagnosticAnswer[],attemptId?:string)=>{const legacy=typeof answers[0]==='number';const p=await rpc<Placement>(legacy?'student_preview_save_placement_v1':'student_preview_save_placement_certificate_v1',legacy?{p_answers:answers}:{p_answers:answers,p_attempt:attemptId||crypto.randomUUID()});if(!valid(p))throw Error('invalid_result');return p}
export function usePlacement(uid?:string){
 const [result,setResult]=useState<Placement|null>(null),[pending,setPending]=useState(false),[loading,setLoading]=useState(true)
 const current=useRef<Cache|null>(null),generation=useRef(0),syncing=useRef(false)
 useEffect(()=>{const token=++generation.current;setResult(null);setPending(false);setLoading(!!uid);current.current=null;syncing.current=false;if(!uid)return;let live=true
 const sync=async()=>{if(!live||syncing.current||!navigator.onLine)return;syncing.current=true;const snapshot=current.current;try{const p=snapshot?.pending?await save(snapshot.pending,snapshot.attemptId):await get();if(live&&current.current===snapshot){current.current=p?{result:p}:null;setResult(p);setPending(false);void putStored(key(uid),current.current).catch(()=>{})}}catch{}finally{if(live){syncing.current=false;setLoading(false)}}}
 void getStored(key(uid)).then(v=>{if(!live)return;const c=v as Cache|null;if(c&&valid(c.result)){if(c.pending&&typeof c.pending[0]!=='number'&&!c.attemptId){c.attemptId=crypto.randomUUID();void putStored(key(uid),c).catch(()=>{})}current.current=c;setResult(c.result);setPending(!!c.pending)}}).catch(()=>{}).finally(()=>{if(live){setLoading(false);void sync()}})
 window.addEventListener('online',sync);window.addEventListener('focus',sync);const timer=window.setInterval(()=>{if(document.visibilityState==='visible')void sync()},60000);const c=production.channel('student-placement-'+uid).on('postgres_changes',{event:'*',schema:'public',table:'student_english_profiles',filter:'user_id=eq.'+uid},()=>void sync()).subscribe()
 return()=>{live=false;generation.current++;window.removeEventListener('online',sync);window.removeEventListener('focus',sync);clearInterval(timer);void production.removeChannel(c)}
 },[uid])
 async function submit(answers:DiagnosticAnswer[]){if(!uid)throw Error('auth_required');const token=generation.current,score=scoreDiagnostic(answers);const local:Placement={overall_level:score.overall_level,grammar_level:score.grammar_level,vocabulary_level:score.vocabulary_level,placement_score:score.placement_score,placement_completed_at:new Date().toISOString()};const c:Cache={result:local,pending:[...answers],attemptId:crypto.randomUUID()};current.current=c;setResult(local);setPending(true);await putStored(key(uid),c).catch(()=>{});if(navigator.onLine)try{const p=await save(answers,c.attemptId);if(token===generation.current&&current.current===c){current.current={result:p};setResult(p);setPending(false);void putStored(key(uid),current.current).catch(()=>{});return p}}catch{}return local}
 return {result,pending,loading,submit,level:result?.overall_level??null}
}

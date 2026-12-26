import {useEffect,useState} from 'react'
import {production} from './productionClient'
import {baselineVocabulary,getStored,putStored} from './vocabularyCache'
import {outsideOxford,personalMeaning,personalWord} from './personalVocabularyWords'
export type PersonalWord={word:string;meaning_ar:string;created_at:string;next_review_at:string;pending?:boolean}
export const personalAccount=(uid:string)=>/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(uid)
const cacheKey=(uid:string)=>'student-personal-vocabulary-v1:'+uid
const preferenceKey=(uid:string)=>'student-personal-vocabulary-autosave-v1:'+uid
export function personalAutoSave(uid:string){try{return personalAccount(uid)&&localStorage.getItem(preferenceKey(uid))!=='no'}catch{return false}}
export function setPersonalAutoSave(uid:string,allowed:boolean){if(personalAccount(uid))try{localStorage.setItem(preferenceKey(uid),allowed?'yes':'no')}catch{};if(navigator.onLine)void call(uid,'student_personal_words_preference_v1',{p_enabled:allowed}).catch(()=>{})}
const listeners=new Map<string,Set<()=>void>>()
const notify=(uid:string)=>listeners.get(uid)?.forEach(fn=>fn())
function watch(uid:string,fn:()=>void){const set=listeners.get(uid)??new Set();set.add(fn);listeners.set(uid,set);return()=>{set.delete(fn);if(!set.size)listeners.delete(uid)}}
let writes=Promise.resolve()
async function stored(uid:string):Promise<PersonalWord[]>{if(!personalAccount(uid))return [];const r=await getStored(cacheKey(uid));return Array.isArray(r)?r.filter(x=>personalWord(x.word)&&personalMeaning(x.meaning_ar)&&Number.isFinite(Date.parse(x.created_at))&&Number.isFinite(Date.parse(x.next_review_at))).slice(0,1000):[]}
function update(uid:string,mutate:(rows:PersonalWord[])=>PersonalWord[]){const job=writes.then(async()=>{const next=mutate(await stored(uid));await putStored(cacheKey(uid),next.slice(0,1000));notify(uid);return next});writes=job.then(()=>{},()=>{});return job}
async function call<T>(uid:string,name:string,args:Record<string,unknown>={}):Promise<T>{
 const session=(await production.auth.getSession()).data.session
 if(session?.user.id!==uid||!session.access_token||!navigator.onLine)throw Error('session_required')
 const r=await production.rpc(name,args).setHeader('Authorization','Bearer '+session.access_token)
 if(r.error)throw r.error;return r.data as T
}
const syncs=new Map<string,Promise<void>>()
export function syncPersonalWords(uid:string){
 if(!personalAccount(uid)||!navigator.onLine)return Promise.resolve()
 const existing=syncs.get(uid);if(existing)return existing
 const work=(async()=>{
  // Upload only locally eligible, consented word records, never source documents or sentences.
  const pending=(await stored(uid)).filter(r=>r.pending).slice(0,30)
  for(const row of pending){
   const result=await call<{status:string}>(uid,'student_personal_word_add_v1',{p_word:row.word,p_meaning_ar:row.meaning_ar})
   if(['oxford','removed','disabled'].includes(result?.status)){await update(uid,old=>old.filter(r=>r.word!==row.word));continue}
   if(!['added','exists'].includes(result?.status))throw Error('invalid_vocab')
   await update(uid,old=>old.map(r=>r.word===row.word?{...r,pending:false}:r))
  }
  const remote:PersonalWord[]=[]
  for(let offset=0;offset<1000;offset+=100){
   const page=await call<{enabled:boolean;items:{word_key:string;title:string;meaning_ar:string;next_review_at:string;created_at:string}[]}>(uid,'student_personal_words_v1',{p_limit:100,p_offset:offset})
   if(!Array.isArray(page?.items))throw Error('invalid_vocab')
   remote.push(...page.items.map(r=>({word:r.word_key,meaning_ar:r.meaning_ar,created_at:r.created_at,next_review_at:r.next_review_at})))
   if(page.items.length<100)break
  }
  await update(uid,old=>{const map=new Map(remote.map(r=>[r.word,r]));old.filter(r=>r.pending).forEach(r=>{if(!map.has(r.word))map.set(r.word,r)});return [...map.values()]})
 })().finally(()=>syncs.delete(uid))
 syncs.set(uid,work);return work
}
export async function capturePersonalWord(uid:string,text:string,answer:string,signal?:AbortSignal){
 if(!personalAccount(uid)||!personalAutoSave(uid)||signal?.aborted)return false
 const word=personalWord(text),meaning=personalMeaning(answer);if(!word||!meaning)return false
 const session=(await production.auth.getSession()).data.session;if(session?.user.id!==uid||signal?.aborted)return false
 const base=await baselineVocabulary().catch(()=>[]);if(!outsideOxford(word,base)||signal?.aborted||!personalAutoSave(uid))return false
 let added=false
 await update(uid,old=>{if(signal?.aborted||!personalAutoSave(uid)||old.some(r=>r.word===word)||old.length>=1000)return old;added=true;const now=new Date().toISOString();return [{word,meaning_ar:meaning,created_at:now,next_review_at:now,pending:true},...old]})
 if(added&&navigator.onLine)void syncPersonalWords(uid).catch(()=>{})
 return added
}
export function usePersonalVocabulary(uid:string,enabled:boolean){
 const [rows,setRows]=useState<PersonalWord[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState('')
 useEffect(()=>{let alive=true;setRows([]);setError('');if(!enabled||!personalAccount(uid)){setLoading(false);return}
  const read=()=>void stored(uid).then(r=>{if(alive)setRows(r)}).catch(()=>{}).finally(()=>{if(alive)setLoading(false)})
  const refresh=()=>{read();if(navigator.onLine)void syncPersonalWords(uid).then(()=>{if(alive)setError('')}).catch(()=>{if(alive)setError('تعذر المزامنة؛ تُعرض آخر نسخة محفوظة.')})}
  const stop=watch(uid,read);refresh();window.addEventListener('online',refresh);return()=>{alive=false;stop();window.removeEventListener('online',refresh)}
 },[uid,enabled])
 async function reviewed(row:PersonalWord){if(!enabled||row.pending||!navigator.onLine)throw Error('اتصل بالإنترنت لإتمام مراجعة الكلمة.');await call(uid,'student_preview_review_done_v1',{p_word_key:row.word,p_expected_due:row.next_review_at});await syncPersonalWords(uid)}
 async function remove(row:PersonalWord){if(!enabled)throw Error('الميزة متوقفة.');if(!row.pending){if(!navigator.onLine)throw Error('اتصل بالإنترنت لحذف الكلمة.');await call(uid,'student_personal_word_delete_v1',{p_word:row.word})}await update(uid,old=>old.filter(r=>r.word!==row.word))}
 return {rows,loading,error,reviewed,remove}
}

import {useCallback,useEffect,useState} from 'react'
import {production} from './productionClient'
import {baselineVocabulary} from './vocabularyCache'
import {outsideOxford,personalWord} from './personalVocabularyWords'
import {personalAccount} from './personalVocabulary'
export type SharedWord={word:string;meaning_ar:string;created_at:string}
const preferenceTable='student_shared_vocab_preferences_v1',wordTable='student_shared_vocab_words_v1'
const memory=new Map<string,boolean>(),pending=new Set<string>()
const preferenceKey=(uid:string)=>'student-shared-vocabulary-enabled-v1:'+uid
const notification='student-shared-vocabulary-preference'
const stopKey=(uid:string)=>preferenceKey(uid)+':stop-pending'
function pendingStop(uid:string){try{return localStorage.getItem(stopKey(uid))==='yes'}catch{return false}}
function markStop(uid:string,value:boolean){try{value?localStorage.setItem(stopKey(uid),'yes'):localStorage.removeItem(stopKey(uid))}catch{}}
async function writePreference(uid:string,value:boolean){const r=await production.from(preferenceTable).upsert({user_id:uid,enabled:value},{onConflict:'user_id'});if(r.error)throw r.error}

function setMemory(uid:string,value:boolean){memory.set(uid,value);try{localStorage.setItem(preferenceKey(uid),value?'yes':'no')}catch{}window.dispatchEvent(new CustomEvent(notification,{detail:{uid,value}}))}
function locallyEnabled(uid:string){try{return personalAccount(uid)&&!pendingStop(uid)&&(memory.get(uid)??localStorage.getItem(preferenceKey(uid))==='yes')}catch{return false}}
async function userSession(uid:string){const session=(await production.auth.getSession()).data.session;return personalAccount(uid)&&session?.user.id===uid&&session.access_token?session:null}
export function useSharedVocabularyPreference(uid:string,enabled=true){
 const [sharing,setSharing]=useState(false),[busy,setBusy]=useState(true),[error,setError]=useState('')
 useEffect(()=>{let alive=true;setSharing(false);setBusy(true);setError('');const sync=async()=>{
   if(!enabled||!navigator.onLine||!personalAccount(uid)){if(alive){setSharing(false);setBusy(false)}return}
   try{if(!await userSession(uid))throw Error('session');if(pendingStop(uid)){await writePreference(uid,false);markStop(uid,false)}const r=await production.from(preferenceTable).select('enabled').eq('user_id',uid).maybeSingle();if(r.error)throw r.error
    if(alive){setMemory(uid,r.data?.enabled===true);setSharing(r.data?.enabled===true)}
   }catch{if(alive){setSharing(false);setError('تعذر استرجاع إعداد المشاركة. أعد المحاولة عند الاتصال.')}}
   finally{if(alive)setBusy(false)}
 }
 const changed=(e:Event)=>{const detail=(e as CustomEvent).detail;if(detail?.uid===uid)setSharing(detail.value===true)}
 void sync();window.addEventListener(notification,changed);window.addEventListener('online',sync);window.addEventListener('focus',sync)
 return()=>{alive=false;window.removeEventListener(notification,changed);window.removeEventListener('online',sync);window.removeEventListener('focus',sync)}
 },[uid,enabled])
 const change=useCallback(async(value:boolean)=>{if(!enabled||busy||!personalAccount(uid))return;setBusy(true);setError('')
  // Turning off locally is immediate; if the server update fails report it.
  if(!value){markStop(uid,true);setMemory(uid,false);setSharing(false)}
  try{if(!navigator.onLine||!await userSession(uid))throw Error('session');await writePreference(uid,value);markStop(uid,false);
   setMemory(uid,value);setSharing(value)
  }catch{setError('تعذر تغيير إعداد المشاركة على الخادم. حاول عند الاتصال.')}finally{setBusy(false)}
 },[uid,enabled,busy])
 return {sharing,busy,error,change}
}
// Trigger only after an actual explicit translator request. Never send a private
// document, sentence, source meaning, user id, or provider history.
export async function captureSharedWord(uid:string,raw:string,signal?:AbortSignal){
 const word=personalWord(raw.trim().toLowerCase());if(!word||!locallyEnabled(uid)||!navigator.onLine||signal?.aborted)return false
 const key=uid+'\0'+word;if(pending.has(key))return false;pending.add(key)
 try{if(!outsideOxford(word,await baselineVocabulary().catch(()=>[]))||!locallyEnabled(uid)||signal?.aborted||!await userSession(uid))return false
  const r=await production.functions.invoke('student-shared-vocabulary',{body:{word}})
  return !r.error&&r.data?.status==='added'
 }catch{return false}finally{pending.delete(key)}
}
export async function sharedWordPage(uid:string,offset=0,query=''):Promise<SharedWord[]>{
 if(!navigator.onLine||!await userSession(uid))throw Error('session')
 let request=production.from(wordTable).select('word,meaning_ar,created_at').order('created_at',{ascending:false}).order('word',{ascending:true})
 const search=query.trim().slice(0,40)
 if(search){if(/^[a-zA-Z]+$/.test(search))request=request.ilike('word',search.toLowerCase()+'%')
  else if(/^[\p{Script=Arabic}\p{M} ]+$/u.test(search))request=request.ilike('meaning_ar','%'+search+'%')
  else return []
 }
 const start=Math.max(0,Math.min(59970,Math.floor(offset)))
 const r=await request.range(start,start+29);if(r.error)throw r.error;return (r.data??[]) as SharedWord[]
}

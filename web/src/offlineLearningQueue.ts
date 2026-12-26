import {production} from './productionClient'
export type OfflineSavedWord={word_key:string;title:string;source:'device'}
const eventName='student-offline-learning-change'
const key=(uid:string)=>'student-offline-words-v1:'+uid
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const clean=(s:string)=>s.trim().toLowerCase()
export function queuedWords(uid:string):OfflineSavedWord[]{if(!uuid.test(uid))return[];try{const value=JSON.parse(localStorage.getItem(key(uid))||'[]');return Array.isArray(value)?value.filter((x:OfflineSavedWord)=>typeof x?.word_key==='string'&&typeof x.title==='string'&&x.word_key===clean(x.title)&&x.title.length<=120).slice(0,5000).map((x:OfflineSavedWord)=>({...x,source:'device' as const})):[]}catch{return[]}}
function write(uid:string,rows:OfflineSavedWord[]){localStorage.setItem(key(uid),JSON.stringify(rows));window.dispatchEvent(new CustomEvent(eventName,{detail:uid}))}
export function queueWord(uid:string,word:string){const title=word.trim(),word_key=clean(title);if(!uuid.test(uid)||!word_key||title.length>120)throw Error('invalid_offline_save');const rows=queuedWords(uid);if(rows.some(row=>row.word_key===word_key))return;if(rows.length>=5000)throw Error('offline_queue_full');write(uid,[...rows,{word_key,title,source:'device'}])}
export function watchOfflineWords(uid:string,update:()=>void){const f=(e:Event)=>{if((e as CustomEvent).detail===uid)update()};window.addEventListener(eventName,f);return()=>window.removeEventListener(eventName,f)}
const active=new Map<string,Promise<number>>()
/** The request carries the exact matched user's access token even if account switches mid-flight. */
export function flushOfflineWords(uid:string):Promise<number>{
 if(!uuid.test(uid)||!navigator.onLine)return Promise.resolve(0)
 const existing=active.get(uid);if(existing)return existing
 const task=(async()=>{let sent=0;for(const row of queuedWords(uid)){
  if(!navigator.onLine)break
  const {data}=await production.auth.getSession();const session=data.session;if(!session||session.user.id!==uid)break
  try{const remember=await production.rpc('student_english_remember_word',{p_word_key:row.word_key}).setHeader('Authorization','Bearer '+session.access_token);if(remember.error)break
   const {data:latest}=await production.auth.getSession();if(latest.session?.user.id!==uid)break
   const saved=await production.rpc('student_saved_upsert_v292',{p_content_type:'vocabulary',p_content_id:row.word_key,p_title:row.title,p_subtitle:'مفردات للمراجعة',p_source:'english_vocabulary',p_target:'english/vocabulary',p_metadata:{reminder:true}}).setHeader('Authorization','Bearer '+latest.session.access_token);if(saved.error)break
   write(uid,queuedWords(uid).filter(x=>x.word_key!==row.word_key));sent++
  }catch{break}
 }return sent})().finally(()=>active.delete(uid))
 active.set(uid,task);return task
}

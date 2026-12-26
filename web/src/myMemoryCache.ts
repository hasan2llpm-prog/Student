import {getStored,putStored} from './vocabularyCache'
import {normalizeTranslationText,validMemoryAnswer,type MemoryEntry} from './myMemoryTranslation'
type Language=MemoryEntry['source_lang']
type StoredEntry=MemoryEntry&{user_id:string}
const table='translation_cache',dbName='student-mymemory-cache-v1'
const cacheName=(uid:string)=>'student-mymemory-translation-v1:'+uid
let account='',rows:MemoryEntry[]|null=null,loading:Promise<MemoryEntry[]>|null=null
let writes=Promise.resolve()
const validUid=(uid:string)=>/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(uid)
const key=(uid:string,r:MemoryEntry):IDBValidKey=>[uid,r.source_lang,r.target_lang,r.source_text]
function match(r:MemoryEntry,source:string,from:Language,to:Language){return r.source_text===source&&r.source_lang===from&&r.target_lang===to}
function matchRow(a:MemoryEntry,b:MemoryEntry){return match(a,b.source_text,b.source_lang,b.target_lang)}
function validEntry(r:MemoryEntry){return r&&typeof r.source_text==='string'&&validMemoryAnswer(r.translated_text)&&['ar','en'].includes(r.source_lang)&&['ar','en'].includes(r.target_lang)&&r.source_lang!==r.target_lang&&Number.isFinite(r.timestamp)}
function bound(list:MemoryEntry[]){let chars=0;return list.filter(validEntry).sort((a,b)=>b.timestamp-a.timestamp).slice(0,300).filter(r=>(chars+=r.source_text.length+r.translated_text.length)<=300000)}
function openCache():Promise<IDBDatabase>{return new Promise((resolve,reject)=>{
 const req=indexedDB.open(dbName,1)
 req.onupgradeneeded=()=>{const db=req.result;if(!db.objectStoreNames.contains(table)){const store=db.createObjectStore(table,{keyPath:['user_id','source_lang','target_lang','source_text']});store.createIndex('by_account','user_id')}}
 req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);req.onblocked=()=>reject(Error('cache_blocked'))
})}
async function tableRead(uid:string):Promise<MemoryEntry[]>{
 const db=await openCache()
 try{return await new Promise((resolve,reject)=>{const req=db.transaction(table).objectStore(table).index('by_account').getAll(uid);req.onsuccess=()=>resolve((req.result as StoredEntry[]).filter(r=>r.user_id===uid).map(({user_id,...row})=>row));req.onerror=()=>reject(req.error)})}
 finally{db.close()}
}
async function tableWrite(uid:string,previous:MemoryEntry[],next:MemoryEntry[]){
 const db=await openCache()
 try{await new Promise<void>((resolve,reject)=>{
  const tx=db.transaction(table,'readwrite'),store=tx.objectStore(table)
  for(const old of previous){if(!next.some(r=>matchRow(r,old)))store.delete(key(uid,old))}
  for(const row of next){const old=previous.find(r=>matchRow(r,row));if(!old||old.timestamp!==row.timestamp||old.translated_text!==row.translated_text)store.put({...row,user_id:uid} satisfies StoredEntry)}
  tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error)
 })}finally{db.close()}
}
async function read(uid:string):Promise<MemoryEntry[]>{
 if(!validUid(uid))return []
 if(account!==uid){account=uid;rows=null;loading=null}
 if(rows)return rows
 if(!loading){loading=tableRead(uid).then(bound).catch(async()=>{const old=await getStored(cacheName(uid)).catch(()=>[]);return bound(Array.isArray(old)?old:[])})}
 const readRows=await loading;if(account===uid)rows=readRows;return readRows
}
export async function findMyMemory(uid:string,text:string,from:Language,to:Language){const source=normalizeTranslationText(text);return (await read(uid)).find(r=>match(r,source,from,to))?.translated_text}
export function saveMyMemory(uid:string,text:string,answer:string,from:Language,to:Language){
 if(!validUid(uid)||!validMemoryAnswer(answer))return Promise.resolve()
 const source=normalizeTranslationText(text);if(!source)return Promise.resolve()
 // Keep writes serialized; per-account row keys never share cached text between accounts.
 const task=writes.then(async()=>{const previous=await read(uid),next=bound([{source_text:source,translated_text:answer.trim(),source_lang:from,target_lang:to,timestamp:Date.now()},...previous.filter(r=>!match(r,source,from,to))]);if(account===uid)rows=next;try{await tableWrite(uid,previous,next)}catch{await putStored(cacheName(uid),next).catch(()=>{})}})
 writes=task.catch(()=>{});return writes
}

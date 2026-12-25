import {staging} from './stagingClient'
export type Word={rank:number;word:string;meaning_ar:string;level:string;part_of_speech?:string;category?:string;sense?:string}
const dbName='student-dictionary-v1'
let basePromise:Promise<Word[]>|null=null
let current:Word[]|null=null
function idb():Promise<IDBDatabase>{return new Promise((res,rej)=>{const r=indexedDB.open(dbName,1);r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains('data'))r.result.createObjectStore('data')};r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}
export async function getStored(key:string){const d=await idb();try{return await new Promise<unknown>((res,rej)=>{const r=d.transaction('data').objectStore('data').get(key);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}finally{d.close()}}
export async function putStored(key:string,value:unknown){const d=await idb();try{await new Promise<void>((res,rej)=>{const t=d.transaction('data','readwrite');t.objectStore('data').put(value,key);t.oncomplete=()=>res();t.onerror=()=>rej(t.error)})}finally{d.close()}}
export function baselineVocabulary(){basePromise??=(async()=>{const cached=await getStored('dictionary').catch(()=>null) as {hash:string;words:Word[]}|null;try{const meta=await fetch('/student-ota-meta.json',{cache:'no-store'}).then(r=>r.json()).catch(()=>({dictionarySha256:'base'}));if(cached&&cached.hash===meta.dictionarySha256&&cached.words.length===5000)return cached.words;const raw=await fetch('/chat-dictionary.json');if(!raw.ok)throw Error('القاموس غير متاح');const rows=await raw.json() as Word[];if(rows.length!==5000)throw Error('ملف القاموس غير مكتمل');void putStored('dictionary',{hash:meta.dictionarySha256,words:rows}).catch(()=>{});return rows}catch(e){if(cached?.words?.length===5000)return cached.words;throw e}})().catch(e=>{basePromise=null;throw e});return basePromise}
let lastSync=0, syncPromise:Promise<Word[]>|null=null
export async function loadVocabulary(force=false):Promise<Word[]>{
 if(current&&!force&&Date.now()-lastSync<60000)return current
 if(syncPromise)return syncPromise
 syncPromise=(async()=>{const base=await baselineVocabulary();let overrides=(await getStored('vocabulary-overrides').catch(()=>[])) as Word[];if(!Array.isArray(overrides))overrides=[];
  if(navigator.onLine){try{const session=await staging.auth.getSession();if(session.data.session){const all:Word[]=[];for(let offset=0;offset<5000;offset+=250){const r=await staging.from('lab_vocabulary_overrides').select('rank,word,meaning_ar,level,part_of_speech').order('rank').range(offset,offset+249);if(r.error)throw r.error;const chunk=(r.data??[]) as Word[];all.push(...chunk);if(chunk.length<250)break}overrides=all;void putStored('vocabulary-overrides',all).catch(()=>{})}}catch{/* retain latest local overrides if connectivity is weak */}}
  const map=new Map(overrides.map(w=>[w.rank,w]));current=base.map(w=>({...w,...map.get(w.rank)}));lastSync=Date.now();return current
 })().finally(()=>{syncPromise=null})
 return syncPromise
}

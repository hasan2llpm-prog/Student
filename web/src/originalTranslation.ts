import {production} from './productionClient'
import {nativeTranslate,isNative} from './mobileRuntime'
import {baselineVocabulary,getStored,putStored,type Word} from './vocabularyCache'
export type Language='en'|'ar'
export type TranslationMode='offline'|'online'
export type TranslationResult={answer:string;engine:'ML Kit'|'Online'|'Dictionary';cached:boolean;fallback?:boolean}
export function detectLanguage(s:string):Language{return /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff]/u.test(s)?'ar':'en'}
export function opposite(s:Language):Language{return s==='ar'?'en':'ar'}
export function splitTranslation(text:string,limit:number){let remaining=text.trim(),parts:{text:string;separator:string}[]=[];while(remaining.length>limit){const sample=remaining.slice(0,limit+1);let boundary=-1;for(const m of sample.matchAll(/\n\s*\n|[.!?؟]\s+|\s+/gu)){const p=(m.index??0)+m[0].length;if(p<=limit&&p>=Math.floor(limit*.65))boundary=p}if(boundary<1)boundary=limit;if(boundary>0&&/[\uD800-\uDBFF]/.test(remaining.charAt(boundary-1)))boundary--;const raw=remaining.slice(0,boundary),tail=raw.match(/\s+$/u)?.[0]??'';parts.push({text:raw.trim(),separator:tail.includes('\n')?'\n\n':' '});remaining=remaining.slice(boundary).trimStart()}if(remaining)parts.push({text:remaining,separator:''});return parts}
export function suggestions(text:string,rows:Word[]){const match=text.match(/[a-z][a-z'-]+$/i);if(!match)return[];const q=match[0].toLowerCase();return [...new Set(rows.map(w=>w.word).filter(w=>w.length>q.length&&w.toLowerCase().startsWith(q)))].slice(0,6)}
export function acceptSuggestion(input:string,word:string){return input.replace(/[a-z][a-z'-]*$/i,word)+' '}
export function dictionaryWord(word:string,rows:Word[]){const clean=word.trim().toLowerCase();return rows.find(w=>w.word.toLowerCase()===clean)||null}
export function pronunciationVoice(voices:SpeechSynthesisVoice[],accent:'american'|'british'){const locale=accent==='american'?'en-us':'en-gb';return [...voices].filter(v=>{const lang=v.lang.toLowerCase().replace(/_/g,'-');return lang===locale||lang.startsWith(locale+'-')}).sort((a,b)=>Number(b.localService)-Number(a.localService))[0]??null}
type CacheEntry={key:string;answer:string;engine:TranslationResult['engine']}
const memory=new Map<string,CacheEntry[]>()
const cacheName=(uid:string)=>'student-original-translation-v1:'+uid
async function entries(uid:string){let rows=memory.get(uid);if(!rows){const stored=await getStored(cacheName(uid)).catch(()=>null);rows=Array.isArray(stored)?stored.filter(x=>x&&typeof x.key==='string'&&typeof x.answer==='string').slice(0,60):[];memory.set(uid,rows!)}return rows!}
async function keyFor(source:Language,mode:TranslationMode,text:string){try{const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source+'\0'+mode+'\0'+text));return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')}catch{return null}}
async function save(uid:string,key:string,answer:string,engine:CacheEntry['engine']){const next=[{key,answer,engine},...(await entries(uid)).filter(x=>x.key!==key)].slice(0,60);let total=0;const bounded=next.filter(x=>(total+=x.answer.length)<=400000);memory.set(uid,bounded);await putStored(cacheName(uid),bounded).catch(()=>{})}
const ONLINE_DEADLINE_MS=2000
let prepared=false,preparing:Promise<boolean>|null=null
const modelMarker='student-translation-model-ready-v1'
export function offlineModelReady(){return prepared}
export function previouslyPrepared(){try{return localStorage.getItem(modelMarker)==='yes'}catch{return false}}
/** The existing Android ML Kit bridge downloads only when needed. Both directions
 * are verified using harmless local sample text; no student text is uploaded. */
export function prepareOfflineModels(allowMobile:boolean):Promise<boolean>{
 if(!isNative)return Promise.resolve(false)
 if(prepared)return Promise.resolve(true)
 if(preparing)return preparing
 if(typeof navigator!=='undefined'&&!navigator.onLine&&!previouslyPrepared())return Promise.resolve(false)
 preparing=(async()=>{const results=await Promise.allSettled([nativeTranslate('Hello','en','ar',allowMobile),nativeTranslate('مرحبا','ar','en',allowMobile)]);prepared=results.every(r=>r.status==='fulfilled'&&!!r.value.trim());try{if(prepared)localStorage.setItem(modelMarker,'yes');else localStorage.removeItem(modelMarker)}catch{}return prepared})().finally(()=>{preparing=null})
 return preparing
}
/** One deadline for the entire online request, including multiple chunks. Late replies are ignored. */
export async function withinOnlineDeadline<T>(task:(signal:AbortSignal)=>Promise<T>,ms=ONLINE_DEADLINE_MS):Promise<T>{const controller=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined;try{return await Promise.race([task(controller.signal),new Promise<never>((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('online_timeout'))},ms)})])}finally{if(timer!==undefined)clearTimeout(timer)}}
export async function onlineText(text:string,mode:'translate'|'ask'='translate',signal?:AbortSignal){const r=await production.functions.invoke('student-ai',{body:{mode,text,prompt:text},signal});if(r.error){const code=(r.error as {context?:Response}).context?.status;if(code===401)throw Error('انتهت جلسة الحساب. سجّل الدخول مرة أخرى.');if(code===429)throw Error('انتهت حصة الترجمة الأونلاين لهذا اليوم.');throw Error('تعذر الوصول لخدمة الترجمة الأونلاين.')}const answer=String(r.data?.answer??'').trim();if(!answer)throw Error('لم تصل نتيجة الترجمة.');return answer}
export async function translateOriginal({uid,text,source,mode,allowMobile,onProgress,onFallback}:{uid:string;text:string;source:Language;mode:TranslationMode;allowMobile:boolean;onProgress?:(part:number,total:number)=>void;onFallback?:()=>void}):Promise<TranslationResult>{
 const clean=text.trim();if(!clean||clean.length>20000)throw Error('أدخل نصاً بين حرف واحد و20 ألف حرف.')
 const localKey=await keyFor(source,'offline',clean),onlineKey=await keyFor(source,'online',clean),cache=await entries(uid)
 const localCached=localKey?cache.find(e=>e.key===localKey):undefined,onlineCached=onlineKey?cache.find(e=>e.key===onlineKey):undefined
 let fallback=false
 if(mode==='online'){
   if(onlineCached)return {answer:onlineCached.answer,engine:onlineCached.engine,cached:true}
   if(typeof navigator==='undefined'||navigator.onLine){try{const answer=await withinOnlineDeadline(async signal=>{let translated='';const parts=splitTranslation(clean,6800);for(let i=0;i<parts.length;i++){if(signal.aborted)throw Error('online_timeout');onProgress?.(i+1,parts.length);translated+=(await onlineText(parts[i].text,'translate',signal)).trim()+parts[i].separator}return translated.trim()});if(onlineKey)await save(uid,onlineKey,answer,'Online');return {answer,engine:'Online',cached:false}}catch{/* network failure or two-second deadline: no late online result may replace the local result */}}
   fallback=true;onFallback?.()
 }
 if(localCached)return {answer:localCached.answer,engine:localCached.engine,cached:true,fallback}
 let answer='',engine:TranslationResult['engine']='ML Kit'
 try{
  if(!isNative)throw Error('not_native')
  if(preparing)await preparing
  const parts=splitTranslation(clean,4800)
  for(let i=0;i<parts.length;i++){onProgress?.(i+1,parts.length);const result=await nativeTranslate(parts[i].text,source,opposite(source),allowMobile);if(!result.trim())throw Error('empty_translation');answer+=result.trim()+parts[i].separator}
 }catch{
  const words=await baselineVocabulary().catch(()=>[]);const match=source==='en'?dictionaryWord(clean,words):words.find(w=>w.meaning_ar.trim()===clean);
  if(match){answer=source==='en'?match.meaning_ar:match.word;engine='Dictionary'}else throw Error('نموذج الترجمة المحلي لم يجهز بعد. اترك الإنترنت متاحاً مرة واحدة لتنزيل النموذج ثم استخدمه بدون نت.')
 }
 answer=answer.trim();if(localKey&&engine!=='Dictionary')await save(uid,localKey,answer,engine);return {answer,engine,cached:false,fallback}
}
export async function contextCard(word:string,rows:Word[],online:boolean){const local=dictionaryWord(word,rows);const fallback=local?[local.meaning_ar,local.part_of_speech,local.level].filter(Boolean).join(' · '):'لا توجد بطاقة لهذه الكلمة في القاموس المحلي.';if(!online||!navigator.onLine||!/^[a-z'-]{2,40}$/i.test(word))return {text:fallback,online:false};try{return {text:await withinOnlineDeadline(signal=>onlineText("Give a compact English-learning context card for the English word '"+word+"': Arabic meaning, two synonyms, one American example and one British example, each with Arabic translation. Short lines only.",'ask',signal)),online:true}}catch{return {text:fallback,online:false}}}

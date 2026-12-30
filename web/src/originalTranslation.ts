import {production} from './productionClient'
import {normalizeTranslationText,splitMyMemory,validMemoryAnswer,chooseFreeProvider,fastFreeProvider,geminiTextFits} from './myMemoryTranslation'
import {findMyMemory,saveMyMemory} from './myMemoryCache'
import {nativeTranslate,isNative} from './mobileRuntime'
import {baselineVocabulary,getStored,putStored,type Word} from './vocabularyCache'
export type Language='en'|'ar'
export type TranslationMode='auto'|'offline'|'online'
export type TranslationResult={answer:string;engine:'ML Kit'|'Online'|'Dictionary';provider?:'Gemini'|'MyMemory';cached:boolean;fallback?:boolean;fallbackReason?:string}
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
async function entries(uid:string){let rows=memory.get(uid);if(!rows){const stored=await bounded(getStored(cacheName(uid)),350).catch(()=>null);rows=Array.isArray(stored)?stored.filter(x=>x&&typeof x.key==='string'&&typeof x.answer==='string').slice(0,60):[];memory.set(uid,rows!)}return rows!}
async function keyFor(source:Language,mode:TranslationMode,text:string){try{const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source+'\0'+mode+'\0'+text));return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')}catch{return null}}
async function save(uid:string,key:string,answer:string,engine:CacheEntry['engine']){const next=[{key,answer,engine},...(await entries(uid)).filter(x=>x.key!==key)].slice(0,60);let total=0;const bounded=next.filter(x=>(total+=x.answer.length)<=400000);memory.set(uid,bounded);void putStored(cacheName(uid),bounded).catch(()=>{})}
const ONLINE_DEADLINE_MS=2000
const LOCAL_DEADLINE_MS=7000
let prepared=false,preparing:Promise<boolean>|null=null
let lastAttempt=0
const directions=new Set<Language>()
const modelMarker='student-translation-model-ready-v1'
const dataPreference='student-translation-mobile-data-v1'
type ModelStatus='checking'|'ready'|'waiting'|'error'
let modelStatus:ModelStatus='waiting'
const listeners=new Set<(state:ModelStatus)=>void>()
export function onModelState(listener:(state:ModelStatus)=>void){listeners.add(listener);listener(modelStatus);return()=>{listeners.delete(listener)}}
function modelState(state:ModelStatus){modelStatus=state;listeners.forEach(fn=>fn(state))}
export function translationMobileData(){try{return localStorage.getItem(dataPreference)!=='no'}catch{return true}}
export function setTranslationMobileData(value:boolean){try{localStorage.setItem(dataPreference,value?'yes':'no')}catch{}}
export function offlineModelReady(){return prepared}
export function previouslyPrepared(){try{return localStorage.getItem(modelMarker)==='yes'}catch{return false}}
function setPrepared(value:boolean){prepared=value;try{if(value)localStorage.setItem(modelMarker,'yes')}catch{}if(value)modelState('ready')}
function bounded<T>(task:Promise<T>,ms:number):Promise<T>{let timer:ReturnType<typeof setTimeout>|undefined;return Promise.race([task,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('timeout')),ms)})]).finally(()=>{if(timer!==undefined)clearTimeout(timer)})}
function online(){return typeof navigator==='undefined'||navigator.onLine}
/** Download the real ML Kit models once, sequentially. Never block the translation UI on the download. */
export function prepareOfflineModels(allowMobile=translationMobileData(),force=false):Promise<boolean>{
 if(!isNative)return Promise.resolve(false)
 if(prepared)return Promise.resolve(true)
 if(preparing)return preparing
 if(!online()&&!previouslyPrepared()){modelState('waiting');return Promise.resolve(false)}
 if(!force&&Date.now()-lastAttempt<25000)return Promise.resolve(false)
 lastAttempt=Date.now();modelState('checking')
 preparing=(async()=>{try{
   for(const source of ['en','ar'] as const){if(directions.has(source))continue;const sample=source==='en'?'Hello':'مرحبا';const value=await nativeTranslate(sample,source,opposite(source),allowMobile);if(!value.trim())throw Error('empty_model_sample');directions.add(source)}
   setPrepared(true);return true
 }catch{modelState(online()?'error':'waiting');return false}
 finally{preparing=null}})()
 return preparing
}
let warming=false
export function startTranslationWarmup(){if(warming||!isNative)return;warming=true
 const warm=()=>{if(document.visibilityState==='visible'&&online()&&!prepared)void prepareOfflineModels(translationMobileData())}
 window.addEventListener('online',warm);document.addEventListener('visibilitychange',warm);window.setTimeout(warm,2500);window.setInterval(warm,60000)
}
function abortCheck(signal?:AbortSignal){if(signal?.aborted)throw new DOMException('Aborted','AbortError')}
/** Abort on cancellation or deadline, including when native/network reply arrives late. */
export async function withinOnlineDeadline<T>(task:(signal:AbortSignal)=>Promise<T>,ms=ONLINE_DEADLINE_MS,parent?:AbortSignal):Promise<T>{
 abortCheck(parent);const controller=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined
 let rejectAbort:(reason:unknown)=>void=()=>{};const canceled=new Promise<never>((_,reject)=>{rejectAbort=reject})
 const cancel=()=>{controller.abort();rejectAbort(new DOMException('Aborted','AbortError'))};parent?.addEventListener('abort',cancel,{once:true})
 try{return await Promise.race([task(controller.signal),canceled,new Promise<never>((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('خدمة الترجمة بطيئة الآن.'))},ms)})])}
 finally{if(timer!==undefined)clearTimeout(timer);parent?.removeEventListener('abort',cancel)}
}
const remoteMessages:Record<string,string>={TRANSLATION_QUOTA:'نفدت حصة الترجمة المجانية اليوم.',TRANSLATION_RATE_LIMIT:'طلبات الترجمة كثيرة الآن. حاول لاحقاً.',TRANSLATION_PROVIDER_UNAVAILABLE:'خدمة الترجمة MyMemory غير متاحة الآن.',TRANSLATION_TOO_LONG:'النص يتجاوز حجم طلب الترجمة.',UNAUTHORIZED:'انتهت جلسة الحساب. سجّل الدخول مرة أخرى.',TRANSLATION_INVALID_LANGUAGE:'لغة الترجمة غير مدعومة.',TRANSLATION_DISABLED:'خدمة الترجمة متوقفة حالياً.',TRANSLATION_INVALID_TEXT:'النص غير صالح للترجمة.'}
async function providerText(text:string,source:Language,provider:'Gemini'|'MyMemory',signal?:AbortSignal){
 const r=await production.functions.invoke(provider==='Gemini'?'student-translate-gemini':'student-translate',{body:{text,source,target:opposite(source)},signal})
 abortCheck(signal)
 let body=r.data
 if(r.error){const response=(r.error as {context?:Response}).context;try{if(response)body=await response.clone().json()}catch{/* status is sufficient */}
  throw Error(remoteMessages[String(body?.error??'')]||(response?.status===429?remoteMessages.TRANSLATION_RATE_LIMIT:response?.status===401?remoteMessages.UNAUTHORIZED:remoteMessages.TRANSLATION_PROVIDER_UNAVAILABLE))}
 if(body?.ok!==true||body?.engine!==provider||!validMemoryAnswer(body.answer))throw Error(remoteMessages[String(body?.error??'')]||remoteMessages.TRANSLATION_PROVIDER_UNAVAILABLE)
 return body.answer.trim() as string
}
/** Ask AI remains separate; text translation never uses the old AI gateway. */
export async function onlineText(text:string,mode:'ask'='ask',signal?:AbortSignal){const r=await production.functions.invoke('student-ai',{body:{mode,text,prompt:text},signal});if(r.error)throw Error('تعذر الوصول لخدمة السياق.');const answer=String(r.data?.answer??'').trim();if(!answer)throw Error('لم تصل نتيجة.');return answer}
async function cachedTranslationStates(){try{const rows=await bounded(getStored('preview-flags'),350);return Array.isArray(rows)?rows:[]}catch{return []}}
function flagState(rows:any[],feature:string):boolean|undefined{const flag=rows.find(x=>x?.feature_key===feature);return flag?flag.state==='active'||(flag.state==='scheduled'&&Number.isFinite(Date.parse(flag.launch_at))&&Date.parse(flag.launch_at)<=Date.now()):undefined}
export async function cachedTranslationFlag(feature:string){return !!flagState(await cachedTranslationStates(),feature)}
export async function translateOriginal({uid,text,source,mode,allowMobile,onProgress,onFallback,signal,geminiEnabled,myMemoryEnabled,onlineDeadlineMs=ONLINE_DEADLINE_MS}:{uid:string;text:string;source:Language;mode:TranslationMode;allowMobile:boolean;onProgress?:(part:number,total:number)=>void;onFallback?:(reason:string)=>void;signal?:AbortSignal;geminiEnabled?:boolean;myMemoryEnabled?:boolean;onlineDeadlineMs?:number}):Promise<TranslationResult>{
 const deadline=Math.max(ONLINE_DEADLINE_MS,Math.min(8000,Number.isFinite(onlineDeadlineMs)?onlineDeadlineMs:ONLINE_DEADLINE_MS));const clean=normalizeTranslationText(text),target=opposite(source);abortCheck(signal);if(!clean||text.length>20000)throw Error('أدخل نصاً بين حرف واحد و20 ألف حرف.')
 const newCached=await bounded(findMyMemory(uid,clean,source,target),250).catch(()=>undefined);abortCheck(signal);if(newCached)return {answer:newCached,engine:'Online',cached:true}
 // Retain original cache entries, including keys made before whitespace normalization.
 const [localKey,onlineKey,oldLocalKey,oldOnlineKey,cache]=await Promise.all([keyFor(source,'offline',clean),keyFor(source,'online',clean),keyFor(source,'offline',text.trim()),keyFor(source,'online',text.trim()),entries(uid)])
 abortCheck(signal)
 const localCached=cache.find(e=>e.key===localKey||e.key===oldLocalKey),onlineCached=cache.find(e=>e.key===onlineKey||e.key===oldOnlineKey)
 const cached=mode==='offline'?localCached||onlineCached:onlineCached||localCached
 if(cached&&validMemoryAnswer(cached.answer))return {answer:cached.answer,engine:cached.engine,cached:true}
 async function dictionary():Promise<TranslationResult|null>{const [base,overrides]=await Promise.all([baselineVocabulary().catch(()=>[]),bounded(getStored('preview-dictionary-overrides'),100).catch(()=>[])]);const changed=new Map((Array.isArray(overrides)?overrides as Word[]:[]).filter(w=>Number.isFinite(w?.rank)&&typeof w.word==='string'&&typeof w.meaning_ar==='string').map(w=>[w.rank,w]));const words=base.map(w=>({...w,...changed.get(w.rank)}));abortCheck(signal);const q=clean.toLowerCase();const match=source==='en'?words.find(w=>w.word.toLowerCase().split(' / ').includes(q)):words.find(w=>w.meaning_ar.trim()===clean);if(!match)return null;return {answer:source==='en'?match.meaning_ar:match.word,engine:'Dictionary',cached:false}}
 async function local():Promise<TranslationResult>{
  abortCheck(signal);if(!isNative)throw Error('not_native')
  const parts=splitTranslation(clean,4800);let answer=''
  for(let i=0;i<parts.length;i++){abortCheck(signal);onProgress?.(i+1,parts.length);const result=await bounded(nativeTranslate(parts[i].text,source,target,allowMobile),LOCAL_DEADLINE_MS);abortCheck(signal);if(!result.trim())throw Error('empty_translation');directions.add(source);answer+=result.trim()+parts[i].separator}
  if(directions.size===2)setPrepared(true)
  answer=answer.trim();if(localKey)void save(uid,localKey,answer,'ML Kit');return {answer,engine:'ML Kit',cached:false}
 }
 // Exact Oxford entries are trustworthy and immediate; no provider call is needed.
 if(/^[a-z]+(?:['’-][a-z]+)*$/i.test(clean)&&source==='en'){const hit=await bounded(dictionary(),250).catch(()=>null);if(hit)return hit}
 let reason=''
 if(mode!=='offline'){
  if(!online())reason='لا يوجد اتصال بالإنترنت.'
  else try{
   // Only enable Gemini when the server-controlled flag is explicitly active. Missing flags fail closed.
   // Reader callers without a prop use the last public flag cache; server independently validates it.
   const states=geminiEnabled===undefined||myMemoryEnabled===undefined?await cachedTranslationStates():[]
   const enabled=geminiEnabled??flagState(states,'translation_gemini')??false
   // Explicit disabled state suppresses the secondary provider; if its flag is
   // missing the server remains the authority. Cache/local translation stays usable.
   const secondaryEnabled=myMemoryEnabled??flagState(states,'translation_mymemory')??true
   abortCheck(signal)
   const preferred=enabled&&geminiTextFits(clean)
   const primary=async(s?:AbortSignal):Promise<TranslationResult>=>{
     onProgress?.(1,1)
     const answer=await withinOnlineDeadline(x=>providerText(clean,source,'Gemini',x),deadline,s)
     abortCheck(s)
     return {answer,engine:'Online',provider:'Gemini',cached:false}
   }
   const secondary=async(s?:AbortSignal):Promise<TranslationResult>=>{
    const parts=splitMyMemory(clean),start=Date.now();let answer=''
    for(let i=0;i<parts.length;i++){
     abortCheck(s);onProgress?.(i+1,parts.length);const part=parts[i];let result=await bounded(findMyMemory(uid,part.text,source,target),250).catch(()=>undefined)
     abortCheck(s);if(!result){if(Date.now()-start>=30000)throw Error('استغرقت الترجمة وقتاً طويلاً.');result=await withinOnlineDeadline(x=>providerText(part.text,source,'MyMemory',x),deadline,s);abortCheck(s);if(parts.length>1)void saveMyMemory(uid,part.text,result,source,target)}
     answer+=result+part.separator
    }
    abortCheck(s);if(!validMemoryAnswer(answer))throw Error(remoteMessages.TRANSLATION_PROVIDER_UNAVAILABLE)
    return {answer:answer.trim(),engine:'Online',provider:'MyMemory',cached:false}
   }
   // For single short segments, hedge only when Gemini is slow. Long requests
   // use a sequential fallback to avoid sending duplicate large texts.
   if(!preferred&&!secondaryEnabled)throw Error(remoteMessages.TRANSLATION_DISABLED)
   const result=!secondaryEnabled?await primary(signal):splitMyMemory(clean).length===1
     ?await fastFreeProvider(preferred,primary,secondary,signal)
     :await chooseFreeProvider(preferred,()=>primary(signal),()=>secondary(signal),signal)
   abortCheck(signal);void saveMyMemory(uid,clean,result.answer,source,target)
   return result
  }catch(e){abortCheck(signal);reason=(e as Error).message||remoteMessages.TRANSLATION_PROVIDER_UNAVAILABLE}
  onFallback?.(reason)
 }
 const fallback=mode!=='offline',finish=(r:TranslationResult)=>({...r,fallback,fallbackReason:reason||undefined})
 const exact=await bounded(dictionary(),900).catch(()=>null);abortCheck(signal);if(exact)return finish(exact)
 if(isNative&&online()&&!prepared)void prepareOfflineModels(allowMobile)
 if(isNative&&(prepared||directions.has(source)||previouslyPrepared()||!preparing))try{return finish(await local())}catch{abortCheck(signal)}
 throw Error(preparing?'جاري تجهيز الترجمة دون إنترنت. حاول بعد قليل.':'لم تتوفر ترجمة لهذا النص الآن. حاول مرة أخرى.')
}
export async function contextCard(word:string,rows:Word[],online:boolean){const local=dictionaryWord(word,rows);const fallback=local?[local.meaning_ar,local.part_of_speech,local.level].filter(Boolean).join(' · '):'لا توجد بطاقة لهذه الكلمة في القاموس المحلي.';if(!online||!navigator.onLine||!/^[a-z'-]{2,40}$/i.test(word))return {text:fallback,online:false};try{return {text:await withinOnlineDeadline(signal=>onlineText("Give a compact English-learning context card for the English word '"+word+"': Arabic meaning, two synonyms, one American example and one British example, each with Arabic translation. Short lines only.",'ask',signal)),online:true}}catch{return {text:fallback,online:false}}}

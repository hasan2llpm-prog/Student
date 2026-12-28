// Local vocabulary listening practice. No server score, XP, wallet, or activity event.
import type {Word} from './vocabularyCache'
import {levelDistance,type Level} from './placementQuestions.ts'
import {compareHistory,spacedGameHistory,type GameHistory} from './gameHistory.ts'
import type {SpeechAccent} from './studentSpeech'
export type ListenGuessQuestion={word:string;meaning:string;options:string[];correct:number}
type Entry={word:string;meaning:string;key:string;parts:Set<string>;level:string}
const normalizeArabic=(s:string)=>s.normalize('NFKC').replace(/[\u0640\u064b-\u065f\u0670]/g,'').replace(/[أإآ]/g,'ا').replace(/[.,،؛:؛\/|()\-]/g,' ').replace(/\s+/g,' ').trim()
const meaningParts=(s:string)=>new Set(s.split(/[؛،;\/|]/).map(normalizeArabic).filter(Boolean))
function shuffle<T>(items:T[],random:()=>number){const a=[...items];for(let i=a.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a}
export function createListenGuessDeck(words:Word[],level:Level,random=Math.random,history?:GameHistory){
 const map=new Map<string,Entry>()
 for(const row of words){const word=row.word?.trim(),meaning=row.meaning_ar?.trim(),key=normalizeArabic(meaning||'');if(!word||!meaning||!key||!/^[A-Za-z]+(?:[-'][A-Za-z]+)*$/.test(word)||!/[\u0600-\u06ff]/.test(meaning)||map.has(word.toLowerCase()))continue;map.set(word.toLowerCase(),{word,meaning,key,parts:meaningParts(meaning),level:row.level})}
 const all=[...map.values()]
 if(new Set(all.map(w=>w.key)).size<3)throw Error('insufficient_vocabulary')
 const distance=Math.min(...all.map(w=>levelDistance(w.level,level))),nearby=all.filter(w=>levelDistance(w.level,level)===distance)
 const pool=nearby.length>=3&&new Set(nearby.map(w=>w.key)).size>=3?nearby:all
 const spaced=history!==undefined,seen={...(history??{})};let count=0
 function ordered(){const rank=spacedGameHistory(seen);return shuffle(pool,random).sort((a,b)=>compareHistory(rank,a.word,b.word))}
 let order=ordered(),index=0,last=''
 function next(){
  // A complete cycle visits each distinct English word once. If a new cycle
  // starts, avoid putting the preceding word first.
  if(index>=order.length||(spaced&&count>0&&count%10===0)){order=spaced?ordered():shuffle(pool,random);index=0;if(order[0].word===last&&order.length>1)[order[0],order[1]]=[order[1],order[0]]}
  const chosen=order[index++];last=chosen.word;count++;if(spaced)seen[chosen.word.toLowerCase()]=Math.max(Date.now(),...Object.values(seen),0)+1
  const distractors:Entry[]=[],compatible=(e:Entry)=>e.word!==chosen.word&&e.key!==chosen.key&&![...e.parts].some(p=>chosen.parts.has(p))&&distractors.every(d=>d.key!==e.key&&![...e.parts].some(p=>d.parts.has(p)))
  for(const candidates of [pool,all]){const offset=Math.floor(random()*candidates.length);for(let i=0;i<candidates.length&&distractors.length<2;i++){const item=candidates[(i+offset)%candidates.length];if(compatible(item))distractors.push(item)}if(distractors.length===2)break}
  // Small or unusual user-provided overrides may have overlapping glosses.
  // Still never render duplicate choices; skip unusable words if necessary.
  if(distractors.length<2){for(const item of all){if(item.word!==chosen.word&&item.key!==chosen.key&&distractors.every(d=>d.key!==item.key))distractors.push(item);if(distractors.length===2)break}}
  if(distractors.length!==2)throw Error('insufficient_options')
  const options=shuffle([chosen.meaning,...distractors.map(d=>d.meaning)],random)
  return {word:chosen.word,meaning:chosen.meaning,options,correct:options.indexOf(chosen.meaning)} as ListenGuessQuestion
 }
 return {next,size:pool.length}
}
export type Speak=(text:string,accent:SpeechAccent,rate:number,onEnd:()=>void,onError:(s:string)=>void)=>void
const abortError=()=>new DOMException('cancelled','AbortError')
function delay(ms:number,signal:AbortSignal){return new Promise<void>((resolve,reject)=>{if(signal.aborted){reject(abortError());return}let timer:ReturnType<typeof setTimeout>;const finish=()=>{clearTimeout(timer);signal.removeEventListener('abort',cancel);resolve()};const cancel=()=>{clearTimeout(timer);signal.removeEventListener('abort',cancel);reject(abortError())};timer=setTimeout(finish,ms);signal.addEventListener('abort',cancel,{once:true})})}
/** Engine calls are sequential and count ONLY successful completion callbacks.
 * Existing TTS may emit onEnd after onError/cancellation; settlement is guarded.
 * No continuation can initiate after AbortSignal has been cancelled. */
export async function playFivePronunciations(word:string,accent:SpeechAccent,signal:AbortSignal,speak:Speak,stop:()=>void,progress:(count:number)=>void,gap=400,watchdog=15000){
 for(let i=1;i<=5;i++){
  if(signal.aborted)throw abortError()
  await new Promise<void>((resolve,reject)=>{let settled=false;let timer:ReturnType<typeof setTimeout>;const finish=(error?:Error)=>{if(settled)return;settled=true;clearTimeout(timer);signal.removeEventListener('abort',cancel);if(error){try{stop()}catch{}reject(error)}else resolve()};const cancel=()=>finish(abortError());timer=setTimeout(()=>finish(new Error('speech_timeout')),watchdog);signal.addEventListener('abort',cancel,{once:true});if(signal.aborted){cancel();return}try{speak(word,accent,1,()=>finish(),()=>finish(new Error('speech_failed')))}catch{finish(new Error('speech_failed'))}})
  if(signal.aborted)throw abortError()
  progress(i)
  if(i<5)await delay(gap,signal)
 }
}

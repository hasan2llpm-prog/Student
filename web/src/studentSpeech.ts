// Original native Android engine when installed; browser/offline fallback for the old Preview and website.
// The worker is local to the signed OTA bundle. No text leaves the device.
import {pronunciationVoice} from './originalTranslation'
import {Capacitor,registerPlugin} from '@capacitor/core'
const androidSpeech=registerPlugin<{speak(args:{text:string;accent:'american'|'british';rate:number}):Promise<{completed:boolean}>;stop():Promise<void>;dispose():Promise<void>}>('StudentSpeech')
const nativeSpeechAvailable=()=>Capacitor.isNativePlatform()&&Capacitor.isPluginAvailable('StudentSpeech')
export type SpeechAccent='american'|'british'
let worker:Worker|null=null,ready:Promise<void>|null=null,voiceLoads=new Map<string,Promise<void>>(),jobs=new Map<number,{resolve:(v:any)=>void;reject:(e:Error)=>void;timer:number}>(),jobId=0
let audio:AudioContext|null=null,source:AudioBufferSourceNode|null=null,utterance:SpeechSynthesisUtterance|null=null,playId=0
let nativeWatch:number|undefined,endCurrent:(()=>void)|null=null
function disposeWorker(){const error=Error('speech_worker_stopped');for(const x of jobs.values()){clearTimeout(x.timer);x.reject(error)}jobs.clear();worker?.terminate();worker=null;ready=null;voiceLoads.clear()}
function ensureWorker(){if(ready)return ready;ready=new Promise<void>((resolve,reject)=>{const w=new Worker('/speech/mespeak-core.js');worker=w;const timer=window.setTimeout(()=>{reject(Error('speech_engine_timeout'));disposeWorker()},12000);w.onerror=()=>{clearTimeout(timer);reject(Error('speech_engine_unavailable'));disposeWorker()};w.onmessage=e=>{const d=e.data;if(d.rsp==='ready'){clearTimeout(timer);w.postMessage({job:'useTransferables',jobId:0});resolve();return}const job=jobs.get(Number(d.jobId));if(!job)return;clearTimeout(job.timer);jobs.delete(Number(d.jobId));if(d.rsp==='voiceLoaded'&&!d.success)job.reject(Error('voice_unavailable'));else job.resolve(d)}});return ready}
async function request(job:string,args:string[]){await ensureWorker();if(!worker)throw Error('speech_worker_unavailable');return new Promise<any>((resolve,reject)=>{const id=++jobId;const timer=window.setTimeout(()=>{jobs.delete(id);reject(Error('speech_job_timeout'));disposeWorker()},15000);jobs.set(id,{resolve,reject,timer});worker!.postMessage({job,jobId:id,args})})}
async function loadVoice(accent:SpeechAccent){const voice=accent==='american'?'en/en-us':'en/en';if(!voiceLoads.has(voice)){const p=request('loadVoice',[new URL('/speech/voices/'+voice+'.json',location.origin).href]).then(r=>{if(r.message!==voice)throw Error('voice_not_matched')}).catch(e=>{voiceLoads.delete(voice);throw e});voiceLoads.set(voice,p)}await voiceLoads.get(voice);return voice}
function unlockAudio(){try{if(!audio||audio.state==='closed'){const AC=window.AudioContext||(window as any).webkitAudioContext;if(AC)audio=new AC() as AudioContext}if(audio?.state==='suspended')void audio.resume().catch(()=>{});return audio}catch{return null}}
export function prepareStudentSpeech(){unlockAudio()}
function chunks(text:string){const out:string[]=[];let rest=text.trim();while(rest.length>650){let i=rest.lastIndexOf(' ',650);if(i<50)i=650;out.push(rest.slice(0,i));rest=rest.slice(i).trim()}if(rest)out.push(rest);return out}
function stopNative(){clearTimeout(nativeWatch);nativeWatch=undefined;try{window.speechSynthesis?.cancel()}catch{}utterance=null}
export function stopStudentSpeech(){playId++;stopNative();if(nativeSpeechAvailable())void androidSpeech.stop().catch(()=>{});if(source){try{source.onended=null;source.stop();source.disconnect()}catch{}source=null}endCurrent?.();endCurrent=null}
export function disposeStudentSpeech(){stopStudentSpeech();if(nativeSpeechAvailable())void androidSpeech.dispose().catch(()=>{});disposeWorker();if(audio){void audio.close().catch(()=>{});audio=null}}
export function playStudentSpeech(text:string,accent:SpeechAccent,rate=1,onEnd:()=>void=()=>{},onError:(s:string)=>void=()=>{},onBoundary?:(offset:number)=>void){
 stopStudentSpeech();const id=playId;const clean=text.trim().replace(/^[-\s]+/,'');if(!clean){onEnd();return}
 // Unlock local audio during the tap, before crossing the asynchronous Android bridge.
 // The same signed, bundled offline voice is available if Android TTS is absent or fails.
 const ctx=unlockAudio(),speed=Math.max(90,Math.min(260,Math.round(175*rate)));let browserActive=false,completed=false,browserOffset=0
 const end=(error?:string)=>{if(id!==playId||completed)return;completed=true;if(error)onError(error);onEnd()}
 async function offline(remaining=clean){
  browserActive=false;stopNative()
  try{
   if(id!==playId)return
   if(!ctx||ctx.state==='closed')throw Error('audio_unavailable')
   if(ctx.state==='suspended'){let timer:number|undefined;try{await Promise.race([ctx.resume(),new Promise<never>((_,reject)=>{timer=window.setTimeout(()=>reject(Error('audio_unlock_timeout')),3000)})])}finally{clearTimeout(timer)}}
   if(ctx.state!=='running')throw Error('audio_not_running')
   const voice=await loadVoice(accent)
   for(const part of chunks(remaining)){
    if(id!==playId)return
    const r=await request('speak',['-w','wav.wav','-a','100','-s',String(speed),'-b','1','-v',voice,'--path=/espeak',part])
    if(id!==playId)return
    const wav=r.audiodata as ArrayBuffer
    if(!(wav instanceof ArrayBuffer)||wav.byteLength<44)throw Error('invalid_wav')
    const decoded=await ctx.decodeAudioData(wav)
    if(id!==playId)return
    await new Promise<void>(resolve=>{const node=ctx.createBufferSource();source=node;endCurrent=resolve;node.buffer=decoded;node.connect(ctx.destination);node.onended=()=>{node.disconnect();if(source===node){source=null;endCurrent=null}resolve()};node.start()})
   }
   end()
  }catch{end('تعذر تشغيل الصوت. تأكد من مستوى صوت الوسائط وأعد المحاولة.')}
 }
 if(nativeSpeechAvailable()){
  void (async()=>{
   const parts=chunks(clean);let i=0
   try{
    for(;i<parts.length;i++){
     if(id!==playId)return
     let timer:number|undefined
     try{
      const result=await Promise.race([androidSpeech.speak({text:parts[i],accent,rate}),new Promise<never>((_,reject)=>{timer=window.setTimeout(()=>reject(Error('speech_bridge_timeout')),Math.min(120000,18000+parts[i].length*250))})])
      if(!result.completed)throw Error('speech_incomplete')
     }finally{clearTimeout(timer)}
    }
    end()
   }catch(e){
    if(id!==playId)return
    if(String((e as Error)?.message??e).includes('SPEECH_STOPPED')){end('تم إيقاف النطق. أعد المحاولة.');return}
    // Stop a timed-out engine before the local fallback starts; do not replay completed chunks.
    let timer:number|undefined;try{await Promise.race([androidSpeech.stop().catch(()=>{}),new Promise<void>(resolve=>{timer=window.setTimeout(resolve,1000)})])}finally{clearTimeout(timer)}
    if(id!==playId)return
    await offline(parts.slice(i).join(' '))
   }
  })()
  return
 }
 const synth=window.speechSynthesis;const voice=synth&&typeof SpeechSynthesisUtterance!=='undefined'?pronunciationVoice(synth.getVoices(),accent):null
 if(!voice){void offline();return}
 try{
  const u=new SpeechSynthesisUtterance(clean);u.voice=voice;u.lang=accent==='american'?'en-US':'en-GB';u.rate=rate;utterance=u;browserActive=true
  u.onstart=()=>{clearTimeout(nativeWatch);nativeWatch=window.setTimeout(()=>{if(id===playId&&browserActive)void offline(clean.slice(browserOffset))},Math.min(120000,12000+clean.length*250))}
  u.onboundary=e=>{if(id===playId&&browserActive&&onBoundary&&Number.isInteger(e.charIndex)&&e.charIndex>=0&&e.charIndex<clean.length){browserOffset=Math.max(browserOffset,e.charIndex);onBoundary(Math.max(0,text.indexOf(clean))+browserOffset)}}
  u.onend=()=>{if(id===playId&&browserActive){browserActive=false;clearTimeout(nativeWatch);utterance=null;end()}}
  u.onerror=()=>{if(id===playId&&browserActive)void offline(clean.slice(browserOffset))}
  nativeWatch=window.setTimeout(()=>{if(id===playId&&browserActive&&!synth!.speaking)void offline()},1800)
  synth!.speak(u)
 }catch{void offline()}
}

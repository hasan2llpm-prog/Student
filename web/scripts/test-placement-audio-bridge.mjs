// Exercise the actual recognizer and speech controller against Android bridge and
// browser/WebAudio events. No microphone recordings, network or third-party data.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import ts from 'typescript'
const files=[]
const name=x=>'.placement-audio-test-'+process.pid+'-'+x+'.mjs'
function save(n,data){const u=new URL(n,import.meta.url);files.push(u);writeFileSync(u,data);return u}
function compile(f){return ts.transpileModule(readFileSync(new URL('../src/'+f,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText}
const callbacks=globalThis.callbacks={isNative:true,recognitionAvailable:true,finishCalls:0,cancelCalls:0,listenMode:'ok',speechMode:'ok',spoken:[],workerJobs:[],offlineStarts:0}
save(name('bridge'),`
export const Capacitor={isNativePlatform:()=>callbacks.isNative,isPluginAvailable:()=>callbacks.recognitionAvailable};
export function registerPlugin(name){
 if(name==='StudentRecognition')return {
  available:async()=>({available:callbacks.recognitionAvailable,canFinish:true}),
  listen:()=>callbacks.listenMode==='denied'?Promise.reject(Error('permission_denied')):new Promise((resolve,reject)=>{callbacks.listenResolve=resolve;callbacks.listenReject=reject}),
  finish:async()=>{callbacks.finishCalls++;callbacks.listenResolve({transcript:'  Hello world!  '})},
  cancel:async()=>{callbacks.cancelCalls++;callbacks.listenReject?.(Error('cancelled'))}}
 return {speak:async o=>{callbacks.spoken.push(o);if(callbacks.speechMode==='error')throw Error('SPEECH_LANGUAGE_UNAVAILABLE');if(callbacks.speechMode==='hold')return new Promise((resolve,reject)=>{callbacks.speechResolve=resolve;callbacks.speechReject=reject});return {completed:true}},stop:async()=>{callbacks.speechReject?.(Error('SPEECH_STOPPED'));callbacks.speechReject=undefined},dispose:async()=>{}}
}
export const pronunciationVoice=()=>null;
`)
const replace=text=>text.replace(/from ['"](?:@capacitor\/core|\.\/originalTranslation)['"]/g,"from './"+name('bridge')+"'")
const speechPath=save(name('speech'),replace(compile('placementSpeech.ts')))
const ttsPath=save(name('tts'),replace(compile('studentSpeech.ts')))
globalThis.window={setTimeout,clearTimeout,SpeechRecognition:undefined}
globalThis.location={origin:'https://localhost'}
class FakeWorker{
 constructor(){queueMicrotask(()=>this.onmessage?.({data:{rsp:'ready'}}))}
 postMessage(data){callbacks.workerJobs.push(data);if(data.job==='loadVoice')queueMicrotask(()=>this.onmessage({data:{jobId:data.jobId,rsp:'voiceLoaded',success:true,message:data.args[0].endsWith('en-us.json')?'en/en-us':'en/en'}}))
 if(data.job==='speak')queueMicrotask(()=>this.onmessage({data:{jobId:data.jobId,rsp:'spoken',audiodata:new ArrayBuffer(64)}}))}
 terminate(){}
}
class AudioCtx{
 state='suspended';destination={}
 async resume(){this.state='running'}
 async decodeAudioData(){return {}}
 createBufferSource(){return {connect(){},disconnect(){},stop(){},start(){callbacks.offlineStarts++;queueMicrotask(()=>this.onended?.())}}}
 close(){this.state='closed';return Promise.resolve()}
}
window.AudioContext=AudioCtx;globalThis.Worker=FakeWorker
const tick=()=>new Promise(resolve=>setTimeout(resolve,0))
try{
 const s=await import(speechPath.href),tts=await import(ttsPath.href)
 assert.equal(await s.canRecognize(),true)
 let run=s.recognizeSpokenEnglish();await tick();await run.finish();assert.equal(await run.result,'Hello world!');assert.equal(callbacks.finishCalls,1)
 run=s.recognizeSpokenEnglish();const rejected=assert.rejects(run.result,/cancelled/);await tick();run.cancel();await rejected;assert.equal(callbacks.cancelCalls,1)
 callbacks.listenMode='denied';run=s.recognizeSpokenEnglish();await assert.rejects(run.result,/permission_denied/);assert.match(s.placementSpeechError(Error('permission_denied')),/الميكروفون/);assert.match(s.placementSpeechError(Error('recognition_13')),/غير جاهزة/)
 callbacks.isNative=false;assert.equal(await s.canRecognize(),false);await assert.rejects(s.recognizeSpokenEnglish().result,/unavailable/)
 class FakeBrowserRecognition{start(){callbacks.browser=this}stop(){this.onresult({results:[[{transcript:'This is real text'}]]})}abort(){this.onend?.()}}
 window.SpeechRecognition=FakeBrowserRecognition;assert.equal(await s.canRecognize(),true)
 run=s.recognizeSpokenEnglish();assert.equal(callbacks.browser.lang,'en-US');await run.finish();assert.equal(await run.result,'This is real text')
 callbacks.isNative=true;let errors=[]
 await new Promise(resolve=>tts.playStudentSpeech('Hello world!','british',.95,resolve,e=>errors.push(e)))
 assert.equal(callbacks.spoken.at(-1).accent,'british');assert.equal(callbacks.offlineStarts,0);assert.deepEqual(errors,[])
 callbacks.speechMode='error';await new Promise(resolve=>tts.playStudentSpeech('Offline fallback text','american',.95,resolve,e=>errors.push(e)))
 assert.equal(callbacks.offlineStarts,1);assert.equal(callbacks.workerJobs.findLast(x=>x.job==='speak').args.at(-1),'Offline fallback text');assert.deepEqual(errors,[])
 callbacks.speechMode='hold';let ended=false;tts.playStudentSpeech('Cancelled','american',1,()=>ended=true,e=>errors.push(e));await tick();tts.stopStudentSpeech();await tick();assert.equal(ended,false);assert.equal(callbacks.offlineStarts,1)
 tts.disposeStudentSpeech()
 console.log('PASS: real bridge controllers: Android recognition results, finish and cancellation, permission denial, missing service, browser recognition, native accent playback, bundled offline speech fallback, cancellation without stale callbacks.')
}finally{for(const f of files)unlinkSync(f)}

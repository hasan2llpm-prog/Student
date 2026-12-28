import {Capacitor,registerPlugin} from '@capacitor/core'
const native=registerPlugin<{available():Promise<{available:boolean;canFinish?:boolean}>;listen():Promise<{transcript:string}>;finish():Promise<void>;cancel():Promise<void>}>('StudentRecognition')
type BrowserRecognizer={lang:string;continuous:boolean;interimResults:boolean;maxAlternatives:number;onresult:((event:{results:ArrayLike<ArrayLike<{transcript:string}>>})=>void)|null;onerror:((event:{error:string})=>void)|null;onend:(()=>void)|null;start:()=>void;stop?:()=>void;abort:()=>void}
type RecognitionSession={result:Promise<string>;finish?:()=>Promise<void>;cancel:()=>void}
let nativeCanFinish=false
const useNative=()=>Capacitor.isNativePlatform()&&Capacitor.isPluginAvailable('StudentRecognition')
const browserCtor=()=>{const w=window as Window&{SpeechRecognition?:new()=>BrowserRecognizer;webkitSpeechRecognition?:new()=>BrowserRecognizer};return w.SpeechRecognition??w.webkitSpeechRecognition}
export async function canRecognize(){
 if(useNative()){const capability=await native.available().catch(()=>({available:false,canFinish:false}));nativeCanFinish=capability.canFinish===true;return capability.available}
 return !!browserCtor()
}
/** Clear, honest device guidance. Never turn a service/permission failure into a speaking score. */
export function placementSpeechError(error:unknown){
 const code=String((error as {message?:string})?.message??error??'').toLowerCase()
 if(code==='cancelled')return ''
 if(/permission_denied|not-allowed|recognition_9|permission_unavailable/.test(code))return 'اسمح لـ Student باستخدام الميكروفون من إعدادات التطبيقات في الهاتف ثم جرّب مرة أخرى.'
 if(/recognition_1$|recognition_2$|network|service-not-allowed|recognition_4$|recognition_11$/.test(code))return 'خدمة التعرّف على الكلام تحتاج اتصالاً بالإنترنت أو نموذج الإنجليزية على هاتفك. اتصل بالإنترنت أو نزّل النموذج ثم أعد المحاولة.'
 if(/recognition_12$|recognition_13$|unavailable|language-not-supported/.test(code))return 'خدمة التعرّف على الكلام بالإنجليزية غير جاهزة. فعّل خدمة التعرّف على الكلام في إعدادات الهاتف ثم أعد الفحص.'
 if(/recognition_3$|audio-capture|recognition_8$/.test(code))return 'الميكروفون مشغول أو غير متاح. أغلق التسجيلات أو المكالمات الأخرى ثم أعد المحاولة.'
 if(/recognition_preparing|recognition_not_started|permission_pending/.test(code))return 'انتظر تهيئة الميكروفون وامنح الإذن أولاً.'
 return 'لم نتعرف على كلام واضح. اقرأ الجملة كاملة بصوت مسموع قرب الميكروفون ثم أعد المحاولة.'
}
export function recognizeSpokenEnglish():RecognitionSession{
 if(useNative()){
  let rejectCancel:(e:Error)=>void=()=>{};let closed=false,cancelledFlag=false,timer:number|undefined
  const cancelled=new Promise<never>((_,reject)=>{rejectCancel=reject;timer=window.setTimeout(()=>{cancelledFlag=true;reject(Error('timeout'));void native.cancel().catch(()=>{})},65000)})
  // Android grants permission explicitly and can make one offline-to-system retry.
  const request=Promise.resolve().then(()=>{if(cancelledFlag)throw Error('cancelled');return native.listen()}).then(v=>{if(!v.transcript?.trim())throw Error('no-speech');return v.transcript.trim()})
  const result=Promise.race([request,cancelled]).finally(()=>{closed=true;clearTimeout(timer)})
  return {result,finish:nativeCanFinish?async()=>{if(!closed)await native.finish()}:undefined,cancel:()=>{if(closed)return;cancelledFlag=true;rejectCancel(Error('cancelled'));void native.cancel().catch(()=>{})}}
 }
 const Ctor=browserCtor();if(!Ctor)return {result:Promise.reject(Error('unavailable')),cancel:()=>{}}
 let engine:BrowserRecognizer
 try{engine=new Ctor()}catch{return {result:Promise.reject(Error('unavailable')),cancel:()=>{}}}
 let settled=false;let rejecter:(e:Error)=>void=()=>{};let timer:number|undefined
 const result=new Promise<string>((resolve,reject)=>{rejecter=reject;const end=(e?:Error,value?:string)=>{if(settled)return;settled=true;clearTimeout(timer);if(e)reject(e);else resolve(value||'')}
 engine.lang='en-US';engine.continuous=false;engine.interimResults=false;engine.maxAlternatives=1
 engine.onresult=e=>{const transcript=e.results[0]?.[0]?.transcript||'';if(transcript.trim())end(undefined,transcript.trim());else end(Error('no-speech'))}
 engine.onerror=e=>end(Error(e.error));engine.onend=()=>end(Error('no-speech'))
 timer=window.setTimeout(()=>{end(Error('timeout'));try{engine.abort()}catch{}},22000)
 try{engine.start()}catch{end(Error('unavailable'))}})
 return {result,finish:typeof engine.stop==='function'?async()=>{if(!settled)engine.stop!()}:undefined,cancel:()=>{if(!settled){settled=true;clearTimeout(timer);rejecter(Error('cancelled'))}try{engine.abort()}catch{}}}
}

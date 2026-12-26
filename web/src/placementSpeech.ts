import {Capacitor,registerPlugin} from '@capacitor/core'
const native=registerPlugin<{available():Promise<{available:boolean}>;listen():Promise<{transcript:string}>;cancel():Promise<void>}>('StudentRecognition')
type BrowserRecognizer={lang:string;continuous:boolean;interimResults:boolean;maxAlternatives:number;onresult:((event:{results:ArrayLike<ArrayLike<{transcript:string}>>})=>void)|null;onerror:((event:{error:string})=>void)|null;onend:(()=>void)|null;start:()=>void;abort:()=>void}
const browserCtor=()=>{const w=window as Window&{SpeechRecognition?:new()=>BrowserRecognizer;webkitSpeechRecognition?:new()=>BrowserRecognizer};return w.SpeechRecognition??w.webkitSpeechRecognition}
export async function canRecognize(){if(Capacitor.isNativePlatform()&&Capacitor.isPluginAvailable('StudentRecognition'))return (await native.available().catch(()=>({available:false}))).available;return !!browserCtor()}
export function recognizeSpokenEnglish():{result:Promise<string>;cancel:()=>void}{
 if(Capacitor.isNativePlatform()&&Capacitor.isPluginAvailable('StudentRecognition')){let rejectCancel:(e:Error)=>void=()=>{};let closed=false;const cancelled=new Promise<never>((_,reject)=>{rejectCancel=reject});const request=native.listen().then(v=>{if(!v.transcript.trim())throw Error('no-speech');return v.transcript});const result=Promise.race([request,cancelled]).finally(()=>{closed=true});return {result,cancel:()=>{if(closed)return;rejectCancel(Error('cancelled'));void native.cancel().catch(()=>{})}}}
 const Ctor=browserCtor();if(!Ctor)return {result:Promise.reject(Error('unavailable')),cancel:()=>{}}
 const engine=new Ctor();let settled=false;let rejecter:(e:Error)=>void=()=>{};let timer:number|undefined
 const result=new Promise<string>((resolve,reject)=>{rejecter=reject;const end=(e?:Error,value?:string)=>{if(settled)return;settled=true;clearTimeout(timer);if(e)reject(e);else resolve(value||'')}
 engine.lang='en-US';engine.continuous=false;engine.interimResults=false;engine.maxAlternatives=1
 engine.onresult=e=>{const transcript=e.results[0]?.[0]?.transcript||'';if(transcript.trim())end(undefined,transcript);else end(Error('no-speech'))}
 engine.onerror=e=>end(Error(e.error));engine.onend=()=>end(Error('no-speech'))
 timer=window.setTimeout(()=>{end(Error('timeout'));try{engine.abort()}catch{}},22000)
 try{engine.start()}catch{end(Error('unavailable'))}})
 return {result,cancel:()=>{if(!settled){settled=true;clearTimeout(timer);rejecter(Error('cancelled'))}try{engine.abort()}catch{}}}
}

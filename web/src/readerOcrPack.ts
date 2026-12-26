// These three assets were previously published in signed Student OTA 48.
// Verify the exact byte length and SHA-256 before parsing or executing them.
// The current OTA only contains the worker and this pinned manifest; models
// download individually on explicit OCR use and are cached without user data.
import {getStored,putStored} from './vocabularyCache'
const HOST='https://raw.githubusercontent.com/hasan2llpm-prog/Student/3de7486b303b8936010d0c8829845c77fb31cf40/objects/'
export const OCR_PACK={
 core:{bytes:3954181,sha:'775a35df6f2ae100e02609443e6bd5cafcd07983dd6175454ca4a432a7730687'},
 eng:{bytes:2952873,sha:'45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91'},
 ara:{bytes:1661906,sha:'f4746c44b02342dd5b3d4f0198000f47d7c49f1a229e63e0f436c0592dcd9639'}
} as const
export type OcrPackPart=keyof typeof OCR_PACK
const abortError=()=>new DOMException('Aborted','AbortError')
function check(signal:AbortSignal){if(signal.aborted)throw abortError()}
export async function verifyOcrPack(part:OcrPackPart,bytes:ArrayBuffer){const spec=OCR_PACK[part];if(bytes.byteLength!==spec.bytes)return false;const digest=await crypto.subtle.digest('SHA-256',bytes);return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')===spec.sha}
export async function readOcrPack(part:OcrPackPart,signal:AbortSignal,onProgress?:(bytes:number,total:number)=>void):Promise<ArrayBuffer>{
 const spec=OCR_PACK[part],key='student-ocr-pack-v1:'+spec.sha
 check(signal)
 const cached=await getStored(key).catch(()=>null)
 check(signal)
 if(cached instanceof ArrayBuffer&&await verifyOcrPack(part,cached)){check(signal);onProgress?.(spec.bytes,spec.bytes);return cached}
 check(signal)
 if(!navigator.onLine)throw Error('نزّل ملفات قراءة الصور مرة واحدة عند الاتصال بالإنترنت.')
 // A low-speed mobile connection may take several minutes. Stop immediately
 // when the reader closes; limit every response to the signed file size.
 const ctl=new AbortController(),stop=()=>ctl.abort(),timer=setTimeout(()=>ctl.abort(),180000)
 signal.addEventListener('abort',stop,{once:true});if(signal.aborted)stop()
 try{
  const res=await fetch(HOST+spec.sha,{signal:ctl.signal,credentials:'omit',redirect:'error',cache:'no-store',mode:'cors'})
  if(!res.ok)throw Error('تعذر تنزيل ملفات قارئ الصور. حاول مجدداً.')
  const result=new Uint8Array(spec.bytes)
  if(!res.body)throw Error('تعذر تنزيل ملفات قارئ الصور.')
  const reader=res.body.getReader();let n=0
  try{while(true){check(signal);const {done,value}=await reader.read();if(done)break;if(n+value.byteLength>spec.bytes)throw Error('ملف القراءة غير صالح.');result.set(value,n);n+=value.byteLength;onProgress?.(n,spec.bytes)}}
  finally{void reader.cancel().catch(()=>{});reader.releaseLock()}
  if(n!==spec.bytes||!await verifyOcrPack(part,result.buffer))throw Error('تعذر التحقق من ملفات قارئ الصور. أعد المحاولة.')
  check(signal);await putStored(key,result.buffer).catch(()=>{});check(signal);return result.buffer
 }catch(e){if(signal.aborted)throw abortError();throw Error('تعذّر تنزيل ملفات قراءة الصور. تحقق من الإنترنت وحاول مرة أخرى.')}
 finally{signal.removeEventListener('abort',stop);clearTimeout(timer)}
}

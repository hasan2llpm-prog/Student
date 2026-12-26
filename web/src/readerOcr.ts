// On-device OCR for image files and scanned PDF pages. The pinned local Tesseract worker,
// LSTM core and models are downloaded on demand and SHA-256 verified; no image leaves this device.
import {OCR_PACK,readOcrPack,type OcrPackPart} from './readerOcrPack'
import type {ReaderTextSection} from './readerDocumentWorker'
export type OcrLanguage='eng'|'ara'|'eng+ara'
type Options={language?:OcrLanguage;signal?:AbortSignal;onProgress?:(p:number)=>void}
type Reply={jobId?:string;action?:string;status?:string;data?:unknown}
const BASE='/ocr-assets/v6/'
const MAX_IMAGE_BYTES=20*1024*1024,MAX_PIXELS=28_000_000,MAX_DIMENSION=2400
const MAX_TEXT=48_000,MAX_LINES=1200
const aborted=()=>new DOMException('Aborted','AbortError')
const check=(signal:AbortSignal)=>{if(signal.aborted)throw aborted()}
function asset(file:string){return new URL(BASE+file,location.origin).href}
function watchAbort<T>(promise:Promise<T>,signal:AbortSignal):Promise<T>{
 return new Promise<T>((resolve,reject)=>{const stop=()=>{signal.removeEventListener('abort',stop);reject(aborted())};if(signal.aborted){promise.catch(()=>{});stop();return}signal.addEventListener('abort',stop,{once:true});promise.then(value=>{signal.removeEventListener('abort',stop);resolve(value)},e=>{signal.removeEventListener('abort',stop);reject(e)})})
}
// Inspect dimensions before decoding compressed user images. No SVG, GIF, remote URL or huge
// pixel allocations; JPEG/PNG/WebP are enough for photographed and scanned lecture notes.
export function imageDimensions(bytes:Uint8Array):{width:number;height:number}|null{
 const d=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),n=bytes.length
 if(n>=24&&bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71&&bytes[4]===13&&bytes[5]===10&&bytes[6]===26&&bytes[7]===10&&bytes[12]===73&&bytes[13]===72&&bytes[14]===68&&bytes[15]===82)return {width:d.getUint32(16),height:d.getUint32(20)}
 if(n>=30&&String.fromCharCode(...bytes.slice(0,4))==='RIFF'&&String.fromCharCode(...bytes.slice(8,12))==='WEBP'){
  const kind=String.fromCharCode(...bytes.slice(12,16))
  if(kind==='VP8X')return {width:1+bytes[24]+(bytes[25]<<8)+(bytes[26]<<16),height:1+bytes[27]+(bytes[28]<<8)+(bytes[29]<<16)}
  if(kind==='VP8 '&&bytes[23]===157&&bytes[24]===1&&bytes[25]===42)return {width:d.getUint16(26,true)&0x3fff,height:d.getUint16(28,true)&0x3fff}
  if(kind==='VP8L'&&bytes[20]===47){const v=d.getUint32(21,true);return {width:1+(v&0x3fff),height:1+((v>>>14)&0x3fff)}}
 }
 if(n>=4&&bytes[0]===255&&bytes[1]===216){let pos=2;while(pos+1<n){if(bytes[pos++]!==255)return null;while(pos<n&&bytes[pos]===255)pos++;if(pos>=n)break;const marker=bytes[pos++];if(marker===0xda||marker===0xd9)break;if(marker===1||(marker>=0xd0&&marker<=0xd7))continue;if(pos+2>n)break;const size=d.getUint16(pos);if(size<2||pos+size>n)break;if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)&&size>=7)return {height:d.getUint16(pos+3),width:d.getUint16(pos+5)};pos+=size}}
 return null
}
function validDimensions(width:number,height:number){return Number.isFinite(width)&&Number.isFinite(height)&&width>0&&height>0&&width*height<=MAX_PIXELS&&width<=16000&&height<=16000}
async function canvasBytes(source:CanvasImageSource,width:number,height:number,signal:AbortSignal){
 check(signal);if(!validDimensions(width,height))throw Error('أبعاد الصورة كبيرة جداً. قصّها أو صغّرها أولاً.')
 const scale=Math.min(1,MAX_DIMENSION/Math.max(width,height)),canvas=document.createElement('canvas')
 canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale))
 try{const ctx=canvas.getContext('2d',{alpha:false});if(!ctx)throw Error('تعذر تجهيز الصورة.');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(source,0,0,canvas.width,canvas.height);const blob=await watchAbort(new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('تعذر تجهيز الصورة.')),'image/png')),signal);return new Uint8Array(await watchAbort(blob.arrayBuffer(),signal))}
 finally{canvas.width=canvas.height=1}
}
async function prepareImage(source:Blob|HTMLCanvasElement,signal:AbortSignal){
 if(source instanceof HTMLCanvasElement)return canvasBytes(source,source.width,source.height,signal)
 if(!source.size||source.size>MAX_IMAGE_BYTES)throw Error('الصورة يجب ألا تتجاوز 20 ميغابايت.')
 const dims=imageDimensions(new Uint8Array(await watchAbort(source.slice(0,1024*1024).arrayBuffer(),signal)))
 if(!dims)throw Error('صيغة الصورة غير مدعومة أو تالفة. اختر JPG أو PNG أو WebP.')
 if(!validDimensions(dims.width,dims.height))throw Error('أبعاد الصورة كبيرة جداً. قصّها أو صغّرها أولاً.')
 if(typeof createImageBitmap==='function'){
  let bitmap:ImageBitmap|undefined
  const decoding=createImageBitmap(source)
  // If the caller has left the reader while decoding, immediately release the late bitmap.
  decoding.then(b=>{if(signal.aborted)b.close()},()=>{})
  try{bitmap=await watchAbort(decoding,signal);return await canvasBytes(bitmap,bitmap.width,bitmap.height,signal)}
  finally{bitmap?.close()}
 }
 const url=URL.createObjectURL(source),img=new Image()
 try{
  const loaded=new Promise<void>((resolve,reject)=>{img.onload=()=>resolve();img.onerror=()=>reject(Error('تعذر فتح الصورة.'));img.src=url})
  await watchAbort(loaded,signal);return await canvasBytes(img,img.naturalWidth,img.naturalHeight,signal)
 }finally{img.onload=img.onerror=null;img.src='';URL.revokeObjectURL(url)}
}
export function ocrTextLines(text:unknown):string[]{
 if(typeof text!=='string')return []
 return text.slice(0,MAX_TEXT).replace(/\r\n?/g,'\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g,'').split('\n').flatMap(x=>x.trim().match(/.{1,4096}/gu)||[]).slice(0,MAX_LINES)
}
export function splitOcrSections(lines:string[],title='النص المستخرج',maxLines=80):ReaderTextSection[]{
 const safe=Number.isFinite(maxLines)?Math.max(20,Math.min(200,Math.floor(maxLines))):80;const sections:ReaderTextSection[]=[]
 for(let i=0;i<Math.min(lines.length,MAX_LINES);i+=safe){sections.push({title:lines.length>safe?title+' · '+(sections.length+1):title,lines:lines.slice(i,i+safe)})}
 return sections
}
/** Pinned v6 worker protocol (load/loadLanguage/initialize/recognize). We own the actual
 * Worker handle so cancel/close can stop even model initialization, unlike an unresolved
 * createWorker promise. Exactly one job runs at a time and the same model is reused. */
export class ReaderOcr{
 private worker:Worker|null=null
 private language:OcrLanguage|null=null
 private sequence=0
 private queue:Promise<unknown>=Promise.resolve()
 private lifetime=new AbortController()
 private pendingReject:((e:unknown)=>void)|null=null
 private stopWorker(reason:unknown=aborted()){
  this.worker?.terminate();this.worker=null;this.language=null;this.pendingReject?.(reason);this.pendingReject=null
 }
 async dispose(){this.lifetime.abort();this.stopWorker()}
 private job(action:string,payload:unknown,signal:AbortSignal,onProgress?:Options['onProgress'],transfer:Transferable[]=[],timeout=45000):Promise<unknown>{
  check(signal);const worker=this.worker;if(!worker)throw Error('محرك القراءة غير متاح.')
  const jobId='reader-ocr-'+(++this.sequence)
  return new Promise((resolve,reject)=>{
   let settled=false;const timer=setTimeout(()=>this.stopWorker(Error('استغرقت قراءة الصورة وقتاً طويلاً. جرّب قصّها أو تحديد جزء منها.')),timeout)
   const finish=(e:unknown,value?:unknown)=>{if(settled)return;settled=true;clearTimeout(timer);signal.removeEventListener('abort',cancel);worker.onmessage=worker.onerror=worker.onmessageerror=null;this.pendingReject=null;e?reject(e):resolve(value)}
   const cancel=()=>this.stopWorker(aborted());this.pendingReject=e=>finish(e)
   worker.onmessage=(event:MessageEvent<Reply>)=>{const m=event.data;if(m?.jobId!==jobId||m.action!==action)return;if(m.status==='progress'){const data=m.data as {status?:string;progress?:number};if(data&&typeof data.progress==='number'&&Number.isFinite(data.progress))onProgress?.(Math.min(1,Math.max(0,data.progress)));return}if(m.status==='resolve')finish(null,m.data);else if(m.status==='reject')this.stopWorker(Error('تعذرت قراءة الصورة. جرّب تحديد نص أوضح.'))}
   worker.onerror=worker.onmessageerror=()=>this.stopWorker(Error('تعذر تشغيل قارئ النصوص على هذا الجهاز.'))
   signal.addEventListener('abort',cancel,{once:true});if(signal.aborted){cancel();return}
   try{worker.postMessage({workerId:'student-reader',jobId,action,payload},transfer)}catch(e){this.stopWorker(e)}
  })
 }
 private async initialize(language:OcrLanguage,signal:AbortSignal,onProgress?:Options['onProgress']){
  if(this.worker&&this.language===language){onProgress?.(.6);return}
  this.stopWorker()
  const langs=language.split('+') as ('eng'|'ara')[]
  const needed:OcrPackPart[]=['core',...langs],total=needed.reduce((n,k)=>n+OCR_PACK[k].bytes,0)
  let loaded=0
  const loadPart=async(part:OcrPackPart)=>{const data=await readOcrPack(part,signal,(n)=>onProgress?.(.58*(loaded+n)/total));loaded+=data.byteLength;return data}
  const core=await loadPart('core');check(signal)
  // Bootstrap the same pinned OCR worker with the signed core bytes. The
  // dedicated worker creates its own Blob URL, avoiding cross-origin scripts.
  const worker=new Worker(asset('bootstrap.js'));this.worker=worker
  await new Promise<void>((resolve,reject)=>{
   let done=false;const finish=(error?:unknown)=>{if(done)return;done=true;clearTimeout(timer);signal.removeEventListener('abort',cancel);worker.onmessage=worker.onerror=worker.onmessageerror=null;this.pendingReject=null;error?reject(error):resolve()}
   const cancel=()=>this.stopWorker(aborted());this.pendingReject=finish
   const timer=setTimeout(()=>this.stopWorker(Error('تعذّر تجهيز قارئ الصور.')),45000)
   worker.onmessage=e=>{if(e.data?.type==='student-ocr-bootstrap'){if(e.data.ok)finish();else this.stopWorker(Error('تعذّر تجهيز قارئ الصور.'))}}
   worker.onerror=worker.onmessageerror=()=>this.stopWorker(Error('تعذر تشغيل قارئ النصوص على هذا الجهاز.'))
   signal.addEventListener('abort',cancel,{once:true});if(signal.aborted){cancel();return}
   try{worker.postMessage({type:'student-ocr-bootstrap',core},[core])}catch(e){this.stopWorker(e)}
  })
  await this.job('load',{options:{lstmOnly:true,corePath:asset('bootstrap.js'),logging:false}},signal,undefined,[],30000)
  const models:{code:string;data:Uint8Array<ArrayBuffer>}[]=[]
  for(const code of langs){const bytes=await loadPart(code);models.push({code,data:new Uint8Array(bytes)})}
  check(signal)
  await this.job('loadLanguage',{langs:models,options:{langPath:asset('disabled'),cacheMethod:'none',gzip:true,lstmOnly:true}},signal,undefined,models.map(l=>l.data.buffer),45000)
  await this.job('initialize',{langs:language,oem:1,config:{}},signal,undefined,[],45000)
  await this.job('setParameters',{params:{tessedit_pageseg_mode:'3',preserve_interword_spaces:'0'}},signal,undefined,[],10000)
  this.language=language;onProgress?.(.6)
 }
 recognize(source:Blob|HTMLCanvasElement,opts:Options={}):Promise<string[]>{
  if(this.lifetime.signal.aborted||opts.signal?.aborted)return Promise.reject(aborted())
  const ctl=new AbortController(),cancel=()=>ctl.abort(),lifetime=this.lifetime.signal
  lifetime.addEventListener('abort',cancel,{once:true});opts.signal?.addEventListener('abort',cancel,{once:true})
  const signal=ctl.signal,language=opts.language||'eng+ara'
  const task=this.queue.catch(()=>{}).then(async()=>{
   check(signal)
   // Terminate active OCR if this page is closed or scrolled away.
   const stop=()=>this.stopWorker(aborted());signal.addEventListener('abort',stop,{once:true})
   try{const bytes=await prepareImage(source,signal);check(signal);await this.initialize(language,signal,opts.onProgress);check(signal)
    const data=await this.job('recognize',{image:bytes,options:{},output:{text:true}},signal,n=>opts.onProgress?.(.6+.4*n),[bytes.buffer])
    check(signal);return ocrTextLines((data as {text?:unknown})?.text)
   }catch(e){this.stopWorker(e);throw e}
   finally{signal.removeEventListener('abort',stop)}
  })
  this.queue=task.catch(()=>{})
  return watchAbort(task,signal).finally(()=>{lifetime.removeEventListener('abort',cancel);opts.signal?.removeEventListener('abort',cancel)})
 }
}

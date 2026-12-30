import {useEffect,useMemo,useRef,useState,useCallback,type ReactNode} from 'react'
import {getDocument,GlobalWorkerOptions,type PDFDocumentProxy,type PDFPageProxy,type RenderTask} from 'pdfjs-dist/legacy/build/pdf.mjs'
import pdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import {Download,ArrowRight,BookOpen,Languages,FolderOpen,Bookmark,Sun,Moon,Volume2,Square,Play,X} from 'lucide-react'
import {baselineVocabulary,getStored,putStored,type Word} from './vocabularyCache'
import {previewVocabulary,usePreviewFlags,actualState} from './previewAdminApi'
import {translateOriginal,translationMobileData,detectLanguage,cachedTranslationFlag} from './originalTranslation'
import {capturePersonalWord,personalAccount} from './personalVocabulary'
import {playStudentSpeech,stopStudentSpeech,disposeStudentSpeech,prepareStudentSpeech} from './studentSpeech'
import {registerMobileBack} from './mobileBack'
import type {ReaderTextSection} from './readerDocumentWorker'
import {ReaderOcr,splitOcrSections,imageDimensions,type OcrLanguage} from './readerOcr'
import {readDocumentAloud,readerRates,assertNarrationActive,type ReaderSpeed} from './readerNarration'
import './reader.css'
GlobalWorkerOptions.workerSrc=pdfWorker
const maximumBytes=20*1024*1024
const normalize=(s:string)=>s.trim().replace(/’/g,"'").toLowerCase()
type Meaning={word:string;translation:string;pos:string;source:string;addedAt?:number}
type Picked={word:string;key:string;line:string;excerpt:boolean}
type ReaderMode='text'|'original'|'ocr'
const imageTypes:Record<string,string>={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp'}
async function readLimited(url:string,signal:AbortSignal){const res=await fetch(url,{signal});if(!res.ok)throw Error('تعذر فتح الملف');if(Number(res.headers.get('content-length')||0)>maximumBytes)throw Error('الملف أكبر من 20 ميغابايت');if(!res.body){const b=await res.arrayBuffer();if(b.byteLength>maximumBytes)throw Error('الملف أكبر من 20 ميغابايت');return b}const reader=res.body.getReader();const chunks:Uint8Array[]=[];let size=0;try{while(true){const r=await reader.read();if(r.done)break;size+=r.value.byteLength;if(size>maximumBytes){void reader.cancel();throw Error('الملف أكبر من 20 ميغابايت')}chunks.push(r.value)}}finally{reader.releaseLock()}const result=new Uint8Array(size);let pos=0;for(const c of chunks){result.set(c,pos);pos+=c.length}return result.buffer}
function useNear(measuredDefault=340){const root=useRef<HTMLElement>(null),[near,setNear]=useState(false),last=useRef(measuredDefault);useEffect(()=>{const el=root.current;if(!el)return;const io=new IntersectionObserver(r=>setNear(r[0].isIntersecting),{root:el.closest('.sr-scroll'),rootMargin:'420px 0px'});io.observe(el);return()=>io.disconnect()},[]);useEffect(()=>{if(!near||!root.current)return;const ro=new ResizeObserver(es=>{const h=es[0].contentRect.height;if(h>80)last.current=h});ro.observe(root.current);return()=>ro.disconnect()},[near]);return {root,near,last}}
function InteractiveText({lines,base,onWord,selected}:{lines:string[];base:string;onWord:(word:string,key:string,line:string,offset:number)=>void;selected:string|null}){return <div className="sr-text">{lines.map((line,i)=><p key={i} dir="auto">{line.split(/([\p{L}\p{M}]+(?:['’\-][\p{L}\p{M}]+)*)/u).map((t,k,parts)=>k%2===1?<button key={k} className={selected===`${base}:${i}:${k}`?'sr-word-selected':''} onClick={()=>onWord(t,`${base}:${i}:${k}`,line,parts.slice(0,k).join('').length)}>{t}</button>:<span key={k}>{t}</span>)}</p>)}</div>}
function PdfPage({document,pageNumber,mode,onWord,selected,recognize,onScan,language,ocrEnabled}:{document:PDFDocumentProxy;pageNumber:number;mode:ReaderMode;onWord:(s:string,key:string,line:string,offset:number)=>void;selected:string|null;recognize:(image:HTMLCanvasElement,signal:AbortSignal,progress:(n:number)=>void)=>Promise<string[]>;onScan:()=>void;language:OcrLanguage;ocrEnabled:boolean}){
 const {root,near,last}=useNear(440),canvas=useRef<HTMLCanvasElement>(null),[ratio,setRatio]=useState(1.414),[lines,setLines]=useState<string[]>([]),[error,setError]=useState(''),[ready,setReady]=useState(false),[scanned,setScanned]=useState(false),[limited,setLimited]=useState(false),[progress,setProgress]=useState(0)
 useEffect(()=>{if(!near)return;let live=true,task:RenderTask|undefined,page:PDFPageProxy|undefined
  const ctl=new AbortController();setReady(false);setError('');setScanned(false);setLimited(false);setProgress(0)
  void document.getPage(pageNumber).then(async p=>{
   page=p;if(!live){p.cleanup();return}
   const base=p.getViewport({scale:1});setRatio(base.height/base.width)
   if(mode==='text'){
    const t=await p.getTextContent();if(!live)return
    const result:string[]=[];let line='',total=0,cut=false
    for(const item of t.items){if('str'in item){total+=item.str.length;if(total>48000){cut=true;break}line+=(line?' ':'')+item.str;if(item.hasEOL){result.push(line);line=''}}}
    if(line)result.push(line);const text=result.filter(x=>x.trim())
    if(text.length){setLines(text);setLimited(cut);setReady(true);return}setScanned(true)
   }
   const node=canvas.current;if(!node)return
   const width=Math.max(120,Math.min(root.current?.clientWidth??650,850)),dpr=Math.min(window.devicePixelRatio||1,1.5)
   const scale=mode==='ocr'?Math.min(2.8,2400/Math.max(base.width,base.height)):width/base.width*dpr
   const viewport=p.getViewport({scale});node.width=Math.max(1,Math.floor(viewport.width));node.height=Math.max(1,Math.floor(viewport.height))
   task=p.render({canvas:node,viewport});await task.promise;if(!live)return
   if(mode==='ocr'){
    try{const text=await recognize(node,ctl.signal,n=>{if(live)setProgress(n)});if(!live)return
      if(text.length){setLines(text);setReady(true);return}
      setScanned(true);setError('لم يُعثر على نص واضح في الصورة.')
    }catch(e){if(!live||ctl.signal.aborted)return;setScanned(true);setError(/تنزيل ملفات|ملفات قراءة الصور|ملفات قارئ الصور/.test(String((e as Error).message))?'جهّز قراءة الصور مرة واحدة بالاتصال بالإنترنت، ثم حاول مجدداً.':'تعذر قراءة نص الصورة. جرّب اختيار اللغة أو صورة أوضح.')}
   }
   if(live)setReady(true)
  }).catch(e=>{if(live&&e?.name!=='RenderingCancelledException')setError('تعذر عرض هذه الصفحة')})
  return()=>{live=false;ctl.abort();task?.cancel();page?.cleanup();if(canvas.current){canvas.current.width=1;canvas.current.height=1}setLines([]);setReady(false)}
 },[near,mode,pageNumber,document,language,recognize])
 return <section className="sr-page" ref={root}><div className="sr-page-no">صفحة {pageNumber} / {document.numPages}</div>{!near?<div style={{minHeight:Math.max(120,last.current-26)}}/>:<>
  {mode!=='original'&&ready&&lines.length>0&&<><InteractiveText lines={lines} base={'p'+pageNumber} selected={selected} onWord={onWord}/>{limited&&<small className="sr-note">عُرض أول 48,000 حرف في هذه الصفحة.</small>}</>}
  <div className="sr-canvas-wrap" style={{display:mode==='original'||scanned?'grid':'none',aspectRatio:`1/${ratio}`}}><canvas ref={canvas} style={{visibility:ready?'visible':'hidden'}}/></div>
  {!ready&&!error&&<p className="sr-status" style={{minHeight:Math.min(last.current,450),display:'grid',placeItems:'center'}}>{mode==='ocr'?(progress>0?'جاري تجهيز وقراءة الصورة '+Math.round(progress*100)+'٪':'جاري تجهيز القراءة…'):'جاري تحميل الصفحة…'}</p>}
  {scanned&&ready&&mode==='text'&&ocrEnabled&&<button className="sr-ocr-action" onClick={onScan}>استخراج النص من الصورة</button>}
  {error&&<p role="status" className="sr-status">{error}</p>}
 </>}</section>
}
function TextPage({section,index,selected,onWord}:{section:ReaderTextSection;index:number;selected:string|null;onWord:(s:string,key:string,line:string,offset:number)=>void}){const {root,near,last}=useNear(500);return <section className="sr-page" ref={root}><div className="sr-page-no">{section.title}</div>{near?<InteractiveText lines={section.lines} base={'d'+index} selected={selected} onWord={onWord}/>:<div style={{minHeight:Math.max(100,last.current-24)}}/>}</section>}
export default function StageFileReader({url,name,onClose,onDownload,onChooseFile,uid,productionMode=false,speechEnabled=true,offlineOnly=false,initialImageOcr=false}:{offlineOnly?:boolean;initialImageOcr?:boolean;url:string;name:string;onClose:()=>void;onDownload?:()=>void;onChooseFile?:()=>void;uid?:string;productionMode?:boolean;speechEnabled?:boolean}){
 const [sectionJump,setSectionJump]=useState(1),[lineMeaning,setLineMeaning]=useState(''),[lineError,setLineError]=useState(''),[lineLoading,setLineLoading]=useState(false);const scrollRef=useRef<HTMLElement>(null);const [doc,setDoc]=useState<PDFDocumentProxy|null>(null),[sections,setSections]=useState<ReaderTextSection[]>([]),[readerMode,setReaderMode]=useState<ReaderMode>('text'),[language,setLanguage]=useState<OcrLanguage>('eng+ara'),[imageBlob,setImageBlob]=useState<Blob|null>(null),[imageLoading,setImageLoading]=useState(false),[imageError,setImageError]=useState(''),[ocrProgress,setOcrProgress]=useState(0),[loading,setLoading]=useState(true),[error,setError]=useState(''),[picked,setPicked]=useState<Picked|null>(null),[meaning,setMeaning]=useState<Meaning|null>(null),[lookupError,setLookupError]=useState(''),[looking,setLooking]=useState(false),[words,setWords]=useState<Word[]>([]),[online,setOnline]=useState(!offlineOnly),[font,setFont]=useState(19),[spacing,setSpacing]=useState(1),[night,setNight]=useState(false),[saved,setSaved]=useState<Meaning[]>([]),[reviewOpen,setReviewOpen]=useState(false),[notice,setNotice]=useState('');const ocr=useRef<ReaderOcr|null>(null),initialOcrOpened=useRef(false);const {flags,now}=usePreviewFlags(!offlineOnly&&productionMode&&uid&&personalAccount(uid)?uid:undefined);const geminiFlag=flags.find(f=>f.feature_key==='translation_gemini'),myMemoryFlag=flags.find(f=>f.feature_key==='translation_mymemory'),personalFlag=flags.find(f=>f.feature_key==='personal_translation_words'),ocrFlag=flags.find(f=>f.feature_key==='reader_ocr');const ocrEnabled=!!ocrFlag&&actualState(ocrFlag,now)==='active';const geminiEnabled=geminiFlag?actualState(geminiFlag,now)==='active':undefined,myMemoryEnabled=myMemoryFlag?actualState(myMemoryFlag,now)==='active':undefined,personalEnabled=personalFlag?actualState(personalFlag,now)==='active':undefined;const generation=useRef(0),lookupRequest=useRef<AbortController|null>(null),extension=(name.split('.').at(-1)||'').toLowerCase();const cacheKey='reader-review-v1:'+(uid||'local');const index=useMemo(()=>{const m=new Map<string,Word[]>();for(const w of words){for(const k of new Set([w.word,...w.word.split(' / ')].map(normalize))){if(k)m.set(k,[...(m.get(k)||[]),w])}}return m},[words]);
 useEffect(()=>{let live=true;void baselineVocabulary().then(w=>{if(live)setWords(w)}).catch(()=>{});if(!offlineOnly&&productionMode&&navigator.onLine)void previewVocabulary().then(w=>{if(live)setWords(w)}).catch(()=>{});void getStored(cacheKey).then(r=>{if(live&&Array.isArray(r))setSaved(r)}).catch(()=>{});return()=>{live=false;generation.current++;lookupRequest.current?.abort();disposeStudentSpeech()}},[uid,productionMode,offlineOnly]);
 useEffect(()=>{let live=true;const ctl=new AbortController();let task:ReturnType<typeof getDocument>|undefined;let worker:Worker|undefined;initialOcrOpened.current=false;setDoc(null);setSections([]);setImageBlob(null);setImageError('');setSectionJump(1);setLineMeaning('');setLineError('');setLineLoading(false);setReaderMode(imageTypes[extension]?'original':'text');setLoading(true);setError('');setPicked(null);void(async()=>{try{const bytes=await readLimited(url,ctl.signal);if(!live)return;if(extension==='pdf'){task=getDocument({data:bytes,enableXfa:false,standardFontDataUrl:'/pdf-assets/standard_fonts/',cMapUrl:'/pdf-assets/cmaps/',cMapPacked:true,wasmUrl:'/pdf-assets/wasm/'});const pdf=await task.promise;if(live)setDoc(pdf)}else if(imageTypes[extension]){const dimensions=imageDimensions(new Uint8Array(bytes,0,Math.min(bytes.byteLength,1024*1024)));if(!dimensions||!dimensions.width||!dimensions.height||dimensions.width*dimensions.height>28000000||dimensions.width>16000||dimensions.height>16000)throw Error('الصورة كبيرة جداً أو غير مدعومة. اختر صورة أصغر.');setImageBlob(new Blob([bytes],{type:imageTypes[extension]}))}else if(['docx','pptx','txt'].includes(extension)){worker=new Worker(new URL('./readerDocumentWorker.ts',import.meta.url),{type:'module'});const result=await new Promise<ReaderTextSection[]>((resolve,reject)=>{const w=worker!;w.onmessage=e=>{if(e.data.error)reject(Error(e.data.error));else resolve(e.data.sections)};w.onerror=()=>reject(Error('تعذر استخراج النص'));w.postMessage({bytes,extension},[bytes])});if(live)setSections(result);worker.terminate()}else throw Error('صيغة غير مدعومة للمعاينة. اختر مستنداً أو صورة.')}catch(e){if(live)setError((e as Error).message)}finally{worker?.terminate();if(live)setLoading(false)}})();return()=>{live=false;generation.current++;lookupRequest.current?.abort();ctl.abort();const old=ocr.current;ocr.current=null;void old?.dispose();worker?.terminate();void task?.destroy().catch(()=>{})}},[url,extension]);
 const narration=useRef<AbortController|null>(null),[reading,setReading]=useState<ReaderSpeed|null>(null),[readProgress,setReadProgress]=useState('')
 function stopReading(){const current=narration.current;if(current){narration.current=null;current.abort();stopStudentSpeech()}setReading(null);setReadProgress('')}
 useEffect(()=>()=>{const current=narration.current;narration.current=null;current?.abort();stopStudentSpeech()},[url,uid,readerMode,language,speechEnabled])
 useEffect(()=>{setReading(null);setReadProgress('')},[url,uid,readerMode,language,speechEnabled])
 function startReading(speed:ReaderSpeed){
  if(!speechEnabled||loading||error||(!doc&&!sections.length&&!imageBlob))return
  stopReading();closeWord();prepareStudentSpeech();const ctl=new AbortController();narration.current=ctl;setReading(speed);setReadProgress('جاري تجهيز القراءة…');setNotice('')
  const signal=ctl.signal,live=()=>narration.current===ctl&&!signal.aborted
  const count=doc?.numPages||(imageBlob&&!sections.length?1:sections.length)
  // Extract each PDF page even when it is outside the visible virtualized viewport.
  // The only network activity for OCR is loading the local language pack, never uploading the document.
  const load=async(i:number)=>{
   assertNarrationActive(signal)
   if(doc){const page=await doc.getPage(i+1);assertNarrationActive(signal);const content=await page.getTextContent();assertNarrationActive(signal)
    const text=content.items.flatMap(x=>'str'in x?[x.str+(x.hasEOL?'\n':' ')]:[]).join('').trim()
    if(readerMode!=='ocr'&&/\p{L}/u.test(text))return text
    if(!ocrEnabled){if(!text)throw Error('scan_needs_ocr');return text}
    const canvas=document.createElement('canvas'),base=page.getViewport({scale:1}),viewport=page.getViewport({scale:Math.min(2.8,2400/Math.max(base.width,base.height))});canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height)
    const task=page.render({canvas,viewport});const cancel=()=>task.cancel();signal.addEventListener('abort',cancel,{once:true})
    try{await task.promise;assertNarrationActive(signal);ocr.current??=new ReaderOcr();const lines=await ocr.current.recognize(canvas,{language:'eng',signal});const found=lines.join('\n')||text;if(!found.trim())throw Error('scan_no_text');return found}finally{signal.removeEventListener('abort',cancel);canvas.width=canvas.height=1}
   }
   if(imageBlob&&!sections.length){if(!ocrEnabled)throw Error('scan_needs_ocr');ocr.current??=new ReaderOcr();const found=(await ocr.current.recognize(imageBlob,{language:'eng',signal})).join('\n');if(!found.trim())throw Error('scan_no_text');return found}
   return sections[i]?.lines.join('\n')||''
  }
  const speakChunk=(chunk:string)=>new Promise<void>((resolve,reject)=>{
   let done=false;let timer:ReturnType<typeof setTimeout>|undefined;const finish=(e?:Error)=>{if(done)return;done=true;clearTimeout(timer);signal.removeEventListener('abort',cancel);e?reject(e):resolve()};const cancel=()=>finish(new DOMException('Aborted','AbortError'));signal.addEventListener('abort',cancel,{once:true});if(signal.aborted){cancel();return};timer=setTimeout(()=>{stopStudentSpeech();finish(Error('توقف الصوت. أعد تشغيل القراءة.'))},90000)
   playStudentSpeech(chunk,'british',readerRates[speed],()=>finish(),message=>finish(Error(message)))
  })
  void readDocumentAloud({count,load,speak:speakChunk,signal,onProgress:(i,n)=>{if(live())setReadProgress((doc?'صفحة ':'قسم ')+i+' / '+n)},onUnreadable:()=>{if(live())setReadProgress('توجد صفحة غير قابلة للقراءة؛ جاري المتابعة…')}}).then(r=>{if(live())setNotice(r.unreadable?`تعذرت قراءة ${r.unreadable} صفحة أو قسم. ${r.spoken?'اكتملت قراءة النص المتاح.':'جهّز قراءة الصور أو اختر ملفاً نصياً.'}`:r.spoken?'اكتملت قراءة النص الإنجليزي في الملف.':'لا يوجد نص إنجليزي قابل للقراءة.')}).catch(e=>{if(live())setNotice((e as Error).message||'تعذر تشغيل القراءة.')}).finally(()=>{if(live()){narration.current=null;setReading(null);setReadProgress('')}})
 }
 const recognize=useCallback((image:HTMLCanvasElement,signal:AbortSignal,progress:(n:number)=>void)=>{ocr.current??=new ReaderOcr();return ocr.current.recognize(image,{language,signal,onProgress:progress})},[language])
 useEffect(()=>{if(initialImageOcr&&imageBlob&&ocrEnabled&&!initialOcrOpened.current){initialOcrOpened.current=true;setReaderMode('ocr')}},[initialImageOcr,imageBlob,ocrEnabled]);
 useEffect(()=>{if(!ocrEnabled&&readerMode==='ocr')setReaderMode(imageBlob?'original':'text')},[ocrEnabled,readerMode,imageBlob]);
 useEffect(()=>{if(!ocrEnabled||!imageBlob||readerMode!=='ocr')return
  const ctl=new AbortController();setImageLoading(true);setImageError('');setOcrProgress(0);setSections([])
  ocr.current??=new ReaderOcr();void ocr.current.recognize(imageBlob,{language,signal:ctl.signal,onProgress:v=>{if(!ctl.signal.aborted)setOcrProgress(v)}}).then(lines=>{if(!ctl.signal.aborted){setSections(splitOcrSections(lines));if(!lines.length)setImageError('لم يُعثر على نص واضح في الصورة.')}}).catch(e=>{if(!ctl.signal.aborted)setImageError(/تنزيل ملفات|ملفات قراءة الصور|ملفات قارئ الصور/.test(String((e as Error).message))?'جهّز قراءة الصور مرة واحدة بالاتصال بالإنترنت، ثم حاول مجدداً.':'تعذر قراءة نص الصورة. جرّب صورة أوضح أو غيّر اللغة.')}).finally(()=>{if(!ctl.signal.aborted)setImageLoading(false)})
  return()=>ctl.abort()
 },[imageBlob,readerMode,language,ocrEnabled])
 useEffect(()=>{if(!notice)return;const t=window.setTimeout(()=>setNotice(''),3500);return()=>clearTimeout(t)},[notice]);
 function closeWord(){generation.current++;lookupRequest.current?.abort();stopStudentSpeech();setPicked(null);setMeaning(null);setLooking(false);setLookupError('');setLineMeaning('');setLineError('');setLineLoading(false)}
 useEffect(()=>registerMobileBack(()=>{if(reviewOpen){setReviewOpen(false);return true}if(picked){closeWord();return true}onClose();return true},350),[reviewOpen,picked,onClose]);
 // Context is sent only after explicit tap on “ترجمة السطر”. Limit long
 // document paragraphs to a nearby excerpt; never submit a page or file.
 function contextLine(line:string,offset:number){
  if(line.length<=500)return {line:line.trim(),excerpt:false}
  const start=Math.max(0,Math.min(offset-200,line.length-500))
  let from=start,to=Math.min(line.length,start+500)
  if(from>0){const boundary=line.indexOf(' ',from);if(boundary>=0&&boundary<offset)from=boundary+1}
  if(to<line.length){const boundary=line.lastIndexOf(' ',to);if(boundary>offset)to=boundary}
  return {line:line.slice(from,to).trim(),excerpt:true}
 }
 function lookup(word:string,key:string,line:string,offset:number,retry=false){
  if(!retry&&picked?.key===key){closeWord();return}
  const token=++generation.current;lookupRequest.current?.abort();const ctl=new AbortController();lookupRequest.current=ctl
  const valid=()=>token===generation.current&&!ctl.signal.aborted
  stopReading();stopStudentSpeech();setPicked({word,key,...contextLine(line,offset)});setLookupError('');setLineMeaning('');setLineError('');setLineLoading(false)
  const entries=index.get(normalize(word))||[],old=saved.find(w=>normalize(w.word)===normalize(word))
  const local=entries.length?{word,translation:[...new Set(entries.map(w=>w.meaning_ar).filter(Boolean))].join('؛ '),pos:[...new Set(entries.map(w=>w.part_of_speech).filter(Boolean))].join(' / '),source:'قاموس'}:old||null
  // Production always enters the same normalized cache-first translator as
  // the main Translate screen. Dictionary/review entries provide metadata
  // only, and may serve as fallback when the shared engine genuinely fails.
  setMeaning(null);setLooking(true)
  const useOnline=online&&!offlineOnly&&navigator.onLine
  void(async()=>{try{
   {
    const source=detectLanguage(word),r=await translateOriginal({uid:uid||'offline-guest',text:word,source,mode:useOnline&&productionMode&&uid&&personalAccount(uid)?'auto':'offline',allowMobile:translationMobileData(),signal:ctl.signal,geminiEnabled,myMemoryEnabled,onlineDeadlineMs:5500})
    if(!valid())return
    setMeaning({word,translation:r.answer,pos:local?.pos||'',source:'ترجمة'})
    if(source==='en'&&uid&&personalAccount(uid))void(async()=>{
      if(!(personalEnabled??await cachedTranslationFlag('personal_translation_words'))||!valid())return
      const added=await capturePersonalWord(uid,word,r.answer,ctl.signal)
      if(added&&valid())setNotice('تم حفظ الكلمة في مفرداتي')
    })().catch(()=>{})
   }
  }catch{if(valid()){if(local?.translation)setMeaning(local);else setLookupError(useOnline?'تعذرت الترجمة مؤقتاً. أعد المحاولة.':'لا توجد ترجمة محفوظة. اتصل بالإنترنت لترجمة الكلمة.')}}
  finally{if(valid())setLooking(false)}})()
 }
 function translateLine(){
  if(!picked||lineLoading||looking||!productionMode||!uid||!picked.line||picked.line===picked.word)return
  const text=picked.line.slice(0,500),token=++generation.current
  lookupRequest.current?.abort();const ctl=new AbortController();lookupRequest.current=ctl
  const valid=()=>token===generation.current&&!ctl.signal.aborted
  setLineMeaning('');setLineError('');setLineLoading(true)
  void translateOriginal({uid,text,source:detectLanguage(text),mode:online&&!offlineOnly&&navigator.onLine?'auto':'offline',allowMobile:translationMobileData(),signal:ctl.signal,geminiEnabled,myMemoryEnabled}).then(r=>{
    if(valid())setLineMeaning(r.answer)
  }).catch(()=>{if(valid())setLineError('لم تتوفر ترجمة السطر الآن. حاول مرة أخرى.')}).finally(()=>{if(valid())setLineLoading(false)})
 }
 function save(){if(!meaning?.translation)return;const existing=saved.filter(x=>normalize(x.word)!==normalize(meaning.word));if(existing.length>=500){setNotice('وصلت المحفوظات إلى 500 كلمة. احذف كلمة قديمة.');return}const next=[{...meaning,addedAt:Date.now()},...existing];void putStored(cacheKey,next).then(()=>{setSaved(next);setNotice('تم حفظ الكلمة للمراجعة')}).catch(()=>setNotice('تعذر الحفظ على الجهاز.'))}
 function remove(word:string){const next=saved.filter(x=>normalize(x.word)!==normalize(word));void putStored(cacheKey,next).then(()=>setSaved(next)).catch(()=>setNotice('تعذر حذف الكلمة'))}
 function speak(word:string,a:'american'|'british'){stopReading();playStudentSpeech(word,a,1,()=>{},setNotice)}
 const speech=(word:string):ReactNode=>speechEnabled&&/[A-Za-z]/.test(word)?<div className="sr-speech"><button onClick={()=>speak(word,'american')}><span>🇺🇸</span><Volume2 size={16}/> US</button><button onClick={()=>speak(word,'british')}><span>🇬🇧</span><Volume2 size={16}/> UK</button></div>:null
 return <div className={'sr-reader '+(night?'sr-night':'')} role="dialog" aria-modal="true" dir="rtl" style={{'--reader-font':font+'px','--reader-leading':[1.25,1.55,1.85][spacing]} as React.CSSProperties}><header><button className="sc-icon" aria-label="رجوع" onClick={onClose}><ArrowRight/></button><div><strong>{name}</strong><small>{doc?`${doc.numPages} صفحة`:extension.toUpperCase()}</small></div>{onChooseFile&&<button className="sc-icon" aria-label="فتح ملف آخر" onClick={onChooseFile}><FolderOpen/></button>}<button className="sc-icon" aria-label="الكلمات المحفوظة" onClick={()=>setReviewOpen(true)}><Bookmark/></button>{onDownload&&<button className="sc-icon sr-download" aria-label="تحميل الملف" onClick={onDownload}><Download/></button>}</header><div className="sr-controls">{(doc||imageBlob)&&<select className="sr-section-select" aria-label="طريقة القراءة" value={readerMode} onChange={e=>{closeWord();setReaderMode(e.target.value as ReaderMode)}}>{doc&&<option value="text">النص</option>}<option value="original">الأصل</option>{ocrEnabled&&<option value="ocr">نص الصورة</option>}</select>}{readerMode==='ocr'&&<select className="sr-section-select" aria-label="لغة الصورة" value={language} onChange={e=>setLanguage(e.target.value as OcrLanguage)}><option value="eng+ara">عربي + English</option><option value="eng">English</option><option value="ara">عربي</option></select>}<button onClick={()=>setFont(n=>Math.max(14,n-1))} disabled={font<=14}>A−</button><span>{font}</span><button onClick={()=>setFont(n=>Math.min(32,n+1))} disabled={font>=32}>A+</button><button onClick={()=>setSpacing(n=>(n+1)%3)}>تباعد {spacing+1}</button><button aria-label="تبديل الوضع الليلي" onClick={()=>setNight(n=>!n)}>{night?<Sun size={17}/>:<Moon size={17}/>}</button><button title="تُرسل الكلمة المحددة، أو السطر بطلبك، وليس المستند" className={online&&!offlineOnly?'active':''} disabled={offlineOnly} onClick={()=>{closeWord();setOnline(v=>!v)}}>{online&&!offlineOnly?'تلقائي':'بدون نت'}</button>{(doc?.numPages||sections.length)>1&&<select aria-label="انتقل إلى قسم" className="sr-section-select" value={sectionJump} onChange={e=>{const n=Number(e.target.value);setSectionJump(n);const target=scrollRef.current?.querySelectorAll<HTMLElement>('.sr-page')[n-1];target?.scrollIntoView({block:'start',behavior:'instant'})}}>{Array.from({length:doc?.numPages||sections.length},(_,i)=><option value={i+1} key={i+1}>{doc?'صفحة '+(i+1):sections[i]?.title||'قسم '+(i+1)}</option>)}</select>}</div>{speechEnabled&&(!loading&&!error&&(doc||sections.length>0||imageBlob))&&<div className="sr-read-aloud" aria-label="قراءة الملف بالبريطانية"><span className="sr-read-label">🇬🇧 قراءة الملف</span><button type="button" className={reading==='normal'?'active':''} aria-pressed={reading==='normal'} disabled={reading==='normal'} onClick={()=>startReading('normal')}><Play size={14}/> طبيعي</button><button type="button" className={reading==='slow'?'active':''} aria-pressed={reading==='slow'} disabled={reading==='slow'} onClick={()=>startReading('slow')}><Play size={14}/> بطيء</button>{reading&&<button type="button" className="sr-read-stop" onClick={stopReading}><Square size={13}/> إيقاف</button>}{reading&&<small role="status">{readProgress}</small>}</div>}<main className="sr-scroll" ref={scrollRef}>{loading?<p className="sr-status" role="status">جاري فتح الملف…</p>:error?<p className="sr-status" role="alert">{error}</p>:doc?Array.from({length:doc.numPages},(_,i)=><PdfPage key={i} document={doc} pageNumber={i+1} mode={readerMode} language={language} recognize={recognize} onScan={()=>setReaderMode('ocr')} ocrEnabled={ocrEnabled} onWord={lookup} selected={picked?.key||null}/>):imageBlob&&readerMode==='original'?<section className="sr-page sr-image-page"><img src={url} alt={name}/>{ocrEnabled&&<button className="sr-ocr-action" onClick={()=>setReaderMode('ocr')}>قراءة نص الصورة</button>}</section>:imageBlob&&imageLoading?<p className="sr-status">جاري تجهيز وقراءة الصورة{ocrProgress>0?' '+Math.round(ocrProgress*100)+'٪':'…'}</p>:imageBlob&&imageError?<section className="sr-page sr-image-page"><img src={url} alt={name}/><p className="sr-status">{imageError}</p><button className="sr-ocr-action" onClick={()=>setReaderMode('original')}>عرض الأصل</button></section>:sections.length?sections.map((s,i)=><TextPage key={i} section={s} index={i} selected={picked?.key||null} onWord={lookup}/>):<p className="sr-status">لا يوجد نص قابل للاستخراج في الملف.</p>}</main>{notice&&<button className="sr-notice" onClick={()=>setNotice('')}>{notice}</button>}{picked&&<section className="sr-word-pop"><header><div><strong dir="auto">{picked.word}</strong>{meaning?.pos&&<small>{meaning.pos}</small>}</div><button className="sc-icon" aria-label="إغلاق الترجمة" onClick={closeWord}><X/></button></header>{meaning&&<><p>{meaning.translation}</p></>}{looking&&<small>جاري الترجمة…</small>}{lookupError&&<div className="sr-retry-translation"><small>{lookupError}</small><button type="button" onClick={()=>{lookup(picked.word,picked.key,picked.line,0,true)}}>إعادة المحاولة</button></div>}{productionMode&&uid&&picked.line&&picked.line!==picked.word&&<div className="sr-line-translation"><button type="button" className="sr-line-button" disabled={looking||lineLoading} onClick={translateLine}><Languages size={15}/>{lineLoading?'جاري الترجمة…':picked.excerpt?'ترجمة جزء من السطر':'ترجمة السطر'}</button>{online&&!offlineOnly&&<small className="sr-line-privacy">قد تُرسل كلمات السطر المحدد فقط إلى خدمة ترجمة خارجية؛ لا يُرسل الملف.</small>}{lineMeaning&&<p dir="auto">{lineMeaning}</p>}{lineError&&<small role="alert">{lineError}</small>}</div>}<footer>{speech(picked.word)}<button className="sr-save" disabled={!meaning} onClick={save}><Bookmark size={16}/> حفظ الكلمة</button></footer></section>}{reviewOpen&&<div className="sr-review-overlay" onClick={()=>setReviewOpen(false)}><section onClick={e=>e.stopPropagation()}><header><strong>كلماتي للمراجعة · {saved.length}</strong><button className="sc-icon" onClick={()=>setReviewOpen(false)}><X/></button></header>{!saved.length?<p className="sr-status">لا توجد كلمات محفوظة بعد.</p>:saved.map(x=><article key={normalize(x.word)}><b dir="ltr">{x.word}</b><p>{x.translation}</p><small>{x.pos}</small>{speech(x.word)}<button className="sr-remove" onClick={()=>remove(x.word)}>حذف</button></article>)}</section></div>}</div>
}

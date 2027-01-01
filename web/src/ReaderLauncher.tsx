import {lazy,Suspense,useEffect,useRef,useState} from 'react'
import {FolderOpen,BookOpen,Volume2,Languages,FileText,ShieldCheck,Archive,Trash2,ArrowUpLeft} from 'lucide-react'
import {readerLibraryAccount,readerSupportedFile,readerFileSizeLimit,listReaderFiles,saveReaderFile,openReaderFile,deleteReaderFile,readerFileSize,readerStorageError,readerFileLimit,readerTotalLimit,type ReaderSavedFile} from './readerSavedFiles'
import './reader.css'
import './reader-library.css'
const Reader=lazy(()=>import('./StageFileReader'))
type Selection={owner:string;file:File;url:string;id?:string}
export default function ReaderLauncher({uid,notice,onClose,speechEnabled=true,offlineOnly=false,sharedVocabularyEnabled=false}:{sharedVocabularyEnabled?:boolean;offlineOnly?:boolean;uid:string;notice:(s:string)=>void;onClose:()=>void;speechEnabled?:boolean}){
 const [selected,setSelected]=useState<Selection|null>(null),[library,setLibrary]=useState<{owner:string;items:ReaderSavedFile[]}>({owner:uid,items:[]}),[loading,setLoading]=useState(true),[error,setError]=useState(''),[busy,setBusy]=useState(''),[remove,setRemove]=useState<string|null>(null)
 const active=useRef(uid);active.current=uid
 const rowEpoch=useRef(0),actionEpoch=useRef(0),input=useRef<HTMLInputElement>(null)
 const eligible=readerLibraryAccount(uid),file=selected?.owner===uid?selected.file:undefined,url=selected?.owner===uid?selected.url:undefined
 useEffect(()=>{if(!selected)return;return()=>URL.revokeObjectURL(selected.url)},[selected?.url])
 async function refresh(owner:string){
  const seq=++rowEpoch.current
  if(!readerLibraryAccount(owner)){setLibrary({owner,items:[]});setLoading(false);return}
  setLoading(true);setError('')
  try{const items=await listReaderFiles(owner);if(active.current===owner&&seq===rowEpoch.current)setLibrary({owner,items})}
  catch(e){if(active.current===owner&&seq===rowEpoch.current)setError(readerStorageError(e))}
  finally{if(active.current===owner&&seq===rowEpoch.current)setLoading(false)}
 }
 useEffect(()=>{actionEpoch.current++;setSelected(null);setLibrary({owner:uid,items:[]});setBusy('');setRemove(null);void refresh(uid);return()=>{rowEpoch.current++;actionEpoch.current++}},[uid])
 const items=library.owner===uid?library.items:[]
 function choose(){input.current?.click()}
 function select(f:File,id?:string){setSelected({owner:uid,file:f,url:URL.createObjectURL(f),id});setRemove(null)}
 function pick(f:File|null){if(!f)return;if(!readerSupportedFile(f)){notice('اختر مستنداً أو صورة.');return}if(f.size>readerFileSizeLimit||!f.size){notice('الملف يجب ألا يتجاوز 20 ميغابايت.');return}actionEpoch.current++;setBusy('');select(f)}
 async function saveCurrent(){if(!eligible||!selected||selected.owner!==uid||selected.id||busy)return
  const seq=++actionEpoch.current,current=selected;setBusy('save')
  try{const result=await saveReaderFile(uid,current.file);if(active.current!==uid)return;void refresh(uid);if(seq!==actionEpoch.current)return
   // Preserve the existing URL and mounted reader; only mark the saved item.
   setSelected(old=>old?.url===current.url?{...old,id:result.item.id}:old)
   notice(result.existing?'الملف محفوظ مسبقاً في ملفاتي.':'تم حفظ الملف على هذا الجهاز.')
  }catch(e){if(active.current===uid&&seq===actionEpoch.current)notice(readerStorageError(e))}
  finally{if(active.current===uid&&seq===actionEpoch.current)setBusy('')}
 }
 async function open(item:ReaderSavedFile){if(busy||!eligible)return;const seq=++actionEpoch.current;setBusy(item.id)
  try{const f=await openReaderFile(uid,item.id);if(active.current===uid&&seq===actionEpoch.current)select(f,item.id)}
  catch(e){if(active.current===uid&&seq===actionEpoch.current){notice(readerStorageError(e));void refresh(uid)}}
  finally{if(active.current===uid&&seq===actionEpoch.current)setBusy('')}
 }
 async function deleteCopy(id:string){if(busy||remove!==id||!eligible)return;const seq=++actionEpoch.current;setBusy(id)
  try{await deleteReaderFile(uid,id);if(active.current===uid&&seq===actionEpoch.current){setRemove(null);notice('حُذفت النسخة المحفوظة من هذا الجهاز فقط.');void refresh(uid)}}
  catch(e){if(active.current===uid&&seq===actionEpoch.current)notice(readerStorageError(e))}
  finally{if(active.current===uid&&seq===actionEpoch.current)setBusy('')}
 }
 function closeFile(){actionEpoch.current++;setBusy('');setSelected(null);setRemove(null);void refresh(uid)}
 return <section className="ed-page" dir="rtl"><input hidden ref={input} type="file" accept=".pdf,.docx,.txt,.pptx,.jpg,.jpeg,.png,.webp,application/pdf,text/plain,image/jpeg,image/png,image/webp" onChange={e=>{pick(e.target.files?.[0]||null);e.target.value=''}}/>{file&&url?<Suspense fallback={<p>جاري فتح القارئ…</p>}><Reader key={url} url={url} name={file.name} localFile={file} onClose={closeFile} onChooseFile={choose} uid={uid} productionMode offlineOnly={offlineOnly} speechEnabled={speechEnabled} sharedVocabularyEnabled={sharedVocabularyEnabled} onSaveFile={eligible?()=>void saveCurrent():undefined} savingFile={busy==='save'} fileSaved={!!selected?.id}/></Suspense>:<div className="sr-launcher"><div className="sr-launcher-hero"><BookOpen size={36}/><h2>قارئ الملفات</h2><p>اقرأ، استمع وترجم أثناء الدراسة. افتح ملفك دون الحاجة إلى رفعه.</p><button onClick={choose}><FolderOpen size={20}/> اختيار ملف أو صورة</button><small>PDF · DOCX · TXT · PPTX · JPG · PNG · WebP</small></div>
 {eligible?<section className="sr-library" aria-label="ملفاتي المحفوظة"><header><span className="sr-library-icon"><Archive size={22}/></span><div><strong>ملفاتي المحفوظة</strong><small>على هذا الجهاز • تعمل دون إنترنت</small></div><span className="sr-library-count">{items.length} / {readerFileLimit}</span></header><div className="sr-library-space"><progress value={items.reduce((n,f)=>n+f.size,0)} max={readerTotalLimit}/><small>{items.length?readerFileSize(items.reduce((n,f)=>n+f.size,0)):'0 MB'} / 80 MB</small></div>{error&&<p role="alert">{error} <button onClick={()=>void refresh(uid)}>إعادة المحاولة</button></p>}{loading&&!items.length?<p>جاري استرجاع ملفاتك…</p>:!items.length&&!error?<p>اختر ملفاً وافتحه ثم اضغط «حفظ الملف» لإبقائه هنا.</p>:null}
 {items.map(item=><article className="sr-library-item" key={item.id}><button className="sr-library-open" aria-label={'فتح '+item.name} disabled={!!busy} onClick={()=>void open(item)}><FileText size={22}/><span><b dir="auto" title={item.name}>{item.name}</b><small>{item.name.split('.').at(-1)?.toUpperCase()} · {readerFileSize(item.size)}</small></span><ArrowUpLeft size={17}/></button><button className="sr-library-delete" aria-label={'حذف '+item.name} disabled={!!busy} onClick={()=>setRemove(item.id)}><Trash2 size={18}/></button>{remove===item.id&&<div className="sr-library-confirm"><small>حذف النسخة المحفوظة فقط؟ يبقى ملف الجهاز الأصلي دون تغيير.</small><button disabled={!!busy} onClick={()=>setRemove(null)}>إلغاء</button><button className="sr-library-danger" disabled={!!busy} onClick={()=>void deleteCopy(item.id)}>حذف من المكتبة</button></div>}</article>)}</section>:<section className="sr-library"><header><Archive size={22}/><div><strong>ملفاتي المحفوظة</strong><small>سجل الدخول لحفظ الملفات في مكتبتك على الجهاز.</small></div></header></section>}
 <div className="sr-launcher-tips"><div><FileText size={19}/><span>قراءة متصلة وتنقل بين الصفحات</span></div>{speechEnabled&&<div><Volume2 size={19}/><span>نطق بريطاني للملف بسرعة طبيعية أو بطيئة</span></div>}<div><Languages size={19}/><span>اضغط على أي كلمة لترجمتها وحفظها</span></div><div><ShieldCheck size={19}/><span>تُرسل الكلمات المختارة فقط عند الترجمة عبر الإنترنت</span></div></div></div>}</section>
}

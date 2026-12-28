import {useEffect,useRef,useState} from 'react'
import {Image,Video,Mic,RefreshCw,Maximize2} from 'lucide-react'

export function LocalMediaPreview({file}:{file:File}){
 const [url,setUrl]=useState('')
 useEffect(()=>{const link=URL.createObjectURL(file);setUrl(link);return()=>URL.revokeObjectURL(link)},[file])
 if(!url)return null
 if(file.type.startsWith('audio/'))return <audio className="dm-inline-audio" aria-label="استمع للتسجيل قبل الإرسال" src={url} controls preload="metadata"/>
 if(file.type.startsWith('image/'))return <img className="dm-draft-photo" src={url} alt="معاينة الصورة"/>
 if(file.type.startsWith('video/'))return <video className="dm-draft-photo" src={url} controls playsInline preload="metadata"/>
 return null
}
type Props={kind:string;reference:string;name:string;resolve:(ref:string)=>Promise<string>;onOpen:()=>void}
export function ChatMediaPreview({kind,reference,name,resolve,onOpen}:Props){
 const host=useRef<HTMLDivElement>(null),[visible,setVisible]=useState(false),[url,setUrl]=useState(''),[error,setError]=useState(false),[retry,setRetry]=useState(0)
 useEffect(()=>{if(!host.current)return;if(typeof IntersectionObserver==='undefined'){setVisible(true);return}const observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting)){setVisible(true);observer.disconnect()}},{rootMargin:'160px'});observer.observe(host.current);return()=>observer.disconnect()},[])
 useEffect(()=>{if(!visible)return;let live=true;setError(false);setUrl('');void resolve(reference).then(v=>{if(live){if(!v)setError(true);else setUrl(v)}}).catch(()=>{if(live)setError(true)});return()=>{live=false}},[visible,reference,resolve,retry])
 const Icon=kind==='image'?Image:kind==='video'?Video:Mic
 const imageLabel=error?'تعذر تحميل الصورة، أعد المحاولة':'تحميل الصورة'
 return <div ref={host} className={'dm-inline-media dm-inline-'+kind} onClick={e=>e.stopPropagation()}>
 {!url||error?kind==='image'?<button type="button" className="dm-image-placeholder" aria-label={imageLabel} onClick={()=>{if(error)setRetry(n=>n+1);else setVisible(true)}}><div><Icon size={29}/><span>{imageLabel}</span>{error&&<RefreshCw size={15}/>}</div></button>:<button type="button" className="dm-attachment" onClick={()=>{if(error)setRetry(n=>n+1);else setVisible(true)}}><Icon size={21}/><span>{error?'تعذر تحميل المرفق، أعد المحاولة':kind==='audio'?'تسجيل صوتي':kind==='image'?'تحميل الصورة':'تحميل الفيديو'}</span>{error&&<RefreshCw size={15}/>}</button>:kind==='image'?<button className="dm-photo-button" type="button" aria-label="عرض الصورة بملء الشاشة" onClick={onOpen}><img src={url} alt={name} loading="lazy" decoding="async" onError={()=>setError(true)}/><span className="dm-photo-expand" aria-hidden="true"><Maximize2 size={16}/></span></button>:kind==='video'?<><video src={url} controls playsInline preload="metadata" onError={()=>setError(true)} aria-label={name}/><button type="button" className="dm-media-open" onClick={onOpen}>عرض بملء الشاشة</button></>:<audio className="dm-inline-audio" src={url} controls preload="metadata" onError={()=>setError(true)} aria-label="تشغيل التسجيل الصوتي"/>}
 </div>
}

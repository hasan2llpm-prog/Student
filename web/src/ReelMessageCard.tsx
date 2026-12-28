import {useEffect,useRef,useState} from 'react'
import {Film,Play,RefreshCw} from 'lucide-react'
import {getReel,viewReel,type Reel} from './reelsApi'
import {signedReelThumbnail} from './reelShareLink'
import './reel-message-card.css'
type Props={id:string;onOpen:(id:string)=>void;viewer:string}
export default function ReelMessageCard({id,onOpen,viewer}:Props){
 const ref=useRef<HTMLDivElement|null>(null)
 const [visible,setVisible]=useState(false),[attempt,setAttempt]=useState(0),[result,setResult]=useState<{key:string;reel:Reel;thumbnail:string}|null>(null),[error,setError]=useState<'unavailable'|'network'|null>(null)
 const key=viewer+':'+id,card=result?.key===key?result:null
 useEffect(()=>{if(!ref.current)return;if(typeof IntersectionObserver==='undefined'){setVisible(true);return}const o=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){setVisible(true);o.disconnect()}},{rootMargin:'100px'});o.observe(ref.current);return()=>o.disconnect()},[])
 useEffect(()=>{if(!visible)return;const c=new AbortController();setResult(null);setError(null);void (async()=>{try{
  const reel=await getReel(id,c.signal)
  if(c.signal.aborted)return
  if(!reel||reel.id.toLowerCase()!==id.toLowerCase()){setError('unavailable');return}
  const media=await viewReel(id,c.signal)
  if(c.signal.aborted)return
  const thumbnail=signedReelThumbnail(media.thumbnail_url)
  if(!thumbnail){setError('network');return}
  setResult({key,reel,thumbnail})
 }catch(e){if(!c.signal.aborted){const m=String((e as Error)?.message||'');setError(/forbidden|unauthor|not_found|denied/i.test(m)?'unavailable':'network')}}})();return()=>c.abort()},[key,id,visible,attempt])
 return <div ref={ref} className="dm-reel-card" aria-live="polite">
 {card?<button type="button" className="dm-reel-preview" aria-label="فتح الريل في Student" onClick={()=>onOpen(id)}>
  <span className="dm-reel-image">{card.thumbnail&&<img src={card.thumbnail} alt="معاينة فيديو الريلز" loading="lazy" onError={()=>setResult(old=>old?.key===key?{...old,thumbnail:''}:old)}/>}<span className="dm-reel-play"><Play size={28} fill="currentColor"/></span><span className="dm-reel-badge"><Film size={15}/> ريلز</span><span className="dm-reel-length">{Math.ceil(card.reel.duration_seconds)} ث</span></span>
  <span className="dm-reel-meta"><strong>{card.reel.title}</strong><small>{card.reel.display_name}</small><span>شاهد الفيديو في الريلز</span></span>
 </button>:<div className="dm-reel-placeholder"><Film size={30}/><span>{error==='unavailable'?'هذا الريل غير متاح':error==='network'?'تعذر تحميل الريل':'تحميل الريل…'}</span>{error==='network'&&<button type="button" onClick={()=>setAttempt(n=>n+1)}><RefreshCw size={15}/> المحاولة مجدداً</button>}</div>}
 </div>
}

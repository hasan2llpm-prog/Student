import {useEffect,useRef,useState} from 'react'
import {Copy,Link2} from 'lucide-react'
import {getReferralSummary} from './studentReferral'
import {copyInviteUrl,inviteShareUrl} from './studentInvite'
import './invite-news-ticker.css'
export default function InviteNewsTicker({uid}:{uid:string}){
 const [url,setUrl]=useState(''),[status,setStatus]=useState(''),[retry,setRetry]=useState(0),[manual,setManual]=useState(false)
 const input=useRef<HTMLInputElement>(null)
 useEffect(()=>{let live=true;setUrl('');setStatus('');const load=()=>void getReferralSummary().then(data=>{if(live){setUrl(data.enabled?inviteShareUrl(data.code):'');setStatus(data.enabled?'':'رمز الإحالة غير متاح حالياً')}}).catch(()=>{if(live)setStatus('تعذر تحميل رابطك. أعد المحاولة.')});load();window.addEventListener('online',load);window.addEventListener('focus',load);return()=>{live=false;window.removeEventListener('online',load);window.removeEventListener('focus',load)}},[uid,retry])
 async function copy(){if(!url){setRetry(v=>v+1);return}if(await copyInviteUrl(url)){setStatus('تم نسخ رابط دعوتك');setManual(false)}else{setManual(true);setStatus('اضغط مطولاً على الرابط لنسخه');window.setTimeout(()=>input.current?.select(),0)}}
 return <aside className="home-news-ticker invite-news-ticker" aria-label="رابط أحدث نسخة من Student"><img src="/student-auth-logo.png" alt="" className="invite-ticker-logo"/><div className="invite-ticker-text"><strong>رابط أحدث نسخة جاهز للمشاركة مع أصدقائك</strong><small role="status">{status||'ينتقل رمز إحالتك مع الرابط'}</small></div><button className="invite-ticker-copy" type="button" onClick={()=>void copy()} aria-label={url?'نسخ رابط أحدث نسخة ورمز إحالتك':'إعادة تحميل رابط الدعوة'}>{url?<Copy size={15}/>:<Link2 size={15}/>}<span>{url?'نسخ':'إعادة'}</span></button>{manual&&url&&<input className="invite-ticker-manual" readOnly aria-label="رابط الدعوة" value={url} ref={input} dir="ltr" onFocus={e=>e.currentTarget.select()}/>}</aside>
}

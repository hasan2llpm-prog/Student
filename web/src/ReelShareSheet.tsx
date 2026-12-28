import {useEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {Copy,Share2,Send,MessageCircle,X} from 'lucide-react'
import {getReel,type Reel} from './reelsApi'
import {reelShareText,reelShareUrl} from './reelShareLink'
import {threads,sendOptimisticText} from './productionChatApi'
import type {Thread} from './stageChatApi'
import {registerMobileBack} from './mobileBack'
import './reel-message-card.css'

type Props={reel:Reel;uid:string;allowMessages:boolean;close:()=>void;notice:(s:string)=>void}
export default function ReelShareSheet({reel,uid,allowMessages,close,notice}:Props){
 const [rows,setRows]=useState<Thread[]>([]),[loading,setLoading]=useState(false),[choose,setChoose]=useState(false),[selected,setSelected]=useState(''),[busy,setBusy]=useState(false),[failed,setFailed]=useState(false),[attempt,setAttempt]=useState(0)
 const lock=useRef(false),alive=useRef(true),controller=useRef<AbortController|null>(null),operations=useRef(new Map<string,string>())
 const url=reelShareUrl(reel.id)
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;controller.current?.abort()}},[])
 useEffect(()=>registerMobileBack(()=>{if(!lock.current)close();return true},85),[close])
 useEffect(()=>{if(!choose||!allowMessages)return;let live=true;setLoading(true);setFailed(false);void threads().then(r=>{if(live)setRows(r.filter(t=>t.can_send))}).catch(()=>{if(live)setFailed(true)}).finally(()=>{if(live)setLoading(false)});return()=>{live=false}},[choose,allowMessages,attempt])
 async function copy(){try{await navigator.clipboard.writeText(url);notice('تم نسخ رابط الريل.')}catch{notice('يمكنك تحديد الرابط ونسخه يدوياً.')}}
 async function external(){if(navigator.share){try{await navigator.share({title:'ريلز Student',url});return}catch(e){if((e as Error)?.name==='AbortError')return}}await copy()}
 async function send(){
  if(!allowMessages||!selected||!rows.some(t=>t.id===selected&&t.can_send)||lock.current)return
  lock.current=true;setBusy(true);const c=new AbortController();controller.current=c
  try{
    const available=await getReel(reel.id,c.signal)
    if(c.signal.aborted||!alive.current)return
    if(!available||available.id.toLowerCase()!==reel.id.toLowerCase()){notice('هذا الريل غير متاح للمشاركة.');return}
    let operation=operations.current.get(selected)
    if(!operation){operation=crypto.randomUUID();operations.current.set(selected,operation)}
    // Use the established authenticated, membership-checked, idempotent chat RPC.
    // Recipients get only the canonical reel id/link, never the poster or a signed media URL.
    await sendOptimisticText(uid,selected,reelShareText(reel.id),null,operation)
    if(alive.current){notice('تمت مشاركة الريل في المحادثة.');close()}
  }catch{if(alive.current&&!c.signal.aborted)notice('تعذر إرسال الريل. حاول مجدداً.')}
  finally{lock.current=false;if(alive.current)setBusy(false)}
 }
 return createPortal(<div className="er-share-overlay" onClick={()=>{if(!busy)close()}}><section className="er-share-sheet" role="dialog" aria-modal="true" aria-label="مشاركة ريلز" dir="rtl" onClick={e=>e.stopPropagation()}>
 <header><strong>مشاركة الريل</strong><button type="button" aria-label="إغلاق" disabled={busy} onClick={close}><X size={22}/></button></header>
 <div className="er-share-body"><input aria-label="رابط الريل" dir="ltr" readOnly value={url} onFocus={e=>e.currentTarget.select()}/>
 <button type="button" onClick={()=>void copy()}><Copy size={18}/> نسخ الرابط</button><button type="button" onClick={()=>void external()}><Share2 size={18}/> مشاركة خارج التطبيق</button>
 {allowMessages&&<button type="button" disabled={busy} onClick={()=>setChoose(v=>!v)}><Send size={18}/> إرسال في الرسائل</button>}
 {choose&&allowMessages&&<><div className="er-share-threads">{loading?<p role="status">جاري تحميل المحادثات…</p>:failed?<button type="button" onClick={()=>setAttempt(n=>n+1)}>إعادة المحاولة</button>:!rows.length?<p>لا توجد محادثات متاحة.</p>:rows.map(t=><button key={t.id} type="button" disabled={busy} aria-pressed={selected===t.id} className={selected===t.id?'selected':''} onClick={()=>setSelected(t.id)}><MessageCircle size={18}/>{t.title||'محادثة Student'}</button>)}</div><button type="button" className="er-share-send" disabled={!selected||busy||loading} onClick={()=>void send()}>{busy?'جاري الإرسال…':'إرسال الريل'}</button></>}
 </div></section></div>,document.body)
}

import {useEffect,useRef,useState,type FormEvent,type ReactNode} from 'react'
import {ArrowUp,ChevronDown,Headphones,RefreshCw,ShieldCheck,Star} from 'lucide-react'
import {StableTextarea} from './StableField'
import {categoryLabel,listMine,submitSuggestion,suggestionCategories,suggestionError,type Suggestion,type SuggestionCategory} from './suggestionApi'
import './suggestion-box.css'
const date=(s:string|null)=>s?new Date(s).toLocaleString('ar-IQ',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):''
const merge=(newer:Suggestion[],older:Suggestion[])=>[...new Map([...newer,...older.filter(x=>!newer.some(y=>y.id===x.id))].map(x=>[x.id,x])).values()].sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)||b.id.localeCompare(a.id))
export default function SuggestionBox({notice,contacts}:{notice:(s:string)=>void;contacts?:ReactNode}){
 const [rows,setRows]=useState<Suggestion[]>([]),[category,setCategory]=useState<SuggestionCategory>('issue'),[text,setText]=useState(''),[loading,setLoading]=useState(true),[more,setMore]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[hasMore,setHasMore]=useState(false)
 const [contactOpen,setContactOpen]=useState(false)
 const firstScroll=useRef(false)
 const alive=useRef(false),sendLock=useRef(false),request=useRef<{signature:string;id:string}|null>(null),depth=useRef(20),itsEnd=useRef<HTMLDivElement>(null),loadTicket=useRef(0),readLock=useRef(false)
 async function refresh(initial=false){
  if(readLock.current&&!initial)return
  readLock.current=true;const ticket=++loadTicket.current
  if(initial)setLoading(true)
  try{
   const latest=await listMine(0)
   if(alive.current&&ticket===loadTicket.current){setRows(old=>depth.current===20?latest:merge(latest,old));if(depth.current===20)setHasMore(latest.length===20);setError('')}
  }catch(e){if(alive.current&&ticket===loadTicket.current)setError(suggestionError(e))}
  finally{if(ticket===loadTicket.current){readLock.current=false;if(alive.current)setLoading(false)}}
 }
 useEffect(()=>{alive.current=true;void refresh(true);const update=()=>{if(document.visibilityState==='visible'&&navigator.onLine)void refresh()};const timer=window.setInterval(update,20000);window.addEventListener('focus',update);window.addEventListener('online',update);return()=>{alive.current=false;loadTicket.current++;readLock.current=false;clearInterval(timer);window.removeEventListener('focus',update);window.removeEventListener('online',update)}},[])
 useEffect(()=>{if(!loading&&!firstScroll.current){firstScroll.current=true;if(rows.length)window.requestAnimationFrame(()=>itsEnd.current?.scrollIntoView?.({block:'nearest'}))}},[loading,rows.length])
 async function older(){
  if(more)return;setMore(true)
  try{const prior=await listMine(Math.max(depth.current,rows.length));if(alive.current){depth.current=Math.max(depth.current,rows.length)+20;setRows(old=>merge(old,prior));setHasMore(prior.length===20);setError('')}}catch(e){if(alive.current)setError(suggestionError(e))}
  finally{if(alive.current)setMore(false)}
 }
 async function send(e:FormEvent){e.preventDefault();if(sendLock.current||text.trim().length<5)return;const body=text.trim(),signature=category+'\0'+body;sendLock.current=true;setBusy(true);setError('')
  try{
   if(request.current?.signature!==signature)request.current={signature,id:crypto.randomUUID()}
   await submitSuggestion(request.current.id,category,body)
   if(alive.current){setText('');request.current=null;notice('تم إرسال اقتراحك إلى الإدارة.');depth.current=20;loadTicket.current++;readLock.current=false;await refresh(true);if(alive.current)window.requestAnimationFrame(()=>itsEnd.current?.scrollIntoView?.({block:'nearest',behavior:'smooth'}))}
  }catch(e){if(alive.current)setError(suggestionError(e))}
  finally{sendLock.current=false;if(alive.current)setBusy(false)}
 }
 return <section className="sg-box sg-premium" dir="rtl">
  <header className="sg-panel-head"><div><span className="sg-contact-name">Student <ShieldCheck size={14} className="sg-private-badge" aria-label="محادثة خاصة"/></span><small>الدعم والاقتراحات</small></div><button type="button" className="sg-refresh" onClick={()=>{depth.current=20;void refresh(true)}} disabled={loading} aria-label="تحديث المحادثة"><RefreshCw size={18}/></button></header>
  <div className="sg-thread" aria-label="مراسلتك الخاصة مع الإدارة">
   <div className="sg-welcome"><div className="sg-welcome-logo"><Star size={30} strokeWidth={1.7}/><span className="sg-welcome-check"><ShieldCheck size={13}/></span></div><h2>أهلاً بك في Student</h2><p>أضف اقتراحك أو أخبرنا بمشكلة تواجهك. رسالتك خاصة وتصل إلى الإدارة مباشرة.</p></div>
   {contacts&&<div className="sg-contact-options"><button type="button" aria-expanded={contactOpen} className="sg-contact-toggle" onClick={()=>setContactOpen(x=>!x)}><Headphones size={17}/><span>خيارات تواصل أخرى</span><ChevronDown size={18} className={contactOpen?'expanded':''}/></button>{contactOpen&&<div className="sg-contact-body">{contacts}</div>}</div>}
   {loading&&rows.length===0?<p className="sg-muted" role="status">جاري تحميل المحادثة…</p>:null}
   {hasMore&&<button type="button" className="sg-more" disabled={more} onClick={()=>void older()}>{more?'جاري التحميل…':'اقتراحات أقدم'}</button>}
   {[...rows].reverse().map(row=><article className="sg-exchange" key={row.id}><div className="sg-bubble sg-user-bubble"><strong>{categoryLabel(row.category)}</strong><p>{row.body}</p><small>{date(row.created_at)} · مرسل</small></div>{row.reply?<div className="sg-bubble sg-admin-bubble"><b><ShieldCheck size={14}/> الإدارة</b><p>{row.reply}</p><small>{date(row.replied_at)}</small></div>:<small className="sg-wait"><span/>قيد المتابعة</small>}</article>)}
   <div ref={itsEnd}/>
  </div>
  <form className="sg-chat-composer" onSubmit={send}><fieldset disabled={busy}><legend>أضف اقتراحك</legend><div className="sg-options">{suggestionCategories.map(([id,label])=><button key={id} type="button" aria-pressed={category===id} onClick={()=>setCategory(id)} className={category===id?'selected':''}>{label}</button>)}</div><div className="sg-input-pill"><label className="sg-sr" htmlFor="sg-message">اقتراحك أو مشكلة تواجهك</label><StableTextarea id="sg-message" rows={1} required minLength={5} maxLength={1000} placeholder="اكتب رسالتك هنا..." value={text} onChange={e=>setText(e.target.value)}/><button className="sg-round-send" disabled={busy||text.trim().length<5} type="submit" aria-label={busy?'جاري الإرسال…':'إرسال'}><ArrowUp size={22}/><span className="sg-sr">{busy?'جاري الإرسال…':'إرسال'}</span></button></div><small className="sg-composer-caption">{text.length}/1000 · 5 رسائل خلال 24 ساعة</small></fieldset>{error&&<p className="sg-error" role="alert">{error}</p>}</form>
 </section>
}

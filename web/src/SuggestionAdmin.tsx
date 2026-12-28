import {useEffect,useRef,useState,type FormEvent} from 'react'
import {MessageSquarePlus,RefreshCw,Send,ShieldCheck} from 'lucide-react'
import {StableTextarea} from './StableField'
import {categoryLabel,listInbox,replySuggestion,suggestionError,type AdminSuggestion} from './suggestionApi'
import './suggestion-box.css'
const date=(s:string|null)=>s?new Date(s).toLocaleString('ar-IQ',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):''
export default function SuggestionAdmin({notice,revision}:{notice:(s:string)=>void;revision:number}){
 const [rows,setRows]=useState<AdminSuggestion[]>([]),[status,setStatus]=useState<'pending'|'replied'>('pending'),[page,setPage]=useState(0),[count,setCount]=useState(0),[loading,setLoading]=useState(true),[error,setError]=useState(''),[busy,setBusy]=useState(false),[selected,setSelected]=useState<string|null>(null),[reply,setReply]=useState('')
 const sendLock=useRef(false),alive=useRef(false),ticket=useRef(0)
 async function load(){const id=++ticket.current;setLoading(true);try{const data=await listInbox(status,page*20);if(alive.current&&id===ticket.current){setRows(data.rows);setCount(data.pending_count);setError('')}}catch(e){if(alive.current&&id===ticket.current)setError(suggestionError(e))}finally{if(alive.current&&id===ticket.current)setLoading(false)}}
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;ticket.current++}},[])
 useEffect(()=>{void load();const timer=window.setInterval(()=>{if(document.visibilityState==='visible'&&!sendLock.current)void load()},30000);return()=>{clearInterval(timer);ticket.current++}},[status,page,revision])
 function view(next:'pending'|'replied'){if(sendLock.current||next===status&&page===0)return;setSelected(null);setReply('');setStatus(next);setPage(0);setRows([])}
 async function send(e:FormEvent,row:AdminSuggestion){e.preventDefault();if(sendLock.current||reply.trim().length<2)return;sendLock.current=true;setBusy(true);setError('')
  try{await replySuggestion(row.id,reply.trim());if(alive.current){setReply('');setSelected(null);notice('تم إرسال ردك لصاحب الاقتراح.');await load()}}
  catch(e){if(alive.current)setError(suggestionError(e))}
  finally{sendLock.current=false;if(alive.current)setBusy(false)}
 }
 return <section className="ad-card ad-extra sg-inbox" dir="rtl"><header className="sg-intro"><span className="sg-icon"><MessageSquarePlus size={22}/></span><div><h2>اقتراحات المستخدمين</h2><p>قائمة خاصة بالإدارة · {count} بانتظار الرد</p></div><button type="button" aria-label="تحديث الاقتراحات" className="sg-refresh" disabled={loading||busy} onClick={()=>void load()}><RefreshCw size={18}/></button></header>
 <div className="sg-options"><button type="button" disabled={busy} aria-pressed={status==='pending'} className={status==='pending'?'selected':''} onClick={()=>view('pending')}>بانتظار الرد</button><button type="button" disabled={busy} aria-pressed={status==='replied'} className={status==='replied'?'selected':''} onClick={()=>view('replied')}>تم الرد</button></div>
 {error&&<p className="sg-error" role="alert">{error}</p>}{loading&&!rows.length?<p className="sg-muted">جاري التحميل…</p>:!rows.length&&!error?<p className="sg-muted">لا توجد اقتراحات هنا.</p>:null}
 {rows.map(row=><article key={row.id} className="sg-inbox-row"><header><div><strong>{row.full_name||row.username||'مستخدم Student'}</strong>{row.username&&<small dir="ltr">@{row.username}</small>}</div><small>{date(row.created_at)}</small></header><div className="sg-bubble sg-user-bubble"><strong>{categoryLabel(row.category)}</strong><p>{row.body}</p></div>{row.reply?<div className="sg-bubble sg-admin-bubble"><b><ShieldCheck size={14}/> رد الإدارة</b><p>{row.reply}</p><small>{date(row.replied_at)}</small></div>:selected===row.id?<form className="sg-composer" onSubmit={e=>void send(e,row)}><label className="sg-label">الرد الخاص<StableTextarea required rows={3} maxLength={500} minLength={2} value={reply} disabled={busy} onChange={e=>setReply(e.target.value)} placeholder="اكتب رد الإدارة..."/></label><div className="sg-actions"><button type="button" className="sg-more" onClick={()=>{setSelected(null);setReply('')}} disabled={busy}>إلغاء</button><button type="submit" className="sg-send" disabled={busy||reply.trim().length<2}><Send size={17}/>{busy?'جاري الإرسال…':'إرسال الرد'}</button></div></form>:<button type="button" className="sg-more" disabled={busy} onClick={()=>{setSelected(row.id);setReply('')}}>رد على الاقتراح</button>}</article>)}
 <div className="ad-paging"><button disabled={busy||loading||page===0} onClick={()=>{setSelected(null);setReply('');setPage(x=>Math.max(0,x-1));setRows([])}}>السابق</button><span>{page+1}</span><button disabled={busy||loading||rows.length<20} onClick={()=>{setSelected(null);setReply('');setPage(x=>x+1);setRows([])}}>التالي</button></div>
 </section>
}

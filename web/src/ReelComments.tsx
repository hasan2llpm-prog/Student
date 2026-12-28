import {useEffect,useRef,useState} from 'react'
import {ArrowRight,Heart,MessageCircle,Send,Trash2,Flag,X,RefreshCw,ChevronDown,ChevronUp} from 'lucide-react'
import {StableTextarea} from './StableField'
import {registerMobileBack} from './mobileBack'
import {AccountName,CosmeticFrame,useCosmeticNames} from './StudentCosmetics'
import {ChromeAvatar} from './StudentChrome'
import {imageUrl} from './productionClient'
import {commentPage,commentCreate,commentLike,commentDelete,commentReport,commentError,type ReelComment} from './reelCommentsApi'
import './reel-comments.css'
type Props={reelId:string;uid:string;onClose:()=>void;notice:(s:string)=>void;onProfile?:(id:string)=>void;onCount?:(n:number)=>void;onOpenLikers?:(id:string)=>void}
type Page={rows:ReelComment[];hasMore:boolean;loading:boolean;error:boolean}
const empty=():Page=>({rows:[],hasMore:false,loading:false,error:false})
function merge(a:ReelComment[],b:ReelComment[]){const map=new Map(a.map(c=>[c.id,c]));for(const c of b)map.set(c.id,c);return Array.from(map.values()).sort((a,b)=>b.created_at.localeCompare(a.created_at)||b.id.localeCompare(a.id))}
function dateLabel(s:string){const n=Date.parse(s);if(!Number.isFinite(n))return '';const m=Math.max(0,Math.floor((Date.now()-n)/60000));return m<1?'الآن':m<60?m+' د':m<1440?Math.floor(m/60)+' س':Math.floor(m/1440)+' ي'}
export default function ReelComments({reelId,uid,onClose,notice,onProfile,onCount,onOpenLikers}:Props){
 const [root,setRoot]=useState<Page>(empty),[threads,setThreads]=useState<Record<string,Page>>({}),[expanded,setExpanded]=useState<string[]>([]),[total,setTotal]=useState<number|null>(null)
 const [body,setBody]=useState(''),[reply,setReply]=useState<ReelComment|null>(null),[sending,setSending]=useState(false),[busy,setBusy]=useState<string[]>([]),[report,setReport]=useState<ReelComment|null>(null),[reason,setReason]=useState('')
 const mounted=useRef(false),requests=useRef(new Map<string,AbortController>()),requestId=useRef<string|null>(null),sendLock=useRef(false),field=useRef<HTMLTextAreaElement|null>(null),closeRef=useRef(onClose),noticeRef=useRef(notice),countRef=useRef(onCount)
 closeRef.current=onClose;noticeRef.current=notice;countRef.current=onCount
 const ids=[...new Set([...root.rows,...Object.values(threads).flatMap(t=>t.rows)].map(c=>c.user_id))].slice(0,200)
 const decorations=useCosmeticNames(ids,ids.length>0)
 function updateTotal(n:number){if(!mounted.current)return;setTotal(n);countRef.current?.(n)}
 function setPage(key:string|null,fn:(p:Page)=>Page){if(key)setThreads(prev=>({...prev,[key]:fn(prev[key]||empty())}));else setRoot(fn)}
 async function load(key:string|null,before:string|null=null){
  const requestKey='page:'+(key||'root');requests.current.get(requestKey)?.abort();const controller=new AbortController();requests.current.set(requestKey,controller)
  setPage(key,p=>({...p,loading:true,error:false}))
  try{const next=await commentPage(reelId,key,before,controller.signal);if(!mounted.current||controller.signal.aborted)return
   setPage(key,p=>({rows:before?merge(p.rows,next.rows):next.rows,hasMore:next.has_more,loading:false,error:false}));updateTotal(next.total)
  }catch(e){if(mounted.current&&!controller.signal.aborted)setPage(key,p=>({...p,loading:false,error:true}))}
  finally{if(requests.current.get(requestKey)===controller)requests.current.delete(requestKey)}
 }
 useEffect(()=>{mounted.current=true;void load(null);return()=>{mounted.current=false;for(const c of requests.current.values())c.abort();requests.current.clear();sendLock.current=false}},[reelId])
 useEffect(()=>registerMobileBack(()=>{if(report){setReport(null);return true}if(reply){setReply(null);requestId.current=null;return true}closeRef.current();return true},95),[report,reply])
 function showReplies(id:string){if(expanded.includes(id)){setExpanded(p=>p.filter(x=>x!==id));return}setExpanded(p=>[...p,id]);if(!threads[id])void load(id)}
 function startReply(c:ReelComment){setReply(c);requestId.current=null;field.current?.focus()}
 function setText(v:string){setBody(v);requestId.current=null}
 function patch(c:ReelComment){setPage(c.root_id,p=>({...p,rows:merge(p.rows,[c])}))}
 async function send(){
  if(sendLock.current||!body.trim())return
  sendLock.current=true;setSending(true)
  if(!requestId.current)requestId.current=crypto.randomUUID()
  const controller=new AbortController();requests.current.set('send',controller);const parent=reply
  try{const c=await commentCreate(reelId,body.trim(),requestId.current,parent?.id??null,controller.signal);if(!mounted.current||controller.signal.aborted)return
   if(c.root_id){setExpanded(p=>p.includes(c.root_id!)?p:[...p,c.root_id!]);await load(c.root_id)}
   await load(null);if(!mounted.current||controller.signal.aborted)return
   setBody('');setReply(null);requestId.current=null
  }catch(e){if(mounted.current&&!controller.signal.aborted)noticeRef.current(commentError(e))}
  finally{if(mounted.current&&!controller.signal.aborted)setSending(false);sendLock.current=false;if(requests.current.get('send')===controller)requests.current.delete('send')}
 }
 async function act(c:ReelComment,action:'like'|'delete'|'report'){
  if(requests.current.has(c.id))return
  if(action==='delete'&&!window.confirm(c.root_id?'حذف ردك؟':'حذف تعليقك وإخفاء سلسلة الردود؟'))return
  const controller=new AbortController();requests.current.set(c.id,controller);setBusy(p=>[...p,c.id])
  try{
   if(action==='like'){const row=await commentLike(reelId,c.id,!c.liked,controller.signal);if(mounted.current&&!controller.signal.aborted)patch(row)}
   else if(action==='delete'){await commentDelete(reelId,c.id,controller.signal);if(!mounted.current||controller.signal.aborted)return
    if(reply?.id===c.id||reply?.root_id===c.id){setReply(null);requestId.current=null}
    setPage(c.root_id,p=>({...p,rows:p.rows.filter(r=>r.id!==c.id)}));if(c.root_id)void load(c.root_id);else setExpanded(p=>p.filter(v=>v!==c.id));void load(null);noticeRef.current('تم الحذف.')}
   else{if(reason.trim().length<2)return;await commentReport(reelId,c.id,reason.trim(),controller.signal);if(mounted.current&&!controller.signal.aborted){setReport(null);setReason('');noticeRef.current('تم إرسال البلاغ.')}}
  }catch(e){if(mounted.current&&!controller.signal.aborted)noticeRef.current(commentError(e))}
  finally{if(requests.current.get(c.id)===controller)requests.current.delete(c.id);if(mounted.current&&!controller.signal.aborted)setBusy(p=>p.filter(x=>x!==c.id))}
 }
 function row(c:ReelComment){const disabled=busy.includes(c.id);return <article key={c.id} className={'erc-row'+(c.root_id?' erc-child':'')}>
 <button type="button" className="erc-avatar" aria-label={'ملف '+c.display_name} onClick={()=>onProfile?.(c.user_id)} disabled={!onProfile}><CosmeticFrame decoration={decorations[c.user_id]}><ChromeAvatar name={c.display_name} src={imageUrl(c.avatar_url)}/></CosmeticFrame></button>
 <div className="erc-text"><div className="erc-name"><AccountName userId={c.user_id} name={c.display_name} decoration={decorations[c.user_id]} size={13}/><small>{dateLabel(c.created_at)}</small></div>
 {c.parent_name&&<small className="erc-parent">رد على {c.parent_name}</small>}<p>{c.content}</p>
 <div className="erc-tools"><button type="button" onClick={()=>startReply(c)}><MessageCircle size={13}/> رد</button>{c.user_id===uid?<button type="button" disabled={disabled} onClick={()=>void act(c,'delete')}><Trash2 size={13}/> حذف</button>:<button type="button" disabled={disabled} onClick={()=>{setReport(c);setReason('')}}><Flag size={13}/> إبلاغ</button>}</div>
 </div>
 <div className="erc-like-group"><button type="button" className={'erc-heart'+(c.liked?' liked':'')} aria-label={c.liked?'إلغاء إعجاب التعليق':'إعجاب بالتعليق'} aria-pressed={c.liked} disabled={disabled} onClick={()=>void act(c,'like')}><Heart size={21} fill={c.liked?'currentColor':'none'}/></button>{onOpenLikers?<button type="button" className="erc-likers-count" aria-label="عرض المعجبين بالتعليق" onClick={()=>onOpenLikers(c.id)}>{c.likes_count}</button>:<small>{c.likes_count}</small>}</div>
 </article>}
 return <div className="erc-backdrop" onClick={e=>{if(e.target===e.currentTarget)onClose()}}>
 <section className="erc-panel" role="dialog" aria-label="تعليقات الريل" aria-modal="true" dir="rtl">
 <header className="erc-header"><button type="button" aria-label="إغلاق التعليقات" onClick={onClose}><ArrowRight size={24}/></button><strong>التعليقات {total!==null?'('+total+')':''}</strong><button type="button" aria-label="تحديث التعليقات" disabled={root.loading} onClick={()=>void load(null)}><RefreshCw size={20}/></button></header>
 <div className="erc-list">{root.rows.map(c=><div key={c.id} className="erc-thread">{row(c)}{(c.replies_count>0||expanded.includes(c.id))&&<button type="button" className="erc-toggle" onClick={()=>showReplies(c.id)}>{expanded.includes(c.id)?<ChevronUp size={15}/>:<ChevronDown size={15}/>} {expanded.includes(c.id)?'إخفاء الردود':'عرض الردود ('+c.replies_count+')'}</button>}
 {expanded.includes(c.id)&&<div className="erc-children">{threads[c.id]?.rows.map(row)}{threads[c.id]?.error&&<button type="button" className="erc-more" onClick={()=>void load(c.id)}>تعذر تحميل الردود. إعادة المحاولة</button>}{threads[c.id]?.loading&&<p role="status">جاري تحميل الردود…</p>}{threads[c.id]?.hasMore&&!threads[c.id]?.loading&&<button type="button" className="erc-more" onClick={()=>void load(c.id,threads[c.id].rows.at(-1)?.id??null)}>عرض المزيد من الردود</button>}</div>}
 </div>)}
 {root.error&&<button className="erc-more" type="button" onClick={()=>void load(null)}>تعذر تحميل التعليقات. إعادة المحاولة</button>}
 {root.loading&&<p className="erc-empty" role="status">جاري تحميل التعليقات…</p>}
 {!root.loading&&!root.error&&root.rows.length===0&&<p className="erc-empty">لا توجد تعليقات بعد. ابدأ الحوار!</p>}
 {root.hasMore&&!root.loading&&<button type="button" className="erc-more" onClick={()=>void load(null,root.rows.at(-1)?.id??null)}>عرض المزيد</button>}
 </div>
 <footer className="erc-compose">{reply&&<div className="erc-replying">الرد على {reply.display_name}<button type="button" aria-label="إلغاء الرد" onClick={()=>{setReply(null);requestId.current=null}}><X size={17}/></button></div>}
 <form onSubmit={e=>{e.preventDefault();void send()}}><StableTextarea ref={field} rows={2} aria-label="كتابة تعليق" placeholder={reply?'اكتب ردك…':'اكتب تعليقاً…'} value={body} disabled={sending} maxLength={1500} onChange={e=>setText(e.target.value)}/><button type="submit" aria-label="إرسال التعليق" disabled={sending||!body.trim()}><Send size={22}/></button></form></footer>
 {report&&<div className="erc-report"><form onSubmit={e=>{e.preventDefault();void act(report,'report')}}><strong>الإبلاغ عن التعليق</strong><StableTextarea aria-label="سبب البلاغ" value={reason} maxLength={500} onChange={e=>setReason(e.target.value)} rows={3} placeholder="سبب البلاغ"/><div><button type="button" onClick={()=>setReport(null)}>إلغاء</button><button type="submit" disabled={busy.includes(report.id)||reason.trim().length<2}>إرسال البلاغ</button></div></form></div>}
 </section></div>
}

import {useEffect,useRef,useState} from 'react'
import {StableTextarea} from './StableField'
import {AccountName,useCosmeticNames} from './StudentCosmetics'
import {ChromeAvatar} from './StudentChrome'
import {imageUrl} from './productionClient'
import {searchPeople,type SearchPerson} from './originalSearchApi'
import {mentionAt,replaceMention,type MentionToken} from './commentMentions'

export default function CommentMentionBox({uid,value,onChange,enabled,busy}:{uid:string;value:string;onChange:(s:string)=>void;enabled:boolean;busy:boolean}){
 const input=useRef<HTMLTextAreaElement>(null),[token,setToken]=useState<MentionToken|null>(null),[rows,setRows]=useState<SearchPerson[]>([]),[loading,setLoading]=useState(false),[error,setError]=useState(false),[searched,setSearched]=useState('')
 const changeRef=useRef(onChange);changeRef.current=onChange
 const decorations=useCosmeticNames(rows.map(p=>p.id),enabled)
 const query=enabled?token?.query??'':''
 useEffect(()=>{setRows([]);setSearched('');setError(false);if(!query){setLoading(false);return}let live=true;const abort=new AbortController();setLoading(true)
 const timer=window.setTimeout(()=>{void searchPeople(query,abort.signal).then(results=>{if(live){setSearched(query);setRows(results.filter(p=>p.id!==uid&&!!p.username&&/^[A-Za-z0-9_.]{1,64}$/.test(p.username)).slice(0,8))}}).catch(()=>{if(live&&!abort.signal.aborted)setError(true)}).finally(()=>{if(live)setLoading(false)})},100)
 return()=>{live=false;clearTimeout(timer);abort.abort()}
 },[query,uid,enabled])
 useEffect(()=>{if(!value||!enabled){setToken(null);setRows([])}},[value,enabled])
 function inspect(el:HTMLTextAreaElement){if(enabled&&!busy)setToken(mentionAt(el.value,el.selectionStart??el.value.length))}
 function select(person:SearchPerson){const el=input.current;if(!el||!person.username||busy||searched!==query)return
  const current=mentionAt(el.value,el.selectionStart??el.value.length);if(!current||current.query!==query)return
  const next=replaceMention(el.value,current,person.username);if(!next||next.value.length>1500)return
  // Deliberate DOM replacement, not an IME rerender. Preserve text and caret.
  el.value=next.value;changeRef.current(next.value);setToken(null);setRows([]);el.focus();el.setSelectionRange(next.caret,next.caret)
 }
 return <div className="co-mention-box">
 {enabled&&token&&query&&<div className="co-mention-results" role="listbox" aria-label="اقتراحات المنشن">{loading||searched!==query&&!error?<small role="status">جاري البحث…</small>:error?<small>تعذر البحث، حاول مجدداً.</small>:!rows.length?<small>لا توجد حسابات مطابقة.</small>:rows.map(p=><button type="button" role="option" aria-selected={false} key={p.id} disabled={busy} onPointerDown={e=>e.preventDefault()} onClick={()=>select(p)}><ChromeAvatar name={p.full_name||p.username||'S'} src={imageUrl(p.avatar_url)}/><span><strong><AccountName userId={p.id} name={p.full_name||p.username||'مستخدم'} decoration={decorations[p.id]} person={p} size={13}/></strong><small dir="ltr">@{p.username}</small></span></button>)}</div>}
 <StableTextarea ref={input} aria-label="نص التعليق" aria-autocomplete={enabled?'list':'none'} value={value} maxLength={1500} rows={2} placeholder="اكتب تعليقاً…" onInput={e=>{changeRef.current(e.currentTarget.value);inspect(e.currentTarget)}} onSelect={e=>inspect(e.currentTarget)} onClick={e=>inspect(e.currentTarget)} onCompositionEnd={e=>inspect(e.currentTarget)} onKeyDown={e=>{if(e.key==='Escape')setToken(null)}}/>
 </div>
}

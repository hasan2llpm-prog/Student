import {useEffect,useRef,useState} from 'react'
import {ArrowRight,Heart,RefreshCw,ChevronLeft} from 'lucide-react'
import {AccountName,CosmeticFrame,useCosmeticNames} from './StudentCosmetics'
import {ChromeAvatar} from './StudentChrome'
import {imageUrl} from './productionClient'
import {registerMobileBack} from './mobileBack'
import {reelLikersPage,type ReelLiker} from './reelLikersApi'
import './reel-likers.css'
export default function ReelLikers({reelId,commentId=null,onClose,onProfile}:{reelId:string;commentId?:string|null;onClose:()=>void;onProfile?:(id:string)=>void}){
 const [rows,setRows]=useState<ReelLiker[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(false),[more,setMore]=useState(false)
 const live=useRef(false),request=useRef<AbortController|null>(null),cursor=useRef<{at:string;user:string}|null>(null),closeRef=useRef(onClose)
 closeRef.current=onClose
 const decorations=useCosmeticNames(rows.map(r=>r.user_id),rows.length>0)
 async function load(first:boolean){
  if(!first&&request.current)return
  request.current?.abort();const controller=new AbortController();request.current=controller;setLoading(true);setError(false)
  if(first)cursor.current=null
  try{
   const before=cursor.current
   const page=await reelLikersPage(reelId,commentId,before?.at??null,before?.user??null,controller.signal)
   if(!live.current||controller.signal.aborted)return
   setRows(prev=>{const map=new Map((first?[]:prev).map(x=>[x.user_id,x]));page.rows.forEach(row=>map.set(row.user_id,row));return Array.from(map.values())})
   cursor.current=page.has_more&&page.next_at&&page.next_user?{at:page.next_at,user:page.next_user}:null
   setMore(!!cursor.current)
  }catch(e){if(live.current&&!controller.signal.aborted){setError(true);if(first){setRows([]);setMore(false)}}}
  finally{if(request.current===controller){request.current=null;if(live.current&&!controller.signal.aborted)setLoading(false)}}
 }
 useEffect(()=>{live.current=true;setRows([]);setMore(false);void load(true);return()=>{live.current=false;request.current?.abort();request.current=null}},[reelId,commentId])
 useEffect(()=>registerMobileBack(()=>{closeRef.current();return true},110),[])
 return <div className="erl-backdrop" dir="rtl" onClick={e=>{if(e.target===e.currentTarget)onClose()}}><section className="erl-panel" role="dialog" aria-modal="true" aria-label={commentId?'المعجبون بالتعليق':'المعجبون بالريل'}>
 <header><button type="button" aria-label="إغلاق المعجبين" onClick={onClose}><ArrowRight size={24}/></button><strong><Heart size={17}/> {commentId?'المعجبون بالتعليق':'المعجبون بالريل'}</strong><button type="button" aria-label="تحديث المعجبين" disabled={loading} onClick={()=>void load(true)}><RefreshCw size={20}/></button></header>
 <div className="erl-list"><small className="erl-note">تظهر الحسابات المتاحة لك فقط.</small>
 {rows.map(r=><button type="button" className="erl-person" key={r.user_id} aria-label={'ملف '+r.display_name} disabled={!onProfile} onClick={()=>onProfile?.(r.user_id)}><CosmeticFrame decoration={decorations[r.user_id]}><ChromeAvatar name={r.display_name} src={imageUrl(r.avatar_url)}/></CosmeticFrame><b><AccountName userId={r.user_id} name={r.display_name} decoration={decorations[r.user_id]} size={15}/></b>{onProfile&&<ChevronLeft size={18}/>}</button>)}
 {!loading&&!error&&rows.length===0&&<p className="erl-empty">لا توجد حسابات معجبة متاحة للعرض.</p>}
 {loading&&<p className="erl-empty" role="status">جاري التحميل…</p>}
 {error&&<button type="button" className="erl-more" onClick={()=>void load(!cursor.current)}>تعذر التحميل، إعادة المحاولة</button>}
 {!loading&&!error&&more&&<button className="erl-more" type="button" onClick={()=>void load(false)}>عرض المزيد</button>}
 </div></section></div>
}

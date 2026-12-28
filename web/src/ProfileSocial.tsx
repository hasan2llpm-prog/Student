import {useEffect,useState,useRef} from 'react'
import {createPortal} from 'react-dom'
import {registerMobileBack} from './mobileBack'
import VerifiedBadge,{type VerificationFields} from './VerifiedBadge'
import {Image,Play,FileText,Share2,Grid3X3,X,Lock,RefreshCw,UserRound} from 'lucide-react'
import {production,rpc,imageUrl} from './productionClient'
import {followChangeEvent} from './followActions'
import './stage-profile.css'
type Post={id:string;content:string|null;media_url:string|null;media_low_url:string|null;media_mime:string|null;post_type:string|null}
type Details={bio?:string|null;school_name?:string|null;university_name?:string|null;university?:string|null;department?:string|null;stage?:string|null}
export type Social={id:string;visible:boolean;postsEnabled:boolean;followers:number|null;following:number|null;hideFollowers:boolean;hideFollowing:boolean;posts:number|null;items:Post[];details:Details|null}
const blank=(id:string):Social=>({id,visible:false,postsEnabled:false,followers:null,following:null,hideFollowers:false,hideFollowing:false,posts:null,items:[],details:null})
export function useProfileSocial(id:string,enabled=true,postsEnabled=true){
 const [state,setState]=useState<Social>(()=>blank(id))
 useEffect(()=>{setState(blank(id));if(!enabled||!id)return;let active=true,revision=0;const controller=new AbortController()
 async function load(){const rev=++revision;try{const visible=await rpc<boolean>('student_preview_community_visible_v1',{p_user:id});if(!active||rev!==revision)return;if(!visible){setState(blank(id));return}
 const allowed=postsEnabled&&await rpc<boolean>('student_preview_community_available_v1').catch(()=>false)
 const queries=[rpc<FollowStats>('student_follow_list_stats_v1',{p_user:id}).catch(()=>null),production.from('profiles').select('bio,school_name,university_name,university,department,stage').eq('id',id).abortSignal(controller.signal).maybeSingle()] as const
 const [stats,details,posts,items]=await Promise.all([...queries,allowed?production.from('posts').select('id',{count:'exact',head:true}).eq('user_id',id).is('deleted_at',null).eq('moderation_status','approved').abortSignal(controller.signal):Promise.resolve(null),allowed?production.from('posts').select('id,content,media_url,media_low_url,media_mime,post_type').eq('user_id',id).is('deleted_at',null).eq('moderation_status','approved').order('created_at',{ascending:false}).limit(24).abortSignal(controller.signal):Promise.resolve(null)] as const)
 if(active&&rev===revision)setState({id,visible:true,postsEnabled:allowed,followers:stats?.visible?stats.followers:null,following:stats?.visible?stats.following:null,hideFollowers:stats?.hide_followers===true,hideFollowing:stats?.hide_following===true,posts:posts&&!posts.error?posts.count:null,items:items&&!items.error?items.data as Post[]:[],details:details.error?null:details.data})
 }catch{if(active&&rev===revision)setState(blank(id))}}
 void load();window.addEventListener('focus',load);window.addEventListener(followChangeEvent,load)
 return()=>{active=false;controller.abort();window.removeEventListener('focus',load);window.removeEventListener(followChangeEvent,load)}},[id,enabled,postsEnabled])
 return state.id===id?state:blank(id)
}
type FollowKind='followers'|'following'
type FollowStats={visible:boolean;followers:number;following:number;hide_followers:boolean;hide_following:boolean}
type FollowPerson=VerificationFields&{id:string;full_name:string|null;username:string|null;avatar_url:string|null}
type FollowPage={visible:boolean;hidden:boolean;items:FollowPerson[];next_offset:number|null}
const listName=(kind:FollowKind)=>kind==='followers'?'المتابعون':'المتابَعون'
function FollowList({id,kind,owner,onClose,onProfile}:{id:string;kind:FollowKind;owner:boolean;onClose:()=>void;onProfile:(id:string)=>void}){
 const [page,setPage]=useState<FollowPage|null>(null),[busy,setBusy]=useState(false),[saving,setSaving]=useState(false),[error,setError]=useState(''),[retry,setRetry]=useState(0)
 const active=useRef(true),stamp=useRef(0),saveLock=useRef(false),closeRef=useRef<HTMLButtonElement>(null)
 async function load(offset=0){const request=++stamp.current;setBusy(true);setError('');try{
  const next=await rpc<FollowPage>('student_follow_list_page_v1',{p_user:id,p_kind:kind,p_offset:offset,p_limit:30})
  if(!active.current||request!==stamp.current)return
  setPage(old=>({...next,items:offset&&old&&next.visible?[...old.items,...next.items.filter(p=>!old.items.some(o=>o.id===p.id))]:next.items}))
 }catch{if(active.current&&request===stamp.current)setError('تعذر تحميل القائمة. حاول مجدداً.')}
 finally{if(active.current&&request===stamp.current)setBusy(false)}}
 useEffect(()=>{active.current=true;setPage(null);void load();return()=>{active.current=false;stamp.current++}},[id,kind,retry])
 useEffect(()=>{closeRef.current?.focus();return registerMobileBack(()=>{onClose();return true},80)},[onClose])
 useEffect(()=>{const onEscape=(e:KeyboardEvent)=>{if(e.key==='Escape')onClose()};window.addEventListener('keydown',onEscape);return()=>window.removeEventListener('keydown',onEscape)},[onClose])
 async function toggle(){if(!owner||!page?.visible||saveLock.current)return;const hidden=!page.hidden;saveLock.current=true;setSaving(true);setError('');try{
  const result=await rpc<FollowStats>('student_follow_list_privacy_v1',{p_kind:kind,p_hidden:hidden})
  if(!result.visible||result[kind==='followers'?'hide_followers':'hide_following']!==hidden)throw Error('not saved')
  if(active.current)setPage(old=>old?{...old,hidden}:old)
  window.dispatchEvent(new Event(followChangeEvent))
 }catch{if(active.current)setError('تعذر حفظ خصوصية القائمة. حاول مجدداً.')}
 finally{saveLock.current=false;if(active.current)setSaving(false)}}
 return createPortal(<div className="pf-follow-overlay" dir="rtl" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><section className="pf-follow-panel" role="dialog" aria-modal="true" aria-label={listName(kind)}><header><h2>{listName(kind)}</h2><button ref={closeRef} type="button" aria-label="إغلاق القائمة" onClick={onClose}><X size={22}/></button></header>
 {owner&&page?.visible&&<div className="pf-follow-privacy"><span><strong><Lock size={15}/> إخفاء القائمة عن الآخرين</strong><small>تبقى القائمة مرئية لك دائماً.</small></span><button type="button" role="switch" aria-label="إخفاء القائمة عن الآخرين" aria-checked={page.hidden} disabled={saving} onClick={()=>void toggle()}><i/></button></div>}
 {error&&<p className="pf-follow-message" role="alert">{error} <button type="button" onClick={()=>setRetry(x=>x+1)}><RefreshCw size={15}/> إعادة المحاولة</button></p>}
 {busy&&!page?<p className="pf-follow-message" role="status">جاري تحميل القائمة…</p>:page&&!page.visible?<p className="pf-follow-message"><Lock size={18}/>{page.hidden?'هذه القائمة مخفية عن الآخرين.':'هذه القائمة غير متاحة حالياً.'}</p>:page?.visible?<div className="pf-follow-rows">{page.items.length? page.items.map(person=><button type="button" key={person.id} className="pf-follow-person" onClick={()=>{onClose();onProfile(person.id)}}><span className="pf-follow-avatar">{person.avatar_url&&imageUrl(person.avatar_url)?<img src={imageUrl(person.avatar_url)} alt="" loading="lazy" onError={e=>{e.currentTarget.hidden=true}}/>:<UserRound size={22}/>}</span><span><strong>{person.full_name||person.username||'مستخدم Student'} <VerifiedBadge person={person}/></strong>{person.username&&<small dir="ltr">@{person.username}</small>}</span></button>):<p className="pf-follow-message">لا توجد حسابات في القائمة.</p>}{page.next_offset!==null&&<button type="button" className="pf-follow-more" disabled={busy} onClick={()=>void load(page.next_offset!)}>{busy?'جاري التحميل…':'عرض المزيد'}</button>}</div>:null}
 </section></div>,document.body)
}
export function ProfileStats({social,owner=false,onProfile}:{social:Social;owner?:boolean;onProfile?:(id:string)=>void}){
 const [kind,setKind]=useState<FollowKind|null>(null)
 useEffect(()=>setKind(null),[social.id])
 return <><div className="pf-stat-grid" aria-label="إحصاءات الحساب"><div><strong>{social.posts??'—'}</strong><small>المنشورات</small></div>{(['followers','following'] as const).map(k=>{const hidden=k==='followers'?social.hideFollowers:social.hideFollowing;const contents=<><strong>{social[k]??'—'}</strong><small>{listName(k)}{hidden&&<Lock size={11} aria-label="مخفية"/>}</small></>;return onProfile&&social.visible?<button type="button" className="pf-follow-stat" key={k} aria-label={'عرض '+listName(k)} onClick={()=>setKind(k)}>{contents}</button>:<div key={k}>{contents}</div>})}</div>{kind&&onProfile&&<FollowList key={social.id+kind} id={social.id} kind={kind} owner={owner} onClose={()=>setKind(null)} onProfile={onProfile}/>}</>
}
export function ProfileEducation({details}:{details:Details|null}){if(!details)return null;const lines=[details.school_name,details.university_name||details.university,[details.department,details.stage].filter(Boolean).join(' · ')].filter(Boolean);return <div className="pf-education">{lines.map((x,i)=><div key={i}>{x}</div>)}{details.bio&&<p>{details.bio}</p>}</div>}
export function ProfileShare({id,notice}:{id:string;notice:(s:string)=>void}){async function share(){const url='https://student-b1v.pages.dev/?profile='+encodeURIComponent(id);try{if(navigator.share){await navigator.share({title:'Student',url});return}await navigator.clipboard.writeText(url);notice('تم نسخ رابط الملف الشخصي')}catch(e){if((e as Error)?.name!=='AbortError')notice('تعذرت مشاركة الرابط')}}return <button type="button" className="pf-share" onClick={()=>void share()}><Share2 size={15}/> مشاركة الملف</button>}
export function ProfilePosts({social,onPost}:{social:Social;onPost?:(id:string)=>void}){if(!social.visible||!social.postsEnabled||!onPost)return null;return <section className="pf-posts"><h3><Grid3X3 size={16}/> المنشورات</h3>{social.items.length?<div className="pf-post-grid">{social.items.map(p=>{const video=p.media_mime?.startsWith('video/')||p.post_type==='video',src=!video&&imageUrl(p.media_low_url||p.media_url);return <button type="button" key={p.id} aria-label="فتح المنشور" onClick={()=>onPost(p.id)}>{src?<img alt="صورة المنشور" loading="lazy" src={src} onError={e=>{e.currentTarget.hidden=true}}/>:video?<Play size={20}/>:<FileText size={20}/>}<span>{p.content|| (video?'فيديو':src?'صورة':'منشور')}</span></button>})}</div>:social.posts===0?<p>لا توجد منشورات بعد</p>:null}</section>}

import {useEffect,useState} from 'react'
import {Image,Play,FileText,Share2,Grid3X3} from 'lucide-react'
import {production,rpc,imageUrl} from './productionClient'
import {followChangeEvent} from './followActions'
import './stage-profile.css'
type Post={id:string;content:string|null;media_url:string|null;media_low_url:string|null;media_mime:string|null;post_type:string|null}
type Details={bio?:string|null;school_name?:string|null;university_name?:string|null;university?:string|null;department?:string|null;stage?:string|null}
export type Social={id:string;visible:boolean;postsEnabled:boolean;followers:number|null;following:number|null;posts:number|null;items:Post[];details:Details|null}
const blank=(id:string):Social=>({id,visible:false,postsEnabled:false,followers:null,following:null,posts:null,items:[],details:null})
export function useProfileSocial(id:string,enabled=true,postsEnabled=true){
 const [state,setState]=useState<Social>(()=>blank(id))
 useEffect(()=>{setState(blank(id));if(!enabled||!id)return;let active=true,revision=0;const controller=new AbortController()
 async function load(){const rev=++revision;try{const visible=await rpc<boolean>('student_preview_community_visible_v1',{p_user:id});if(!active||rev!==revision)return;if(!visible){setState(blank(id));return}
 const allowed=postsEnabled&&await rpc<boolean>('student_preview_community_available_v1').catch(()=>false)
 const queries=[production.from('follows').select('*',{count:'exact',head:true}).eq('following_id',id).abortSignal(controller.signal),production.from('follows').select('*',{count:'exact',head:true}).eq('follower_id',id).abortSignal(controller.signal),production.from('profiles').select('bio,school_name,university_name,university,department,stage').eq('id',id).abortSignal(controller.signal).maybeSingle()] as const
 const [followers,following,details,posts,items]=await Promise.all([...queries,allowed?production.from('posts').select('id',{count:'exact',head:true}).eq('user_id',id).is('deleted_at',null).eq('moderation_status','approved').abortSignal(controller.signal):Promise.resolve(null),allowed?production.from('posts').select('id,content,media_url,media_low_url,media_mime,post_type').eq('user_id',id).is('deleted_at',null).eq('moderation_status','approved').order('created_at',{ascending:false}).limit(24).abortSignal(controller.signal):Promise.resolve(null)] as const)
 if(active&&rev===revision)setState({id,visible:true,postsEnabled:allowed,followers:followers.error?null:followers.count,following:following.error?null:following.count,posts:posts&&!posts.error?posts.count:null,items:items&&!items.error?items.data as Post[]:[],details:details.error?null:details.data})
 }catch{if(active&&rev===revision)setState(blank(id))}}
 void load();window.addEventListener('focus',load);window.addEventListener(followChangeEvent,load)
 return()=>{active=false;controller.abort();window.removeEventListener('focus',load);window.removeEventListener(followChangeEvent,load)}},[id,enabled,postsEnabled])
 return state.id===id?state:blank(id)
}
export function ProfileStats({social}:{social:Social}){return <div className="pf-stat-grid" aria-label="إحصاءات الحساب">{[['المنشورات',social.posts],['المتابعون',social.followers],['المتابَعون',social.following]].map(([label,count])=><div key={label}><strong>{count??'—'}</strong><small>{label}</small></div>)}</div>}
export function ProfileEducation({details}:{details:Details|null}){if(!details)return null;const lines=[details.school_name,details.university_name||details.university,[details.department,details.stage].filter(Boolean).join(' · ')].filter(Boolean);return <div className="pf-education">{lines.map((x,i)=><div key={i}>{x}</div>)}{details.bio&&<p>{details.bio}</p>}</div>}
export function ProfileShare({id,notice}:{id:string;notice:(s:string)=>void}){async function share(){const url='https://student-b1v.pages.dev/?profile='+encodeURIComponent(id);try{if(navigator.share){await navigator.share({title:'Student',url});return}await navigator.clipboard.writeText(url);notice('تم نسخ رابط الملف الشخصي')}catch(e){if((e as Error)?.name!=='AbortError')notice('تعذرت مشاركة الرابط')}}return <button type="button" className="pf-share" onClick={()=>void share()}><Share2 size={15}/> مشاركة الملف</button>}
export function ProfilePosts({social,onPost}:{social:Social;onPost?:(id:string)=>void}){if(!social.visible||!social.postsEnabled||!onPost)return null;return <section className="pf-posts"><h3><Grid3X3 size={16}/> المنشورات</h3>{social.items.length?<div className="pf-post-grid">{social.items.map(p=>{const video=p.media_mime?.startsWith('video/')||p.post_type==='video',src=!video&&imageUrl(p.media_low_url||p.media_url);return <button type="button" key={p.id} aria-label="فتح المنشور" onClick={()=>onPost(p.id)}>{src?<img alt="صورة المنشور" loading="lazy" src={src} onError={e=>{e.currentTarget.hidden=true}}/>:video?<Play size={20}/>:<FileText size={20}/>}<span>{p.content|| (video?'فيديو':src?'صورة':'منشور')}</span></button>})}</div>:social.posts===0?<p>لا توجد منشورات بعد</p>:null}</section>}

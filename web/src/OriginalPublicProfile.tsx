import {useProfileSocial,ProfileStats,ProfileEducation,ProfileShare,ProfilePosts} from './ProfileSocial'
import {AccountName,useCosmeticNames,ProfileAccent,CosmeticFrame} from './StudentCosmetics'
import {useEffect,useState} from 'react'
import {MessageCircle,CalendarDays} from 'lucide-react'
import {ChromeAvatar} from './StudentChrome'
import {production,imageUrl} from './productionClient'
import {type VerificationFields} from './VerifiedBadge'
import {useVerificationXpProfile,VerificationLevel,joinedDate} from './VerificationXpProfile'
import FollowBackButton from './FollowBackButton'
import {getFollowStatus} from './followActions'
import './original-search.css'
import {isEducationalBot} from './educationBots'
import EducationBotFollowRequest from './EducationBotFollowRequest'
type PublicPerson=VerificationFields&{id:string;full_name:string|null;username:string|null;avatar_url:string|null;governorate:string|null;account_status:string|null}
export default function OriginalPublicProfile({uid,id,allowMessages,notice,onMessage,postsEnabled=true,onPost,onProfile}:{uid:string;id:string;allowMessages:boolean;notice:(s:string)=>void;onMessage:(peer:string)=>Promise<void>;postsEnabled?:boolean;onPost?:(id:string)=>void;onProfile?:(id:string)=>void}){
 const [person,setPerson]=useState<PublicPerson|null>(null),[loading,setLoading]=useState(true),[retry,setRetry]=useState(0),[busy,setBusy]=useState(false)
 const social=useProfileSocial(id,!!person&&person.id===id,postsEnabled)
 const bot=isEducationalBot(person),xp=useVerificationXpProfile(person?.id===id&&!bot?id:undefined),joined=joinedDate(xp),decoration=useCosmeticNames([person?.id],!!person)[id]
 useEffect(()=>{
  const controller=new AbortController();let active=true
  setPerson(null);setLoading(true)
  void(async()=>{
   // Confirm both parties are not blocked, and fetch precisely the selected ID under RLS.
   if(await getFollowStatus(id)==='blocked')return
   if(!active)return
   const r=await production.from('profiles').select('id,full_name,username,avatar_url,governorate,account_status,is_verified,verification_color,role').eq('id',id).abortSignal(controller.signal).maybeSingle()
   if(r.error)throw r.error
   if(active&&r.data?.id===id)setPerson(r.data as PublicPerson)
  })().catch(()=>{}).finally(()=>{if(active)setLoading(false)})
  return()=>{active=false;controller.abort()}
 },[uid,id,retry])
 if(loading)return <p className="os-status" role="status">جاري فتح الملف الشخصي…</p>
 if(!person||person.id!==id)return <p className="os-status" role="status">هذا الحساب غير متاح حالياً.<button type="button" onClick={()=>setRetry(x=>x+1)}>إعادة المحاولة</button></p>
 const name=person.full_name||person.username||'مستخدم'
 return <section className="pf-account-layout pf-public-profile" dir="rtl" aria-label="الملف الشخصي"><section className="pf-page pf-social-page"><ProfileAccent decoration={decoration}><div className="pf-profile-top"><strong dir="ltr">@{person.username||'Student'}</strong></div><div className="pf-social-hero"><div className="pf-social-person"><CosmeticFrame decoration={decoration}><ChromeAvatar name={name} src={imageUrl(person.avatar_url)}/></CosmeticFrame><h2><AccountName userId={person.id} name={name} decoration={decoration} person={person}/>{!bot&&<VerificationLevel xp={xp}/>}</h2></div><ProfileStats social={social} owner={person.id===uid} onProfile={onProfile}/></div><div className="pf-social-bio"><p>{bot?'حساب تعليمي آلي (ليس شخصاً حقيقياً)':person.role==='teacher'?'مدرس':person.role==='admin'?'الإدارة':'طالب'}{person.account_status==='private'?' · حساب خاص':person.governorate?' · '+person.governorate:''}</p><ProfileEducation details={social.details}/>{!bot&&joined&&<small className="vc-joined-date"><CalendarDays size={14}/> تاريخ الانضمام: {joined}</small>}</div></ProfileAccent><div className="pf-social-controls">{person.id!==uid&&<div className="pf-peer-actions"><FollowBackButton me={uid} peer={id} notice={notice} label="متابعة"/>{bot&&<EducationBotFollowRequest me={uid} peer={id} notice={notice}/>}{allowMessages&&!bot&&<button type="button" disabled={busy} onClick={()=>{setBusy(true);void onMessage(id).finally(()=>setBusy(false))}}><MessageCircle size={18}/> مراسلة</button>}</div>}{bot&&<p>ينشر مفردات وتمارين من قاموس Student. لطلب معنى كلمة، انشر سؤالاً عاماً بصيغة <b dir="ltr">#سؤال_البوت example</b>. الردود آلية ومحدودة.</p>}<ProfileShare id={id} notice={notice}/></div><ProfilePosts social={social} onPost={onPost}/></section></section>
}

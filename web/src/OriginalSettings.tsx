import {useEffect,useRef,useState,type ReactNode} from 'react'
import {ArrowRight,Bell,Check,ChevronLeft,Clock3,KeyRound,Lock,LogOut,Mail,Monitor,Moon,RefreshCw,Shield,Sun,UserRound} from 'lucide-react'
import {isNative} from './mobileRuntime'
import {registerMobileBack} from './mobileBack'
import {getStoredTheme,setStoredTheme,readAccountPreferences,changePrivacy,changeDailyReminder,changeRoomInvites,changePrivateMessagePreviews,readPhonePush,changePhonePush,sendOwnPasswordReset,readBlockedAccounts,removeOwnBlocks,type ThemeMode,type AccountPreferences,type BlockedAccount} from './originalSettingsApi'
import './original-settings.css'

type Props={uid:string;notice:(s:string)=>void;onProfile:()=>void;onLogout:()=>void|Promise<void>}
type Confirmation={kind:'logout'|'reset'}|{kind:'unblock';person:BlockedAccount}

function Row({icon,label,subtitle,action,extra,danger=false,disabled=false}:{icon:ReactNode;label:string;subtitle?:string;action?:()=>void;extra?:ReactNode;danger?:boolean;disabled?:boolean}){
 const content=<><span className="os-icon">{icon}</span><span className="os-row-text"><strong>{label}</strong>{subtitle&&<small>{subtitle}</small>}</span>{extra||action&&<ChevronLeft size={16} className="os-chevron"/>}</>
 const cls='os-row'+(danger?' os-danger':'')
 return action?<button type="button" className={cls} disabled={disabled} onClick={action}>{content}</button>:<div className={cls}>{content}</div>
}
function Switch({value,label,disabled,onChange}:{value:boolean;label:string;disabled?:boolean;onChange:(v:boolean)=>void}){return <button type="button" role="switch" aria-label={label} aria-checked={value} disabled={disabled} onClick={()=>onChange(!value)} className={'os-switch'+(value?' active':'')}><span/></button>}
const themes:{value:ThemeMode;title:string;icon:typeof Sun}[]=[{value:'light',title:'فاتح',icon:Sun},{value:'dark',title:'داكن',icon:Moon},{value:'system',title:'تلقائي',icon:Monitor}]
const errorText=(e:unknown,fallback:string)=>e instanceof Error&&/[\u0600-\u06ff]/.test(e.message)?e.message:fallback
function BlockAvatar({person}:{person:BlockedAccount}){const [failed,setFailed]=useState(false);useEffect(()=>setFailed(false),[person.avatar]);return <span className="os-avatar" aria-hidden="true">{person.avatar&&!failed?<img src={person.avatar} alt="" loading="lazy" onError={()=>setFailed(true)}/>:person.name[0]}</span>}

export default function OriginalSettings({uid,notice,onProfile,onLogout}:Props){
 const [theme,setTheme]=useState<ThemeMode>(getStoredTheme),[prefs,setPrefs]=useState<AccountPreferences|null>(null),[prefsError,setPrefsError]=useState(false),[phonePush,setPhonePush]=useState<boolean|null>(null),[pushError,setPushError]=useState(false)
 const [page,setPage]=useState<'root'|'blocks'>('root'),[blocks,setBlocks]=useState<BlockedAccount[]|null>(null),[blockError,setBlockError]=useState(false),[busy,setBusy]=useState<string|null>(null),[confirmation,setConfirmation]=useState<Confirmation|null>(null)
 const live=useRef(false),current=useRef(uid),busyRef=useRef(false),generation=useRef(0)
 current.current=uid
 const load=async()=>{const ticket=++generation.current;setPrefsError(false);try{const p=await readAccountPreferences(uid);if(live.current&&current.current===uid&&generation.current===ticket)setPrefs(p)}catch{if(live.current&&current.current===uid&&generation.current===ticket)setPrefsError(true)}}
 const loadPush=async()=>{setPushError(false);try{const p=await readPhonePush(uid);if(live.current&&current.current===uid)setPhonePush(p)}catch{if(live.current&&current.current===uid)setPushError(true)}}
 const loadBlocks=async()=>{setBlockError(false);try{const b=await readBlockedAccounts(uid);if(live.current&&current.current===uid)setBlocks(b)}catch{if(live.current&&current.current===uid)setBlockError(true)}}
 useEffect(()=>{
   live.current=true;setPrefs(null);setBlocks(null);setPhonePush(null);setBusy(null);setConfirmation(null);setPage('root');busyRef.current=false;void load();void loadPush()
   const refresh=()=>{if(!busyRef.current){void load();void loadPush()}}
   window.addEventListener('online',refresh)
   window.addEventListener('focus',refresh)
   window.addEventListener('student-original-push-ready',refresh)
   return()=>{live.current=false;generation.current++;window.removeEventListener('online',refresh);window.removeEventListener('focus',refresh);window.removeEventListener('student-original-push-ready',refresh)}
 },[uid])
 useEffect(()=>{if(page==='blocks')void loadBlocks()},[page,uid])
 useEffect(()=>registerMobileBack(()=>{if(confirmation&&!busyRef.current){setConfirmation(null);return true}if(page==='blocks'){setPage('root');return true}return false},60),[page,confirmation])

 async function run(key:string,fn:()=>Promise<void>,fallback:string){
   if(busyRef.current)return
   busyRef.current=true;setBusy(key);generation.current++
   try{await fn()}catch(e){if(live.current&&current.current===uid)notice(errorText(e,fallback))}
   finally{if(current.current===uid){busyRef.current=false;if(live.current)setBusy(null)}}
 }
 const chooseTheme=(v:ThemeMode)=>{setTheme(v);setStoredTheme(v)}
 const savePrivacy=(value:boolean)=>void run('privacy',async()=>{const p=await changePrivacy(uid,value?'private':'public');if(live.current&&current.current===uid){setPrefs(old=>old?{...old,privacy:p}:old);notice(p==='private'?'تم جعل الحساب خاصاً':'تم جعل الحساب عاماً')}},'تعذر تغيير الخصوصية.')
 const saveReminder=(v:boolean)=>void run('daily',async()=>{const enabled=await changeDailyReminder(uid,v);if(live.current&&current.current===uid){setPrefs(old=>old?{...old,dailyReminder:enabled}:old);notice(enabled?'تم تفعيل تذكير التعلم اليومي':'تم إيقاف تذكير التعلم اليومي')}},'تعذر حفظ التذكير.')
 const saveRoomInvites=(v:boolean)=>void run('roomInvites',async()=>{const enabled=await changeRoomInvites(uid,v);if(live.current&&current.current===uid){setPrefs(old=>old?{...old,roomInvites:enabled}:old);notice(enabled?'تم تفعيل دعوات الغرف':'تم إيقاف دعوات الغرف')}},'تعذر حفظ دعوات الغرف.')
 const savePreview=(v:boolean)=>void run('message-previews',async()=>{const enabled=await changePrivateMessagePreviews(uid,v);if(live.current&&current.current===uid){setPrefs(old=>old?{...old,privateMessagePreviews:enabled}:old);notice(enabled?'تم تفعيل معاينة الرسائل':'تم إخفاء محتوى واسم مرسل الرسائل من إشعارات الهاتف')}},'تعذر حفظ معاينة الرسائل.')
 const savePush=(v:boolean)=>void run('push',async()=>{try{const enabled=await changePhonePush(uid,v);if(live.current&&current.current===uid){setPhonePush(enabled);notice(enabled?'تم ربط إشعارات الهاتف':'تم إيقاف إشعارات هذا الهاتف')}}finally{await loadPush()}},'تعذر تغيير إشعارات الهاتف.')
 const confirm=()=>{const c=confirmation;if(!c||busyRef.current)return;void run('confirm',async()=>{
    if(c.kind==='logout'){setConfirmation(null);await onLogout();return}
    if(c.kind==='reset'){await sendOwnPasswordReset(uid);if(live.current&&current.current===uid)notice('تم طلب رابط استعادة كلمة المرور. تحقق من بريدك. افتح الرابط في تطبيق Student.')}
    if(c.kind==='unblock'){try{await removeOwnBlocks(uid,c.person);if(live.current&&current.current===uid)notice('تم إلغاء الحظر.')}finally{await loadBlocks()}}
    if(live.current&&current.current===uid)setConfirmation(null)
 },'تعذر تنفيذ الطلب. حاول مجدداً.')}
 const disabled=busy!==null

 return <section className="os-page" dir="rtl">
   {page==='blocks'?<>
     <header className="os-subhead"><button type="button" aria-label="رجوع" onClick={()=>setPage('root')} disabled={disabled}><ArrowRight size={21}/></button><strong>الحسابات المحظورة</strong></header>
     <div className="os-card">{blockError?<div className="os-state"><p>تعذر تحميل الحسابات المحظورة.</p><button type="button" onClick={()=>void loadBlocks()}><RefreshCw size={15}/> إعادة المحاولة</button></div>:blocks===null?<p className="os-state">جارٍ تحميل القائمة…</p>:!blocks.length?<p className="os-state">لا توجد حسابات محظورة.</p>:blocks.map(p=><article className="os-block" key={p.id}><BlockAvatar person={p}/><span className="os-row-text"><strong>{p.name}</strong>{p.username&&<small dir="ltr">@{p.username}</small>}<small>{p.social_blocked&&p.chat_blocked?'المتابعات والمراسلات':p.chat_blocked?'المراسلات':'المتابعات'}</small></span><button className="os-small" type="button" disabled={disabled} onClick={()=>setConfirmation({kind:'unblock',person:p})}>إلغاء الحظر</button></article>)}</div>
   </>:<>
     <section className="os-group"><h2>الحساب</h2><div className="os-card">
       <Row icon={<UserRound size={19}/>} label="الملف الشخصي" subtitle="عرض وتعديل بيانات حسابك" action={onProfile}/>
       {prefs?.email&&<Row icon={<Mail size={19}/>} label="بريد الحساب" subtitle={prefs.email}/>}
       <Row icon={<KeyRound size={19}/>} label="استعادة كلمة المرور" subtitle="إرسال رابط إلى بريد الحساب" action={()=>setConfirmation({kind:'reset'})} disabled={disabled||!prefs?.email}/>
     </div></section>
     <section className="os-group"><h2>المظهر</h2><div className="os-card os-theme-card">
       <div className="os-theme-options" role="group" aria-label="مظهر التطبيق">{themes.map(t=><button key={t.value} type="button" aria-pressed={theme===t.value} className={theme===t.value?'selected':''} onClick={()=>chooseTheme(t.value)}><t.icon size={21}/><span>{t.title}</span>{theme===t.value&&<Check size={13} className="os-theme-check"/>}</button>)}</div>
     </div></section>
     <section className="os-group"><h2>الخصوصية والأمان</h2><div className="os-card">
       <Row icon={<Lock size={19}/>} label="حساب خاص" subtitle="طلبات المتابعة تحتاج موافقتك" extra={prefs?<Switch label="حساب خاص" value={prefs.privacy==='private'} disabled={disabled} onChange={savePrivacy}/>:<span className="os-label">{prefsError?'غير متاح':'…'}</span>}/>
       <Row icon={<Shield size={19}/>} label="الحسابات المحظورة" action={()=>setPage('blocks')} disabled={disabled}/>
     </div></section>
     <section className="os-group"><h2>الإشعارات</h2><div className="os-card">
       <Row icon={<Bell size={19}/>} label="إشعارات الهاتف" subtitle={!isNative?'متاحة في تطبيق الهاتف فقط':pushError?'تعذر التحقق من الحالة':'استقبال التنبيهات خارج التطبيق'} extra={isNative&&phonePush!==null?<Switch label="إشعارات الهاتف" value={phonePush} disabled={disabled} onChange={savePush}/>:isNative?<button className="os-small" type="button" onClick={()=>void loadPush()} disabled={disabled}>التحقق</button>:undefined}/>
       <Row icon={<Clock3 size={19}/>} label="تذكير التعلم اليومي" subtitle="تذكيرك بمواصلة الدراسة" extra={prefs?<Switch label="تذكير التعلم اليومي" value={prefs.dailyReminder} disabled={disabled} onChange={saveReminder}/>:<span className="os-label">{prefsError?'غير متاح':'…'}</span>}/>
       <Row icon={<Bell size={19}/>} label="دعوات الغرف العامة" subtitle="دعوات ممارسة المحادثة بالإنجليزية" extra={prefs?<Switch label="دعوات الغرف العامة" value={prefs.roomInvites} disabled={disabled} onChange={saveRoomInvites}/>:<span className="os-label">{prefsError?'غير متاح':'…'}</span>}/>
       <Row icon={<Lock size={19}/>} label="معاينة الرسائل الخاصة" subtitle="عرض اسم المرسل ونص مختصر في إشعارات الهاتف" extra={prefs?<Switch label="معاينة الرسائل الخاصة" value={prefs.privateMessagePreviews} disabled={disabled} onChange={savePreview}/>:<span className="os-label">{prefsError?'غير متاح':'…'}</span>}/>
       {prefsError&&<div className="os-state"><button type="button" onClick={()=>void load()} disabled={disabled}><RefreshCw size={15}/> إعادة تحميل إعدادات الحساب</button></div>}
     </div></section>
     <section className="os-group"><h2>الجلسة</h2><div className="os-card">
       <Row icon={<LogOut size={19}/>} label="تسجيل الخروج" action={()=>setConfirmation({kind:'logout'})} danger disabled={disabled}/>
     </div></section>
   </>}
   {confirmation&&<div className="os-modal" role="presentation" onClick={()=>{if(!busyRef.current)setConfirmation(null)}}><section className="os-dialog" role="alertdialog" aria-modal="true" aria-label="تأكيد الإجراء" onClick={e=>e.stopPropagation()}>
     <h3>{confirmation.kind==='logout'?'تسجيل الخروج':confirmation.kind==='reset'?'إرسال رابط استعادة كلمة المرور':'إلغاء الحظر'}</h3>
     <p>{confirmation.kind==='logout'?'هل ترغب في تسجيل الخروج من حسابك؟':confirmation.kind==='reset'?'سيُرسل الرابط إلى بريد حسابك المسجّل.':'إلغاء الحظر سيسمح لهذا الحساب بالتفاعل معك وفق إعدادات الخصوصية.'}</p>
     <div><button type="button" className="os-cancel" disabled={disabled} onClick={()=>setConfirmation(null)}>إلغاء</button><button type="button" className={'os-confirm '+(confirmation.kind==='logout'?'danger':'')} disabled={disabled} onClick={confirm}>{disabled?'جارٍ التنفيذ…':confirmation.kind==='logout'?'تسجيل الخروج':confirmation.kind==='reset'?'إرسال الرابط':'إلغاء الحظر'}</button></div>
   </section></div>}
 </section>
}

import {useEffect,useRef,useState} from 'react'
import {StableInput} from './StableField'
import {rpc} from './productionClient'
import {adminError} from './previewAdminApi'

type Props={id:string;username:string|null;notice:(message:string)=>void;onAssigned:(username:string)=>void}
const valid=(v:string)=>/^[a-z0-9_]{3}$/.test(v)
const errorText=(e:unknown)=>{
 const msg=String((e as {message?:string})?.message??'')
 if(msg.includes('username_already_taken')||msg.includes('username_already_reserved')||msg.includes('23505'))return 'هذا الاسم مستخدم أو محجوز مسبقاً.'
 if(msg.includes('username_target_protected'))return 'لا يمكن تعديل اسم هذا الحساب.'
 if(msg.includes('username_invalid'))return 'الاسم يجب أن يتكون من 3 حروف إنجليزية صغيرة أو أرقام أو شرطة سفلية.'
 return adminError(e)
}
export default function AdminShortUsername({id,username,notice,onAssigned}:Props){
 const [open,setOpen]=useState(false),[raw,setRaw]=useState(''),[status,setStatus]=useState<'idle'|'checking'|'available'|'unavailable'>('idle'),[busy,setBusy]=useState(false),[confirming,setConfirming]=useState(false),[error,setError]=useState(''),[checkVersion,setCheckVersion]=useState(0)
 const lock=useRef(false),epoch=useRef(0),confirmRef=useRef<HTMLButtonElement>(null)
 const normalized=raw.trim().toLowerCase()
 useEffect(()=>{
  const token=++epoch.current
  if(!open||!valid(normalized)){setStatus('idle');return}
  setStatus('checking')
  const timer=window.setTimeout(()=>{
   void rpc<boolean>('student_admin_short_username_available_v1',{p_user:id,p_username:normalized}).then(ok=>{
    if(epoch.current===token)setStatus(ok?'available':'unavailable')
   }).catch(e=>{if(epoch.current===token){setStatus('idle');setError(errorText(e))}})
  },250)
  return()=>{window.clearTimeout(timer);epoch.current++}
 },[id,normalized,open,checkVersion])
 useEffect(()=>{if(confirming)confirmRef.current?.focus()},[confirming])
 function close(){if(lock.current)return;setOpen(false);setRaw('');setStatus('idle');setConfirming(false);setError('')}
 function change(value:string){setRaw(value);setStatus('idle');setConfirming(false);setError('')}
 async function assign(){
  if(lock.current||!confirming||status!=='available'||!valid(normalized))return
  lock.current=true;setBusy(true);setError('')
  try{
   const result=await rpc<{username:string;previous_username:string|null;unchanged:boolean}>('student_admin_assign_short_username_v1',{p_user:id,p_username:normalized})
   if(result?.username!==normalized)throw Error('username_assignment_unconfirmed')
   notice('تم منح اسم المستخدم @'+result.username)
   onAssigned(result.username);setOpen(false);setRaw('');setStatus('idle');setConfirming(false)
  }catch(e){setError(errorText(e));setConfirming(false);setStatus('idle');setCheckVersion(v=>v+1)}
  finally{lock.current=false;setBusy(false)}
 }
 if(!open)return <button type="button" className="ad-text" onClick={()=>setOpen(true)}>منح اسم ثلاثي</button>
 return <div className="ad-form" style={{flex:'0 0 100%',minWidth:0}} dir="rtl">
  <strong>منح اسم مستخدم ثلاثي</strong>
  <small>الاسم الحالي: <span dir="ltr">@{username||'—'}</span></small>
  <label>اسم المستخدم الجديد <span dir="ltr">@</span><StableInput dir="ltr" autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={3} value={raw} disabled={busy} onChange={e=>change(e.target.value)} placeholder="abc" aria-label="اسم المستخدم الثلاثي"/></label>
  <small>3 حروف إنجليزية أو أرقام أو شرطة سفلية. الاسم الجديد للدخول، وكلمة المرور والحساب والتقدم تبقى كما هي.</small>
  <small role="status">{status==='checking'?'جارٍ التحقق…':status==='available'?'الاسم متاح':status==='unavailable'?'الاسم غير متاح':raw&&!valid(normalized)?'أدخل 3 أحرف مسموحة.':''}</small>
  {confirming?<div role="group" aria-label="تأكيد منح اسم المستخدم"><p>تأكيد تغيير @{username||'—'} إلى @{normalized}؟ سيُستبدل حجز الاسم الثلاثي السابق لهذا الحساب إن وجد.</p><button ref={confirmRef} type="button" className="ad-primary" disabled={busy||status!=='available'} onClick={()=>void assign()}>{busy?'جارٍ الحفظ…':'تأكيد المنح'}</button><button type="button" className="ad-text" disabled={busy} onClick={()=>setConfirming(false)}>رجوع</button></div>:<button type="button" className="ad-primary" disabled={busy||status!=='available'} onClick={()=>setConfirming(true)}>منح الاسم</button>}
  {error&&<small role="alert">{error}</small>}
  <button type="button" className="ad-text" disabled={busy} onClick={close}>إغلاق</button>
 </div>
}

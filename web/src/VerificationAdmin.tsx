import {StableInput} from './StableField'
import {useEffect,useRef,useState} from 'react'
import type {VerificationFields} from './VerifiedBadge'
import {AccountName,useCosmeticNames} from './StudentCosmetics'
import {rpc} from './productionClient'
import {adminError,subscribeAdmin} from './previewAdminApi'

type Row=VerificationFields&{id:string;full_name:string|null;username:string|null}
const pageSize=30
export default function VerificationAdmin({notice}:{notice:(text:string)=>void}){
 const [query,setQuery]=useState(''),[page,setPage]=useState(0),[rows,setRows]=useState<Row[]>([]),[busy,setBusy]=useState(''),[error,setError]=useState(''),[actionError,setActionError]=useState(''),[loading,setLoading]=useState(true),[target,setTarget]=useState<Row|null>(null),[revision,setRevision]=useState(0)
 const decorations=useCosmeticNames(rows.map(p=>p.id),true)
 const operation=useRef(false),confirmButton=useRef<HTMLButtonElement>(null)
 useEffect(()=>{
  let alive=true,id=0
  const refresh=()=>{
   window.clearTimeout(id)
   id=window.setTimeout(()=>{
    setLoading(true)
    void rpc<Row[]>('student_preview_verification_list_v1',{p_query:query,p_limit:pageSize,p_offset:page*pageSize}).then(data=>{
     if(alive){setRows(data??[]);setError('')}
    }).catch(e=>{if(alive)setError(adminError(e))}).finally(()=>{if(alive)setLoading(false)})
   },180)
  }
  refresh();const stop=subscribeAdmin(refresh)
  return()=>{alive=false;window.clearTimeout(id);stop()}
 },[query,page,revision])
 useEffect(()=>{
  if(target)confirmButton.current?.focus({preventScroll:false})
 },[target?.id])
 function select(p:Row){
  if(operation.current||p.role?.toLowerCase()==='admin')return
  setActionError('');setTarget(p)
 }
 function cancel(){if(!operation.current){setTarget(null);setActionError('')}}
 function changePage(next:number){cancel();setRows([]);setPage(next)}
 async function update(){
  if(!target||operation.current)return
  const current=rows.find(p=>p.id===target.id)
  if(!current||current.role?.toLowerCase()==='admin'){setActionError('الحساب غير متاح للتعديل.');return}
  if((current.is_verified===true)!==(target.is_verified===true)){setActionError('تغيّرت حالة الحساب. ألغِ التأكيد وحاول مجدداً.');return}
  operation.current=true;setBusy(target.id);setActionError('')
  const next=target.is_verified!==true
  try{
   await rpc('student_preview_verification_set_v1',{p_user:target.id,p_verified:next})
   setRows(old=>old.map(p=>p.id===target.id?{...p,is_verified:next,verification_color:next?'blue':null}:p))
   notice(next?'تم توثيق الحساب':'أُلغيت علامة التوثيق')
   setTarget(null);setRevision(n=>n+1)
  }catch(e){const message=adminError(e);setActionError(message);notice(message)}
  finally{operation.current=false;setBusy('')}
 }
 return <section className="va-users" dir="rtl">
  <h3>توثيق الحسابات</h3>
  <StableInput className="va-search" aria-label="بحث الحسابات" placeholder="الاسم أو اسم المستخدم" value={query} disabled={!!busy} onChange={e=>{cancel();setRows([]);setQuery(e.target.value);setPage(0)}}/>
  {error&&<p role="alert">{error}</p>}
  {loading&&<p role="status">جارٍ تحميل الحسابات…</p>}
  {!loading&&!error&&!rows.length&&<p>لا توجد حسابات مطابقة</p>}
  {rows.map(p=>{
   const selected=target?.id===p.id,protectedAccount=p.role?.toLowerCase()==='admin'
   return <article className="va-row" key={p.id}>
    <span><strong><AccountName userId={p.id} name={p.full_name||p.username||'حساب Student'} decoration={decorations[p.id]} person={p}/></strong><small dir="ltr">@{p.username||'—'}</small><small>{p.is_verified?'موثّق':'غير موثّق'}</small></span>
    {protectedAccount?<small>حساب إدارة محمي</small>:<button type="button" aria-expanded={selected} disabled={!!busy} onClick={()=>selected?cancel():select(p)}>{p.is_verified?'إلغاء التوثيق':'توثيق'}</button>}
    {selected&&<div className="va-confirm" role="group" aria-label="تأكيد تغيير التوثيق">
     <strong>تأكيد {target.is_verified?'إلغاء توثيق':'توثيق'} <AccountName userId={target.id} name={target.full_name||target.username||'حساب Student'} decoration={decorations[target.id]} person={target}/>؟</strong>
     <div className="va-confirm-actions">
      <button type="button" ref={confirmButton} disabled={!!busy} onClick={()=>void update()}>{busy===p.id?'جارٍ التنفيذ…':'تأكيد'}</button>
      <button type="button" disabled={!!busy} onClick={cancel}>إلغاء</button>
     </div>
     {actionError&&<small role="alert">{actionError}</small>}
    </div>}
   </article>
  })}
  <div className="va-pagination"><button type="button" disabled={page===0||loading||!!busy} onClick={()=>changePage(page-1)}>السابق</button><button type="button" disabled={rows.length<pageSize||loading||!!busy} onClick={()=>changePage(page+1)}>التالي</button></div>
 </section>
}

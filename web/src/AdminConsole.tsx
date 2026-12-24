import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowRight, Bell, BookOpen, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, CircleAlert, Clipboard, Clock, Database, Gauge, Gem, ListChecks, LockKeyhole, Moon, Package, RefreshCw, Search, ShieldCheck, Sun, Users, X } from 'lucide-react'
import { supabase } from './lib/supabase'
import * as api from './lib/adminData'
import type { Availability, CatalogKind, FeatureRow, Row, Section } from './lib/adminData'
import './admin.css'

type Page = 'features' | Section | 'notices' | 'cleanup'
type Value = string | boolean | File | null
type Field = { key:string; label:string; type?:'text'|'textarea'|'number'|'select'|'checkbox'|'datetime-local'|'url'|'file'; options?:[string,string][]; required?:boolean; min?:number; max?:number; step?:number; maxLength?:number }
type Modal = { title:string; detail?:ReactNode; fields:Field[]; initial:Record<string,Value>; danger?:boolean; submitLabel?:string; submit:(values:Record<string,Value>, operation:string)=>Promise<unknown> }
const {str,bool,amount,dateText,userLabel} = api
const governors = ['بغداد','نينوى','البصرة','صلاح الدين','دهوك','أربيل','السليمانية','ديالى','واسط','ميسان','ذي قار','المثنى','بابل','كربلاء','النجف','الأنبار','الديوانية','كركوك','حلبجة']
const availabilityLabels:Record<Availability,string>={ACTIVE:'متاح',HIDDEN:'مخفي',COMING_SOON:'قريباً',SCHEDULED:'مجدول'}
const featureLabels:Record<string,string>={stories:'الستوري',reels:'الريلز',posts:'المنشورات',chats:'المحادثات',store:'المتجر',diamonds:'الألماس والمحفظة',file_reader:'قارئ الملفات',speech:'النطق',education:'التعليم',dictionary:'القاموس',game_hub:'ساحة الألعاب',guess_game:'التخمين البصري',word_duel:'مناظرة الكلمات',context_run:'سباق السياق',listen_spell:'الاستماع والإملاء',guess_game_diamonds:'ألماس التخمين'}
const nav = [
  ['features','الميزات',Gauge],['users','المستخدمون',Users],['products','المنتجات',Package],['packages','باقات الألماس',Gem],['tasks','المهام',ListChecks],
  ['recharge','طلبات الشحن',Database],['reports','البلاغات',ShieldCheck],['notices','التنبيهات',Bell],['errors','الأخطاء',CircleAlert],['audit','سجل الإدارة',Clipboard],['cleanup','تنظيف الإشعارات',CalendarDays]
] as const
const roleLabels:Record<string,string>={admin:'مدير',teacher:'مدرس',student:'طالب'}
const statusLabels:Record<string,string>={pending:'قيد المراجعة',approved:'مقبول',rejected:'مرفوض',resolved:'تمت المعالجة',dismissed:'مغلق',open:'مفتوح',closed:'مغلق',reviewed:'تمت المراجعة',removed:'أزيل'}
const text=(values:Record<string,Value>,key:string)=>String(values[key]??'').trim()
function integer(values:Record<string,Value>,key:string,min=0,max=Number.MAX_SAFE_INTEGER) {
  const value=text(values,key);const n=Number(value)
  if(!value||!Number.isSafeInteger(n)||n<min||n>max)throw Error('أدخل قيمة صحيحة في الحقل المطلوب.')
  return n
}
function number(values:Record<string,Value>,key:string,min=0) {const v=text(values,key); const n=Number(v); if(!v||!Number.isFinite(n)||n<min)throw Error('أدخل قيمة صحيحة.');return n}
function errorText(error:unknown):string {
  if(error instanceof api.AdminRpcError && error.code==='42501') return 'ليس لديك صلاحية تنفيذ هذه العملية.'
  return error instanceof Error ? error.message : 'تعذر الاتصال بالخادم.'
}
function Action({children,onClick,danger=false,disabled=false}: {children:ReactNode;onClick:()=>void;danger?:boolean;disabled?:boolean}) {
  return <button type="button" className={'ac-button'+(danger?' danger':'')} onClick={onClick} disabled={disabled}>{children}</button>
}
function Pill({children,tone='neutral'}:{children:ReactNode;tone?:'neutral'|'success'|'warning'|'danger'}) {return <span className={'ac-pill '+tone}>{children}</span>}
function Info({label,children}:{label:string;children:ReactNode}){return <div className="ac-info"><dt>{label}</dt><dd>{children}</dd></div>}
function Card({title,subtitle,children,actions,status}:{title:string;subtitle?:string;children:ReactNode;actions?:ReactNode;status?:ReactNode}) {
  return <article className="ac-card"><header><div><h3>{title}</h3>{subtitle&&<small>{subtitle}</small>}</div>{status}</header>{children}{actions&&<footer>{actions}</footer>}</article>
}
function FormDialog({modal,onClose,onSuccess}:{modal:Modal;onClose:()=>void;onSuccess:(message:string)=>void}) {
  const [values,setValues]=useState(modal.initial), [busy,setBusy]=useState(false), [error,setError]=useState(''),[retryLocked,setRetryLocked]=useState(false)
  const lock=useRef(false), op=useRef(''), dialog=useRef<HTMLDialogElement>(null)
  if(!op.current)op.current=api.operationId()
  useEffect(()=>{const node=dialog.current;node?.showModal();return()=>{node?.close()}},[])
  function change(key:string,value:Value){if(lock.current||retryLocked) return;if(error){setError('');op.current=api.operationId()}setValues(v=>({...v,[key]:value}))}
  async function submit(e:FormEvent){e.preventDefault();if(lock.current)return;lock.current=true;setBusy(true);setError('');try{await modal.submit(values,op.current);onSuccess('تم الحفظ بنجاح.')}catch(err){setError(errorText(err));setRetryLocked(err instanceof api.AdminRpcError&&!err.code)}finally{lock.current=false;setBusy(false)}}
  return <dialog ref={dialog} className="ac-dialog" aria-labelledby="ac-modal-title" onCancel={e=>{e.preventDefault();if(!busy)onClose()}}>
    <form onSubmit={submit}>
      <header><h2 id="ac-modal-title">{modal.title}</h2><button type="button" className="ac-icon" aria-label="إغلاق" disabled={busy} onClick={onClose}><X size={19}/></button></header>
      {modal.detail&&<div className="ac-modal-detail">{modal.detail}</div>}
      <div className="ac-form-grid">
        {modal.fields.map(f=><label key={f.key} className={'ac-field'+(f.type==='checkbox'?' check':'')}>
          <span>{f.label}</span>
          {f.type==='textarea'?<textarea aria-label={f.label} value={String(values[f.key]??'')} onChange={e=>change(f.key,e.target.value)} required={f.required} maxLength={f.maxLength} disabled={busy||retryLocked} rows={3}/>:f.type==='select'?<select aria-label={f.label} value={String(values[f.key]??'')} onChange={e=>change(f.key,e.target.value)} disabled={busy||retryLocked} required={f.required}>{f.options?.map(([v,t])=><option key={v} value={v}>{t}</option>)}</select>:f.type==='checkbox'?<input aria-label={f.label} type="checkbox" checked={values[f.key]===true} onChange={e=>change(f.key,e.target.checked)} disabled={busy||retryLocked}/>:f.type==='file'?<input aria-label={f.label} type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>change(f.key,e.target.files?.[0]??null)} disabled={busy||retryLocked}/>:<input aria-label={f.label} type={f.type??'text'} value={String(values[f.key]??'')} required={f.required} min={f.min} max={f.max} step={f.step} maxLength={f.maxLength} disabled={busy||retryLocked} onChange={e=>change(f.key,e.target.value)} dir={f.type==='number'||f.type==='datetime-local'||f.type==='url'?'ltr':undefined}/>}
        </label>)}
      </div>
      {error&&<div className="ac-alert error" role="alert">{error}{retryLocked&&<small>للمحاولة بنفس العملية اضغط مجدداً. لتغيير البيانات، أغلق النموذج وافتحه بعد فحص النتيجة.</small>}</div>}
      <footer><button type="button" className="ac-button" onClick={onClose} disabled={busy}>إلغاء</button><button type="submit" className={'ac-primary'+(modal.danger?' danger':'')} disabled={busy}>{busy?'جارٍ التنفيذ…': retryLocked?'إعادة نفس العملية':modal.submitLabel||'حفظ'}</button></footer>
    </form>
  </dialog>
}
function FeatureCard({row,now,edit}:{row:FeatureRow;now:number;edit:()=>void}){
 const state=api.featureState(row,now);const title=str(row,'name')||str(row,'display_name')||featureLabels[row.feature_key]||row.feature_key
 const t=row.launch_at?Math.max(0,Math.floor((Date.parse(row.launch_at)-now)/1000)):0
 const countdown=t>0?[Math.floor(t/86400)+' يوم',Math.floor(t%86400/3600)+' س',Math.floor(t%3600/60)+' د',t%60+' ث'].join(' · '):'انتهى العد'
 return <Card title={title} subtitle={row.feature_key} status={<Pill tone={state==='ACTIVE'?'success':state==='HIDDEN'?'neutral':'warning'}>{availabilityLabels[state]}</Pill>} actions={<Action onClick={edit}>تعديل الميزة</Action>}>
   <dl>{str(row,'description')&&<Info label="الوصف">{str(row,'description')}</Info>}{str(row,'custom_message')&&<Info label="الرسالة">{str(row,'custom_message')}</Info>}
     {row.availability==='SCHEDULED'&&<><Info label="موعد الإطلاق">{dateText(row.launch_at)}</Info><Info label="العد التنازلي"><span className="ac-countdown">{countdown}</span></Info></>}</dl>
 </Card>
}
function featureModal(row:FeatureRow,serverNow:number):Modal{
 const title=str(row,'name')||str(row,'display_name')||featureLabels[row.feature_key]||row.feature_key
 return {title:'تعديل '+title,detail:'الوقت في الحقل حسب جهازك؛ يُحفظ بتوقيت UTC ويُعرض بتوقيت بغداد. لا يُغير اسم الميزة البرمجي.',fields:[
   {key:'name',label:'الاسم الظاهر',required:true,maxLength:100},{key:'description',label:'الوصف',type:'textarea',maxLength:500},{key:'availability',label:'الحالة',type:'select',options:Object.entries(availabilityLabels)},
   {key:'message',label:'رسالة عند الفتح',type:'textarea',maxLength:500},{key:'launch',label:'موعد الإطلاق (للمجدولة فقط)',type:'datetime-local'}],
   initial:{name:title,description:str(row,'description'),availability:row.availability,message:str(row,'custom_message'),launch:api.localDateTime(str(row,'launch_at'))},
   submit:async v=>{const state=text(v,'availability') as Availability;const launch=state==='SCHEDULED'?api.toIsoLocal(text(v,'launch')):null;if(state==='SCHEDULED'&&(!launch||Date.parse(launch)<=serverNow))throw Error('اختر موعد إطلاق مستقبلياً.');if(!text(v,'name'))throw Error('اسم القسم مطلوب.');return api.saveFeature(row,{availability:state,custom_message:text(v,'message'),launch_at:launch,name:text(v,'name'),description:text(v,'description')})}}
}
function userModal(row:Row,action:'ban'|'unban'|'unlock'|'adjust'):Modal{
 const title={ban:'حظر الحساب',unban:'إلغاء الحظر',unlock:'فتح قفل الملف الشخصي',adjust:'تعديل الرصيد'}[action]
 return {title:title+' · '+userLabel(row),danger:action==='ban'||action==='adjust',detail:action==='ban'?'سيمنع الحساب من استخدام التطبيق حتى إلغاء الحظر.':action==='adjust'?'اكتب كمية موجبة للإضافة أو سالبة للخصم. يمنع الخادم الخصم غير المتاح، وتُسجل العملية.':action==='unlock'?'يسمح للمستخدم بتعديل البيانات المقفلة حتى يثبت بياناته الجديدة.':'يسمح للحساب باستخدام التطبيق مجدداً.',fields:[...(action==='adjust'?[{key:'delta',label:'التغيير بالألماس',type:'number' as const,required:true,step:1}]:[]),{key:'reason',label:'سبب العملية',type:'textarea',required:true,maxLength:500}],initial:{reason:'',delta:''},submit:async (v,op)=>{const reason=text(v,'reason');if(reason.length<2)throw Error('اكتب سبباً واضحاً.');const delta=action==='adjust'?integer(v,'delta',-1000000000,1000000000):null;if(delta===0)throw Error('لا يمكن اختيار صفر.');return api.userAction(str(row,'id'),action,reason,op,delta)}}
}
function noticeModal(row?:Row):Modal{
 return {title:row?'إرسال تنبيه · '+userLabel(row):'إرسال تنبيه عام',danger:!row,detail:row?'التنبيه يصل إلى الحساب المحدد فقط.':'تنبيه رسمي يُرسل لجميع المستخدمين. راجع النص قبل الإرسال.',fields:[{key:'title',label:'العنوان',required:true,maxLength:100},{key:'body',label:'النص',type:'textarea',required:true,maxLength:1000}],initial:{title:'',body:''},submitLabel:'إرسال التنبيه',submit:(v,op)=>api.sendNotice(row?str(row,'id'):null,text(v,'title'),text(v,'body'),op)}
}
function UserCard({row,open}:{row:Row;open:(m:Modal)=>void}){
 const admin=str(row,'role')==='admin',banned=bool(row,'banned'),locked=!!str(row,'identity_locked_until')
 return <Card title={userLabel(row)} subtitle={str(row,'username')?'@'+str(row,'username'):undefined} status={<Pill tone={banned?'danger':'success'}>{banned?'محظور':'غير محظور'}</Pill>} actions={<>
   {!admin&&<Action danger={!banned} onClick={()=>open(userModal(row,banned?'unban':'ban'))}>{banned?'إلغاء الحظر':'حظر'}</Action>}
   {!admin&&locked&&<Action onClick={()=>open(userModal(row,'unlock'))}>فتح القفل</Action>}
   <Action disabled={bool(row,'wallet_mismatch')} onClick={()=>open(userModal(row,'adjust'))}>تعديل الألماس</Action>
   <Action onClick={()=>open(noticeModal(row))}>تنبيه</Action>
 </>}>
 <dl><Info label="نوع الحساب">{roleLabels[str(row,'role')]||str(row,'role')||'—'}</Info><Info label="المحافظة">{str(row,'governorate')||'—'}</Info><Info label="الألماس">{amount(row.balance)}</Info><Info label="التوثيق">{bool(row,'is_verified')?'موثّق':'غير موثّق'}</Info><Info label="تسجيل الحساب">{dateText(row.created_at)}</Info>{banned&&<Info label="الحظر حتى">{dateText(row.banned_until)}</Info>}{locked&&<Info label="قفل البيانات حتى">{dateText(row.identity_locked_until)}</Info>}</dl>
 {bool(row,'wallet_mismatch')&&<p className="ac-alert warning">الرصيد القديم ({amount(row.legacy_balance)}) غير متطابق مع الحالي. تعديل الرصيد متوقف لحين المراجعة.</p>}
 </Card>
}
const catalogConfig={
 product:{title:'منتج',fields:[
   {key:'name',label:'اسم المنتج',required:true,maxLength:150},{key:'description',label:'الوصف',type:'textarea',maxLength:1000},{key:'image_url',label:'رابط صورة من مخزن Student',type:'url',maxLength:2000},{key:'image_file',label:'أو ارفع صورة (5 MB كحد أقصى)',type:'file'},
   {key:'product_type',label:'النوع',type:'select',options:[['physical','مادي'],['digital','رقمي']]},
   {key:'price_money',label:'السعر بالدينار',type:'number',required:true,min:0,step:0.01},{key:'price_diamonds',label:'السعر بالألماس',type:'number',required:true,min:0,step:1},
   {key:'allow_money',label:'الدفع بالمال',type:'checkbox'},{key:'allow_diamonds',label:'الدفع بالألماس',type:'checkbox'},
   {key:'stock',label:'المخزون (فارغ = غير محدد)',type:'number',min:0,step:1},{key:'sort_order',label:'ترتيب العرض',type:'number',required:true,min:0,step:1},{key:'is_active',label:'متاح',type:'checkbox'}
 ] as Field[],initial:{name:'',description:'',image_url:'',product_type:'physical',price_money:'0',price_diamonds:'0',allow_money:true,allow_diamonds:false,stock:'',sort_order:'0',is_active:true}},
 package:{title:'باقة ألماس',fields:[
   {key:'title',label:'اسم الباقة',required:true,maxLength:150},{key:'image_url',label:'رابط صورة من مخزن Student',type:'url',maxLength:2000},{key:'image_file',label:'أو ارفع صورة (5 MB كحد أقصى)',type:'file'},
   {key:'diamonds',label:'عدد الألماس',type:'number',required:true,min:1,step:1},{key:'user_price_iqd',label:'سعر المستخدم بالدينار',type:'number',required:true,min:0,step:1},
   {key:'agent_price_iqd',label:'سعر الوكيل بالدينار',type:'number',required:true,min:0,step:1},{key:'sort_order',label:'ترتيب العرض',type:'number',required:true,min:0,step:1},{key:'is_active',label:'متاحة',type:'checkbox'}
 ] as Field[],initial:{title:'',image_url:'',diamonds:'100',user_price_iqd:'0',agent_price_iqd:'0',sort_order:'0',is_active:true}},
 task:{title:'مهمة',fields:[
   {key:'title',label:'اسم المهمة',required:true,maxLength:150},{key:'description',label:'وصف المهمة',type:'textarea',maxLength:1000},{key:'reward_diamonds',label:'مكافأة الألماس',type:'number',required:true,min:0,step:1},
   {key:'repeat_kind',label:'التكرار',type:'select',options:[['daily','يومياً'],['once','مرة واحدة']]},{key:'verification_type',label:'التحقق',type:'select',options:[['daily_visit','زيارة يومية'],['system','تحقق آلي']]},
   {key:'condition_type',label:'شرط التحقق الآلي (للنظام فقط)',type:'select',options:[['','لا شرط للزيارة اليومية'],['english_open_daily','فتح المفردات اليومية'],['english_open_challenge','فتح التحدي'],['english_vocabulary','مفردات إنجليزية'],['english_grammar','قواعد إنجليزية'],['english_mcq_answered','أسئلة مجاب عنها'],['english_mcq_correct','إجابات صحيحة'],['english_level_reached','بلوغ مستوى'],['english_daily_complete','إكمال اليوم']]},{key:'target_count',label:'الهدف',type:'number',required:true,min:1,step:1},
   {key:'starts_at',label:'وقت البداية',type:'datetime-local'},{key:'ends_at',label:'وقت الانتهاء',type:'datetime-local'},{key:'sort_order',label:'ترتيب العرض',type:'number',required:true,min:0,step:1},{key:'is_active',label:'متاحة',type:'checkbox'}
 ] as Field[],initial:{title:'',description:'',reward_diamonds:'0',repeat_kind:'daily',verification_type:'daily_visit',condition_type:'',target_count:'1',starts_at:'',ends_at:'',sort_order:'0',is_active:true}}
}
function catalogModal(kind:CatalogKind,row?:Row):Modal{
 const cfg=catalogConfig[kind],initial:Record<string,Value>={...cfg.initial};let uploadedUrl:{op:string,url:string}|null=null
 if(row) for(const key of Object.keys(initial)){if(key==='starts_at'||key==='ends_at')initial[key]=api.localDateTime(str(row,key));else if(typeof initial[key]==='boolean') initial[key]=bool(row,key);else initial[key]=str(row,key)}
 return {title:(row?'تعديل ':'إضافة ')+cfg.title,fields:cfg.fields,initial,submit:async(v,op)=>{
   const data:Row={}
   for(const field of cfg.fields){
     if(field.type==='file')continue
     if(field.type==='checkbox') data[field.key]=v[field.key]===true
     else if(field.type==='number')data[field.key]=field.key==='stock'&&!text(v,field.key)?null:field.key==='price_money'?number(v,field.key):integer(v,field.key,field.min??0)
     else if(field.type==='datetime-local')data[field.key]=api.toIsoLocal(text(v,field.key))
     else if(field.type==='url'){if(v.image_file instanceof File)continue;const val=text(v,field.key);if(row&&val===str(row,field.key))continue;if(val&&!api.storeImage(val))throw Error('استخدم رابط صورة من مخزن store-media في Student.');data[field.key]=val||null}
     else data[field.key]=text(v,field.key)
   }
   if(kind==='product'&&!data.allow_money&&!data.allow_diamonds)throw Error('حدد طريقة دفع واحدة على الأقل.')
   if(kind==='task'){if(data.verification_type==='daily_visit')data.condition_type=null;else if(!data.condition_type)throw Error('حدد شرط التحقق الآلي.')}
   if(kind==='task'&&data.starts_at&&data.ends_at&&Date.parse(String(data.ends_at))<=Date.parse(String(data.starts_at))) throw Error('وقت الانتهاء يجب أن يلي البداية.')
   if(v.image_file instanceof File){if(!uploadedUrl||uploadedUrl.op!==op)uploadedUrl={op,url:await api.uploadCatalogImage(v.image_file,op)};data.image_url=uploadedUrl.url}
   return api.saveCatalog(kind,row?str(row,'id'):null,data,op)
 }}
}
function archiveModal(kind:CatalogKind,row:Row):Modal{
 return {title:'أرشفة '+(str(row,'name')||str(row,'title')),danger:true,detail:'سيختفي العنصر من قائمة العناصر النشطة. تبقى بياناته وسجلات المعاملات محفوظة.',fields:[],initial:{},submitLabel:'أرشفة',submit:(_v,op)=>api.archiveCatalog(kind,str(row,'id'),op)}
}
function CatalogCard({row,kind,open}:{row:Row;kind:CatalogKind;open:(m:Modal)=>void}){
 const title=str(row,'name')||str(row,'title')||str(row,'id');const active=bool(row,'is_active');const special=kind==='product'&&!['physical','digital'].includes(str(row,'product_type'))
 return <Card title={title} status={<Pill tone={active?'success':'neutral'}>{active?'متاح':'مؤرشف'}</Pill>} actions={!special?<><Action onClick={()=>open(catalogModal(kind,row))}>تعديل</Action>{active&&<Action danger onClick={()=>open(archiveModal(kind,row))}>أرشفة</Action>}</>:undefined}>
   <dl>{str(row,'description')&&<Info label="الوصف">{str(row,'description')}</Info>}
   {kind==='product'?<><Info label="النوع">{str(row,'product_type')}</Info><Info label="بالدينار">{amount(row.price_money)}</Info><Info label="بالألماس">{amount(row.price_diamonds)}</Info><Info label="المخزون">{row.stock===null?'غير محدد':amount(row.stock)}</Info></>:kind==='package'?<><Info label="عدد الألماس">{amount(row.diamonds)}</Info><Info label="سعر المستخدم">{amount(row.user_price_iqd)}</Info><Info label="سعر الوكيل">{amount(row.agent_price_iqd)}</Info></>:<><Info label="المكافأة">{amount(row.reward_diamonds)}</Info><Info label="التكرار">{str(row,'repeat_kind')==='daily'?'يومياً':'مرة واحدة'}</Info><Info label="الشرط">{str(row,'condition_type')||str(row,'verification_type')||'—'} ({amount(row.target_count)})</Info><Info label="وقت الانتهاء">{dateText(row.ends_at)}</Info></>}
   {str(row,'image_url')&&api.httpImage(str(row,'image_url'))&&<Info label="الصورة"><a href={api.httpImage(str(row,'image_url'))!} target="_blank" rel="noreferrer">عرض الرابط</a></Info>}</dl>
   {special&&<p className="ac-alert warning">منتج صلاحيات خاص؛ لا تتوفر هذه العمليات له هنا.</p>}
 </Card>
}
function RechargeCard({row,open}:{row:Row;open:(m:Modal)=>void}){
 const status=str(row,'status'),pending=status==='pending',id=str(row,'id')
 const [proof,setProof]=useState(''),[proofError,setProofError]=useState(''),[proofBusy,setProofBusy]=useState(false)
 useEffect(()=>{if(!proof)return;const t=window.setTimeout(()=>setProof(''),55000);return()=>window.clearTimeout(t)},[proof])
 async function showProof(){setProofBusy(true);setProofError('');try{setProof(await api.signedProof(str(row,'proof_path')))}catch(err){setProofError(errorText(err))}finally{setProofBusy(false)}}
 function review(approve:boolean){open({title:approve?'قبول طلب الشحن':'رفض طلب الشحن',danger:true,detail:approve?`بعد مراجعة الإثبات، ستضاف ${amount(row.diamonds)} ألماسة مرة واحدة إلى الحساب المحدد.`:'سيُرفض الطلب ولن يضاف رصيد.',fields:[],initial:{},submitLabel:approve?'تأكيد قبول الشحن':'تأكيد الرفض',submit:(_v,op)=>api.reviewRecharge(id,approve,op)})}
 return <Card title={userLabel(row)} subtitle={str(row,'username')?'@'+str(row,'username'):undefined} status={<Pill tone={status==='approved'?'success':pending?'warning':'neutral'}>{statusLabels[status]||status}</Pill>} actions={pending&&<><Action danger onClick={()=>review(false)}>رفض</Action><Action onClick={()=>review(true)}>موافقة بعد التحقق</Action></>}>
   <dl><Info label="المبلغ">{amount(row.amount_iqd)} د.ع</Info><Info label="الألماس">{amount(row.diamonds)}</Info><Info label="وقت الطلب">{dateText(row.created_at)}</Info><Info label="مرجع التحويل">{str(row,'payment_reference')||'غير مرفق'}</Info><Info label="إيصال مصوّر">{str(row,'proof_path')?<Action disabled={proofBusy} onClick={()=>void showProof()}>{proofBusy?'جاري التحقق…':'عرض الإيصال الخاص'}</Action>:'لا يوجد إيصال مصور في الطلب'}</Info></dl>{proofError&&<p role="alert" className="ac-alert error">{proofError}</p>}{proof&&<figure className="ac-proof"><img src={proof} alt="إيصال التحويل الخاص" referrerPolicy="no-referrer"/><button className="ac-button" onClick={()=>setProof('')}>إغلاق الإيصال</button></figure>}
 </Card>
}
function ReportCard({row,open}:{row:Row;open:(m:Modal)=>void}){
 const status=str(row,'status'),pending=['pending','open'].includes(status),kind=str(row,'kind')
 const labels:Record<string,string>={user:'حساب',reel:'ريلز',post:'منشور',direct_message:'رسالة خاصة مبلّغ عنها',group_message:'رسالة مجموعة مبلّغ عنها'}
 function review(action:string){open({title:action==='remove'?'إزالة المحتوى المبلّغ عنه':'إغلاق البلاغ',danger:action==='remove',detail:action==='remove'?'يُزال المحتوى المحدد في البلاغ فقط؛ تبقى العملية في سجل الإدارة.':'سيغلق البلاغ دون إزالة المحتوى.',fields:[{key:'reason',label:'السبب',type:'textarea',required:true,maxLength:500}],initial:{reason:''},submit:async(v,op)=>{if(text(v,'reason').length<2)throw Error('سبب العملية مطلوب.');return api.moderate(str(row,'id'),action,text(v,'reason'),op)}})}
 return <Card title={labels[kind]||kind} subtitle={str(row,'target_id')} status={<Pill tone={pending?'warning':'neutral'}>{statusLabels[status]||status}</Pill>} actions={pending&&<><Action onClick={()=>review('close')}>إغلاق البلاغ</Action>{kind!=='user'&&<Action danger onClick={()=>review('remove')}>إزالة المحتوى</Action>}</>}>
   <dl><Info label="سبب البلاغ">{str(row,'reason')||'—'}</Info>{str(row,'content_excerpt')&&<Info label="المحتوى المبلّغ عنه">{str(row,'content_excerpt')}</Info>}<Info label="تاريخ البلاغ">{dateText(row.created_at)}</Info></dl>
 </Card>
}
function ErrorCard({row,onMessage}:{row:Row;onMessage:(v:string)=>void}){
 const copy=async()=>{try{await navigator.clipboard.writeText(JSON.stringify({id:row.id,code:row.code,component:row.component,app_version:row.app_version,created_at:row.created_at},null,2));onMessage('تم نسخ رمز الخطأ.')}catch{onMessage('تعذر النسخ إلى الحافظة.')}}
 return <Card title={str(row,'code')||'خطأ تقني'} subtitle={str(row,'component')} actions={<Action onClick={()=>void copy()}><Clipboard size={16}/> نسخ</Action>}><dl><Info label="الإصدار">{str(row,'app_version')||'—'}</Info><Info label="الوقت">{dateText(row.created_at)}</Info><Info label="المرجع">{str(row,'id')}</Info></dl></Card>
}
function AuditCard({row}:{row:Row}){return <Card title={str(row,'action')} subtitle={str(row,'target_type')}><dl><Info label="الهدف">{str(row,'target_id')||'—'}</Info><Info label="المدير">{str(row,'admin_id')||'—'}</Info><Info label="الوقت">{dateText(row.created_at)}</Info></dl>{row.details!==undefined&&row.details!==null&&<details><summary>تفاصيل العملية</summary><pre>{JSON.stringify(row.details,null,2)}</pre></details>}</Card>}
function Cleanup({open,onMessage}:{open:(m:Modal)=>void;onMessage:(v:string)=>void}){
 const [before,setBefore]=useState(()=>api.localDateTime(new Date(Date.now()-30*86400000).toISOString())),[preview,setPreview]=useState<null|{before:string,result:unknown}>(null),[busy,setBusy]=useState(false)
 async function scan(){const iso=api.toIsoLocal(before);if(!iso||Date.parse(iso)>=Date.now()){onMessage('اختر تاريخاً سابقاً.');return}setBusy(true);setPreview(null);try{setPreview({before:iso,result:await api.cleanupRetired(iso,false,api.operationId())})}catch(err){onMessage(errorText(err))}finally{setBusy(false)}}
 function confirm(){if(!preview)return;const selected=preview.before;open({title:'تأكيد تنظيف الإشعارات',danger:true,detail:'سيتم حذف الإشعارات الثابتة المتقاعدة المؤهلة فقط قبل '+dateText(selected)+'، وليس مفردات اليوم أو التنبيهات الإدارية أو النشاط الفعلي.',fields:[],initial:{},submitLabel:'تأكيد التنظيف',submit:async(_v,op)=>{await api.cleanupRetired(selected,true,op);setPreview(null)}})}
 return <div className="ac-panel"><h2>تنظيف الإشعارات الثابتة المتقاعدة</h2><p>التنظيف لا يمس مفردات اليوم والإشعارات الإدارية والنشاط الحقيقي للمستخدمين.</p><label className="ac-field"><span>آخر تاريخ مشمول بالتنظيف</span><input type="datetime-local" value={before} onChange={e=>{setBefore(e.target.value);setPreview(null)}} disabled={busy}/></label><Action onClick={()=>void scan()} disabled={busy}>{busy?'جاري الفحص…':'معاينة ما سيُنظَّف'}</Action>
 {preview&&<div className="ac-preview"><h3>نتيجة المعاينة</h3><p>الإشعارات المؤهلة: {api.isRow(preview.result)?amount(preview.result.matched):'—'}</p><Action danger onClick={confirm} disabled={!api.isRow(preview.result)||Number(preview.result.matched)<=0}>متابعة التنظيف</Action></div>}</div>
}
export default function AdminConsole({userId,dark,onTheme,onBack,onSignOut}:{userId:string;dark:boolean;onTheme:()=>void;onBack:()=>void;onSignOut:()=>void}) {
 const [allowed,setAllowed]=useState<boolean|null>(null),[authError,setAuthError]=useState(''),[authRetry,setAuthRetry]=useState(0)
 const [page,setPage]=useState<Page>('features'),[query,setQuery]=useState(''),[debounced,setDebounced]=useState(''),[role,setRole]=useState(''),[gov,setGov]=useState(''),[offset,setOffset]=useState(0)
 const [rows,setRows]=useState<Row[]>([]),[featureRows,setFeatureRows]=useState<FeatureRow[]>([]),[loading,setLoading]=useState(false),[loadError,setLoadError]=useState(''),[refresh,setRefresh]=useState(0),[lastSync,setLastSync]=useState<number|null>(null),[live,setLive]=useState(false),[now,setNow]=useState(Date.now()),[serverAnchor,setServerAnchor]=useState({time:Date.now(),local:performance.now()})
 const [modal,setModal]=useState<Modal|null>(null),[message,setMessage]=useState('')
 const reload=useCallback(()=>setRefresh(v=>v+1),[])
 useEffect(()=>{const c=new AbortController();setAllowed(null);setAuthError('');api.isAdmin(c.signal).then(v=>{if(!c.signal.aborted)setAllowed(v)}).catch(err=>{if(!c.signal.aborted)setAuthError(errorText(err))});return()=>c.abort()},[userId,authRetry])
 useEffect(()=>{const t=window.setTimeout(()=>{setDebounced(query.trim());setOffset(0)},250);return()=>window.clearTimeout(t)},[query])
 useEffect(()=>{if(!allowed)return;const channel=supabase.channel('student-admin-events-'+userId).on('postgres_changes',{event:'*',schema:'public',table:'student_admin_client_events_v1',filter:'scope=eq.admin'},()=>reload()).subscribe(status=>setLive(status==='SUBSCRIBED'));const controller=new AbortController();let checking=false;const check=async()=>{if(checking)return;checking=true;try{if(!await api.isAdmin(controller.signal)&&!controller.signal.aborted){setRows([]);setFeatureRows([]);setModal(null);setAllowed(false)}else if(!controller.signal.aborted)reload()}catch(err){if(!controller.signal.aborted){setRows([]);setFeatureRows([]);setModal(null);setAuthError(errorText(err));setAllowed(null)}}finally{checking=false}};const timer=window.setInterval(()=>void check(),20000);const focus=()=>void check();window.addEventListener('focus',focus);return()=>{controller.abort();window.clearInterval(timer);window.removeEventListener('focus',focus);void supabase.removeChannel(channel);setLive(false)}},[allowed,userId,reload])
 useEffect(()=>{const t=window.setInterval(()=>setNow(serverAnchor.time+performance.now()-serverAnchor.local),1000);return()=>window.clearInterval(t)},[serverAnchor])
 useEffect(()=>{if(!message)return;const t=window.setTimeout(()=>setMessage(''),6000);return()=>window.clearTimeout(t)},[message])
 useEffect(()=>{
   if(!allowed||page==='notices'||page==='cleanup')return
   const controller=new AbortController();setLoading(true);setLoadError('')
   async function load(){try{if(page==='features'){const snapshot=await api.features(controller.signal);if(controller.signal.aborted)return;setFeatureRows(snapshot.rows);setServerAnchor({time:snapshot.serverTime,local:performance.now()});setNow(snapshot.serverTime)}else{const data=await api.dashboard(page as Section,debounced,offset,role,gov,controller.signal);if(controller.signal.aborted)return;setRows(data)}if(!controller.signal.aborted)setLastSync(Date.now())}catch(err){if(!controller.signal.aborted)setLoadError(errorText(err))}finally{if(!controller.signal.aborted)setLoading(false)}}
   void load();return()=>controller.abort()
 },[allowed,page,debounced,offset,role,gov,refresh])
 function switchPage(next:Page){setPage(next);setQuery('');setDebounced('');setRole('');setGov('');setOffset(0);setRows([]);setLoadError('');setLoading(next!=='notices'&&next!=='cleanup');setModal(null)}
 const pageTitle=nav.find(item=>item[0]===page)?.[1]||''
 const currentCatalog:CatalogKind|null=page==='products'?'product':page==='packages'?'package':page==='tasks'?'task':null
 const listed=page!=='features'&&page!=='notices'&&page!=='cleanup'
 if(allowed!==true)return <div className="ac-gate" dir="rtl"><div className="ac-panel"><ShieldCheck size={40}/><h1>لوحة إدارة Student</h1>{authError?<p role="alert" className="ac-alert error">{authError}</p>:allowed===false?<p>هذه اللوحة متاحة للمسؤولين فقط.</p>:<p>جارٍ التحقق من الصلاحية…</p>}<div className="ac-actions">{authError&&<Action onClick={()=>setAuthRetry(v=>v+1)}>إعادة المحاولة</Action>}<Action onClick={onBack}>العودة إلى التطبيق</Action><Action onClick={onSignOut}>خروج</Action></div></div></div>
 return <div className="ac-shell" dir="rtl">
   <header className="ac-header"><div className="ac-brand"><span><ShieldCheck size={22}/></span><div><strong>Student</strong><small>مركز الإدارة</small></div></div><div className="ac-header-actions"><Pill tone={live?'success':'warning'}>{live?'متصل لحظياً':'تحديث دوري'}</Pill><button className="ac-icon" onClick={onTheme} aria-label="تبديل الوضع">{dark?<Sun size={20}/>:<Moon size={20}/>}</button><Action onClick={onBack}><ArrowRight size={16}/> التطبيق</Action><Action onClick={onSignOut}>خروج</Action></div></header>
   <div className="ac-workspace"><aside className="ac-sidebar" aria-label="أقسام الإدارة"><small>إدارة التطبيق</small>{nav.map(([key,label,Icon])=><button key={key} onClick={()=>switchPage(key)} className={page===key?'active':''} aria-current={page===key?'page':undefined}><Icon size={20}/><span>{label}</span></button>)}</aside>
   <label className="ac-mobile-nav"><span>قسم الإدارة</span><select aria-label="قسم الإدارة" value={page} onChange={e=>switchPage(e.target.value as Page)}>{nav.map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
   <main className="ac-main"><div className="ac-heading"><div><p>لوحة الإدارة / {pageTitle}</p><h1>{pageTitle}</h1><small>{lastSync?'آخر مزامنة: '+dateText(new Date(lastSync).toISOString()):'الاتصال بقاعدة البيانات'}</small></div><div className="ac-actions">{currentCatalog&&<button className="ac-primary" onClick={()=>setModal(catalogModal(currentCatalog))}>إضافة {catalogConfig[currentCatalog].title}</button>}{page!=='notices'&&page!=='cleanup'&&<Action onClick={reload} disabled={loading}><RefreshCw size={16} className={loading?'ac-spin':''}/> تحديث</Action>}</div></div>
   {listed&&<div className="ac-filters"><label className="ac-search"><Search size={18}/><input aria-label="بحث" value={query} onChange={e=>setQuery(e.target.value)} placeholder="بحث في البيانات"/></label>{page==='users'&&<><select aria-label="نوع الحساب" value={role} onChange={e=>{setRole(e.target.value);setOffset(0)}}><option value="">كل الحسابات</option>{Object.entries(roleLabels).map(([v,t])=><option key={v} value={v}>{t}</option>)}</select><select aria-label="المحافظة" value={gov} onChange={e=>{setGov(e.target.value);setOffset(0)}}><option value="">كل المحافظات</option>{governors.map(g=><option key={g}>{g}</option>)}</select></>}</div>}
   {loadError&&<div className="ac-alert error" role="alert">{loadError} <Action onClick={reload}>إعادة المحاولة</Action></div>}
   {loading&&<div className="ac-loading" role="status"><RefreshCw size={18} className="ac-spin"/> جاري جلب البيانات…</div>}
   {!loading&&!loadError&&page==='features'&&<div className="ac-feature-overview"><span><CheckCircle2 size={17}/> متاحة {featureRows.filter(r=>api.featureState(r,now)==='ACTIVE').length}</span><span><Clock size={17}/> مجدولة {featureRows.filter(r=>api.featureState(r,now)==='SCHEDULED').length}</span><span><LockKeyhole size={17}/> مخفية {featureRows.filter(r=>r.availability==='HIDDEN').length}</span></div>}
   <div className="ac-grid" aria-busy={loading}>
   {!loadError&&page==='features'&&featureRows.map(row=><FeatureCard key={row.feature_key} row={row} now={now} edit={()=>setModal(featureModal(row,now))}/>)}
   {!loadError&&listed&&rows.map(row=>page==='users'?<UserCard key={str(row,'id')} row={row} open={setModal}/>:currentCatalog?<CatalogCard key={str(row,'id')} row={row} kind={currentCatalog} open={setModal}/>:page==='recharge'?<RechargeCard key={str(row,'id')} row={row} open={setModal}/>:page==='reports'?<ReportCard key={str(row,'id')} row={row} open={setModal}/>:page==='errors'?<ErrorCard key={str(row,'id')} row={row} onMessage={setMessage}/>:<AuditCard key={str(row,'id')} row={row}/>)}
   </div>
   {!loading&&!loadError&&((listed&&!rows.length)||(page==='features'&&!featureRows.length))&&<div className="ac-empty">لا توجد بيانات مطابقة.</div>}
   {listed&&<footer className="ac-paging"><Action onClick={()=>setOffset(v=>Math.max(0,v-api.PAGE_SIZE))} disabled={offset===0||loading}><ChevronRight size={17}/> السابق</Action><span>صفحة {Math.floor(offset/api.PAGE_SIZE)+1}</span><Action disabled={rows.length<api.PAGE_SIZE||loading} onClick={()=>setOffset(v=>v+api.PAGE_SIZE)}>التالي <ChevronLeft size={17}/></Action></footer>}
   {page==='notices'&&<div className="ac-panel"><Bell size={26}/><h2>إرسال تنبيه رسمي</h2><p>تنبيه عام لكل الحسابات؛ للتنبيه الفردي اختر المستخدم من قسم المستخدمين.</p><button className="ac-primary" onClick={()=>setModal(noticeModal())}>إنشاء تنبيه عام</button><Action onClick={()=>switchPage('users')}>اختيار مستخدم</Action></div>}
   {page==='cleanup'&&<Cleanup open={setModal} onMessage={setMessage}/>}
   </main></div>
   {message&&<div className="ac-toast" role="status">{message}<button className="ac-icon" aria-label="إغلاق الرسالة" onClick={()=>setMessage('')}><X size={16}/></button></div>}
   {modal&&<FormDialog modal={modal} onClose={()=>{setModal(null);reload()}} onSuccess={msg=>{setModal(null);setMessage(msg);reload()}}/>}
 </div>
}


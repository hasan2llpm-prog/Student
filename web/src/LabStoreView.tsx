import { useState, type FormEvent } from 'react'
import { ArrowRight, ShoppingBag, Store, Sparkles, Wallet, Gem, ReceiptText, Image, Wrench, Search, CheckCircle, BadgeCheck, UserRound, X, ChevronLeft, Zap } from 'lucide-react'
import { labStore, type LabProduct } from './lib/labStore'

type Section='home'|'products'|'tasks'|'wallet'|'diamonds'|'orders'|'frames'|'backgrounds'|'services'
type Advanced='tasks'|'diamonds'|'wallet'|'agency'
const sections = [
 ['products','المنتجات',Store],['tasks','المهام',Sparkles],['wallet','المحفظة',Wallet],['diamonds','الألماس',Gem],
 ['orders','الطلبات',ReceiptText],['frames','الإطارات',Sparkles],['backgrounds','الخلفيات',Image],['services','الخدمات',Wrench]
] as const
const format=(n:number)=>n.toLocaleString('en-US')
const date=(v:string)=>new Date(v).toLocaleString('ar-IQ',{dateStyle:'short',timeStyle:'short'})
function FrameIcon({frameKey}:{frameKey?:string}) {return <div className={'native-frame frame-'+(frameKey??'royal')}><UserRound size={34}/></div>}
function ProductIcon({product}:{product:LabProduct}) {return product.productType==='frame'?<FrameIcon frameKey={product.frameKey}/>:product.productType==='verification'?<BadgeCheck size={55}/>:product.productType==='username3'?<span className="native-username-visual">@abc</span>:<Store size={46}/>}
type PayTarget={id:string;kind:'product'|'package';name:string;price:number}

export default function LabStoreView({onNotice,onBalanceChange,initialSection='home'}:{onNotice:(s:string)=>void;onBalanceChange:(n:number)=>void;initialSection?:Section}) {
 const [section,setSection]=useState<Section>(initialSection)
 const [advanced,setAdvanced]=useState<Advanced>(initialSection==='wallet'?'wallet':initialSection==='diamonds'?'diamonds':'tasks')
 const [snapshot,setSnapshot]=useState(()=>labStore.snapshot())
 const [search,setSearch]=useState('')
 const [product,setProduct]=useState<LabProduct|null>(null)
 const [payment,setPayment]=useState<PayTarget|null>(null)
 const [requested,setRequested]=useState('')
 const [confirmation,setConfirmation]=useState<{title:string;body:string;action:()=>void;danger?:boolean}|null>(null)
 const [payConfirmed,setPayConfirmed]=useState(false)
 const [agencyForm,setAgencyForm]=useState({name:'',province:'',phone:'',whatsapp:'',telegram:'',experience:''})
 const refresh=()=>{const s=labStore.snapshot();setSnapshot(s);onBalanceChange(s.wallet.diamonds)}
 const run=(action:()=>void,message:string)=>{try{action();refresh();onNotice(message)}catch(e){onNotice((e as Error).message)}}
 const confirm=(title:string,body:string,action:()=>void,danger=false)=>setConfirmation({title,body,action,danger})
 const open=(s:Section)=>{setSection(s);setSearch('');setProduct(null);setAdvanced(s==='wallet'?'wallet':s==='diamonds'?'diamonds':'tasks')}
 const back=()=>{if(payment){setPayment(null);setPayConfirmed(false)}else if(product){setProduct(null);setRequested('')}else open('home')}
 const openPay=(p:PayTarget)=>{setPayConfirmed(false);setPayment(p)}
 const submitPayment=(e:FormEvent)=>{e.preventDefault();if(!payment||!payConfirmed)return;confirm('تأكيد محاكاة الدفع؟','سيُسجّل طلب محلي قيد المراجعة فقط. لن تُخصم أموال ولن يُفتح واتساب.',()=>run(()=>{labStore.submitPayment(payment.id,payment.kind,true);setPayment(null);setProduct(null);setPayConfirmed(false)},'تم تسجيل طلب تجريبي قيد المراجعة.'))}
 const walletCard=<div className="native-wallet-card"><div><small>محفظة الألماس</small><strong>{format(snapshot.wallet.diamonds)}</strong><small>الرصيد الحالي المتاح — افتراضي</small></div><Gem size={42}/></div>
 const title=payment?'الدفع':product?.name??(section==='home'?'المتجر':'قسم المتجر')
 return <section className="native-store" dir="rtl">
   <header className="native-store-header">{(section!=='home'||product||payment)&&<button className="native-icon" aria-label="رجوع" onClick={back}><ArrowRight size={23}/></button>}<div><h1>{title}</h1>{section==='home'&&!product&&<p>اختر قسمًا</p>}</div><ShoppingBag className="native-gold" size={28}/></header>
   {payment?<form className="native-stack" onSubmit={submitPayment}>
     <article className="native-card"><h2>{payment.name}</h2><p>المبلغ: {format(payment.price)} د.ع</p><div className="native-warning">محاكاة دفع فقط. لا تستخدم بيانات بطاقة حقيقية ولا تحوّل أي مبلغ.</div></article>
     <article className="native-card"><h3>بطاقة SuperQi للتحويل (معاينة)</h3><strong>0000 •••• 0000</strong><p>حساب تجريبي غير قابل للتحويل</p></article>
     <label className="native-field">اسم صاحب البطاقة (مثال فقط)<input value="حساب تجريبي" readOnly/></label>
     <label className="native-field">آخر 4 أرقام (محاكاة)<input value="0000" readOnly/></label>
     <label className="native-checkbox"><input type="checkbox" checked={payConfirmed} onChange={e=>setPayConfirmed(e.target.checked)}/>أؤكد محاكاة التحويل</label>
     <button className="native-primary" disabled={!payConfirmed}>تأكيد التحويل التجريبي</button>
   </form>:product?<div className="native-stack">
     <article className="native-card native-detail"><div className="native-detail-picture"><ProductIcon product={product}/></div><h2>{product.name}</h2>{product.description&&<p>{product.description}</p>}{product.frameDurationDays&&<p>المدة: {product.frameDurationDays} يوم</p>}<div className="native-price-line"><span>السعر</span><strong>{product.allowDiamonds?<><Gem size={17}/>{format(product.priceDiamonds)}</>:format(product.priceMoney)+' '+product.currency}</strong></div></article>
     {product.productType==='username3'&&<label className="native-field">اسم المستخدم الثلاثي<input value={requested} onChange={e=>setRequested(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g,'').slice(0,3))} placeholder="@abc" dir="ltr" maxLength={3}/><small>3 أحرف إنجليزية أو أرقام أو _</small></label>}
     {product.allowDiamonds&&<><button className="native-primary" disabled={product.productType==='username3'&&requested.length!==3} onClick={()=>confirm('تأكيد الشراء؟',product.name+' مقابل '+format(product.priceDiamonds)+' ألماسة افتراضية.',()=>run(()=>{labStore.buy(product.id,requested);setProduct(null);setRequested('')},'تم الشراء بنجاح.'))}><Gem size={18}/> شراء بـ {format(product.priceDiamonds)} ألماسة</button><p className="native-muted">رصيدك: {format(snapshot.wallet.diamonds)} ألماسة</p></>}
     {product.allowMoney&&product.productType!=='username3'&&<button className="native-outline" onClick={()=>openPay({id:product.id,kind:'product',name:product.name,price:product.priceMoney})}>الدفع {format(product.priceMoney)} {product.currency}</button>}
   </div>:section==='home'?<div className="native-section-grid">{sections.map(([id,label,Icon])=><button key={id} className="native-section-tile" onClick={()=>open(id)}><Icon size={26}/><span>{label}</span></button>)}</div>:section==='products'?<div className="native-stack">
     <label className="native-search"><Search size={19}/><input value={search} maxLength={60} onChange={e=>setSearch(e.target.value)} placeholder="ابحث عن منتج أو ميزة" /></label>
     <div className="native-product-grid">{snapshot.products.filter(p=>(p.name+' '+p.description).includes(search.trim())).map(p=><button className="native-product" key={p.id} onClick={()=>{setProduct(p);setRequested('')}}><div className="native-product-picture"><ProductIcon product={p}/></div><strong>{p.name}</strong><span>{p.allowDiamonds?<><Gem size={13}/>{format(p.priceDiamonds)}</>:format(p.priceMoney)+' '+p.currency}</span></button>)}</div>
     {!snapshot.products.some(p=>(p.name+' '+p.description).includes(search.trim()))&&<p className="native-empty">لا توجد منتجات مطابقة.</p>}
   </div>:section==='orders'?<div className="native-stack">{snapshot.orders.map(o=><article className="native-card" key={o.id}><h3>{o.name}</h3><p>الحالة: {o.status}</p><p>الدفع: {o.payment}</p><small>{date(o.date)}</small></article>)}{!snapshot.orders.length&&<p className="native-empty">لا توجد طلبات.</p>}</div>
   :section==='frames'?<div className="native-stack">{snapshot.frames.some(f=>f.active)&&<button className="native-outline" onClick={()=>confirm('إزالة الإطار الحالي؟','يمكن تفعيله مجددًا من إطاراتك.',()=>run(()=>labStore.clearFrame(),'تمت إزالة الإطار مؤقتًا.'))}>إزالة الإطار الحالي</button>}{snapshot.frames.map(f=><article className={'native-card native-frame-row'+(f.active?' active':'')} key={f.id}><FrameIcon frameKey={f.frameKey}/><div><h3>{f.name}</h3><p>{f.active?'مفعّل الآن':'متاح'}</p></div><div className="native-frame-actions">{!f.active&&<button onClick={()=>run(()=>labStore.equip(f.id),'تم تفعيل الإطار.')}>تفعيل</button>}<button className="native-danger-text" onClick={()=>confirm('حذف الإطار؟','سيُحذف '+f.name+' من الإطارات التجريبية. لا يمكن التراجع عن الحذف.',()=>run(()=>labStore.deleteFrame(f.id),'تم حذف الإطار.'),true)}>حذف</button></div></article>)}{!snapshot.frames.length&&<div className="native-empty"><Sparkles size={30}/><p>لا توجد إطارات في حسابك بعد.</p></div>}</div>
   :section==='backgrounds'?<div className="native-stack">{snapshot.backgrounds.map(b=><article className="native-card" key={b.id}><h3>{b.name}</h3>{b.owned?<p>مملوكة</p>:<button className="native-outline" onClick={()=>confirm('شراء خلفية الغرفة؟',b.name+' مقابل '+format(b.diamonds)+' ألماسة افتراضية.',()=>run(()=>labStore.buyBackground(b.id),'تم شراء الخلفية.'))}>{format(b.diamonds)} ♦</button>}</article>)}{!snapshot.backgrounds.length&&<p className="native-empty">لا توجد خلفيات متاحة حاليًا.</p>}</div>
   :<div className="native-stack">{walletCard}<div className="native-advanced-tabs" role="tablist">{([['tasks','المهام'],['diamonds','شراء ألماس'],['wallet','السجل'],['agency','الوكالة']] as const).map(([k,l])=><button key={k} role="tab" aria-selected={advanced===k} onClick={()=>setAdvanced(k)}>{l}</button>)}</div>
    {advanced==='tasks'?<>{snapshot.tasks.map(t=><article className="native-card" key={t.id}><div className="native-task-head"><Gem size={22}/><h3>{t.title}</h3><strong>+{format(t.rewardDiamonds)}</strong></div><p>{t.description}</p><div className="native-progress"><i style={{width:t.verificationType==='daily_visit'?'100%':'0%'}}/></div>{t.verificationType==='daily_visit'?<button className="native-primary" onClick={()=>confirm('استلام المكافأة؟','إضافة '+t.rewardDiamonds+' ألماسات افتراضية إلى المحفظة.',()=>run(()=>labStore.claim(t.id),'تم استلام المكافأة.'))}>استلام</button>:<small>يتم التحقق من هذه المهمة بواسطة النظام/الإدارة.</small>}</article>)}{!snapshot.tasks.length&&<p className="native-empty">لا توجد مهام متاحة.</p>}</>
    :advanced==='diamonds'?<>{snapshot.packages.map(p=><article className="native-diamond-package" key={p.id}><div><h3>{p.title}</h3><strong>{format(p.diamonds)} ألماسة</strong><small>{format(p.price)} IQD</small></div><button onClick={()=>openPay({id:p.id,kind:'package',name:p.title,price:p.price})}>شراء</button></article>)}</>
    :advanced==='wallet'?<>{snapshot.transactions.map(t=><article className="native-card" key={t.id}><div className="native-transaction"><h3>{t.description}</h3><strong className={t.amount>=0?'positive':'negative'}>{t.amount>=0?'+':''}{format(t.amount)}</strong></div><p>الرصيد بعد العملية: {format(t.balance)}</p><small>{date(t.date)}</small></article>)}{!snapshot.transactions.length&&<p className="native-empty">لا توجد حركات في المحفظة.</p>}</>
    :snapshot.agency?<article className="native-card"><h3>طلب الوكالة</h3><p>الحالة: {snapshot.agency.status}</p></article>:<form className="native-stack" onSubmit={e=>{e.preventDefault();confirm('إرسال طلب وكالة تجريبي؟','سيبقى الطلب محليًا ولن يُرسل إلى الإدارة.',()=>run(()=>labStore.submitAgency(agencyForm.name,agencyForm.province,agencyForm.phone),'تم إرسال طلب الوكالة التجريبي.'))}}><h3>التقديم كوكيل</h3><p className="native-muted">استخدم بيانات افتراضية فقط.</p>{([['name','الاسم الكامل'],['province','المحافظة'],['phone','الهاتف'],['whatsapp','WhatsApp'],['telegram','Telegram'],['experience','الخبرة']] as const).map(([k,l])=><label className="native-field" key={k}>{l}<input required={['name','province','phone'].includes(k)} value={agencyForm[k]} onChange={e=>setAgencyForm({...agencyForm,[k]:e.target.value})}/></label>)}<button className="native-primary">إرسال طلب الوكالة</button></form>}
   </div>}
   {confirmation&&<div className="native-dialog-backdrop" onClick={()=>setConfirmation(null)}><div className="native-dialog" role="dialog" aria-modal="true" aria-label={confirmation.title} onClick={e=>e.stopPropagation()}><h2>{confirmation.title}</h2><p>{confirmation.body}</p><div><button className="native-outline" onClick={()=>setConfirmation(null)}>إلغاء</button><button className={'native-primary'+(confirmation.danger?' native-danger':'')} onClick={()=>{const action=confirmation.action;setConfirmation(null);action()}}>تأكيد</button></div></div></div>}
 </section>
}

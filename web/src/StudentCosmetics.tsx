import {useEffect,useState,useRef,type CSSProperties} from 'react'
import {Sparkles,ChevronLeft,ArrowRight,Check,LockKeyhole,Palette,RefreshCw,Plus,Archive,Gift,Search} from 'lucide-react'
import {StableInput} from './StableField'
import VerifiedBadge,{type VerificationFields} from './VerifiedBadge'
import {rpc} from './productionClient'
import {adminError} from './previewAdminApi'
import {registerMobileBack} from './mobileBack'
import './student-cosmetics.css'

type Kind='solid'|'gradient'|'sticker'
type Sticker='VIP'|'نجم'|'متميز'|'مجتهد'
type Category='name'|'sticker'
type Decoration={kind:Kind;color1:string;color2:string|null;sticker:Sticker|null}
type NameFont='normal'|'bold'|'heavy'|'book'|'decorative'
const nameFonts:Record<NameFont,string>={normal:'الخط العادي',bold:'سميك',heavy:'عريض جداً',book:'كلاسيكي',decorative:'مزخرف'}
export type CosmeticDecoration={font?:NameFont;name?:Decoration;sticker?:Decoration;verification?:VerificationFields}
type Item=Decoration&{id:string;title:string;min_xp:number;owned:boolean;equipped:boolean;active?:boolean}
type Catalog={enabled:boolean;owner:boolean;xp:number;items:Item[]}
const stickers:Sticker[]=['VIP','نجم','متميز','مجتهد']
const changedEvent='student-cosmetic-changed'
const color=(v:string|null|undefined)=>typeof v==='string'&&/^#[a-f0-9]{6}$/i.test(v)?v:null
const category=(kind:Kind):Category=>kind==='sticker'?'sticker':'name'
const number=(value:number)=>value.toLocaleString('ar-IQ')
function NameDecoration({name,decoration}:{name:string;decoration?:CosmeticDecoration}){const n=decoration?.name,s=decoration?.sticker,first=color(n?.color1),second=color(n?.color2),tint=color(s?.color1),tag=s?.sticker&&stickers.includes(s.sticker)?s.sticker:null;const gradient=n?.kind==='gradient'&&!!first&&!!second,style:CSSProperties=gradient?{backgroundImage:'linear-gradient(110deg,'+first+','+second+')',color:first??undefined}:first?{color:first}:{};return <span className="scos-name-wrap"><span className={(gradient?'scos-name-gradient ':'')+'scos-font-'+(decoration?.font&&Object.prototype.hasOwnProperty.call(nameFonts,decoration.font)?decoration.font:'normal')} style={style}>{name}</span>{tag&&tint&&<small className="scos-sticker" style={{'--scos-sticker-color':tint} as CSSProperties} aria-label={'ملصق زينة '+tag}>{tag}</small>}</span>}

// No equipment/XP is inferred locally; permission errors or unavailable RPCs show a plain name.
export function useCosmeticNames(ids:(string|null|undefined)[],enabled=true){
 const key=[...new Set(ids.filter((id):id is string=>!!id))].sort().join(','),[map,setMap]=useState<Record<string,CosmeticDecoration>>({});
 useEffect(()=>{let live=true,seq=0;const load=()=>{const token=++seq;if(!enabled||!key){setMap({});return}const list=key.split(',');const chunks:Array<string[]>=[];for(let i=0;i<list.length;i+=100)chunks.push(list.slice(i,i+100));
   void Promise.all(chunks.map(p_users=>rpc<Record<string,CosmeticDecoration>>('student_cosmetic_names_v1',{p_users}).catch(()=>({})))).then(rows=>{if(live&&token===seq)setMap(Object.assign({},...rows))})
 };setMap({});load();if(enabled){window.addEventListener(changedEvent,load);window.addEventListener('focus',load)}return()=>{live=false;seq++;window.removeEventListener(changedEvent,load);window.removeEventListener('focus',load)}},[key,enabled]);return map
}
function FetchedCosmeticName({userId,name}:{userId:string;name:string}){const map=useCosmeticNames([userId],true);return <NameDecoration name={name} decoration={map[userId]}/>}
export function CosmeticName({userId,name,decoration,fetch=true,productionMode=true}:{userId:string;name:string;decoration?:CosmeticDecoration;fetch?:boolean;productionMode?:boolean}){
 if(fetch&&productionMode)return <FetchedCosmeticName userId={userId} name={name}/>;
 return <NameDecoration name={name} decoration={productionMode?decoration:undefined}/>
}
// Pure row renderer: the containing screen performs the bounded batch request;
// no row mounts its own network request.
export function AccountName({userId,name,decoration,person,productionMode=true,size=16}:{userId:string;name:string;decoration?:CosmeticDecoration;person?:VerificationFields|null;productionMode?:boolean;size?:number}){
 return <span className="scos-account-label"><CosmeticName userId={userId} name={name} decoration={decoration} fetch={false} productionMode={productionMode}/><VerifiedBadge person={productionMode?(decoration?.verification??person):person} size={size}/></span>
}
// A separate cosmetic preference; never modifies locked profile fields.
export function NameFontPicker({uid,name,notice}:{uid:string;name:string;notice:(s:string)=>void}){
 const map=useCosmeticNames([uid]),[busy,setBusy]=useState(false),[chosen,setChosen]=useState<NameFont|null>(null);
 const selected=chosen??map[uid]?.font??'normal';
 async function choose(font:NameFont){if(busy||font===selected)return;setBusy(true);try{const saved=await rpc<NameFont>('student_name_font_set_v1',{p_font:font});setChosen(saved);window.dispatchEvent(new Event(changedEvent));notice('تم تغيير خط اسمك مجاناً')}catch{notice('تعذر تغيير الخط. حاول مجدداً.')}finally{setBusy(false)}}
 return <section className="scos-font-picker" dir="rtl"><strong>خط اسمك · مجاناً</strong><small>غيّر مظهر اسمك في أي وقت</small><div>{(Object.keys(nameFonts) as NameFont[]).map(font=><button type="button" key={font} disabled={busy} aria-pressed={selected===font} onClick={()=>void choose(font)}><span className={'scos-font-'+font}>{name}</span><small>{nameFonts[font]} {selected===font&&<Check size={12}/>}</small></button>)}</div></section>
}
function Preview({item}:{item:Decoration}){const d:CosmeticDecoration=item.kind==='sticker'?{sticker:item}:{name:item};return <NameDecoration name="اسم Student" decoration={d}/>}
function userError(e:unknown){const m=(e as Error)?.message??'';return m.includes('insufficient_xp')?'لم تبلغ نقاط XP المطلوبة بعد.':m.includes('feature_disabled')?'المكافآت غير متاحة حالياً.':m.includes('cosmetic_not_found')?'لم تعد هذه الزينة متاحة.':'تعذّر تنفيذ العملية. حاول مجدداً.'}
export function CosmeticsStore({notice}:{notice:(s:string)=>void}){const [catalog,setCatalog]=useState<Catalog|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(''),[busy,setBusy]=useState(''),[filter,setFilter]=useState<'all'|Category>('all');const alive=useRef(true),version=useRef(0)
 async function load(){const token=++version.current;setLoading(true);try{const c=await rpc<Catalog>('student_cosmetics_catalog_v1');if(alive.current&&token===version.current){setCatalog(c);setError('')}}catch(e){if(alive.current&&token===version.current){setError(userError(e));setCatalog(null)}}finally{if(alive.current&&token===version.current)setLoading(false)}}
 useEffect(()=>{alive.current=true;void load();return()=>{alive.current=false;version.current++}},[])
 async function equip(i:Item|null,k:Category){if(busy)return;setBusy(i?.id??k);try{await rpc('student_cosmetics_equip_v1',{p_id:i?.id??null,p_category:k});window.dispatchEvent(new Event(changedEvent));await load();notice(i?'تم استخدام الزينة':'تمت إزالة الزينة')}catch(e){notice(userError(e))}finally{if(alive.current)setBusy('')}}
 if(error)return <div className="scos-empty"><p>{error}</p><button type="button" onClick={()=>void load()}>إعادة المحاولة</button></div>
 if(loading&&!catalog)return <p className="scos-empty" role="status">جاري تحميل المكافآت…</p>
 if(!catalog?.enabled)return <p className="scos-empty">المكافآت غير متاحة حالياً.</p>
 const items=catalog.items.filter(i=>filter==='all'||category(i.kind)===filter);return <section className="scos-store" dir="rtl"><div className="scos-hero"><span className="scos-hero-icon"><Sparkles size={22}/></span><div><strong>مكافآت XP</strong><small>{catalog.owner?'مجانية للإدارة · دون شروط':number(catalog.xp)+' XP · النقاط لا تُخصم عند استخدام الجوائز'}</small></div><button type="button" className="scos-refresh" aria-label="تحديث" disabled={loading||!!busy} onClick={()=>void load()}><RefreshCw size={17}/></button></div><div className="scos-tabs">{([['all','الكل'],['name','الأسماء'],['sticker','الملصقات']] as const).map(([id,label])=><button key={id} className={filter===id?'active':''} onClick={()=>setFilter(id)}>{label}</button>)}</div>{items.length===0&&<p className="scos-empty">لا توجد مكافآت في هذا القسم.</p>}<div className="scos-grid">{items.map(i=>{const available=catalog.owner||i.owned||catalog.xp>=i.min_xp;return <article className="scos-card" key={i.id}><div className="scos-item-preview"><Preview item={i}/></div><strong>{i.title}</strong><small>{catalog.owner?'مجاناً':i.owned?'مكتسبة':number(i.min_xp)+' XP'}</small><button type="button" disabled={!available||!!busy} className={i.equipped?'selected':''} onClick={()=>void equip(i.equipped?null:i,category(i.kind))}>{i.equipped?<><Check size={14}/> مستخدمة · إزالة</>:available?<>{busy===i.id?'جارٍ الحفظ…':'استخدام'}</>:<><LockKeyhole size={13}/> تحتاج {number(Math.max(0,i.min_xp-catalog.xp))} XP</>}</button></article>})}</div><p className="scos-foot">ملصقات الزينة لا تعني توثيق الحساب ولا تمنح صلاحيات إدارية.</p></section>}
export function CosmeticsMarket({children,notice,enabled=true}:{children:React.ReactNode;notice:(s:string)=>void;enabled?:boolean}){const[open,setOpen]=useState(false);useEffect(()=>{if(!enabled)setOpen(false)},[enabled]);useEffect(()=>registerMobileBack(()=>{if(!open)return false;setOpen(false);return true},46),[open]);return <>{enabled&&<button type="button" onClick={()=>setOpen(v=>!v)} className="scos-market-link">{open?<ArrowRight size={20}/>:<Palette size={20}/>}<div><strong>{open?'رجوع إلى المتجر':'مكافآت الأسماء والملصقات'}</strong>{!open&&<small>ألوان · تدرجات · ملصقات VIP</small>}</div><ChevronLeft size={17}/></button>}{open&&enabled?<CosmeticsStore notice={notice}/>:children}</>}
const emptyDraft=()=>({id:'',title:'',kind:'solid' as Kind,color1:'#E8A11F',color2:'#DB2777',sticker:'VIP' as Sticker,min_xp:'100',active:true})
type GiftPerson={id:string;full_name:string|null;username:string|null}
type GiftSelection={person:GiftPerson;item:Item}
function giftPersonLabel(p:GiftPerson){return (p.full_name||p.username||'حساب Student')+(p.username?' (@'+p.username+')':' · '+p.id)}
function CosmeticsGiftAdmin({rows,notice}:{rows:Item[];notice:(s:string)=>void}){
 const [query,setQuery]=useState(''),[matches,setMatches]=useState<GiftPerson[]>([]),[person,setPerson]=useState<GiftPerson|null>(null),[itemId,setItemId]=useState(''),[pending,setPending]=useState<GiftSelection|null>(null),[searching,setSearching]=useState(false),[searchError,setSearchError]=useState(''),[busy,setBusy]=useState(false),[result,setResult]=useState('');
 const live=useRef(true),epoch=useRef(0),grantLock=useRef(false);const active=rows.filter(i=>i.active!==false),item=active.find(i=>i.id===itemId);
 const decorations=useCosmeticNames([...matches.map(p=>p.id),person?.id],true)
 const display=(p:GiftPerson)=><AccountName userId={p.id} name={giftPersonLabel(p)} decoration={decorations[p.id]}/>
 useEffect(()=>{live.current=true;return()=>{live.current=false;epoch.current++}},[])
 useEffect(()=>{const token=++epoch.current,q=query.trim().replace(/^@/,'');setMatches([]);setSearchError('');setSearching(true);const timer=window.setTimeout(()=>{void rpc<GiftPerson[]>('student_cosmetics_admin_people_v1',{p_query:q}).then(r=>{if(live.current&&token===epoch.current){setMatches(r??[]);setSearching(false)}}).catch(e=>{if(live.current&&token===epoch.current){setSearchError(adminError(e));setSearching(false)}})},240);return()=>{window.clearTimeout(timer);epoch.current++}
 },[query])
 async function gift(){if(grantLock.current||!pending)return;const selection=pending;grantLock.current=true;setBusy(true);
  try{const r=await rpc<{ok:boolean;granted:boolean;already_owned:boolean}>('student_cosmetics_admin_gift_v1',{p_user:selection.person.id,p_item:selection.item.id});if(!r?.ok)throw Error('invalid gift receipt');if(live.current){const msg=r.already_owned?'الحساب يمتلك هذه المكافأة بالفعل.':'تم إهداء '+selection.item.title+' إلى '+giftPersonLabel(selection.person)+' مجاناً. يمكنه استخدامها من المتجر.';setResult(msg);setPending(null);notice(msg);window.dispatchEvent(new Event(changedEvent))}}
  catch(e){if(live.current){const message=String((e as Error)?.message??'');const msg=message.includes('cosmetic_recipient_not_found')?'لم يعد حساب المستلم موجوداً.':message.includes('cosmetic_not_found')?'هذه المكافأة مؤرشفة أو غير موجودة.':adminError(e);setResult(msg);notice(msg)}}
  finally{grantLock.current=false;if(live.current)setBusy(false)}
 }
 return <div className="scos-gift-admin"><h4><Gift size={17}/> إهداء زينة مجاناً</h4><p>اختر حساباً ومكافأة من المتجر. لا تُخصم نقاط XP، ويختار المستلم وقت استخدامها.</p>
 <label className="scos-gift-query"><span><Search size={14}/> ابحث عن الحساب بالاسم أو اسم المستخدم أو معرف الحساب</span><StableInput value={query} disabled={busy||!!pending} placeholder="ابحث عن المستخدم" onChange={e=>{setQuery(e.target.value);setPerson(null);setResult('')}}/></label>
 {searching?<p role="status">جاري البحث…</p>:searchError?<p role="alert">{searchError}</p>:!matches.length?<p>لا توجد حسابات مطابقة.</p>:matches.length>0&&!pending&&<div className="scos-gift-results" aria-label="نتائج البحث">{matches.map(p=><button type="button" key={p.id} disabled={busy} className={person?.id===p.id?'selected':''} onClick={()=>{setPerson(p);setResult('')}}><span>{display(p)}</span>{person?.id===p.id&&<Check size={15}/>}</button>)}</div>}
 {person&&<small className="scos-gift-selected">المستلم: {display(person)}</small>}
 <label>المكافأة<select value={itemId} disabled={busy||!!pending} onChange={e=>{setItemId(e.target.value);setResult('')}}><option value="">اختر لوناً أو تدرّجاً أو ملصقاً</option>{active.map(i=><option key={i.id} value={i.id}>{i.title}</option>)}</select></label>
 {item&&<div className="scos-item-preview"><Preview item={item}/></div>}
 {pending?<div className="scos-gift-confirm" role="group" aria-label="تأكيد الهدية"><strong>تأكيد الهدية</strong><p>{pending.item.title} إلى {display(pending.person)} · مجاناً (0 XP)</p><div className="scos-admin-actions"><button type="button" disabled={busy} onClick={()=>void gift()}>{busy?'جارٍ الإهداء…':'تأكيد الإهداء'}</button><button type="button" disabled={busy} onClick={()=>setPending(null)}>إلغاء</button></div></div>:<button type="button" disabled={busy||!person||!item} onClick={()=>{if(person&&item){setPending({person,item});setResult('')}}}><Gift size={15}/> إهداء</button>}
 {result&&<p role="status">{result}</p>}</div>
}
export function CosmeticsAdmin({notice}:{notice:(s:string)=>void}){const [rows,setRows]=useState<Item[]>([]),[draft,setDraft]=useState(emptyDraft),[editing,setEditing]=useState(false),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState('');const alive=useRef(true);
 async function load(){try{const r=await rpc<Item[]>('student_cosmetics_admin_v1');if(alive.current){setRows(r);setError('')}}catch{if(alive.current)setError('تعذر تحميل المكافآت.')}finally{if(alive.current)setLoading(false)}}
 useEffect(()=>{alive.current=true;void load();return()=>{alive.current=false}},[])
 function edit(i?:Item){setDraft(i?{id:i.id,title:i.title,kind:i.kind,color1:i.color1,color2:i.color2??'#DB2777',sticker:i.sticker??'VIP',min_xp:String(i.min_xp),active:i.active!==false}:emptyDraft());setEditing(true)}
 async function save(e:React.FormEvent){e.preventDefault();if(busy)return;const xp=Number(draft.min_xp);if(!Number.isSafeInteger(xp)||xp<0||xp>100000000||draft.title.trim().length<2){notice('تحقق من الاسم والحد المطلوب من XP.');return}setBusy(true);try{await rpc('student_cosmetics_admin_save_v1',{p_item:{...draft,id:draft.id||null,min_xp:xp,color2:draft.kind==='gradient'?draft.color2:null,sticker:draft.kind==='sticker'?draft.sticker:null}});setEditing(false);await load();window.dispatchEvent(new Event(changedEvent));notice('تم حفظ المكافأة')}catch(e){notice(userError(e))}finally{if(alive.current)setBusy(false)}}
 async function archive(i:Item){if(busy||!confirm(i.active===false?'إعادة إتاحة هذه المكافأة؟':'أرشفة هذه المكافأة وإخفاؤها عن المستخدمين؟'))return;setBusy(true);try{await rpc('student_cosmetics_admin_save_v1',{p_item:{id:i.id,title:i.title,kind:i.kind,color1:i.color1,color2:i.color2,sticker:i.sticker,min_xp:i.min_xp,active:i.active===false}});await load();notice('تم تحديث المكافأة')}catch(e){notice(userError(e))}finally{if(alive.current)setBusy(false)}}
 return <section className="scos-admin" dir="rtl"><div className="scos-admin-heading"><h3>مكافآت XP</h3><button type="button" onClick={()=>edit()}><Plus size={17}/> إضافة مكافأة</button></div><CosmeticsGiftAdmin rows={rows} notice={notice}/>{error&&<p role="alert">{error}</p>}{editing&&<form className="scos-admin-form" onSubmit={save}><label>اسم المكافأة<StableInput required minLength={2} maxLength={80} value={draft.title} onChange={e=>setDraft(v=>({...v,title:e.target.value}))}/></label><label>نوع الزينة<select disabled={!!draft.id} value={draft.kind} onChange={e=>setDraft(v=>({...v,kind:e.target.value as Kind}))}><option value="solid">لون اسم</option><option value="gradient">تدرج اسم</option><option value="sticker">ملصق زينة</option></select></label><div className="scos-admin-colors"><label>اللون<input type="color" value={draft.color1} onChange={e=>setDraft(v=>({...v,color1:e.target.value}))}/></label>{draft.kind==='gradient'&&<label>اللون الثاني<input type="color" value={draft.color2} onChange={e=>setDraft(v=>({...v,color2:e.target.value}))}/></label>}</div>{draft.kind==='sticker'&&<label>نوع الملصق<select value={draft.sticker} onChange={e=>setDraft(v=>({...v,sticker:e.target.value as Sticker}))}>{stickers.map(t=><option key={t}>{t}</option>)}</select></label>}<label>XP اللازمة<input required type="number" min={0} max={100000000} step={1} value={draft.min_xp} onChange={e=>setDraft(v=>({...v,min_xp:e.target.value}))}/></label><label className="scos-check"><input type="checkbox" checked={draft.active} onChange={e=>setDraft(v=>({...v,active:e.target.checked}))}/> متاحة</label><div className="scos-admin-actions"><button disabled={busy} type="submit">حفظ</button><button type="button" disabled={busy} onClick={()=>setEditing(false)}>إلغاء</button></div></form>}{loading?<p>جاري التحميل…</p>:rows.map(i=><div key={i.id} className="scos-admin-row"><Preview item={i}/><div><strong>{i.title}</strong><small>{number(i.min_xp)} XP · {i.active===false?'مؤرشفة':'متاحة'}</small></div><button type="button" disabled={busy} onClick={()=>edit(i)}>تعديل</button><button type="button" disabled={busy} aria-label={i.active===false?'إتاحة':'أرشفة'} onClick={()=>void archive(i)}><Archive size={16}/></button></div>)}</section>
}

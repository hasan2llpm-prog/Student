import {useState} from 'react'
import {ArrowLeftRight,BookOpen,CalendarDays,Bookmark,Search,Layers,Volume2,Copy,X,Languages,ChevronLeft,Lock} from 'lucide-react'
import './stage-education.css'

export function StageTranslation(){
 const [from,setFrom]=useState<'en'|'ar'>('en'),[text,setText]=useState('')
 const lang=from==='en'?'الإنجليزية':'العربية',to=from==='en'?'العربية':'الإنجليزية'
 return <section className="ed-page" dir="rtl">
   <div className="ed-language"><button type="button" className="ed-language-name" onClick={()=>setFrom(from==='en'?'ar':'en')}>{lang}</button>
   <button className="ed-swap" type="button" aria-label="تبديل اللغات" onClick={()=>setFrom(from==='en'?'ar':'en')}><ArrowLeftRight size={21}/></button><button type="button" className="ed-language-name" onClick={()=>setFrom(from==='en'?'ar':'en')}>{to}</button></div>
   <div className="ed-translate-card"><header><strong>{lang}</strong>{text&&<button className="ed-icon" aria-label="مسح النص" onClick={()=>setText('')}><X size={19}/></button>}</header>
     <textarea dir={from==='en'?'ltr':'rtl'} lang={from} maxLength={5000} rows={5} value={text} onChange={e=>setText(e.target.value)} placeholder="اكتب النص هنا" aria-label="النص المراد ترجمته"/>
     <footer><small>{text.length}/5000</small><button disabled className="ed-icon" aria-label="النطق متاح قريباً"><Volume2 size={19}/></button></footer>
   </div>
   <button className="ed-primary" disabled><Languages size={19}/> ترجمة <span>قريباً</span></button>
   <div className="ed-translate-card ed-output"><header><strong>{to}</strong><button className="ed-icon" disabled aria-label="النسخ متاح قريباً"><Copy size={18}/></button></header><div className="ed-output-note"><Lock size={16}/> الترجمة ستتوفر قريباً</div></div>
 </section>
}
type VocabularyTab='daily'|'dictionary'|'saved'|'levels'
const tabs=[{id:'daily' as const,title:'كلمات اليوم',icon:CalendarDays,color:'#1976d2',tint:'#eaf4ff'},{id:'dictionary' as const,title:'قاموس الكلمات',icon:BookOpen,color:'#7954c4',tint:'#f2edff'},{id:'saved' as const,title:'كلماتي',icon:Bookmark,color:'#0c9476',tint:'#e7f8f2'},{id:'levels' as const,title:'المستويات',icon:Layers,color:'#d28a26',tint:'#fff4df'}]
export function StageVocabulary(){
 const [selected,setSelected]=useState<VocabularyTab|null>(null),[query,setQuery]=useState('')
 const active=tabs.find(t=>t.id===selected)
 if(active)return <section className="ed-page" dir="rtl"><button className="ed-back" onClick={()=>{setSelected(null);setQuery('')}}><ChevronLeft size={19}/> المفردات</button><div className="ed-vocab-head"><span className="ed-vocab-icon" style={{background:active.tint,color:active.color}}><active.icon size={26}/></span><strong>{active.title}</strong><span className="ed-soon">قريباً</span></div>
 {selected==='dictionary'&&<label className="ed-search"><Search size={19}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="ابحث عن كلمة" autoComplete="off"/></label>}
 {selected==='levels'&&<div className="ed-levels">{['A1','A2','B1','B2','C1'].map(level=><div className="ed-level" key={level}><strong>{level}</strong><Lock size={16}/></div>)}</div>}
 </section>
 return <section className="ed-page" dir="rtl"><div className="ed-vocab-intro"><span className="ed-vocab-icon"><BookOpen size={27}/></span><div><b>المفردات</b><small>قاموس • مراجعة • كلمات يومية</small></div></div><div className="ed-vocab-list">{tabs.map(t=><button className="ed-vocab-row" key={t.id} onClick={()=>setSelected(t.id)}><span className="ed-vocab-icon" style={{background:t.tint,color:t.color}}><t.icon size={24}/></span><strong>{t.title}</strong><span className="ed-soon">قريباً</span><ChevronLeft size={17}/></button>)}</div></section>
}

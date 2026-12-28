import {useEffect,useMemo,useRef,useState} from 'react'
import {ArrowRight,BookOpen,Bookmark,CheckCircle2,ChevronLeft,RefreshCw,Search,Volume2} from 'lucide-react'
import {StableInput} from './StableField'
import {registerMobileBack} from './mobileBack'
import {disposeStudentSpeech,playStudentSpeech,stopStudentSpeech} from './studentSpeech'
import {loadGrammar,filterGrammar,grammarUnit,grammarOptions,type GrammarCatalog,type GrammarLesson,type GrammarTopic} from './grammarContent'
import {useSkillProgress} from './languageSkillsProgress'
import {cachedGrammarBookmarks,queueGrammarBookmark,syncGrammarBookmarks} from './grammarBookmarks'
import './language-skills.css'
import './grammar-library.css'

type Notice=(message:string)=>void
type Props={uid?:string;notice:Notice;speechEnabled:boolean;offlineOnly?:boolean}
type Model=ReturnType<typeof useSkillProgress>
type View={topic:string;lesson?:string}|null
function Listen({text,enabled,notice}:{text:string;enabled:boolean;notice:Notice}){
 if(!enabled)return null
 return <div className="ls-actions grammar-listen">{(['british','american'] as const).map(accent=><button key={accent} type="button" aria-label={accent==='british'?'النطق البريطاني':'النطق الأمريكي'} onClick={()=>playStudentSpeech(text,accent,1,()=>{},notice)}><span aria-hidden="true">{accent==='british'?'🇬🇧':'🇺🇸'}</span>{accent==='british'?'بريطاني':'أمريكي'}<Volume2 size={15}/></button>)}</div>
}
function Item({title,subtitle,level,onOpen,saved,done}:{title:string;subtitle:string;level:string;onOpen:()=>void;saved?:boolean;done?:boolean}){
 return <button className="ls-section grammar-item" type="button" onClick={onOpen}><i><BookOpen size={18}/></i><span><strong dir="ltr">{title}</strong><small>{subtitle}</small></span>{saved&&<Bookmark size={16} aria-label="محفوظة"/>}{done&&<CheckCircle2 size={18} className="ls-good" aria-label="أُجيب بشكل صحيح"/>}<b className="grammar-level">{level}</b><ChevronLeft size={17}/></button>
}
function Lesson({lesson,topic,notice,speechEnabled,canSave,saved,onSave,answer,onAnswer}:{lesson:GrammarLesson;topic:GrammarTopic;notice:Notice;speechEnabled:boolean;canSave:boolean;saved:boolean;onSave:()=>void;answer:number|undefined;onAnswer:(n:number)=>void}){
 return <>
  <article className="ls-card grammar-heading"><div><h2 dir="ltr">{topic.titleEn}</h2><span className="grammar-level">{lesson.level}</span></div><strong>{topic.titleAr}</strong><small>{lesson.lessonTitleAr}</small>{canSave&&<button type="button" className="ls-minor" disabled={saved} onClick={onSave}><Bookmark size={16}/>{saved?'تم الحفظ للمراجعة':'ذكرني لاحقاً'}</button>}</article>
  <article className="ls-card"><h3>الشرح بالعربية</h3><p>{lesson.explanationAr}</p></article>
  <article className="ls-card"><h3 dir="ltr">Explanation in English</h3><p dir="ltr">{lesson.explanationEn}</p><Listen text={lesson.explanationEn} enabled={speechEnabled} notice={notice}/></article>
  <article className="ls-card"><h3>الصيغة · Form</h3><p className="ls-translation" dir="ltr">{lesson.form}</p><h3>الاستخدامات · Uses</h3>{lesson.uses.map((u,i)=><p dir="ltr" key={i}>• {u}</p>)}{lesson.commonMistakes.length>0&&<><h3>الأخطاء الشائعة · Common mistakes</h3>{lesson.commonMistakes.map((m,i)=><p dir="ltr" key={i}>• {m}</p>)}</>}</article>
  <article className="ls-card"><h3>أمثلة · Examples</h3>{lesson.examples.map((ex,i)=><div key={i} className="grammar-example"><strong dir="ltr">{ex.en}</strong><p>{ex.ar}</p><Listen text={ex.en} enabled={speechEnabled} notice={notice}/></div>)}</article>
  <article className="ls-card"><h3>التدريب · Practice</h3><p dir="ltr">{lesson.question}</p><div className="ls-options">{grammarOptions(lesson).map(o=><button key={o.index} type="button" dir="ltr" aria-pressed={answer===o.index} className={answer===o.index?(o.index===lesson.correctIndex?'correct':'incorrect'):''} onClick={()=>onAnswer(o.index)}>{o.text}</button>)}</div>{answer!==undefined&&<p role="status" className={answer===lesson.correctIndex?'ls-good':'ls-error'}>{answer===lesson.correctIndex?'✓ صحيح · Correct':'✗ حاول مرة أخرى · Try again'}</p>}</article>
 </>
}
function GrammarContent({uid,notice,speechEnabled,offlineOnly=false,model}:{uid?:string;notice:Notice;speechEnabled:boolean;offlineOnly?:boolean;model?:Model}){
 const [catalog,setCatalog]=useState<GrammarCatalog|null>(null),[failed,setFailed]=useState(false),[reload,setReload]=useState(0),[query,setQuery]=useState(''),[tab,setTab]=useState<'all'|'saved'>('all'),[view,setView]=useState<View>(null),[dailyView,setDailyView]=useState(false)
 const [answers,setAnswers]=useState<Record<string,number>>({}),[bookmarks,setBookmarks]=useState<Set<string>>(()=>uid?cachedGrammarBookmarks(uid):new Set())
 const active=useRef(true),progress=model?.data,sequence=progress?.sequence_index,previousSequence=useRef(sequence)
 useEffect(()=>{active.current=true;return()=>{active.current=false;disposeStudentSpeech()}},[])
 useEffect(()=>{let live=true;setFailed(false);void loadGrammar().then(x=>{if(live)setCatalog(x)}).catch(()=>{if(live)setFailed(true)});return()=>{live=false}},[reload])
 useEffect(()=>{if(previousSequence.current!==undefined&&sequence!==undefined&&previousSequence.current!==sequence){setAnswers({});if(dailyView){setView(null);setDailyView(false)}}previousSequence.current=sequence},[sequence])
 const topics=catalog?.topics
 useEffect(()=>{
  if(!uid||!topics)return
  let live=true
  const sync=()=>{if(!offlineOnly&&navigator.onLine)void syncGrammarBookmarks(uid,topics).then(x=>{if(live)setBookmarks(x)}).catch(()=>{})}
  setBookmarks(cachedGrammarBookmarks(uid));sync();window.addEventListener('online',sync);window.addEventListener('focus',sync)
  return()=>{live=false;window.removeEventListener('online',sync);window.removeEventListener('focus',sync)}
 },[uid,topics,offlineOnly])
 function back(){stopStudentSpeech();if(view?.lesson&&!dailyView){setView({topic:view.topic});return true}if(view){setView(null);setDailyView(false);return true}if(tab==='saved'){setTab('all');return true}return false}
 useEffect(()=>registerMobileBack(back,35),[view,dailyView,tab])
 const daily=useMemo(()=>catalog&&sequence!==undefined&&progress?.completed_units!==100?grammarUnit(catalog,sequence):[],[catalog,sequence,progress?.completed_units])
 const filtered=useMemo(()=>catalog?filterGrammar(catalog.topics,query).filter(t=>tab==='all'||bookmarks.has(t.key)):[],[catalog,query,tab,bookmarks])
 const topic=catalog?.topics.find(t=>t.key===view?.topic),lesson=topic?.lessons.find(l=>l.id===view?.lesson)
 const ready=daily.length===3&&daily.every(l=>answers[l.id]===l.correctIndex)
 function open(topic:string,lesson?:string,isDaily=false){stopStudentSpeech();setDailyView(isDaily);setView({topic,lesson})}
 async function save(t:GrammarTopic){
  if(!uid||!topics)return
  try{
   setBookmarks(queueGrammarBookmark(uid,t));if(offlineOnly||!navigator.onLine){notice('حُفظت للمراجعة على الجهاز، تتم المزامنة عند فتح القواعد باتصال.');return}
   try{const x=await syncGrammarBookmarks(uid,topics);if(active.current){setBookmarks(x);notice('تمت إضافة القاعدة إلى المحفوظات')}}catch{if(active.current)notice('حُفظت على الجهاز؛ ستتم المزامنة عند عودة الاتصال.')}
  }catch{notice('تعذر حفظ القاعدة على الجهاز.')}
 }
 if(!catalog)return <section className="ls-page grammar-page" dir="rtl"><article className="ls-card">{failed?'تعذر فتح مكتبة القواعد المحلية.':'جاري فتح مكتبة القواعد…'}{failed&&<button type="button" className="ls-minor" onClick={()=>setReload(n=>n+1)}><RefreshCw size={16}/> إعادة المحاولة</button>}</article></section>
 return <section className="ls-page grammar-page" dir="rtl">
  {topic?<>
   <button className="ls-back" type="button" onClick={back}><ArrowRight size={19}/>{lesson&&!dailyView?'العودة إلى دروس القاعدة':'العودة إلى مكتبة القواعد'}</button>
   {lesson?<Lesson key={lesson.id} lesson={lesson} topic={topic} notice={notice} speechEnabled={speechEnabled} canSave={!!uid} saved={bookmarks.has(topic.key)} onSave={()=>void save(topic)} answer={answers[lesson.id]} onAnswer={index=>setAnswers(old=>({...old,[lesson.id]:index}))}/>:<>
    <article className="ls-card grammar-heading"><div><h2 dir="ltr">{topic.titleEn}</h2><span className="grammar-level">{topic.level}</span></div><strong>{topic.titleAr}</strong><small>خمسة دروس مفصلة من المكتبة الأصلية</small>{uid&&<button type="button" className="ls-minor" disabled={bookmarks.has(topic.key)} onClick={()=>void save(topic)}><Bookmark size={16}/>{bookmarks.has(topic.key)?'تم الحفظ':'ذكرني لاحقاً'}</button>}</article>
    {topic.lessons.map(l=><Item key={l.id} title={l.lessonTitleEn} subtitle={l.lessonTitleAr} level={l.level} done={answers[l.id]===l.correctIndex} onOpen={()=>open(topic.key,l.id)}/>)}
   </>}
  </>:<>
   <header><h2>الأزمنة والقواعد</h2><small>60 قاعدة رئيسية · 300 درس بالعربية والإنجليزية</small></header>
   {model&&<article className="ls-progress ls-card"><div><strong>تقدمك</strong>{progress&&<b>{progress.progress_percent}%</b>}</div>{progress?<><progress max={300} value={progress.completed_units*3}/><small>{progress.completed_units*3} / 300 درس · {progress.completed_units===100?'أكملت القسم':`الدفعة ${sequence!+1} / 100`}</small></>:<small>{model.loading?'جاري تحميل تقدمك…':'يمكنك مراجعة جميع الدروس المحلية'}</small>}{model.error&&!offlineOnly&&<p className="ls-error">{model.error}<button className="ls-minor" type="button" onClick={()=>void model.reload()}>مزامنة</button></p>}{offlineOnly&&<small>لا يتم احتساب تقدم جديد في وضع التدريب المحلي.</small>}</article>}
   {daily.length>0&&<><h3>قواعد اليوم</h3><small>أجب بشكل صحيح عن تدريب الدروس الثلاثة لفتح الدفعة التالية.</small>{daily.map(l=><Item key={l.id} title={l.lessonTitleEn} subtitle={l.lessonTitleAr} level={l.level} done={answers[l.id]===l.correctIndex} onOpen={()=>open(l.topicKey,l.id,true)}/>)}<button type="button" className="ls-primary" disabled={!ready||!model||model.offline||model.loading||model.busy||offlineOnly} onClick={()=>void model?.complete()}><CheckCircle2 size={17}/>{model?.busy?'جاري حفظ التقدم…':`إكمال الدفعة وفتح التالية (${daily.filter(l=>answers[l.id]===l.correctIndex).length}/3)`}</button></>}
   <div className="grammar-tabs"><button type="button" className={tab==='all'?'active':''} onClick={()=>setTab('all')}>كل القواعد</button>{uid&&<button type="button" className={tab==='saved'?'active':''} onClick={()=>setTab('saved')}><Bookmark size={16}/> المحفوظات ({bookmarks.size})</button>}</div>
   <label className="grammar-search"><Search size={18}/><StableInput value={query} onChange={e=>setQuery(e.currentTarget.value)} maxLength={80} placeholder="ابحث عن قاعدة بالعربية أو English" aria-label="البحث في القواعد"/></label>
   <small>{filtered.length} قاعدة</small>
   {filtered.length?filtered.map(t=><Item title={t.titleEn} subtitle={t.titleAr+' · 5 دروس'} level={t.level} key={t.key} saved={bookmarks.has(t.key)} onOpen={()=>open(t.key)}/>):<div className="ls-card">{tab==='saved'?'لا توجد قواعد محفوظة مطابقة.':'لا توجد قاعدة مطابقة للبحث.'}</div>}
  </>}
 </section>
}
function AccountGrammar({uid,...props}:Props&{uid:string}){
 const model=useSkillProgress(uid,'grammar',props.offlineOnly)
 return <GrammarContent {...props} uid={uid} model={model}/>
}
export default function GrammarLibraryScreen(props:Props){return props.uid?<AccountGrammar key={props.uid+':'+!!props.offlineOnly} {...props} uid={props.uid}/>:<GrammarContent {...props}/>}

import {useEffect,useRef,useState} from 'react'
import {BookOpen,Headphones,PenLine,Mic,ChevronLeft,ArrowRight,Volume2,Bookmark,CheckCircle2,RefreshCw} from 'lucide-react'
import {StableTextarea} from './StableField'
import {registerMobileBack} from './mobileBack'
import {playStudentSpeech,disposeStudentSpeech} from './studentSpeech'
import {canRecognize,recognizeSpokenEnglish} from './placementSpeech'
import {skills,skillMeta,readingForSequence,listeningForSequence,writingForSequence,speakingForSequence,writingFeedback,findListeningSequence,type Skill,type SkillQuestion} from './languageSkillsContent'
import {useSkillProgress,saveListeningLesson,getSavedListening,type SavedListening} from './languageSkillsProgress'
import './language-skills.css'
const icons={reading:BookOpen,listening:Headphones,writing:PenLine,speaking:Mic}
type Notice=(text:string)=>void
function Sounds({text,enabled,notice,slow=false}:{text:string;enabled:boolean;notice:Notice;slow?:boolean}){
 if(!enabled)return null
 return <div className="ls-actions"><button onClick={()=>playStudentSpeech(text,'british',slow ? .8 : 1,()=>{},notice)}><span>🇬🇧</span> UK {slow?'بطيء':''}<Volume2 size={15}/></button><button onClick={()=>playStudentSpeech(text,'american',1,()=>{},notice)}><span>🇺🇸</span> US طبيعي<Volume2 size={15}/></button></div>
}
function Question({question,index,value,onSelect}:{question:SkillQuestion;index:number;value:number|undefined;onSelect:(v:number)=>void}){
 return <article className="ls-card"><strong dir="ltr">{index+1}. {question.prompt}</strong><small>{{direct:'فهم مباشر',detail:'تفاصيل',inference:'استنتاج',reasoning:'تحليل'}[question.skill]}</small><div className="ls-options">{question.options.map((o,i)=><button key={i} className={i===value?(i===question.correctIndex?'correct':'incorrect'):''} aria-pressed={i===value} onClick={()=>onSelect(i)} dir="ltr">{o}</button>)}</div>{value!==undefined&&<p role="status" className={value===question.correctIndex?'ls-good':'ls-error'}>{value===question.correctIndex?'✓ صحيح':'حاول مرة أخرى'}</p>}</article>
}
function Reading({seq,speechEnabled,notice,onReady}:{seq:number;speechEnabled:boolean;notice:Notice;onReady:(x:boolean)=>void}){
 const item=readingForSequence(seq),[translation,setTranslation]=useState(false),[answers,setAnswers]=useState<Record<number,number>>({})
 function select(i:number,value:number){const next={...answers,[i]:value};setAnswers(next);onReady(item.questions.every((q,j)=>next[j]===q.correctIndex))}
 return <><article className="ls-card"><h2 dir="ltr">{item.title}</h2><p dir="ltr">{item.passageEn}</p><Sounds text={item.passageEn} enabled={speechEnabled} notice={notice} slow/><button className="ls-minor" onClick={()=>setTranslation(v=>!v)}>{translation?'إخفاء الترجمة':'إظهار الترجمة'}</button>{translation&&<p className="ls-translation">{item.passageAr}</p>}</article><h3>خمسة أسئلة للفهم</h3>{item.questions.map((question,i)=><Question key={i} question={question} index={i} value={answers[i]} onSelect={v=>select(i,v)}/>)}</>
}
function Listening({seq,speechEnabled,notice,onReady}:{seq:number;speechEnabled:boolean;notice:Notice;onReady:(x:boolean)=>void}){
 const item=listeningForSequence(seq),[show,setShow]=useState(false),[answer,setAnswer]=useState<number>(),[saved,setSaved]=useState(false),[saving,setSaving]=useState(false)
 async function save(){if(saving||saved)return;setSaving(true);try{await saveListeningLesson(item.id,item.title,item.level);setSaved(true);notice('تمت إضافة الدرس إلى المحفوظات')}catch{notice('تعذر حفظ الدرس. تحقق من الاتصال.')}finally{setSaving(false)}}
 return <><article className="ls-card"><h2 dir="ltr">{item.title} • {item.level}</h2><p>استمع أولاً ثم أظهر النص والترجمة عند الحاجة.</p><Sounds text={item.scriptEn} enabled={speechEnabled} notice={notice} slow/><button className="ls-minor" onClick={()=>setShow(v=>!v)}>{show?'إخفاء النص والترجمة':'إظهار النص والترجمة'}</button>{show&&<><p dir="ltr">{item.scriptEn}</p><p className="ls-translation">{item.scriptAr}</p></>}</article><Question question={item.question} index={0} value={answer} onSelect={v=>{setAnswer(v);onReady(v===item.question.correctIndex)}}/><button className="ls-minor" disabled={saved||saving} onClick={()=>void save()}><Bookmark size={16}/>{saved?'تم الحفظ':saving?'جاري الحفظ…':'ذكرني بهذا الاستماع لاحقاً'}</button></>
}
function Writing({seq,onReady}:{seq:number;onReady:(x:boolean)=>void}){
 const item=writingForSequence(seq),[answer,setAnswer]=useState(''),[checked,setChecked]=useState(false)
 const f=writingFeedback(answer,item.minimumWords)
 return <article className="ls-card"><h2 dir="ltr">Writing • {item.level}</h2><p dir="ltr">{item.promptEn}</p><small>{item.promptAr}</small><label htmlFor="ls-writing">اكتب إجابتك بالإنجليزية</label><StableTextarea id="ls-writing" dir="ltr" value={answer} maxLength={5000} rows={5} onChange={e=>{setAnswer(e.currentTarget.value);setChecked(false);onReady(false)}} placeholder="Write here…"/><small>{f.words} كلمة • {f.sentences} جملة • الحد الأدنى {item.minimumWords}</small><button className="ls-primary" disabled={!answer.trim()} onClick={()=>{setChecked(true);onReady(f.adequate)}}>فحص سريع</button>{checked&&<div className="ls-feedback"><strong>مراجعة ذاتية وليست تصحيحاً آلياً للقواعد</strong><p>{f.adequate?'✓ الطول مناسب':`أضف تفاصيل حتى تصل إلى ${item.minimumWords} كلمة`}</p><p>{f.sentences>=4?'✓ لديك عدة جمل':'حاول كتابة جمل أكثر'}</p><p>{f.capital?'✓ بدأت بحرف كبير':'ابدأ بحرف كبير'}</p><p>{f.punctuated?'✓ علامة نهاية موجودة':'أضف علامة نهاية'}</p>{item.checklist.map(x=><p key={x}>• {x}</p>)}</div>}</article>
}
function Speaking({seq,speechEnabled,notice,onReady}:{seq:number;speechEnabled:boolean;notice:Notice;onReady:(x:boolean)=>void}){
 const item=speakingForSequence(seq),[available,setAvailable]=useState(false),[transcript,setTranscript]=useState(''),[busy,setBusy]=useState(false),[review,setReview]=useState(false)
 const alive=useRef(true),active=useRef<ReturnType<typeof recognizeSpokenEnglish>|null>(null)
 useEffect(()=>{alive.current=true;void canRecognize().then(x=>{if(alive.current)setAvailable(x)}).catch(()=>{});return()=>{alive.current=false;active.current?.cancel();active.current=null}},[])
 function start(){if(active.current||!available)return;disposeStudentSpeech();setBusy(true);setReview(false);onReady(false);setTranscript('');const run=recognizeSpokenEnglish();active.current=run;void run.result.then(t=>{if(alive.current&&active.current===run){setTranscript(t);onReady(true)}}).catch(()=>{if(alive.current&&active.current===run)notice('لم يتم التقاط الكلام. تحقق من إذن الميكروفون أو أعد المحاولة.')}).finally(()=>{if(active.current===run){active.current=null;if(alive.current)setBusy(false)}})}
 function cancel(){active.current?.cancel();active.current=null;setBusy(false)}
 const f=writingFeedback(transcript,15)
 return <><article className="ls-card"><h2 dir="ltr">Speaking • {item.level}</h2><p dir="ltr">{item.promptEn}</p><p>{item.promptAr}</p><strong>نموذج للتدريب</strong><p dir="ltr">{item.model}</p><Sounds text={item.model} enabled={speechEnabled} notice={notice} slow/>{available?<button className="ls-primary" onClick={busy?cancel:start}><Mic size={17}/>{busy?'إلغاء الاستماع':'تحدث الآن'}</button>:<p className="ls-muted">التعرف على الكلام غير متاح على الجهاز الآن. يمكنك التدرب على النموذج بنفسك.</p>}<small>يعرض التطبيق النص الذي التقطه محرك التعرف، وليس درجة مخارج الحروف.</small></article>{transcript&&<article className="ls-card"><strong>ما التقطه Student</strong><p dir="ltr">{transcript}</p><button className="ls-minor" onClick={()=>setReview(true)}>مراجعة المحاولة</button>{review&&<div className="ls-feedback"><p>{f.words} كلمة تم التعرف عليها. {f.words<15?'أضف تفاصيل أكثر.':'راجع ترتيب أفكارك.'}</p><p>قارن نصك بالنموذج: اشرح الموقف والهدف والنتيجة ثم أضف رأيك.</p><small>ملاحظات محلية على النص فقط؛ لا نرسل التسجيل لخدمة تقييم، وقد يعتمد التعرف على خدمة النظام.</small></div>}</article>}<button className="ls-minor" onClick={()=>{onReady(true);notice('تم تحديد التدريب الذاتي كمكتمل')}}>أنهيت التدريب بنفسي</button></>
}
function Lesson({uid,section,notice,speechEnabled}:{uid:string;section:Skill;notice:Notice;speechEnabled:boolean}){
 const model=useSkillProgress(uid,section),p=model.data,[ready,setReady]=useState(false),[readySeq,setReadySeq]=useState<number|null>(null)
 const seq=p?.sequence_index
 // Same sequence stays mounted across Realtime/status updates; only a genuine new lesson resets it.
 const onReady=(v:boolean)=>{setReady(v);setReadySeq(seq??null)}
 useEffect(()=>()=>disposeStudentSpeech(),[])
 if(!p)return <div className="ls-card">{model.loading?'جاري تحميل تقدمك…':model.error||'تعذر تحميل الدرس.'}<button className="ls-minor" onClick={()=>void model.reload()}><RefreshCw size={16}/> إعادة المحاولة</button></div>
 const completed=p.completed_units===250
 return <><div className="ls-progress ls-card"><div><strong>{p.completed_units} / {p.total_units} درس</strong><b>{p.progress_percent}%</b></div><progress max={250} value={p.completed_units}/><small>{completed?'أكملت جميع الدروس!':`الدرس ${p.sequence_index+1}`}</small>{model.error&&<p className="ls-error">{model.error}<button onClick={()=>void model.reload()} className="ls-minor">مزامنة</button></p>}</div>
 <div key={section+'-'+seq} className="ls-lesson">{section==='reading'?<Reading seq={seq!} speechEnabled={speechEnabled} notice={notice} onReady={onReady}/>:section==='listening'?<Listening seq={seq!} speechEnabled={speechEnabled} notice={notice} onReady={onReady}/>:section==='writing'?<Writing seq={seq!} onReady={onReady}/>:<Speaking seq={seq!} speechEnabled={speechEnabled} notice={notice} onReady={onReady}/>}</div>
 <button type="button" className="ls-primary" disabled={completed||model.busy||model.loading||model.offline||!ready||readySeq!==seq} onClick={()=>void model.complete()}><CheckCircle2 size={17}/>{completed?'تم إكمال المهارة':model.busy?'جاري حفظ التقدم…':'إكمال الدرس وفتح التالي'}</button></>
}
function SavedListeningList({uid,notice,speechEnabled,onBack}:{uid:string;notice:Notice;speechEnabled:boolean;onBack:()=>void}){
 const [rows,setRows]=useState<SavedListening[]|null>(null),[selected,setSelected]=useState<number|null>(null),[error,setError]=useState(false)
 useEffect(()=>{let live=true;void getSavedListening(uid).then(x=>{if(live)setRows(x)}).catch(()=>{if(live)setError(true)});return()=>{live=false}},[uid])
 useEffect(()=>registerMobileBack(()=>{if(selected!==null){setSelected(null);return true}onBack();return true},40),[selected,onBack])
 useEffect(()=>()=>disposeStudentSpeech(),[])
 return <><button className="ls-back" onClick={()=>{if(selected!==null)setSelected(null);else onBack()}}><ArrowRight size={19}/>محفوظات الاستماع</button>{selected!==null?<Listening key={selected} seq={selected} speechEnabled={speechEnabled} notice={notice} onReady={()=>{}}/>:error?<p className="ls-card">تعذر تحميل المحفوظات. تحقق من الاتصال.</p>:!rows?<p className="ls-card">جاري تحميل المحفوظات…</p>:!rows.length?<p className="ls-card">لا توجد دروس استماع محفوظة بعد.</p>:rows.map(row=>{const seq=findListeningSequence(row.content_id);return <button className="ls-section" key={row.content_id} disabled={seq===null} onClick={()=>setSelected(seq)}><i><Bookmark size={19}/></i><span><strong>{row.title}</strong><small>{seq===null?'الدرس غير متاح':row.subtitle||'مراجعة الاستماع'}</small></span><ChevronLeft size={18}/></button>})}</>
}
export default function LanguageSkillsScreen({uid,notice,speechEnabled,enabledSkills=skills}:{uid:string;notice:Notice;speechEnabled:boolean;enabledSkills?:readonly Skill[]}){
 const [section,setSection]=useState<Skill|null>(null),[savedOpen,setSavedOpen]=useState(false)
 const allowed=enabledSkills.filter(s=>speechEnabled||s==='reading'||s==='writing')
 useEffect(()=>{if(section&&!allowed.includes(section))setSection(null);if(savedOpen&&!allowed.includes('listening'))setSavedOpen(false)},[section,savedOpen,speechEnabled,enabledSkills.join('|')])
 useEffect(()=>registerMobileBack(()=>{if(!section)return false;setSection(null);return true},30),[section])
 return <section className="ls-page" dir="rtl">{savedOpen&&allowed.includes('listening')?<SavedListeningList uid={uid} notice={notice} speechEnabled={speechEnabled} onBack={()=>setSavedOpen(false)}/>:section&&allowed.includes(section)?<><button className="ls-back" aria-label="العودة إلى المهارات" onClick={()=>setSection(null)}><ArrowRight size={19}/>{skillMeta[section].ar}</button><Lesson key={uid+':'+section} uid={uid} section={section} notice={notice} speechEnabled={speechEnabled}/></>:<><header><h2>مهارات اللغة</h2><small>دروس أصلية من A1 إلى C1 • أكمل كل درس لفتح التالي</small></header>{allowed.map(s=>{const Icon=icons[s];return <button key={s} className="ls-section" onClick={()=>setSection(s)}><i><Icon size={22}/></i><span><strong>{skillMeta[s].en}</strong><small>{skillMeta[s].ar} · 250 درساً</small></span><ChevronLeft size={19}/></button>})}{allowed.includes('listening')&&<button className="ls-minor" onClick={()=>setSavedOpen(true)}><Bookmark size={17}/>محفوظات الاستماع</button>}</>}</section>
}

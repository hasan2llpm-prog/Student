import {useEffect,useRef,useState} from 'react'
import {Volume2,Play,Square,CheckCircle2,XCircle,RotateCw} from 'lucide-react'
import {baselineVocabulary,type Word} from './vocabularyCache'
import type {Level} from './placementQuestions'
import {playStudentSpeech,stopStudentSpeech,disposeStudentSpeech,type SpeechAccent} from './studentSpeech'
import {createListenGuessDeck,playFivePronunciations,type ListenGuessQuestion} from './listenGuess'
import './listen-guess.css'
import {readGameHistory,rememberGameWords} from './gameHistory'
import AnswerPronunciation from './AnswerPronunciation'
type Phase='ready'|'playing'|'choose'|'reveal'|'error'
export default function ListenGuessGame({level,close,speechEnabled=true,loadWords=baselineVocabulary,userId}:{userId?:string;level:Level;close:()=>void;speechEnabled?:boolean;loadWords?:()=>Promise<Word[]>}){
 const [q,setQ]=useState<ListenGuessQuestion|null>(null),[phase,setPhase]=useState<Phase>('ready'),[selected,setSelected]=useState<number|null>(null),[right,setRight]=useState(0),[total,setTotal]=useState(0),[count,setCount]=useState(0),[accent,setAccent]=useState<SpeechAccent>('american'),[loadError,setLoadError]=useState(false),[error,setError]=useState(''),[reload,setReload]=useState(0)
 const deck=useRef<ReturnType<typeof createListenGuessDeck>|null>(null),controller=useRef<AbortController|null>(null),live=useRef(true),activePhase=useRef<Phase>('ready'),loader=useRef(loadWords),accentRef=useRef<SpeechAccent>('american')
 loader.current=loadWords
 function clear(){controller.current?.abort();controller.current=null;stopStudentSpeech()}
 function stage(p:Phase){activePhase.current=p;setPhase(p)}
 useEffect(()=>{let current=true;live.current=true;setQ(null);deck.current=null;setLoadError(false);setError('');stage('ready');void loader.current().then(words=>{if(!current)return;try{deck.current=createListenGuessDeck(words,level,Math.random,readGameHistory(userId,"listenGuess",level));setQ(deck.current.next())}catch{setLoadError(true)}}).catch(()=>{if(current)setLoadError(true)});return()=>{current=false;live.current=false;clear();queueMicrotask(()=>{if(!live.current)disposeStudentSpeech()})}},[level,reload,userId])
 useEffect(()=>{if(!speechEnabled){clear();if(activePhase.current==='playing')stage('ready')}},[speechEnabled])
 useEffect(()=>{const pause=()=>{if(document.visibilityState==='hidden'){clear();if(activePhase.current==='playing')stage('ready')}};document.addEventListener('visibilitychange',pause);return()=>document.removeEventListener('visibilitychange',pause)},[])
 function start(question:ListenGuessQuestion){if(!live.current||!speechEnabled||activePhase.current==='playing')return;clear();setCount(0);setError('');setSelected(null);stage('playing');const run=new AbortController();controller.current=run
 void playFivePronunciations(question.word,accentRef.current,run.signal,playStudentSpeech,stopStudentSpeech,n=>{if(live.current&&controller.current===run&&!run.signal.aborted)setCount(n)}).then(()=>{if(live.current&&controller.current===run&&!run.signal.aborted){controller.current=null;stage('choose')}}).catch(()=>{if(live.current&&controller.current===run&&!run.signal.aborted){controller.current=null;setError('تعذر إكمال النطق خمس مرات. تحقق من صوت الإنجليزية ثم حاول مجدداً.');stage('error')}})
 }
 function next(){if(activePhase.current!=='reveal'||!deck.current||!live.current)return;clear();try{const question=deck.current.next();setQ(question);setSelected(null);stage('ready');if(speechEnabled)start(question)}catch{setLoadError(true);setQ(null);stage('ready')}}
 function answer(i:number){if(!q||activePhase.current!=='choose')return;rememberGameWords(userId,'listenGuess',level,[q.word]);stage('reveal');setSelected(i);setTotal(t=>t+1);if(i===q.correct)setRight(t=>t+1);}
 function leave(){live.current=false;clear();close()}
 return <section className="lg-practice"><div className="lg-score"><span>الإجابات الصحيحة <strong>{right}</strong></span><span>المجموع <strong>{total}</strong></span><button type="button" className="gh-secondary" onClick={leave}><Square size={15}/> إيقاف</button></div>
 {!speechEnabled?<p role="status" className="gh-status">النطق غير متاح حالياً.</p>:loadError?<div className="gh-status" role="alert">تعذر تجهيز الكلمات من القاموس.<button className="gh-secondary" onClick={()=>setReload(n=>n+1)}>إعادة المحاولة</button></div>:!q?<p className="gh-status">جارٍ تجهيز الكلمات…</p>:<>
 <div className="lg-word"><Volume2 size={42}/>{phase==='reveal'?<><b dir="ltr">{q.word}</b><span>{q.meaning}</span></>:<><b aria-label="الكلمة مخفية">••••••</b><small>استمع إلى الكلمة خمس مرات ثم اختر معناها</small></>}</div>
 {phase==='ready'||phase==='error'?<div className="lg-start"><div className="gh-accents">{(['american','british'] as const).map(a=><button key={a} type="button" className={accent===a?'active':''} onClick={()=>{accentRef.current=a;setAccent(a)}}>{a==='american'?'🇺🇸 أمريكي':'🇬🇧 بريطاني'}</button>)}</div><button className="gh-primary" onClick={()=>start(q)}>{phase==='ready'?<Play size={20}/>:<RotateCw size={20}/>} {phase==='ready'?'ابدأ':'أعد الاستماع'}</button>{error&&<small role="alert">{error}</small>}</div>:phase==='playing'?<div className="lg-listening" role="status"><progress max={5} value={count}/><b>{count} / 5</b><small>جاري تشغيل النطق…</small></div>:null}
 {(phase==='choose'||phase==='reveal')&&<div className="gh-options">{q.options.map((option,i)=><button key={i} disabled={phase==='reveal'} className={phase==='reveal'?(i===q.correct?'correct':i===selected?'wrong':''):''} onClick={()=>answer(i)}>{option}{phase==='reveal'&&i===q.correct&&<CheckCircle2 size={18}/>}</button>)}</div>}
 {phase==='choose'&&<button className="gh-secondary" onClick={()=>start(q)}><Volume2 size={17}/> أعد الاستماع خمس مرات</button>}
 {phase==='reveal'&&<><div className={'gh-feedback '+(selected===q.correct?'good':'bad')} role="status">{selected===q.correct?<CheckCircle2 size={20}/>:<XCircle size={20}/>}<strong>{selected===q.correct?'إجابة صحيحة':'إجابة غير صحيحة'}</strong><span>{q.meaning}</span></div><AnswerPronunciation word={q.word} accent={accent} enabled={speechEnabled} minMs={3500} onReady={next} text="الكلمة التالية"/></>}
 </>}
 </section>
}

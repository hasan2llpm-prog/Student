import {useEffect,useRef,useState} from 'react'
import {Volume2,ChevronLeft} from 'lucide-react'
import {playStudentSpeech,stopStudentSpeech,type SpeechAccent} from './studentSpeech'

/** Hold the revealed answer until the audio engine confirms completion.
 * Error+end callbacks and late callbacks from cancelled jobs must never advance a round.
 * The shared server deadline is independent of this presentation gate. */
export default function AnswerPronunciation({word,accent='american',enabled=true,minMs=1200,onReady,text='السؤال التالي'}:{word:string;accent?:SpeechAccent;enabled?:boolean;minMs?:number;onReady:()=>void;text?:string}){
 const next=useRef(onReady);next.current=onReady
 const [attempt,retry]=useState(0),[phase,setPhase]=useState<'playing'|'ready'|'error'>('playing')
 const advance=useRef(false)
 useEffect(()=>{
  let active=true,settled=false;advance.current=false
  let wait:ReturnType<typeof setTimeout>|undefined,watchdog:ReturnType<typeof setTimeout>|undefined
  const started=Date.now()
  const finish=()=>{if(!active||advance.current)return;advance.current=true;next.current()}
  const success=()=>{if(!active||settled)return;settled=true;clearTimeout(watchdog);setPhase('ready');wait=setTimeout(finish,Math.max(0,minMs-(Date.now()-started)))}
  const error=()=>{if(!active||settled)return;settled=true;clearTimeout(watchdog);stopStudentSpeech();setPhase('error')}
  setPhase('playing')
  if(!enabled||!word.trim())success()
  else{watchdog=setTimeout(error,20000);try{playStudentSpeech(word,accent,1,success,error)}catch{error()}}
  return()=>{active=false;clearTimeout(wait);clearTimeout(watchdog);if(!settled)stopStudentSpeech()}
 },[word,accent,enabled,attempt,minMs])
 const skip=()=>{if(advance.current)return;advance.current=true;next.current()}
 return <div className="gh-answer-audio" role="status">
 {phase==='playing'?<span><Volume2 size={17}/> جاري نطق الإجابة الصحيحة…</span>:phase==='error'?<><span>تعذر تشغيل النطق</span><button type="button" className="gh-secondary" onClick={()=>retry(n=>n+1)}><Volume2 size={17}/> إعادة النطق</button><button type="button" className="gh-secondary" onClick={skip}>متابعة دون صوت <ChevronLeft size={15}/></button></>:<span>{enabled&&word.trim()?'اكتمل النطق':text}</span>}
 </div>
}

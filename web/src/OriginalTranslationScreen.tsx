import {captureSharedWord} from './sharedVocabulary'
import {SharedVocabularyConsent} from './SharedVocabularyScreen'
import {capturePersonalWord,personalAccount,personalAutoSave,setPersonalAutoSave} from './personalVocabulary'
import {StableTextarea} from './StableField'
import {useCallback,useEffect,useMemo,useRef,useState} from 'react'
import {Languages,Volume2,Square,Copy,X,ArrowLeftRight,Database,BookOpen,Settings2} from 'lucide-react'
import {isNative} from './mobileRuntime'
import {registerMobileBack} from './mobileBack'
import {baselineVocabulary,type Word} from './vocabularyCache'
import {detectLanguage,opposite,suggestions,acceptSuggestion,dictionaryWord,translateOriginal,contextCard,prepareOfflineModels,offlineModelReady,onModelState,translationMobileData,setTranslationMobileData,type Language,type TranslationMode,type TranslationResult} from './originalTranslation'
import './original-translation.css'
import {playStudentSpeech,stopStudentSpeech,disposeStudentSpeech} from './studentSpeech'
type Accent='american'|'british'
export default function OriginalTranslationScreen({me,speechEnabled=true,offlineOnly=false,geminiEnabled=false,myMemoryEnabled,personalVocabularyEnabled=false,sharedVocabularyEnabled=false}:{me:string;speechEnabled?:boolean;offlineOnly?:boolean;geminiEnabled?:boolean;myMemoryEnabled?:boolean;personalVocabularyEnabled?:boolean;sharedVocabularyEnabled?:boolean}){
 const[input,setInput]=useState(''),[result,setResult]=useState<TranslationResult|null>(null),[mode,setMode]=useState<TranslationMode>(offlineOnly?'offline':'auto'),[sourceOverride,setSourceOverride]=useState<Language|null>(null),[allowMobile,setAllowMobile]=useState(translationMobileData),[modelState,setModelState]=useState<'checking'|'ready'|'waiting'|'error'>(offlineModelReady()?'ready':'checking'),[busy,setBusy]=useState(false),[progress,setProgress]=useState(''),[error,setError]=useState(''),[info,setInfo]=useState(''),[words,setWords]=useState<Word[]>([]),[accent,setAccent]=useState<Accent>('american'),[rate,setRate]=useState('1'),[speaking,setSpeaking]=useState(false),[card,setCard]=useState<{word:string;text:string;online:boolean;busy:boolean}|null>(null)
 const textField=useRef<HTMLTextAreaElement>(null),alive=useRef(true),epoch=useRef(0),cardEpoch=useRef(0),request=useRef<AbortController|null>(null),debounce=useRef<number|undefined>(undefined),inputRef=useRef(''),compositionRef=useRef(false),submitted=useRef(''),watchdog=useRef<number|undefined>(undefined)
 const [autoTranslate,setAutoTranslate]=useState(false),[composing,setComposing]=useState(false),[saveWords,setSaveWords]=useState(()=>personalAutoSave(me)),[settingsOpen,setSettingsOpen]=useState(false)
 useEffect(()=>{setSaveWords(personalAutoSave(me))},[me])
 const source=sourceOverride??detectLanguage(input),target=opposite(source),langName=(l:Language)=>l==='ar'?'العربية':'English',english=source==='en'?input:result?.answer??''
 const options=useMemo(()=>source==='en'?suggestions(input,words):[],[input,words,source])
 const term=useMemo(()=>english.trim().match(/[a-z][a-z'-]*/i)?.[0]??'', [english]),local=useMemo(()=>dictionaryWord(term,words),[term,words])
 useEffect(()=>{alive.current=true;void baselineVocabulary().then(w=>{if(alive.current)setWords(w)}).catch(()=>{});return()=>{alive.current=false;epoch.current++;cardEpoch.current++;request.current?.abort();window.clearTimeout(debounce.current);window.clearTimeout(watchdog.current);disposeStudentSpeech()}},[])
 useEffect(()=>{if(!isNative)return;const stop=onModelState(setModelState);void prepareOfflineModels(allowMobile);const prepare=()=>void prepareOfflineModels(allowMobile);window.addEventListener('online',prepare);return()=>{stop();window.removeEventListener('online',prepare)}},[allowMobile])

 useEffect(()=>{const el=textField.current;if(!el)return;el.style.height='72px';el.style.height=Math.min(155,Math.max(72,el.scrollHeight))+'px'},[input]);
 useEffect(()=>registerMobileBack(()=>{if(card){cardEpoch.current++;setCard(null);return true}if(settingsOpen){setSettingsOpen(false);return true}return false},120),[card,settingsOpen])
 function stop(){stopStudentSpeech();setSpeaking(false)}
 function cancel(){epoch.current++;request.current?.abort();request.current=null;window.clearTimeout(debounce.current);window.clearTimeout(watchdog.current);setBusy(false);setProgress('')}
 function change(text:string){const next=text.slice(0,20000);if(next===inputRef.current)return;inputRef.current=next;submitted.current='';stop();cancel();setInput(next);setResult(null);setError('');setInfo('')}
 function flip(){const next=result?.answer||input;cancel();submitted.current='';setResult(null);setError('');setSourceOverride(target);change(next)}
 function choose(next:TranslationMode){cancel();submitted.current='';setMode(next);setResult(null);setError('');setInfo('')}
 // Explicit translation reads the live DOM buffer. Android keyboards are allowed
 // to omit compositionend; that cannot disable or strand the manual button.
 const run=useCallback(async(manual=false)=>{
  const raw=(manual?(textField.current?.value??inputRef.current):inputRef.current).slice(0,20000)
  if(!raw.trim()){if(manual)setError('اكتب نصاً للترجمة.');return}
  if(!manual&&compositionRef.current)return
  if(manual){compositionRef.current=false;setComposing(false);if(textField.current?.value!==undefined&&raw!==inputRef.current){inputRef.current=raw;setInput(raw)}}
  const requestSource=sourceOverride??detectLanguage(raw),requestMode=offlineOnly?'offline':mode
  const key=requestSource+'\0'+requestMode+'\0'+raw
  if(!manual&&submitted.current===key)return
  submitted.current=key
  window.clearTimeout(debounce.current);window.clearTimeout(watchdog.current)
  request.current?.abort();const controller=new AbortController();request.current=controller
  stopStudentSpeech();setSpeaking(false);const current=++epoch.current;const owns=()=>alive.current&&current===epoch.current&&request.current===controller
  const valid=()=>owns()&&!controller.signal.aborted
  setBusy(true);setProgress('جاري الترجمة…');setResult(null);setError('');setInfo('')
  // Even a stuck local database, model download or aborted provider cannot
  // leave the action button disabled indefinitely.
  watchdog.current=window.setTimeout(()=>{if(owns()){controller.abort();request.current=null;submitted.current='';setBusy(false);setProgress('');setError('استغرقت الترجمة وقتاً طويلاً. أعد المحاولة.')}},raw.length>500?35000:14000)
  try{
   const translated=await translateOriginal({uid:me,text:raw,source:requestSource,mode:requestMode,allowMobile,geminiEnabled,myMemoryEnabled,signal:controller.signal,onFallback:()=>{if(valid())setProgress('جاري الترجمة…')},onProgress:(n,total)=>{if(valid())setProgress(total>1?n+' / '+total:'جاري الترجمة…')}})
   if(valid()){
    setResult(translated)
    if(sharedVocabularyEnabled&&manual&&requestMode!=='offline'&&requestSource==='en')void captureSharedWord(me,raw,controller.signal)
    if(personalVocabularyEnabled&&saveWords&&requestSource==='en')void capturePersonalWord(me,raw,translated.answer).then(added=>{if(alive.current&&current===epoch.current&&added)setInfo('تم حفظ الكلمة')}).catch(()=>{})
   }
  }catch{if(valid()){submitted.current='';setError('لم تتوفر ترجمة لهذا النص الآن. حاول مرة أخرى.')}}
  finally{if(owns()){request.current=null;window.clearTimeout(watchdog.current);setBusy(false);setProgress('')}}
 },[me,sourceOverride,mode,offlineOnly,allowMobile,geminiEnabled,myMemoryEnabled,personalVocabularyEnabled,sharedVocabularyEnabled,saveWords])
 // Automatic translation remains optional and never runs mid-composition.
 useEffect(()=>{if(!autoTranslate||composing||!input.trim())return;debounce.current=window.setTimeout(()=>void run(),500);return()=>window.clearTimeout(debounce.current)},[autoTranslate,composing,input,run])
 // Only a real account/mode transition cancels an active request. A realtime
 // feature-flag refresh must never abort a request and leave busy=true.
 useEffect(()=>{cancel();submitted.current=''},[me,offlineOnly])
 function manualSubmit(){if(request.current){submitted.current='';cancel();return}void run(true)}

 function say(a:Accent){const text=english.trim();if(!text)return;stop();setAccent(a);setError('');setSpeaking(true);playStudentSpeech(text,a,Number(rate),()=>{if(alive.current)setSpeaking(false)},message=>{if(alive.current)setError(message)})}
 async function showContext(word:string,online=false){const seq=++cardEpoch.current;setCard({word,text:'',online:false,busy:true});const c=await contextCard(word,words,online&&!offlineOnly);if(alive.current&&seq===cardEpoch.current)setCard({word,...c,busy:false})}
 async function copy(text:string){try{await navigator.clipboard.writeText(text);setInfo('تم النسخ')}catch{setInfo('اضغط مطولاً على النص لنسخه.')}}
 function englishTokens(text:string){return text.split(/([A-Za-z][A-Za-z'-]{1,39})/g).map((part,i)=>i%2===1?<button className="tr-word" key={i} onClick={()=>void showContext(part)}>{part}</button>:<span key={i}>{part}</span>)}
 return <section className="ed-page tr-page" dir="rtl"><div className="tr-toolbar"><button type="button" className="tr-mode-pill" aria-label="وضع الترجمة" disabled={offlineOnly} onClick={()=>choose(mode==='offline'?'auto':'offline')}>{mode==='offline'?<Database size={17}/>:<Languages size={17}/>} {mode==='offline'?'بدون إنترنت':'ترجمة تلقائية'}</button><button type="button" className="ed-icon tr-options-button" onClick={()=>setSettingsOpen(true)} aria-label="إعدادات الترجمة"><Settings2 size={20}/></button></div><div className="ed-language"><button className="ed-language-name" onClick={()=>{cancel();submitted.current='';setResult(null);setError('');setSourceOverride(null)}}>{langName(source)}{sourceOverride===null?' · تلقائي':''}</button><button className="ed-swap" aria-label="تبديل اللغات" onClick={flip}><ArrowLeftRight size={21}/></button><button className="ed-language-name" onClick={flip}>{langName(target)}</button></div><div className="ed-translate-card"><header><strong>النص الأصلي</strong>{input&&<button className="ed-icon" onClick={()=>change('')} aria-label="مسح"><X size={19}/></button>}</header><StableTextarea ref={textField} dir={source==='ar'?'rtl':'ltr'} rows={3} maxLength={20000} value={input} onCompositionStart={()=>{compositionRef.current=true;setComposing(true)}} onCompositionEnd={e=>{compositionRef.current=false;setComposing(false);change(e.currentTarget.value)}} onInput={e=>{const native=e.nativeEvent;if(native instanceof InputEvent){compositionRef.current=native.isComposing;setComposing(native.isComposing)}change(e.currentTarget.value)}} onBlur={e=>{compositionRef.current=false;setComposing(false);change(e.currentTarget.value)}} placeholder="اكتب أو الصق النص هنا..."/><footer><small>{input.length}/20000</small><button className="ed-icon" disabled={!input} onClick={()=>void copy(input)} aria-label="نسخ النص"><Copy size={18}/></button></footer></div>{options.length>0&&<div className="tr-suggestions" dir="ltr">{options.map(w=><button type="button" key={w} onClick={()=>change(acceptSuggestion(input,w))}>{w}</button>)}</div>}
 <button type="button" className="ed-primary tr-submit" aria-busy={busy} aria-label={busy?'إيقاف الترجمة':'ترجم'} onClick={manualSubmit}>{busy?<Square size={18}/>:<Languages size={19}/>} {busy?progress||'جاري الترجمة…':'ترجم'}</button>{error&&<p className="ed-output-note" role="alert">{error}</p>}{info&&<p className="ed-output-note" role="status">{info}</p>}
 {result&&<div className="ed-translate-card tr-result"><header><strong>الترجمة</strong><button className="ed-icon" onClick={()=>void copy(result.answer)} aria-label="نسخ الترجمة"><Copy size={18}/></button></header><div className="tr-output" dir={target==='en'?'ltr':'rtl'}>{target==='en'?englishTokens(result.answer):result.answer}</div>{local&&<div className="tr-context-preview"><BookOpen size={18}/><div><b dir="ltr">{term}</b><span>{local.meaning_ar}</span><small>{local.part_of_speech} · {local.level}</small></div><button className="ed-icon" onClick={()=>void showContext(term)} aria-label="سياق الكلمة"><BookOpen size={19}/></button></div>}{speechEnabled&&english.trim()&&<><div className="tr-speech"><button className={accent==='american'?'selected':''} onClick={()=>say('american')} aria-label="النطق الأمريكي" title="النطق الأمريكي"><span className="tr-flag">🇺🇸</span><b>أمريكي</b></button><button className={accent==='british'?'selected':''} onClick={()=>say('british')} aria-label="النطق البريطاني" title="النطق البريطاني"><span className="tr-flag">🇬🇧</span><b>بريطاني</b></button><button className="ed-icon" aria-label={speaking?'إيقاف النطق':'إعادة النطق'} onClick={()=>speaking?stop():say(accent)}>{speaking?<Square size={18}/>:<Volume2 size={20}/>}</button></div><div className="tr-rate"><label>سرعة النطق<select value={rate} onChange={e=>setRate(e.target.value)}><option value="0.64">بطيء</option><option value="1">عادي</option><option value="1.22">سريع</option></select></label></div>{source==='en'&&<div className="tr-english-input" dir="ltr">{englishTokens(input)}</div>}</>}</div>}
 {sharedVocabularyEnabled&&!offlineOnly&&<SharedVocabularyConsent uid={me}/>}
 {settingsOpen&&<div className="tr-backdrop" onClick={()=>setSettingsOpen(false)}><section className="tr-sheet tr-preferences" onClick={e=>e.stopPropagation()} role="dialog" aria-modal="true" aria-label="إعدادات الترجمة"><header><strong>إعدادات الترجمة</strong><button className="ed-icon" aria-label="إغلاق" onClick={()=>setSettingsOpen(false)}><X size={21}/></button></header><label className="tr-data"><input type="checkbox" checked={autoTranslate} onChange={e=>{cancel();setAutoTranslate(e.target.checked)}}/><span>ترجمة أثناء الكتابة</span></label>{personalVocabularyEnabled&&personalAccount(me)&&<label className="tr-data"><input type="checkbox" checked={saveWords} onChange={e=>{setSaveWords(e.target.checked);setPersonalAutoSave(me,e.target.checked)}}/><span>حفظ الكلمات الجديدة تلقائياً</span></label>}{isNative&&<><label className="tr-data"><input type="checkbox" checked={allowMobile} disabled={busy} onChange={e=>{setAllowMobile(e.target.checked);setTranslationMobileData(e.target.checked)}}/><span>تنزيل نموذج اللغة عبر بيانات الهاتف</span></label><div className="tr-model-state"><Database size={16}/>{modelState==='ready'?'الترجمة دون إنترنت جاهزة':modelState==='checking'?'جاري تجهيز الترجمة دون إنترنت':'نموذج الترجمة غير جاهز بعد'}{modelState!=='ready'&&modelState!=='checking'&&<button type="button" className="tr-model-retry" onClick={()=>void prepareOfflineModels(allowMobile,true)}>تنزيل</button>}</div></>}{!offlineOnly&&<p className="tr-privacy">في الوضع التلقائي تُرسل النصوص إلى خدمات ترجمة خارجية. استخدم «بدون إنترنت» للنصوص الخاصة. لا تُرسل أي ملفات كاملة.</p>}</section></div>}
 {card&&<div className="tr-backdrop" onClick={()=>{cardEpoch.current++;setCard(null)}}><section className="tr-sheet" onClick={e=>e.stopPropagation()} role="dialog" aria-modal="true"><header><strong dir="ltr">{card.word}</strong><button className="ed-icon" aria-label="إغلاق" onClick={()=>{cardEpoch.current++;setCard(null)}}><X size={22}/></button></header><p>{card.busy?'جاري تحميل سياق الكلمة…':card.text}</p>{!card.busy&&!card.online&&<button className="nl-outline" onClick={()=>void showContext(card.word,true)}>أمثلة ومرادفات أونلاين</button>}</section></div>}
 </section>
}

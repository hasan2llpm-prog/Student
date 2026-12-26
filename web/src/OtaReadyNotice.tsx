import {useEffect,useState} from 'react'
import {CheckCircle2,X} from 'lucide-react'
import {getOtaProgress,isNative,isStudentRelease} from './mobileRuntime'
import './ota-ready-notice.css'
const manifest='https://raw.githubusercontent.com/hasan2llpm-prog/Student/student-ota-student/version.json'
type Note={sequence:number;revision?:number;sections:string[];ready:boolean}
const key='student-ota-notice-seen'
const sections=(x:unknown)=>Array.isArray(x)?x.filter((s):s is string=>typeof s==='string'&&s.trim().length>0).slice(0,8).map(s=>s.slice(0,100)):[]
function seen(){try{return Number(localStorage.getItem(key)||0)}catch{return 0}}
function ack(seq:number){try{localStorage.setItem(key,String(Math.max(seen(),seq)))}catch{}}
export default function OtaReadyNotice(){
 const [notice,setNotice]=useState<Note|null>(null)
 useEffect(()=>{if(!isNative||!isStudentRelease)return;let live=true,timer:number|undefined,known=seen();let checking=false
 const poll=async()=>{if(!live||checking)return;checking=true;try{if(document.visibilityState!=='visible')return;const p=await getOtaProgress();if(!live)return;
 if(p.pending>p.sequence&&p.pending>known){const seq=p.pending;known=seq;let n:Note={sequence:seq,sections:[],ready:true};try{const r=await fetch(manifest,{cache:'no-store',signal:AbortSignal.timeout(4000)});const wrapper=await r.json();const data=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(wrapper.payload),c=>c.charCodeAt(0))));if(data.sequence===seq&&data.channel==='student'&&data.appId==='com.studentiraq.app.capacitorpreview')n={...n,revision:data.displayRevision,sections:sections(data.sections)}}catch{}if(live)setNotice(n)}
 else if(p.sequence>known&&p.sequence>0){known=p.sequence;try{const m=await fetch('/student-ota-meta.json',{cache:'no-store'}).then(r=>r.json());if(live&&m.sequence===p.sequence&&sections(m.sections).length)setNotice({sequence:p.sequence,revision:m.displayRevision,sections:sections(m.sections),ready:false});else ack(p.sequence)}catch{}}
 }finally{checking=false;if(live)timer=window.setTimeout(()=>void poll(),3000)}};
 void poll();return()=>{live=false;clearTimeout(timer)}},[])
 if(!notice)return null
 return <aside className="student-ota-ready" role="status" dir="rtl"><CheckCircle2 size={23}/><div><strong>{notice.sections.length?'تم تحديث '+notice.sections.join(' و'):'تم تنزيل تحديث Student'}{notice.revision?' · '+notice.revision:''}</strong><p>{notice.ready?'أغلق التطبيق كلياً وافتحه وجرب المزايا الجديدة.':'التحديث مثبت الآن. جرّب المزايا الجديدة.'}</p></div><button aria-label="إغلاق التنبيه" onClick={()=>{ack(notice.sequence);setNotice(null)}}><X size={20}/></button></aside>
}

import {useEffect,useState} from 'react'
import {App} from '@capacitor/app'
import {isNative} from './mobileRuntime'

/** The local shell is already painted; render only while account startup is
 * genuinely pending. No timeout, animation or update request gates the app. */
export default function StudentStartup({message='جاري فتح Student…',onOffline}:{message?:string;onOffline?:()=>void}){
 const stamped=document.documentElement.dataset.studentOtaRevision
 const revision=stamped&&/^[1-9]\d*$/.test(stamped)?stamped:''
 const [native,setNative]=useState(''),[showOffline,setShowOffline]=useState(false)
 useEffect(()=>{const timer=window.setTimeout(()=>setShowOffline(true),1500);return()=>window.clearTimeout(timer)},[])
 useEffect(()=>{if(!isNative)return;let live=true;void App.getInfo().then(info=>{if(live&&info.version)setNative(info.version)}).catch(()=>{});return()=>{live=false}},[])
 return <main className="student-startup" dir="rtl">
  <img className="student-startup-logo" src="/student-auth-logo.png" width={92} height={92} alt=""/>
  <strong>Student</strong>
  {(native||revision)&&<small className="student-startup-version" dir="ltr">{[native?'v'+native:'',revision?'OTA '+revision:''].filter(Boolean).join(' · ')}</small>}
  <p role="status">{message}</p>{showOffline&&onOffline&&<button type="button" onClick={onOffline}>الدراسة دون إنترنت</button>}
 </main>
}

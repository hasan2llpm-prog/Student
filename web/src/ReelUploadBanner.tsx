import {CheckCircle2,Film,RefreshCw,X} from 'lucide-react'
import type {ReelUploadState} from './reelUploadQueue'
import './reel-upload-banner.css'
export default function ReelUploadBanner({state,retry,cancel,dismiss,open}:{state:ReelUploadState|null;retry:()=>void;cancel:()=>void;dismiss:()=>void;open:(id:string)=>void}){
 if(!state)return null
 const done=state.status==='ready',failed=state.status==='failed',waiting=state.status==='waiting',finishing=state.status==='uploading'&&state.progress>=95
 return <aside className={'reel-upload-banner '+state.status} role="status" dir="rtl">
  {done?<CheckCircle2 size={21}/>:<Film size={21}/>}
  <div className="rub-content"><strong>{done?'تم نشر الريل':failed?'تعذر نشر الريل':waiting?'الرفع بانتظار الاتصال':finishing?'جاري التحقق من الفيديو':'جاري نشر الريل في الخلفية'}</strong>
  {!done&&!failed&&!waiting?<div className="rub-progress"><progress aria-label="تقدم نشر الريل" max={100} value={state.progress}/><small>{state.progress}%</small></div>:state.message&&<small>{state.message}</small>}</div>
  {done&&state.reelId?<button type="button" onClick={()=>{open(state.reelId!);dismiss()}}>عرض</button>:failed?<button type="button" aria-label="إعادة محاولة نشر الريل" onClick={retry}><RefreshCw size={19}/></button>:null}
  <button type="button" aria-label={done?'إغلاق إشعار النشر':'إلغاء الرفع'} disabled={finishing} onClick={()=>{if(done)dismiss();else if(window.confirm('إلغاء رفع الفيديو؟'))cancel()}}><X size={19}/></button>
 </aside>
}

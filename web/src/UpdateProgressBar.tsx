import type {UpdateProgress} from './mobileRuntime'
import './update-progress.css'
export default function UpdateProgressBar({progress,label}:{progress?:UpdateProgress|null;label:string}){
 const downloaded=progress?.downloadedBytes??0,total=progress?.totalBytes??0;
 const exact=progress?.phase==='downloading'&&Number.isFinite(downloaded)&&Number.isFinite(total)&&total>0;
 const percent=exact?Math.floor(Math.min(100,Math.max(0,downloaded/total*100))):undefined;
 const amount=(bytes:number)=>bytes>=1024*1024?(bytes/(1024*1024)).toFixed(1)+' MB':(bytes/1024).toFixed(0)+' KB';
 const phase=progress?.phase==='preparing'?'جاري تجهيز الملفات المحلية…':progress?.phase==='verifying'?'جاري التحقق من سلامة الملفات…':progress?.phase==='downloading'?'جاري تنزيل التحديث…':label;
 return <div className="student-update-progress" role="status"><div><span>{phase}</span>{percent!==undefined&&<strong dir="ltr">{percent}%</strong>}</div><progress aria-label={phase} max={100} {...(percent!==undefined?{value:percent}:{})}/>{exact&&<small dir="ltr">{amount(downloaded)} / {amount(total)}</small>}</div>
}

import {downloadCertificate} from './certificate/placementCertificate.js'
const url='https://mlcbixsyizsuxxfjwrym.supabase.co/rest/v1/rpc/student_verify_placement_certificate_public_v1'
const key='sb_publishable_DDvBmb3o1x_VfArVUg-mzw_nbsR7rRA'
const status=document.getElementById('status'),result=document.getElementById('result'),retry=document.getElementById('retry')
const token=location.hash.slice(1).toLowerCase();const download=document.getElementById('download');let current=null
const grade=n=>n>=90?'امتياز':n>=80?'جيد جداً':n>=70?'جيد':n>=60?'متوسط':'ضعيف'
const labels={grammar:'القواعد',vocabulary:'المفردات',reading:'فهم المقروء',listening:'الاستماع',writing:'الكتابة الموجهة',image:'تمييز الصور'}
async function load(){
 result.hidden=true;retry.hidden=true;download.hidden=true;current=null;status.textContent='جاري التحقق من الخادم...'
 if(!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(token)){status.textContent='رمز التحقق غير صالح.';return}
 try{
  const response=await fetch(url,{method:'POST',headers:{apikey:key,'Content-Type':'application/json'},body:JSON.stringify({p_token:token}),cache:'no-store',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(12000)})
  if(!response.ok)throw Error('unavailable')
  const c=await response.json();if(!c){status.textContent='الشهادة غير متاحة أو أوقف صاحبها مشاركة التحقق.';return}
  if(c.token!==token||typeof c.name!=='string'||!['A1','A2','B1','B2','C1','C2'].includes(c.level)||!Number.isInteger(c.score)||c.score<0||c.score>100||!c.skills||!Number.isFinite(Date.parse(c.date)))throw Error('invalid_response')
  const dl=document.createElement('dl')
  const fields={'الاسم':c.name,'المستوى التقديري':c.level,'النتيجة':c.score+'/100','التقدير':grade(c.score),'تاريخ التقييم':new Date(c.date).toISOString().slice(0,10)}
  for(const [k,l] of Object.entries(labels))fields[l]=(Number(c.skills[k])||0)+'/'+(k==='image'?2:6)
  for(const [label,value] of Object.entries(fields)){const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=label;dd.textContent=String(value);dl.append(dt,dd)}
  result.replaceChildren(dl);result.hidden=false;current=c;download.hidden=false;status.textContent='تم التحقق من نتيجة التقييم الصادرة من الخادم.'
 }catch{status.textContent='تعذر الاتصال بالخادم. تحقق من الإنترنت وحاول مجدداً.';retry.hidden=false}
}
download.addEventListener('click',async()=>{if(!current)return;download.disabled=true;try{await downloadCertificate(current,'./certificate/');status.textContent='تم تجهيز الشهادة PDF.'}catch{status.textContent='تعذر تجهيز الملف. حاول مجدداً.'}finally{download.disabled=false}});retry.addEventListener('click',load);void load()

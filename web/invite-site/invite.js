'use strict';
const PUBLIC_KEY='MIICIjANBgkqhkiG9w0BAQEFAAOCAg8AMIICCgKCAgEAvHINZfAumotC7ml0N5HZx02LAAlZuqXV4zR7FwGVHw7jMjd3DEspK/ldO4S8hwix6XKfqf1sQ1LbkMAj3dF1HNmAPbmAINha+KuTt24vX1wfCkBxa/+PGuJ03DDWHhpoVQzUEZBtHK1gKVXX4NoZb5BDk49C4trszUQczVaLlgswh3Wwq/94Se+qi2LYPx8g3n0qihO/TSmUSGtDMSicRzZKt647N7toq6rCSuNYmSLGCI72cl0MW7Bj9djnCbyi1FNi0MwSjhSYyBawtYofo4oSoACuuLrEZ9H3FYSwphdXDRkTBmQHEy/ytkI/hVBEvnDKKh/w1o7Rv2g1tFPPs736gjkP5T7YconYZlGcZGqlnPOR8NNaKRipMelfxusGNK6W4gJ6qzz00nMbcs5y0NlarcpHYYvjrhDj3WR7zAdK5qWyBBqCQZLWzHUt1Hza/qPD0i8SSsTVVZl07SlSyKyCs5WuR9KVlszdE3+h0qhVb5tqPTb3IyMgQQaIxxatmUi2PY6RiEoD0HmG3pBmzJdZS4jc4yM7T5RQhSrRnCUdZ018jihBmjRXuu0gTYi+J3xPwoHhUQRUufUDzFEVZDu5zEVjUBcekHrJUvP4Jr3XXDgVLeEvh5rx+YMWjtgJVTWgSc09JOAZmzBYHV+n27XEQaH/MqzVJRnHQXmfNYUCAwEAAQ==';
const MANIFEST='https://raw.githubusercontent.com/hasan2llpm-prog/Student/student-apk-student/version.json';
const RELEASE='https://github.com/hasan2llpm-prog/Student/releases/download/';
const byId=id=>document.getElementById(id);
const normalize=s=>s.normalize('NFKC').replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-0x660)).replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-0x6f0)).trim();
const valid=s=>/^[1-9]([0-9]{0,4}|[0-9]{6,18})$/.test(s);
function fromBase64(value){return Uint8Array.from(atob(value),c=>c.charCodeAt(0))}
const ref=normalize(new URLSearchParams(location.hash.slice(1)).get('ref')||'');
if(valid(ref)){
 byId('code').textContent=ref;byId('codebox').hidden=false;byId('fallback').hidden=false;
 const open=byId('open');open.href='student://reset-password?flow=referral&code='+encodeURIComponent(ref);open.hidden=false;
 byId('copy').addEventListener('click',async()=>{try{await navigator.clipboard.writeText(ref);byId('copy').textContent='تم النسخ'}catch{const sel=window.getSelection();const range=document.createRange();range.selectNodeContents(byId('code'));sel.removeAllRanges();sel.addRange(range);byId('copy').textContent='اضغط مطولاً للنسخ'}});
}
async function officialApk(){
 const status=byId('status'),download=byId('download'),retry=byId('retry');download.hidden=true;retry.hidden=true;status.textContent='جاري التحقق من أحدث نسخة رسمية…';
 try{
  const response=await fetch(MANIFEST,{cache:'no-store',signal:AbortSignal.timeout(12000),referrerPolicy:'no-referrer'});if(!response.ok)throw Error('manifest');
  const wrapper=await response.json(),payload=fromBase64(wrapper.payload),signature=fromBase64(wrapper.signature);
  const key=await crypto.subtle.importKey('spki',fromBase64(PUBLIC_KEY),{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
  const prefix=new TextEncoder().encode('StudentOTA-v1\0'),signed=new Uint8Array(prefix.length+payload.length);signed.set(prefix);signed.set(payload,prefix.length);
  if(!await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,signature,signed))throw Error('signature');
  const m=JSON.parse(new TextDecoder().decode(payload));if(m.schema!==1||m.kind!=='apk'||m.channel!=='student'||m.appId!=='com.studentiraq.app.capacitorpreview'||!Number.isSafeInteger(m.versionCode)||m.versionCode<100||!/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(m.versionName)||!Number.isSafeInteger(m.bytes)||m.bytes<1||m.bytes>180*1024*1024||!/^([a-f0-9]{64})$/.test(m.sha256))throw Error('metadata');
  download.href=RELEASE+'student-v'+m.versionName+'/Student.apk';download.textContent='تحميل Student '+m.versionName+' ('+(m.bytes/1e6).toFixed(1)+' MB)';download.hidden=false;status.textContent='أحدث نسخة APK رسمية تم التحقق من بيانها.';
 }catch{status.textContent='تعذر التحقق من أحدث نسخة. تحقق من الإنترنت وأعد المحاولة.';retry.hidden=false}
}
byId('retry').addEventListener('click',officialApk);void officialApk();

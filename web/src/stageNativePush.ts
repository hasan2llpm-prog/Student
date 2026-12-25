import {PushNotifications} from '@capacitor/push-notifications'
import {staging} from './stagingClient'
const KEY='student-preview-native-fcm-token-v1'
const rpc=async(name:string,args:Record<string,unknown>)=>{const r=await staging.rpc(name,args);if(r.error)throw r.error;return r.data}
let ready=false
let pending:{resolve:()=>void;reject:(e:Error)=>void;timer:number}|null=null
export function initNativePush(){
 if(ready)return;ready=true
 void PushNotifications.addListener('registration',async token=>{
   try{await rpc('lab_native_push_register',{p_token:token.value});localStorage.setItem(KEY,token.value);if(pending){clearTimeout(pending.timer);pending.resolve();pending=null}}
   catch{if(pending){clearTimeout(pending.timer);pending.reject(Error('تعذر ربط الجهاز بخادم الاختبار'));pending=null}}
 })
 void PushNotifications.addListener('registrationError',()=>{if(pending){clearTimeout(pending.timer);pending.reject(Error('لم ينجح تسجيل Firebase على هذا الجهاز التجريبي'));pending=null}})
 void PushNotifications.addListener('pushNotificationActionPerformed',event=>{const data=event.notification.data;const id=data?.notification_id??data?.id;if(typeof id==='string')window.dispatchEvent(new CustomEvent('student-native-notice',{detail:{type:'student-lab-notice',id}}))})
}
export async function nativeNoticesEnabled(){const token=localStorage.getItem(KEY);if(!token)return false;try{const p=await PushNotifications.checkPermissions();return p.receive==='granted'&&!!await rpc('lab_native_push_status',{p_token:token})}catch{return false}}
export async function enableNativeNotices(){initNativePush();const p=await PushNotifications.requestPermissions();if(p.receive!=='granted')throw Error('اسمح بالإشعارات من إعدادات الهاتف');if(pending)throw Error('جاري تسجيل الجهاز');await new Promise<void>(async(resolve,reject)=>{pending={resolve,reject,timer:window.setTimeout(()=>{pending=null;reject(Error('انتهت مهلة تسجيل Firebase'))},20000)};try{await PushNotifications.register()}catch{if(pending)clearTimeout(pending.timer);pending=null;reject(Error('تعذر تسجيل الجهاز'))}})}
export async function disableNativeNotices(){const token=localStorage.getItem(KEY);if(token){try{await rpc('lab_native_push_disable',{p_token:token})}finally{localStorage.removeItem(KEY);await PushNotifications.unregister().catch(()=>{})}}}
export async function testNativeNotice(){throw Error('تم تجهيز تسجيل الجهاز، لكن إرسال FCM من خادم الاختبار يحتاج ربط اعتماد Firebase بشكل آمن. الإشعارات داخل التطبيق تعمل.')}

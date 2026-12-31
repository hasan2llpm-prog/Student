import {PushNotifications} from '@capacitor/push-notifications'
import type {PluginListenerHandle} from '@capacitor/core'
import {production,rpc} from './productionClient'
import {isNative} from './mobileRuntime'
const key=(uid:string)=>'student-original-fcm-token-v1:'+uid
const opted=(uid:string)=>'student-original-fcm-opt-v1:'+uid
let active:string|null=null
let generation=0
let handles:PluginListenerHandle[]=[]
let registering:Promise<void>|null=null
let settle:((error?:Error)=>void)|null=null
let onAction:((id:string)=>void)|null=null
let onReceived:(()=>void)|null=null
const MAIN_CHANNEL='student_main'
/** The installed Firebase service and server already route to student_main.
 * Create it before registration so Firebase never has to use its fallback.
 * Android owns existing channel settings; do not recreate/delete or override them. */
export async function prepareOriginalHeadsUp():Promise<'ready'|'system-settings'|'unknown'>{
 if(!isNative)return 'unknown'
 try{
  const permission=await PushNotifications.checkPermissions()
  if(permission.receive!=='granted')return 'system-settings'
  let channel=(await PushNotifications.listChannels()).channels.find(c=>c.id===MAIN_CHANNEL)
  if(!channel){
   await PushNotifications.createChannel({id:MAIN_CHANNEL,name:'إشعارات Student',description:'الرسائل والدعوات والإشعارات',importance:4,visibility:0,vibration:true})
   channel=(await PushNotifications.listChannels()).channels.find(c=>c.id===MAIN_CHANNEL)
  }
  if(!channel)return 'unknown'
  return (channel.importance??0)>=4?'ready':'system-settings'
 }catch{return 'unknown'} // Unsupported Android or unavailable plugin must not block push registration.
}

// Native FCM already uses the original Student Firebase project; only the
// authenticated original account may claim this device token in Supabase.
export async function startOriginalPush(uid:string,action:(id:string)=>void,received:()=>void){
 if(!isNative)return
 if(active===uid){onAction=action;onReceived=received;return}
 const version=++generation;const previous=handles;handles=[];active=uid;onAction=action;onReceived=received;settle?.(Error('تغيرت جلسة الإشعارات'));await Promise.allSettled(previous.map(h=>h.remove()));if(version!==generation)return
 const registration=await PushNotifications.addListener('registration',async event=>{
   if(active!==uid||version!==generation)return
   try{const {data}=await production.auth.getSession();if(data.session?.user.id!==uid)throw Error('تعذر تحديد الحساب')
    await rpc('student_register_push_token',{p_token:event.value,p_user_agent:'Student Capacitor Preview',p_platform:'android-fcm'})
    if(active===uid&&version===generation){localStorage.setItem(key(uid),event.value);window.dispatchEvent(new Event('student-original-push-ready'));settle?.()}
   }catch{settle?.(Error('تعذر ربط هذا الهاتف بخادم الإشعارات'))}
 })
 const failed=await PushNotifications.addListener('registrationError',()=>settle?.(Error('لم ينجح تسجيل Firebase على هذا الهاتف')))
 const tap=await PushNotifications.addListener('pushNotificationActionPerformed',event=>{if(active!==uid||version!==generation)return;const id=event.notification.data?.notification_id??event.notification.data?.id;if(typeof id==='string'&&/^[a-f0-9-]{36}$/i.test(id))onAction?.(id);else onAction?.('')})
 const arrived=await PushNotifications.addListener('pushNotificationReceived',()=>{if(active===uid&&version===generation)onReceived?.()})
 const next=[registration,failed,tap,arrived];if(active!==uid||version!==generation){await Promise.allSettled(next.map(h=>h.remove()));return}handles=next
 const p=await PushNotifications.checkPermissions();const preference=localStorage.getItem(opted(uid))
 if(preference!=='off'&&(p.receive==='granted'||preference===null)){try{await enableOriginalPush(uid)}catch{/* Manual retry in notification screen. */}}
}
export async function stopOriginalPush(){generation++;active=null;onAction=null;onReceived=null;settle?.(Error('انتهت جلسة الحساب'));const old=handles;handles=[];await Promise.allSettled(old.map(h=>h.remove()))}
export async function originalPushEnabled(uid:string){if(!isNative)return false;const token=localStorage.getItem(key(uid));if(!token)return false;const p=await PushNotifications.checkPermissions();if(p.receive!=='granted')return false;const r=await production.from('device_push_tokens').select('id').eq('user_id',uid).eq('fcm_token',token).eq('is_active',true).maybeSingle();return !!r.data&&!r.error}
export async function enableOriginalPush(uid:string){if(!isNative||active!==uid)throw Error('أعد فتح التطبيق لتفعيل الإشعارات')
 if(registering)return registering
 registering=(async()=>{const p=await PushNotifications.requestPermissions();if(p.receive!=='granted'){localStorage.setItem(opted(uid),'off');throw Error('اسمح بالإشعارات من إعدادات الهاتف')}
 localStorage.setItem(opted(uid),'on')
 await prepareOriginalHeadsUp()
 await new Promise<void>((resolve,reject)=>{const timer=window.setTimeout(()=>finish(Error('لم يصل تسجيل Firebase، حاول لاحقاً')),15000);function finish(e?:Error){clearTimeout(timer);if(settle===finish)settle=null;e?reject(e):resolve()}settle=finish;void PushNotifications.register().catch(()=>finish(Error('تعذر تسجيل Firebase')))})
 })()
 try{await registering}finally{registering=null}
}
export async function disableOriginalPush(uid:string,logout=false){if(!isNative)return;if(!logout)localStorage.setItem(opted(uid),'off');const token=localStorage.getItem(key(uid));if(token){const r=await production.from('device_push_tokens').update({is_active:false}).eq('user_id',uid).eq('fcm_token',token);if(r.error){await PushNotifications.unregister();localStorage.removeItem(key(uid));return}}
 await PushNotifications.unregister();localStorage.removeItem(key(uid))
}

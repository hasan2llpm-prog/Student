import {Capacitor,registerPlugin} from '@capacitor/core'
import {App} from '@capacitor/app'
import {Keyboard} from '@capacitor/keyboard'
import {PushNotifications} from '@capacitor/push-notifications'
type Ota={ready(o:{sequence:number}):Promise<{ok:boolean}>;check():Promise<{status:string}>;info():Promise<{sequence:number;pending:number}>}
type Translation={translate(o:{text:string;source:string;target:string;allowMobile:boolean}):Promise<{text:string}>}
const ota=registerPlugin<Ota>('StudentOta'),translation=registerPlugin<Translation>('StudentTranslation')
export const isNative=Capacitor.isNativePlatform()
export async function nativeTranslate(text:string,source:'en'|'ar',target:'en'|'ar'){if(!isNative)throw Error('خدمة الترجمة على الهاتف غير متاحة هنا');const r=await translation.translate({text,source,target,allowMobile:false});return r.text}
export async function markMobileReady(){if(!isNative)return;for(let attempt=0;attempt<3;attempt++){try{const r=await fetch('/student-ota-meta.json',{cache:'no-store'});const m=await r.json();if(Number.isSafeInteger(m.sequence)&&(await ota.ready({sequence:m.sequence})).ok)return}catch{/* Keep the native rollback armed until the signed bundle is acknowledged. */}await new Promise(resolve=>window.setTimeout(resolve,350*(attempt+1)))}}
export async function mobileVersion(){if(!isNative)return 0;try{const m=await fetch('/student-ota-meta.json',{cache:'no-store'}).then(r=>r.json());if(Number.isSafeInteger(m.displayRevision))return m.displayRevision;return (await ota.info()).sequence}catch{return 0}}
let lastCheck=0,checking:Promise<{status:string;sequence:number;pending:number}>|null=null
// The native updater uses signed internal HTTPS assets, never Android DownloadManager.
export async function checkMobileUpdate(force=false){if(!isNative)return {status:'unsupported',sequence:0,pending:0};if(checking)return checking;checking=(async()=>{let status='wait';if(force||Date.now()-lastCheck>=65000){lastCheck=Date.now();try{status=(await ota.check()).status}catch{status='retained'}}const state=await ota.info().catch(()=>({sequence:0,pending:0}));return {status,...state}})().finally(()=>{checking=null});return checking}
export async function initializeMobile(){if(!isNative)return;try{await Keyboard.addListener('keyboardDidShow',({keyboardHeight})=>{document.documentElement.style.setProperty('--keyboard-height',keyboardHeight+'px');document.documentElement.classList.add('keyboard-open')});await Keyboard.addListener('keyboardDidHide',()=>{document.documentElement.style.setProperty('--keyboard-height','0px');document.documentElement.classList.remove('keyboard-open')})}catch{};const check=()=>{if(document.visibilityState==='visible'&&navigator.onLine)void checkMobileUpdate().catch(()=>{})};void App.addListener('appStateChange',({isActive})=>{if(isActive)check()});window.addEventListener('online',check);document.addEventListener('visibilitychange',check);window.setTimeout(check,2000);window.setInterval(check,75000)}
// A Firebase config is intentionally not shipped until its matching project has been verified.
export async function prepareNativePush(){if(!isNative)throw Error('هذه الميزة تحتاج تطبيق Android');const p=await PushNotifications.requestPermissions();if(p.receive!=='granted')throw Error('تم رفض إذن الإشعارات');await PushNotifications.register()}


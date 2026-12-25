import {Capacitor,registerPlugin} from '@capacitor/core'
import {App} from '@capacitor/app'
import {Keyboard} from '@capacitor/keyboard'
import {PushNotifications} from '@capacitor/push-notifications'
import {dispatchMobileBack} from './mobileBack'
type Ota={ready(o:{sequence:number}):Promise<{ok:boolean}>;check():Promise<{status:string}>;info():Promise<{sequence:number;pending:number}>}
type Translation={translate(o:{text:string;source:string;target:string;allowMobile:boolean}):Promise<{text:string}>}
const ota=registerPlugin<Ota>('StudentOta'),translation=registerPlugin<Translation>('StudentTranslation')
export const isNative=Capacitor.isNativePlatform()
export async function nativeTranslate(text:string,source:'en'|'ar',target:'en'|'ar',allowMobile=false){if(!isNative)throw Error('خدمة الترجمة على الهاتف غير متاحة هنا');const r=await translation.translate({text,source,target,allowMobile});return r.text}
export async function markMobileReady(){if(!isNative)return;for(let attempt=0;attempt<3;attempt++){try{const r=await fetch('/student-ota-meta.json',{cache:'no-store'});const m=await r.json();if(Number.isSafeInteger(m.sequence)&&(await ota.ready({sequence:m.sequence})).ok)return}catch{/* Keep the native rollback armed until the signed bundle is acknowledged. */}await new Promise(resolve=>window.setTimeout(resolve,350*(attempt+1)))}}
export async function mobileVersion(){if(!isNative)return 0;try{const m=await fetch('/student-ota-meta.json',{cache:'no-store'}).then(r=>r.json());if(Number.isSafeInteger(m.displayRevision))return m.displayRevision;return (await ota.info()).sequence}catch{return 0}}
let lastCheck=0,checking:Promise<{status:string;sequence:number;pending:number}>|null=null
// The native updater uses signed internal HTTPS assets, never Android DownloadManager.
export async function checkMobileUpdate(force=false){if(!isNative)return {status:'unsupported',sequence:0,pending:0};if(checking)return checking;checking=(async()=>{let status='wait';if(force||Date.now()-lastCheck>=65000){lastCheck=Date.now();try{status=(await ota.check()).status}catch{status='retained'}}const state=await ota.info().catch(()=>({sequence:0,pending:0}));return {status,...state}})().finally(()=>{checking=null});return checking}
export async function initializeMobile(){if(!isNative)return;
 const root=document.documentElement;let fullHeight=0,keyboardHeight=0,keyboardOpen=false;
 // Use the actually visible viewport. If the Android WebView stays edge-to-edge
 // while the IME is open, fall back to its reported height without double-subtracting.
 const syncViewport=()=>{const visible=Math.min(window.innerHeight||Infinity,window.visualViewport?.height||Infinity);if(!Number.isFinite(visible)||visible<100)return;if(!keyboardOpen)fullHeight=visible;let height=visible;if(keyboardOpen&&fullHeight&&keyboardHeight>0&&fullHeight-visible<keyboardHeight*.5)height=Math.min(visible,Math.max(160,fullHeight-keyboardHeight));root.style.setProperty('--student-visible-height',Math.floor(height)+'px')};
 syncViewport();window.addEventListener('resize',syncViewport);window.visualViewport?.addEventListener('resize',syncViewport);
 try{await Keyboard.addListener('keyboardDidShow',({keyboardHeight:h})=>{keyboardHeight=h;keyboardOpen=true;root.style.setProperty('--keyboard-height',h+'px');root.classList.add('keyboard-open');syncViewport();requestAnimationFrame(syncViewport)});await Keyboard.addListener('keyboardDidHide',()=>{keyboardHeight=0;keyboardOpen=false;root.style.setProperty('--keyboard-height','0px');root.classList.remove('keyboard-open');syncViewport();requestAnimationFrame(syncViewport)})}catch{}
 // Capacitor's default ignores Android back when the single-page app has no browser history.
 try{await App.addListener('backButton',()=>{if(root.classList.contains('keyboard-open')){void Keyboard.hide().catch(()=>{}).finally(()=>{keyboardOpen=false;keyboardHeight=0;root.classList.remove('keyboard-open');root.style.setProperty('--keyboard-height','0px');requestAnimationFrame(syncViewport)});return}if(!dispatchMobileBack())void App.minimizeApp().catch(()=>{})})}catch{}
 const check=()=>{if(document.visibilityState==='visible'&&navigator.onLine)void checkMobileUpdate().catch(()=>{})};void App.addListener('appStateChange',({isActive})=>{if(isActive){syncViewport();check()}});window.addEventListener('online',check);document.addEventListener('visibilitychange',check);window.setTimeout(check,2000);window.setInterval(check,75000)}
// A Firebase config is intentionally not shipped until its matching project has been verified.
export async function prepareNativePush(){if(!isNative)throw Error('هذه الميزة تحتاج تطبيق Android');const p=await PushNotifications.requestPermissions();if(p.receive!=='granted')throw Error('تم رفض إذن الإشعارات');await PushNotifications.register()}


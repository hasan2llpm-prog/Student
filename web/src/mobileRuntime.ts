import {Capacitor,registerPlugin} from '@capacitor/core'
import {App} from '@capacitor/app'
import {Keyboard} from '@capacitor/keyboard'
import {PushNotifications} from '@capacitor/push-notifications'
import {dispatchMobileBack} from './mobileBack'
export type UpdateProgress={phase?:'checking'|'preparing'|'downloading'|'verifying'|'ready'|'idle'|'network-error'|'error';downloadedBytes?:number;totalBytes?:number}
type OtaInfo=UpdateProgress&{sequence:number;pending:number;nativeVersionName?:string}
type Ota={ready(o:{sequence:number}):Promise<{ok:boolean}>;check():Promise<{status:string}>;info():Promise<OtaInfo>}
type Translation={translate(o:{text:string;source:string;target:string;allowMobile:boolean}):Promise<{text:string}>}
const ota=registerPlugin<Ota>('StudentOta'),translation=registerPlugin<Translation>('StudentTranslation')
export const isNative=Capacitor.isNativePlatform()
export const isStudentRelease=Capacitor.isPluginAvailable("StudentApk")
export async function nativeTranslate(text:string,source:'en'|'ar',target:'en'|'ar',allowMobile=false){if(!isNative)throw Error('خدمة الترجمة على الهاتف غير متاحة هنا');const r=await translation.translate({text,source,target,allowMobile});return r.text}
export async function markMobileReady(){if(!isNative)return;for(let attempt=0;attempt<3;attempt++){try{const r=await fetch('/student-ota-meta.json',{cache:'no-store'});const m=await r.json();if(Number.isSafeInteger(m.sequence)&&(await ota.ready({sequence:m.sequence})).ok)return}catch{/* Keep the native rollback armed until the signed bundle is acknowledged. */}await new Promise(resolve=>window.setTimeout(resolve,350*(attempt+1)))}}
export async function mobileVersion(){if(!isNative)return 0;try{const m=await fetch('/student-ota-meta.json',{cache:'no-store'}).then(r=>r.json());if(Number.isSafeInteger(m.displayRevision))return m.displayRevision;return (await ota.info()).sequence}catch{return 0}}
let lastCheck=0,checking:Promise<{status:string;sequence:number;pending:number}>|null=null
export async function getOtaProgress(){const running=!!checking;try{return {...await ota.info(),running}}catch{return {sequence:0,pending:0,running} as OtaInfo&{running:boolean}}}
// The native updater uses signed internal HTTPS assets, never Android DownloadManager.
export async function checkMobileUpdate(force=false){if(!isNative)return {status:'unsupported',sequence:0,pending:0};if(checking)return checking;checking=(async()=>{let status='wait';if(force||Date.now()-lastCheck>=65000){lastCheck=Date.now();try{status=(await ota.check()).status}catch{status='retained'}}const state=await ota.info().catch(()=>({sequence:0,pending:0}));return {status,...state}})().finally(()=>{checking=null});return checking}
export async function initializeMobile(){if(!isNative)return;
 const root=document.documentElement;let keyboardOpen=false,keyboardHeight=0,closedHeight=0,closedWidth=0;
 // Android uses adjustResize: visualViewport/innerHeight already excludes the IME.
 // Never subtract keyboardHeight from an already resized viewport. Retain the
 // closed baseline across focus/resize ordering to cover older edge-to-edge WebViews.
 const syncViewport=()=>{const visible=Math.min(window.innerHeight||Infinity,window.visualViewport?.height||Infinity),width=window.innerWidth;if(!Number.isFinite(visible)||visible<100)return;const field=document.activeElement instanceof HTMLElement&&document.activeElement.matches('input,textarea,[contenteditable=true]');if(!closedHeight||width!==closedWidth){closedHeight=visible;closedWidth=width}else if(!keyboardOpen&&(!field||visible>=closedHeight-24))closedHeight=visible;let height=visible;if(keyboardOpen&&keyboardHeight>0&&closedHeight-visible<24){const inset=Math.min(keyboardHeight,closedHeight*.7);height=Math.max(160,visible-inset)}root.style.setProperty('--student-visible-height',Math.floor(height)+'px')};
 syncViewport();window.addEventListener('resize',syncViewport);window.visualViewport?.addEventListener('resize',syncViewport);window.visualViewport?.addEventListener('scroll',syncViewport);
 const settle=()=>{syncViewport();requestAnimationFrame(syncViewport);window.setTimeout(syncViewport,100);window.setTimeout(syncViewport,350)};
 try{await Keyboard.addListener('keyboardDidShow',({keyboardHeight:h})=>{keyboardHeight=h;keyboardOpen=true;root.style.setProperty('--keyboard-height',h+'px');root.classList.add('keyboard-open');settle()});await Keyboard.addListener('keyboardDidHide',()=>{keyboardHeight=0;keyboardOpen=false;root.style.setProperty('--keyboard-height','0px');root.classList.remove('keyboard-open');settle()})}catch{}
 // Capacitor's default ignores Android back when the single-page app has no browser history.
 try{await App.addListener('backButton',()=>{if(root.classList.contains('keyboard-open')){void Keyboard.hide().catch(()=>{}).finally(()=>{keyboardOpen=false;keyboardHeight=0;root.classList.remove('keyboard-open');root.style.setProperty('--keyboard-height','0px');requestAnimationFrame(syncViewport)});return}if(!dispatchMobileBack())void App.minimizeApp().catch(()=>{})})}catch{}
 const check=()=>{if(!isStudentRelease&&document.visibilityState==='visible'&&navigator.onLine)void checkMobileUpdate().catch(()=>{})};void App.addListener('appStateChange',({isActive})=>{if(isActive){syncViewport();check()}});if(!isStudentRelease){window.addEventListener('online',check);document.addEventListener('visibilitychange',check);window.setTimeout(check,2000);window.setInterval(check,75000)}}
// A Firebase config is intentionally not shipped until its matching project has been verified.
export async function prepareNativePush(){if(!isNative)throw Error('هذه الميزة تحتاج تطبيق Android');const p=await PushNotifications.requestPermissions();if(p.receive!=='granted')throw Error('تم رفض إذن الإشعارات');await PushNotifications.register()}

type ApkUpdater={check():Promise<{available:boolean;version:string;newVersion?:string}>;install():Promise<void>;progress():Promise<UpdateProgress>}
const apkUpdater=registerPlugin<ApkUpdater>('StudentApk')
export const checkApkUpdate=()=>apkUpdater.check()
export const installApkUpdate=()=>apkUpdater.install()

export const getApkProgress=()=>apkUpdater.progress()

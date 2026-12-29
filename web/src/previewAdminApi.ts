import {useEffect,useState} from 'react'
import {unchanged} from './stableRefresh'
import {production,rpc} from './productionClient'
import type {Access} from './StageAdminTools'
import type {Route} from './StudentChrome'
import {baselineVocabulary,getStored,putStored,type Word} from './vocabularyCache'
export type PreviewFlag={feature_key:string;name:string;description:string;state:'active'|'hidden'|'coming_soon'|'scheduled';message:string;launch_at:string|null;updated_at:string}
export type Settings={terms:string;rules:string;support_email:string;support_telegram:string;support_whatsapp:string;support_user_id?:string|null;updated_at:string}
export const adminAccess=()=>rpc<Access>('student_preview_admin_access_v1')
export const adminData=<T,>(section:string,q='',offset=0,limit=30)=>rpc<T>('student_preview_admin_data_v1',{p_section:section,p_query:q,p_limit:limit,p_offset:offset})
export const adminWrite=(action:string,data:Record<string,unknown>)=>rpc('student_preview_admin_write_v1',{p_action:action,p_data:data})
export const adminError=(e:unknown)=>{const m=String((e as Error)?.message||'');return m.includes('invalid_support_telegram')?'رابط تلغرام غير صالح. استخدم t.me/username.':m.includes('invalid_support_whatsapp')?'رابط واتساب غير صالح. استخدم wa.me/username أو wa.me/رقم.':m.includes('invalid_support_email')?'البريد الإلكتروني للدعم غير صالح.':m.includes('invalid_support_account')?'حساب الدعم المحدد غير متاح.':m.includes('admin_required')||m.includes('permission')?'لا تملك صلاحية تنفيذ هذا الأمر.':m.includes('refresh_required')?'تغيرت البيانات. حدّث الصفحة وحاول مجدداً.':m.includes('protected_admin')?'لا يمكن تغيير صلاحيات المدير العام.':'تعذر تنفيذ العملية. تحقق من البيانات والاتصال.'}
export function subscribeAdmin(refresh:()=>void,table='student_preview_admin_events_v1'){let t:number|undefined;const schedule=()=>{clearTimeout(t);t=window.setTimeout(refresh,250)};const c=production.channel('preview-admin-'+table+'-'+Math.random().toString(36).slice(2)).on('postgres_changes',{event:'*',schema:'public',table},schedule).subscribe();const timer=window.setInterval(()=>{if(document.visibilityState==='visible')schedule()},30000);window.addEventListener('focus',schedule);return()=>{clearInterval(timer);clearTimeout(t);window.removeEventListener('focus',schedule);void production.removeChannel(c)}}
export function usePreviewAccess(uid?:string){
 const denied:Access={role:null,permissions:[]}
 const [snapshot,setSnapshot]=useState<{uid:string;access:Access}|null>(null)
 useEffect(()=>{if(!uid){setSnapshot(null);return}let alive=true,request=0
  const get=()=>{const token=++request;void adminAccess().then(access=>{if(alive&&token===request)setSnapshot(old=>unchanged(old,{uid,access}))}).catch(()=>{/* A network failure is not a revocation. The server continues to enforce all privileges. */})}
  get();const stop=subscribeAdmin(get);return()=>{alive=false;request++;stop()}
 },[uid])
 return snapshot&&snapshot.uid===uid?snapshot.access:denied
}
export const getFlags=async()=>{const r=await production.from('student_preview_flags_v1').select('*').order('feature_key');if(r.error)throw r.error;return (r.data as PreviewFlag[]).filter(f=>f.feature_key!=='pdf_studio')}
export const getSettings=async()=>{const r=await production.from('student_preview_settings_v1').select('*').eq('id',1).single();if(r.error)throw r.error;return r.data as Settings}
// Flags are public presentation settings and cached locally. Guests read only
// the last confirmed cache; only an authenticated session polls the server.
export function usePreviewFlags(uid?:string){const [flags,setFlags]=useState<PreviewFlag[]>([]),[now,setNow]=useState(Date.now()),[ready,setReady]=useState(false);useEffect(()=>{let alive=true,fresh=false;void getStored('preview-flags').then(x=>{if(alive&&!fresh&&Array.isArray(x))setFlags(x)}).catch(()=>{}).finally(()=>{if(alive)setReady(true)});if(!uid)return()=>{alive=false};const refresh=()=>{if(!navigator.onLine)return;void getFlags().then(f=>{if(alive){fresh=true;setReady(true);setNow(Date.now());setFlags(old=>unchanged(old,f));void putStored('preview-flags',f)}}).catch(()=>{})};refresh();const stop=subscribeAdmin(refresh,'student_preview_flags_v1');window.addEventListener('online',refresh);return()=>{alive=false;stop();window.removeEventListener('online',refresh)}},[uid]);const scheduled=flags.some(f=>f.state==='scheduled'&&Date.parse(f.launch_at||'')>now);useEffect(()=>{if(!scheduled)return;const timer=window.setInterval(()=>{if(document.visibilityState==='visible')setNow(Date.now())},1000);return()=>clearInterval(timer)},[scheduled]);return {flags,now,ready}}
export function actualState(f:PreviewFlag|undefined,now=Date.now()){return f?.state==='scheduled'&&f.launch_at&&Date.parse(f.launch_at)<=now?'active':f?.state||'active'}
export const routeFlag=(r:Route)=>r
export function countdown(f:PreviewFlag,now:number){const seconds=Math.max(0,Math.ceil((Date.parse(f.launch_at||'')-now)/1000));return `${Math.floor(seconds/86400)} يوم · ${Math.floor(seconds%86400/3600)} ساعة · ${Math.floor(seconds%3600/60)} دقيقة · ${seconds%60} ثانية`}
export async function previewVocabulary(){const base=await baselineVocabulary();let overrides=await getStored('preview-dictionary-overrides').catch(()=>[]) as Word[];if(!Array.isArray(overrides))overrides=[];try{if(navigator.onLine){let a:Word[]=[];for(let i=0;i<5000;i+=250){const r=await production.from('student_preview_dictionary_v1').select('rank,word,meaning_ar,level,part_of_speech').order('rank').range(i,i+249);if(r.error)throw r.error;a.push(...r.data as Word[]);if(r.data.length<250)break}overrides=a;void putStored('preview-dictionary-overrides',a)}}catch{}const m=new Map(overrides.map(w=>[w.rank,w]));return base.map(w=>({...w,...m.get(w.rank)}))}

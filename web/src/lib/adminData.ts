import { supabase } from './supabase'

export type Row = Record<string, unknown>
export type Section = 'users' | 'products' | 'packages' | 'tasks' | 'recharge' | 'reports' | 'errors' | 'audit'
export type CatalogKind = 'product' | 'package' | 'task'
export type Availability = 'ACTIVE' | 'HIDDEN' | 'COMING_SOON' | 'SCHEDULED'
export type FeatureRow = Row & {
  feature_key: string; availability: Availability; custom_message?: string;
  name?: string | null; description?: string | null; launch_at?: string | null; updated_at?: string | null
}
export const PAGE_SIZE = 50
export class AdminRpcError extends Error {
  constructor(message: string, public readonly code?: string) { super(message); this.name = 'AdminRpcError' }
}
export function str(row: Row, key: string): string {
  const val = row[key]; return typeof val === 'string' ? val : typeof val === 'number' ? String(val) : ''
}
export function bool(row: Row, key: string): boolean { return row[key] === true }
export function isRow(value: unknown): value is Row { return typeof value === 'object' && value !== null && !Array.isArray(value) }
export function toRows(value: unknown): Row[] {
  if (!Array.isArray(value) || !value.every(isRow)) throw new AdminRpcError('استجابة غير صالحة من الخادم.')
  return value
}
export function userLabel(row: Row): string { return str(row,'full_name') || str(row,'username') || str(row,'id') }
export function operationId(): string { return crypto.randomUUID() }
export function localDateTime(iso: string): string {
  const t = new Date(iso); if (!Number.isFinite(t.getTime())) return ''
  const local = new Date(t.getTime() - t.getTimezoneOffset()*60000); return local.toISOString().slice(0,16)
}
export function toIsoLocal(value: string): string | null {
  if (!value.trim()) return null; const t = new Date(value); return Number.isFinite(t.getTime()) ? t.toISOString() : null
}
export function httpImage(value: string): string | null {
  try {const url=new URL(value); return url.protocol==='https:'&&!url.username&&!url.password ? url.toString():null} catch{return null}
}
export function storeImage(value: string): string | null {
  const url=httpImage(value); if(!url)return null; const parsed=new URL(url);
  return parsed.origin==='https://mlcbixsyizsuxxfjwrym.supabase.co'&&parsed.pathname.startsWith('/storage/v1/object/public/store-media/')?url:null
}
export async function uploadCatalogImage(file:File,operation:string):Promise<string> {
  const extension:Record<string,string>={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'}
  const ext=extension[file.type];if(!ext||file.size<=0||file.size>5242880)throw Error('اختر JPG أو PNG أو WebP بحجم لا يزيد عن 5 MB.')
  const {data:auth,error:authError}=await supabase.auth.getUser();if(authError||!auth.user?.id)throw new AdminRpcError('انتهت الجلسة.')
  const folder='admin-catalog/'+auth.user.id;const name=operation+'.'+ext;const path=folder+'/'+name
  const bucket=supabase.storage.from('store-media')
  const {error}=await bucket.upload(path,file,{upsert:false,contentType:file.type,cacheControl:'3600'})
  if(error){
    // A retry after an ambiguous upload may see the exact same operation's object. Never overwrite other media.
    const {data:objects,error:listError}=await bucket.list(folder,{search:name,limit:2})
    const exact=objects?.find(obj=>obj.name===name&&Number(obj.metadata?.size)===file.size&&obj.metadata?.mimetype===file.type)
    if(listError||!exact)throw new AdminRpcError(error.message||'تعذر رفع الصورة.')
  }
  const url=storeImage(bucket.getPublicUrl(path).data.publicUrl);if(!url)throw new AdminRpcError('رابط صورة غير موثوق.');return url
}
export async function signedProof(path: string): Promise<string> {
  if(!/^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$/.test(path)) throw new AdminRpcError('مسار الإيصال غير صالح.')
  const {data,error}=await supabase.storage.from('student-recharge-proof-v1').createSignedUrl(path,60); if(error||!data?.signedUrl)throw new AdminRpcError(error?.message||'تعذر فتح الإثبات.')
  const url=new URL(data.signedUrl); if(url.origin!=='https://mlcbixsyizsuxxfjwrym.supabase.co'||!url.pathname.startsWith('/storage/v1/object/sign/student-recharge-proof-v1/'))throw new AdminRpcError('رابط إثبات غير موثوق.')
  return url.toString()
}
export function amount(value: unknown): string {
  if (typeof value !== 'number' && typeof value !== 'string') return '—'
  const number = Number(value); return Number.isFinite(number) ? new Intl.NumberFormat('ar-IQ',{maximumFractionDigits:2}).format(number):'—'
}
export function dateText(value: unknown): string {
  if (value === 'infinity') return 'دائم'
  if (typeof value !== 'string' || !value) return '—'
  const d=new Date(value); return Number.isFinite(d.getTime())? d.toLocaleString('ar-IQ',{timeZone:'Asia/Baghdad'}):'—'
}
export function featureState(row: FeatureRow, serverMillis: number): Availability {
  return row.availability==='SCHEDULED' && row.launch_at && Date.parse(row.launch_at)<=serverMillis ? 'ACTIVE':row.availability
}
async function rpc(name: string, args: Row = {}, parentSignal?: AbortSignal, timeoutMs=18000): Promise<unknown> {
  const controller = new AbortController()
  const abort = () => controller.abort()
  parentSignal?.addEventListener('abort',abort,{once:true})
  if (parentSignal?.aborted) abort()
  const timeout = window.setTimeout(abort,timeoutMs)
  try {
    const { data, error } = await supabase.rpc(name,args).abortSignal(controller.signal)
    if(controller.signal.aborted) throw new AdminRpcError('انتهت مهلة الاتصال. تحقق من النتيجة أو أعد المحاولة بنفس العملية.')
    if(error) throw new AdminRpcError(error.message || 'تعذر تنفيذ الطلب.',error.code)
    return data
  } finally {window.clearTimeout(timeout);parentSignal?.removeEventListener('abort',abort)}
}
export async function isAdmin(signal?:AbortSignal): Promise<boolean> { return await rpc('student_is_dashboard_admin_v1',{},signal) === true }
export async function dashboard(section:Section, query:string, offset:number, role:string, gov:string, signal?:AbortSignal): Promise<Row[]> {
  return toRows(await rpc('student_admin_dashboard_v1',{p_section:section,p_query:query,p_limit:PAGE_SIZE,p_offset:offset,p_role:section==='users'&&role?role:null,p_governorate:section==='users'&&gov?gov:null},signal))
}
const validStates = new Set(['ACTIVE','HIDDEN','COMING_SOON','SCHEDULED'])
export async function features(signal?:AbortSignal): Promise<{ rows:FeatureRow[]; serverTime:number }> {
  const data=await rpc('student_beta_feature_snapshot_v1',{},signal)
  if(!isRow(data)||!Number.isFinite(Date.parse(str(data,'server_now')))) throw new AdminRpcError('استجابة إعدادات الميزات غير صالحة.')
  const rows=toRows(data.controls)
  if(!rows.every(row=>typeof row.feature_key==='string'&&validStates.has(str(row,'availability')))) throw new AdminRpcError('حالة ميزة غير معروفة.')
  return { rows:(rows as FeatureRow[]).filter(row=>!['rooms','room','live_rooms','voice_rooms','study_rooms'].includes(row.feature_key.toLowerCase())), serverTime:Date.parse(str(data,'server_now')) }
}
export async function saveFeature(row:FeatureRow, changes:{availability:Availability; custom_message:string; launch_at:string|null; name:string; description:string}) {
  if(['rooms','room','live_rooms','voice_rooms','study_rooms'].includes(row.feature_key.toLowerCase())) throw new AdminRpcError('لا تتوفر هذه الإدارة من هذه اللوحة.')
  return rpc('student_admin_feature_save_v2',{p_feature_key:row.feature_key,p_availability:changes.availability,p_custom_message:changes.custom_message,p_launch_at:changes.launch_at,p_name:changes.name,p_description:changes.description,p_expected_updated_at:row.updated_at??null})
}
export function userAction(user:string,action:'ban'|'unban'|'unlock'|'adjust',reason:string,operation:string,delta:number|null) {
  return rpc('student_admin_user_action_v1',{p_user:user,p_action:action,p_reason:reason,p_operation:operation,p_delta:delta})
}
export function saveCatalog(kind:CatalogKind,id:string|null,data:Row,operation:string) {return rpc('student_admin_catalog_save_v1',{p_kind:kind,p_id:id,p_data:data,p_operation:operation})}
export function archiveCatalog(kind:CatalogKind,id:string,operation:string) {return rpc('student_admin_catalog_archive_v1',{p_kind:kind,p_id:id,p_operation:operation})}
export function reviewRecharge(id:string,approve:boolean,operation:string) {return rpc('student_admin_review_recharge_v1',{p_request_id:id,p_approve:approve,p_operation:operation})}
export function moderate(id:string,action:string,reason:string,operation:string) {return rpc('student_admin_moderate_v1',{p_report_id:id,p_action:action,p_reason:reason,p_operation:operation})}
export function sendNotice(user:string|null,title:string,body:string,operation:string) {return rpc('student_admin_send_notice_v1',{p_user:user,p_title:title,p_body:body,p_operation:operation})}
export function cleanupRetired(before:string,confirm:boolean,operation:string) {return rpc('student_admin_cleanup_retired_v1',{p_before:before,p_confirm:confirm,p_operation:operation})}


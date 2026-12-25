import {staging} from './stagingClient'
import type {VerificationFields} from './VerifiedBadge'
export type NoticeActor=VerificationFields&{id:string;name:string;username:string|null;avatar_url:string|null}
export type NoticeGroup={key:string;notification_id:string;kind:string;title:string;body:string|null;reference_type:string|null;reference_id:string|null;metadata:Record<string,unknown>;created_at:string;unread:boolean;actor_count:number;actors:NoticeActor[];thumbnail:string|null}
export async function feed(before?:NoticeGroup){const {data,error}=await staging.rpc('lab_notice_feed',{before_at:before?.created_at??null,before_key:before?.key??null,page_size:15});if(error)throw error;return ((data??[]) as NoticeGroup[]).map(n=>{if(n.metadata?.lab_demo===true&&n.metadata.preview_kind){return {...n,kind:String(n.metadata.preview_kind),actors:(n.metadata.demo_actors??[]) as NoticeActor[],actor_count:Number(n.metadata.preview_count??0),thumbnail:String(n.metadata.preview_kind).includes('like')?'/student-demo-thumb.svg':null}}return n})}
export async function unreadCount(){const {data,error}=await staging.rpc('lab_notice_unread_count');if(error)throw error;return Number(data??0)}
export async function markNotice(group?:string,id?:string,all=false){const {error}=await staging.rpc('lab_notice_mark',{group_key:group??null,notice_id:id??null,all_rows:all});if(error)throw error}
const cacheKey=(me:string,production=false)=>(production?'student-original-notice-cache-v1:':'student-lab-notice-cache-v1:')+me
export function cachedNotices(me:string,production=false){try{return JSON.parse(localStorage.getItem(cacheKey(me,production))||'[]') as NoticeGroup[]}catch{return []}}
export function saveNotices(me:string,rows:NoticeGroup[],production=false){try{localStorage.setItem(cacheKey(me,production),JSON.stringify(rows.slice(0,30)))}catch{}}
export function clearNotices(me:string,production=false){try{localStorage.removeItem(cacheKey(me,production))}catch{}}

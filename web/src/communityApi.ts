import {production,rpc,imageUrl} from './productionClient'
import type {VerificationFields} from './VerifiedBadge'
export type Author=VerificationFields&{id:string;full_name:string|null;username:string|null;avatar_url:string|null}
export type Post={id:string;user_id:string;author:Author;content:string|null;media_url:string|null;media_low_url:string|null;media_mime:string|null;post_type:string|null;media_type:string|null;created_at:string;updated_at:string;likers:number;liked:boolean;comments:number}
export type Comment={id:string;post_id:string;user_id:string;author:Author;content:string;parent_id:string|null;created_at:string;edited_at:string|null;reactions:number;liked:boolean}
export type Liker=Author&{user_id:string;liked_at:string}
export const feed=(before?:Post,post?:string)=>rpc<Post[]>('student_preview_community_feed_v1',{p_limit:20,p_before:before?.created_at??null,p_before_id:before?.id??null,p_post:post??null})
export const comments=(post:string,after?:Comment,focus?:string)=>rpc<Comment[]>('student_preview_community_comments_v1',{p_post:post,p_limit:50,p_after:after?.created_at??null,p_after_id:after?.id??null,p_comment:focus??null})
export const write=(action:string,args:Record<string,unknown>={})=>rpc<string>('student_preview_community_write_v1',{p_action:action,...args})
export const isUuid=(s:string|null|undefined):s is string=>!!s&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(s)
export const shareText=(id:string)=>'منشور Student\nhttps://student-b1v.pages.dev/?post='+id
export function sharedPostId(text:string|null|undefined){const m=text?.match(/(?:^|\s)(?:https:\/\/student-b1v\.pages\.dev\/\?post=|student:\/\/post\/)([a-f0-9-]{36})(?:$|\s)/i);return isUuid(m?.[1])?m![1]:null}
export const getMedia=(p:Post)=>imageUrl(p.media_url)||imageUrl(p.media_low_url)
export const isVideo=(p:Post)=>p.post_type==='video'||p.media_type==='video'||p.media_mime?.startsWith('video/')===true
export async function likers(post:string,before?:Liker){const rows=await rpc<Array<Omit<Liker,'id'>>>('student_post_likers_v1',{p_post_id:post,p_limit:30,p_before:before?.liked_at??null,p_before_user:before?.user_id??null});if(!rows.length)return[];const ids=rows.map(r=>r.user_id);const p=await production.from('profiles').select('id,is_verified,verification_color,role').in('id',ids);const map=new Map((p.data??[]).map(r=>[r.id,r]));return rows.map(r=>({...r,id:r.user_id,...map.get(r.user_id)})) as Liker[]}
export async function publishPost(uid:string,text:string,file:File|null){let path:string|null=null;let url:string|null=null;let mime:string|null=null
 if(file){const types:Record<string,string>={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','video/mp4':'mp4','video/webm':'webm'};const ext=types[file.type];if(!ext||file.size>25*1024*1024||file.size<=0)throw Error('invalid_media');path=uid+'/'+crypto.randomUUID()+'.'+ext;const r=await production.storage.from('post-media').upload(path,file,{contentType:file.type,upsert:false});if(r.error)throw r.error;url=production.storage.from('post-media').getPublicUrl(path).data.publicUrl;mime=file.type}
 try{return await write('post_create',{p_content:text,p_media_url:url,p_media_mime:mime})}catch(e){if(path)await production.storage.from('post-media').remove([path]).catch(()=>{});throw e}
}

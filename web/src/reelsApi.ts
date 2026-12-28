import {production} from './productionClient'
export type Reel={id:string;title:string;description:string|null;user_id:string;display_name:string;avatar_url:string|null;created_at:string;likes_count:number;liked:boolean;duration_seconds:number;width:number;height:number}
export type ReelMedia={video_url:string;thumbnail_url:string;expires_at:string}
type UploadSpec={url:string;token:string;fields:Record<string,string>}
type Prepared={state?:string;id:string;video_upload:UploadSpec|null;thumbnail_upload:UploadSpec|null;video_file_id?:string|null;thumbnail_file_id?:string|null;expires_at:string}
export async function feedReels(before:string|null,signal:AbortSignal){const r=await production.rpc('student_reel_v2_feed',{p_before_id:before,p_limit:10}).abortSignal(signal);if(r.error)throw r.error;return (r.data||[]) as Reel[]}
export async function getReel(id:string,signal:AbortSignal){const r=await production.rpc('student_reel_v2_get',{p_id:id}).abortSignal(signal);if(r.error)throw r.error;return r.data as Reel|null}
export async function likeReel(id:string,liked:boolean,signal:AbortSignal){const r=await production.rpc('student_reel_v2_like',{p_id:id,p_liked:liked}).abortSignal(signal);if(r.error)throw r.error;return r.data as {liked:boolean;likes_count:number}}
export async function reportReel(id:string,reason:string,signal:AbortSignal){const r=await production.rpc('student_reel_v2_report',{p_id:id,p_reason:reason}).abortSignal(signal);if(r.error)throw r.error;return r.data}
async function action<T>(action:string,body:Record<string,unknown>,signal:AbortSignal){const r=await production.functions.invoke<T&{error?:string}>('student-reels-r2',{body:{action,...body},signal,timeout:30000});if(r.error||!r.data){let m:string|undefined;try{m=(await r.error?.context?.json())?.error}catch{}throw Error(m||'network')}if(r.data.error)throw Error(r.data.error);return r.data}
export const viewReel=(id:string,signal:AbortSignal)=>action<ReelMedia>('view',{id},signal)
export const deleteReel=(id:string,signal:AbortSignal)=>action<{ok:boolean}>('delete',{id},signal)
export function reelError(e:unknown){const m=String((e as Error)?.message||'');if(/quota|limit|capacity|storage/i.test(m))return 'سعة الرفع المتاحة ممتلئة حالياً.';if(/duration|resolution|invalid|format|codec|720|60|size/i.test(m))return 'اختر فيديو MP4 بدقة 720p أو أقل ومدته حتى 60 ثانية وحجمه 3 MB أو أقل.';if(/forbidden|unauthor|not_found|denied/i.test(m))return 'الفيديو غير متاح أو لا تملك الصلاحية.';return 'تعذر إكمال العملية. تحقق من اتصالك وحاول مرة أخرى.'}
export const MAX_VIDEO_BYTES=3*1024*1024
export async function inspectVideo(file:File,signal:AbortSignal):Promise<{thumbnail:Blob;duration:number;width:number;height:number}>{
 if(!/\.mp4$/i.test(file.name)||file.size>MAX_VIDEO_BYTES||file.size===0)throw Error('invalid format or size')
 const v=document.createElement('video'),url=URL.createObjectURL(file)
 v.preload='metadata';v.muted=true;v.playsInline=true
 const wait=(event:string,trigger:()=>void)=>new Promise<void>((res,rej)=>{let done=false;const cleanup=()=>{clearTimeout(timer);v.removeEventListener(event,ok);v.removeEventListener('error',fail);signal.removeEventListener('abort',abort)};const finish=(err?:Error)=>{if(done)return;done=true;cleanup();if(err)rej(err);else res()};const ok=()=>finish(),fail=()=>finish(Error('invalid format')),abort=()=>finish(new DOMException('Aborted','AbortError')),timer=setTimeout(()=>finish(Error('invalid format')),12000);v.addEventListener(event,ok,{once:true});v.addEventListener('error',fail,{once:true});signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();else trigger()})
 try{await wait('loadedmetadata',()=>{v.src=url});const {duration,videoWidth:width,videoHeight:height}=v;if(!Number.isFinite(duration)||duration<=0||duration>60||width<=0||height<=0||Math.min(width,height)>720||Math.max(width,height)>1280)throw Error('duration resolution');if(v.readyState<2)await wait('loadeddata',()=>{v.preload='auto';v.load()});if(duration>.1)await wait('seeked',()=>{v.currentTime=Math.min(.1,duration/2)});const canvas=document.createElement('canvas'),scale=Math.min(1,480/Math.max(width,height));canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));const ctx=canvas.getContext('2d');if(!ctx)throw Error('invalid thumbnail');ctx.drawImage(v,0,0,canvas.width,canvas.height);const thumbnail=await new Promise<Blob>((res,rej)=>canvas.toBlob(b=>b&&b.size<=128*1024?res(b):rej(Error('invalid thumbnail')),'image/jpeg',.8));if(signal.aborted)throw new DOMException('Aborted','AbortError');return{thumbnail,duration,width,height}
 }finally{v.pause();v.removeAttribute('src');v.load();URL.revokeObjectURL(url)}
}
export function directUpload(spec:UploadSpec,body:Blob,signal:AbortSignal,onProgress:(bytes:number)=>void){return new Promise<string>((resolve,reject)=>{
 if(spec.url!=='https://upload.imagekit.io/api/v2/files/upload'||typeof spec.token!=='string'||!spec.fields||Object.keys(spec.fields).some(k=>!['fileName','folder','useUniqueFileName','overwriteFile','isPrivateFile','checks'].includes(k)))return reject(Error('invalid upload'));
 const x=new XMLHttpRequest(),form=new FormData();form.append('file',body,spec.fields.fileName);form.append('token',spec.token);for(const[k,v]of Object.entries(spec.fields))form.append(k,v);
 const abort=()=>x.abort(),finish=(err?:Error,id?:string)=>{signal.removeEventListener('abort',abort);if(err)reject(err);else resolve(id!)};x.open('POST',spec.url);x.timeout=120000;x.upload.onprogress=e=>onProgress(Math.min(body.size,e.loaded));x.onload=()=>{if(x.status<200||x.status>=300){finish(Error('upload'));return}try{const id=JSON.parse(x.responseText).fileId;if(!/^[0-9a-f]{24}$/i.test(id))throw Error();finish(undefined,id)}catch{finish(Error('upload'))}};x.onerror=()=>finish(Error('network'));x.ontimeout=()=>finish(Error('network'));x.onabort=()=>finish(new DOMException('Aborted','AbortError'));if(signal.aborted){finish(new DOMException('Aborted','AbortError'));return}signal.addEventListener('abort',abort,{once:true});x.send(form)
})}
export async function uploadReel(file:File,thumbnail:Blob,title:string,description:string,requestId:string,signal:AbortSignal,progress:(n:number)=>void){
 const p=await action<Prepared>('prepare',{request_id:requestId,title,description,mime:'video/mp4',video_bytes:file.size,thumbnail_bytes:thumbnail.size},signal);
 if(p.state==='ready'){progress(100);return {id:p.id,state:'ready'}}
 const total=file.size+thumbnail.size;
 let videoId=p.video_file_id||null,thumbnailId=p.thumbnail_file_id||null;
 if(p.video_upload)videoId=await directUpload(p.video_upload,file,signal,n=>progress(Math.floor(95*n/total)));
 else progress(Math.floor(95*file.size/total));
 if(p.thumbnail_upload)thumbnailId=await directUpload(p.thumbnail_upload,thumbnail,signal,n=>progress(Math.floor(95*(file.size+n)/total)));
 const r=await action<{id:string;state:string}>('finish',{id:p.id,video_file_id:videoId,thumbnail_file_id:thumbnailId},signal);if(r.state!=='ready')throw Error('upload verifying');progress(100);return r
}

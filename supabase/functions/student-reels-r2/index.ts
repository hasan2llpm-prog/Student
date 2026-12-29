import {createClient} from "https://esm.sh/@supabase/supabase-js@2.57.4";
import {validConfiguration,signedRead,signedUpload,verifiedBytes,verifiedThumbnail,verifiedDetails,listAssetFolder,eraseAssetFolder,MAX_VIDEO_BYTES,MAX_THUMB_BYTES} from "./imagekit.ts";
import {inspectMP4,inspectJPEG} from "./media.ts";
const uuid=(x:unknown):x is string=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info,x-reels-timestamp,x-reels-signature","Access-Control-Allow-Methods":"POST,OPTIONS","Cache-Control":"no-store"};
const response=(j:unknown,status=200)=>Response.json(j,{status,headers:cors});
const environment=()=>({endpoint:Deno.env.get("IMAGEKIT_URL_ENDPOINT")||"",publicKey:Deno.env.get("IMAGEKIT_PUBLIC_KEY")||"",privateKey:Deno.env.get("IMAGEKIT_PRIVATE_KEY")||""});
async function boundedText(req:Request){if(!req.body)throw Error("bad_request");const reader=req.body.getReader();let n=0;const data=new Uint8Array(8192);try{while(true){const value=await reader.read();if(value.done)break;if(n+value.value.length>data.length)throw Error("bad_request");data.set(value.value,n);n+=value.value.length}return new TextDecoder("utf-8",{fatal:true}).decode(data.subarray(0,n))}finally{await reader.cancel().catch(()=>{})}}
const configured=validConfiguration;
const allowedError=(s:string)=>/^(reel_[a-z_]+|invalid_media|invalid_uploaded_media|invalid_file|storage_unavailable|upload_incomplete|upload_invalid|storage_invalid_size)$/.test(s)?s:"request_failed";
function bytes(x:unknown,cap:number){return typeof x==="number"&&Number.isSafeInteger(x)&&x>0&&x<=cap}
function folder(id:unknown){if(!uuid(id))throw Error("storage_unavailable");return "student-media-v1/reels/"+id}
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
 if(req.method!=="POST")return response({error:"method_not_allowed"},405);
 try{
  const config=environment();let body;try{body=JSON.parse(await boundedText(req));if(!body||typeof body!=="object"||Array.isArray(body))throw Error("bad_request")}catch{return response({error:"bad_request"},400)}
  const url=Deno.env.get("SUPABASE_URL"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),anon=Deno.env.get("SUPABASE_ANON_KEY");
  if(!url||!service||!anon)return response({error:"backend_unavailable"},503);
  const auth={persistSession:false,autoRefreshToken:false},admin=createClient(url,service,{auth});
  const rpc=async(name:string,args:Record<string,unknown>={})=>{const {data,error}=await admin.rpc(name,args);if(error)throw Error(allowedError(error.message));return data};
  if(body.action==="cleanup"||(body.action==="health"&&req.headers.has("x-reels-signature"))){
   const ts=req.headers.get("x-reels-timestamp")||"",signature=req.headers.get("x-reels-signature")||"";
   if(!/^\d{10}$/.test(ts)||!/^[a-f0-9]{64}$/.test(signature)||Math.abs(Date.now()/1000-Number(ts))>90||await rpc("student_reel_v2_worker_authorize",{p_ts:Number(ts),p_signature:signature})!==true)return response({error:"auth_required"},401);
   if(!configured(config))return response({configured:false,accessible:false},503);
   if(body.action==="health"){try{await listAssetFolder(config,"student-media-v1/reels/00000000-0000-4000-8000-000000000000");return response({configured:true,accessible:true})}catch{return response({configured:true,accessible:false},503)}}
   const rows=await rpc("student_reel_v2_cleanup_candidates",{p_limit:15});let cleaned=0,failed=0;
   for(const row of rows||[]){try{if(row.cleanup_kind==="all")await eraseAssetFolder(config,folder(row.id));if(await rpc("student_reel_v2_cleanup_done",{p_id:row.id,p_kind:row.cleanup_kind})!==true)throw Error("request_failed");cleaned++}catch{failed++}}
   return response({cleaned,failed},failed?207:200)
  }
  const authorization=req.headers.get("Authorization")||"";
  if(!authorization.startsWith("Bearer "))return response({error:"auth_required"},401);
  const user=createClient(url,anon,{auth,global:{headers:{Authorization:authorization}}});
  const {data,error}=await user.auth.getUser();if(error||!data.user)return response({error:"auth_required"},401);const uid=data.user.id;
  if(body.action==="health")return response({configured:configured(config)});
  if(!configured(config))return response({error:"storage_unavailable"},503);
  if(body.action==="prepare"){
   if(!uuid(body.request_id)||typeof body.title!=="string"||body.title.trim().length<1||body.title.trim().length>100||typeof body.description!=="string"||body.description.length>500||body.mime!=="video/mp4"||!bytes(body.video_bytes,MAX_VIDEO_BYTES)||!bytes(body.thumbnail_bytes,MAX_THUMB_BYTES))return response({error:"invalid_media"},400);
   const row=await rpc("student_reel_v2_ik_reserve",{p_user_id:uid,p_request_id:body.request_id,p_title:body.title,p_description:body.description,p_mime:"video/mp4",p_video_bytes:body.video_bytes,p_thumbnail_bytes:body.thumbnail_bytes});
   if(row.state!=="pending")return response({id:row.id,state:row.state,expires_at:row.expires_at});
   const expires=Math.min(600,Math.floor((Date.parse(row.expires_at)-Date.now())/1000));if(expires<1)throw Error("reel_expired");
   const f=folder(row.id),existing=await listAssetFolder(config,f);
   const video=existing.find((x:any)=>x.filePath==="/"+f+"/video.mp4");
   const thumb=existing.find((x:any)=>x.filePath==="/"+f+"/thumb.jpg");
   return response({id:row.id,expires_at:row.expires_at,video_file_id:video?.fileId??null,thumbnail_file_id:thumb?.fileId??null,video_upload:video?null:await signedUpload(config,f+"/video.mp4","video/mp4",Number(row.video_bytes)),thumbnail_upload:thumb?null:await signedUpload(config,f+"/thumb.jpg","image/jpeg",Number(row.thumbnail_bytes))})
  }
  if(!uuid(body.id))return response({error:"bad_request"},400);
  const base={p_user_id:uid,p_id:body.id};
  if(body.action==="finish"){
   const row=await rpc("student_reel_v2_upload_info",base);if(!row)throw Error("reel_unavailable");if(row.state==="ready")return response({id:row.id,state:"ready"});
   if(!["pending","verifying"].includes(row.state)||!bytes(Number(row.video_bytes),MAX_VIDEO_BYTES)||!bytes(Number(row.thumbnail_bytes),MAX_THUMB_BYTES))throw Error("reel_unavailable");
   const f=folder(row.id);
   let videoId=typeof body.video_file_id==="string"?body.video_file_id:null,thumbId=typeof body.thumbnail_file_id==="string"?body.thumbnail_file_id:null;
   if(!videoId||!thumbId){
    const assets=await listAssetFolder(config,f);
    videoId??=assets.find((x:any)=>x.filePath==="/"+f+"/video.mp4")?.fileId;
    thumbId??=assets.find((x:any)=>x.filePath==="/"+f+"/thumb.jpg")?.fileId;
   }
   if(!videoId||!thumbId)throw Error("upload_incomplete");
   let verificationStage='video_details';
   try{
   await verifiedDetails(config,videoId,f+"/video.mp4",Number(row.video_bytes));
   verificationStage='thumbnail_details';
   await verifiedDetails(config,thumbId,f+"/thumb.jpg",Number(row.thumbnail_bytes));
   verificationStage='video_original';
   const video=await verifiedBytes(config,f+"/video.mp4",Number(row.video_bytes));
   verificationStage='thumbnail_original';
   const thumbnail=await verifiedThumbnail(config,f+"/thumb.jpg");
   verificationStage='mp4_validation';
   const info=inspectMP4(video);verificationStage='jpeg_validation';inspectJPEG(thumbnail);if(thumbnail.length!==Number(row.thumbnail_bytes))throw Error('invalid_uploaded_media');if(info.duration>60)throw Error("invalid_media");
   verificationStage='finalize';
   const result=await rpc("student_reel_v2_ik_finalize",{...base,p_width:info.width,p_height:info.height,p_duration_seconds:info.duration,p_video_bytes:video.length,p_thumbnail_bytes:Number(row.thumbnail_bytes)});
   return response({id:result.id,state:"ready"})
   }catch(e){console.warn('reel_finish_failure',verificationStage,allowedError(e instanceof Error?e.message:''));throw e}
  }
  if(body.action==="view"||body.action==="admin_view"){
   // The review RPC checks the authenticated actor and only exposes a held reel to authorized moderators.
   const row=await rpc(body.action==="admin_view"?"student_reel_v2_review_media":"student_reel_v2_read_info",base),expires=body.action==="admin_view"?120:90;if(!row)return response({error:"reel_not_found"},404);
   return response({video_url:await signedRead(config,folder(row.id)+"/video.mp4",Date.now(),expires),thumbnail_url:await signedRead(config,folder(row.id)+"/thumb.jpg",Date.now(),expires),expires_at:new Date(Date.now()+expires*1000).toISOString()})
  }
  if(body.action==="delete"){await rpc("student_reel_v2_remove",base);return response({ok:true})}
  return response({error:"bad_request"},400)
 }catch(e){const msg=allowedError(e instanceof Error?e.message:"");return response({error:msg},msg==="invalid_media"||msg==="upload_invalid"?400:msg==="storage_unavailable"?503:409)}
})

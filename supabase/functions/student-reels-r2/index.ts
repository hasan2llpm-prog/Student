import {createClient} from "https://esm.sh/@supabase/supabase-js@2.57.4";
import {presign,readBounded,putVerified,erase,type R2Config} from "./r2.ts";
import {inspectMP4,inspectJPEG} from "./media.ts";
const uuid=(x:unknown):x is string=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info,x-reels-timestamp,x-reels-signature","Access-Control-Allow-Methods":"POST,OPTIONS","Cache-Control":"no-store"};
const response=(j:unknown,status=200)=>Response.json(j,{status,headers:cors});
const environment=()=>({account:Deno.env.get("R2_ACCOUNT_ID")||"",access:Deno.env.get("R2_ACCESS_KEY_ID")||"",secret:Deno.env.get("R2_SECRET_ACCESS_KEY")||"",bucket:Deno.env.get("R2_BUCKET_NAME")||""});
async function boundedText(req:Request){if(!req.body)throw Error("bad_request");const reader=req.body.getReader();let n=0;const data=new Uint8Array(8192);try{while(true){const value=await reader.read();if(value.done)break;if(n+value.value.length>data.length)throw Error("bad_request");data.set(value.value,n);n+=value.value.length}return new TextDecoder("utf-8",{fatal:true}).decode(data.subarray(0,n))}finally{await reader.cancel().catch(()=>{})}}
const configured=(c:R2Config)=>/^[a-f0-9]{32}$/i.test(c.account)&&!!c.access&&!!c.secret&&/^[a-z0-9][a-z0-9-]{1,62}$/.test(c.bucket);
const allowedError=(s:string)=>/^(reel_[a-z_]+|invalid_media|storage_unavailable|upload_incomplete|upload_invalid|storage_invalid_size)$/.test(s)?s:"request_failed";
function bytes(x:unknown,cap:number){return typeof x==="number"&&Number.isSafeInteger(x)&&x>0&&x<=cap}
function requireKey(value:unknown){if(typeof value!=="string"||!/^student-reels-v2\/[0-9a-f-]{36}\/(?:staging-video\.(?:mp4|webm)|staging-thumb\.jpg|video\.(?:mp4|webm)|thumb\.jpg)$/i.test(value)||value.includes("..")||value.includes("//"))throw Error("storage_unavailable");return value}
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
   if(body.action==="health"){try{const h=await fetch(await presign(config,"HEAD","",30),{method:"HEAD",signal:AbortSignal.timeout(8000),redirect:"error"});return response({configured:true,accessible:h.ok},h.ok?200:503)}catch{return response({configured:true,accessible:false},503)}}
   const rows=await rpc("student_reel_v2_cleanup_candidates",{p_limit:15});let cleaned=0,failed=0;
   for(const row of rows||[]){try{for(const key of [row.video_key,row.thumbnail_key,row.final_video_key,row.final_thumbnail_key])if(key)await erase(config,requireKey(key));if(await rpc("student_reel_v2_cleanup_done",{p_id:row.id,p_kind:row.cleanup_kind})!==true)throw Error("request_failed");cleaned++}catch{failed++}}
   return response({cleaned,failed},failed?207:200)
  }
  const authorization=req.headers.get("Authorization")||"";
  if(!authorization.startsWith("Bearer "))return response({error:"auth_required"},401);
  const user=createClient(url,anon,{auth,global:{headers:{Authorization:authorization}}});
  const {data,error}=await user.auth.getUser();if(error||!data.user)return response({error:"auth_required"},401);const uid=data.user.id;
  if(body.action==="health")return response({configured:configured(config)});
  if(!configured(config))return response({error:"storage_unavailable"},503);
  if(body.action==="prepare"){
   if(!uuid(body.request_id)||typeof body.title!=="string"||body.title.trim().length<1||body.title.trim().length>100||typeof body.description!=="string"||body.description.length>500||body.mime!=="video/mp4"||!bytes(body.video_bytes,20*1024*1024)||!bytes(body.thumbnail_bytes,512*1024))return response({error:"invalid_media"},400);
   const row=await rpc("student_reel_v2_reserve",{p_user_id:uid,p_request_id:body.request_id,p_title:body.title,p_description:body.description,p_mime:"video/mp4",p_video_bytes:body.video_bytes,p_thumbnail_bytes:body.thumbnail_bytes});
   if(row.state!=="pending")return response({id:row.id,state:row.state,expires_at:row.expires_at});
   const expires=Math.min(600,Math.floor((Date.parse(row.expires_at)-Date.now())/1000));if(expires<1)throw Error("reel_expired");
   return response({id:row.id,expires_at:row.expires_at,video_upload_url:await presign(config,"PUT",requireKey(row.video_key),expires,Number(row.video_bytes??body.video_bytes),"video/mp4"),thumbnail_upload_url:await presign(config,"PUT",requireKey(row.thumbnail_key),expires,Number(row.thumbnail_bytes??body.thumbnail_bytes),"image/jpeg")})
  }
  if(!uuid(body.id))return response({error:"bad_request"},400);
  const base={p_user_id:uid,p_id:body.id};
  if(body.action==="finish"){
   const row=await rpc("student_reel_v2_claim_finish",base);if(row.state==="ready")return response({id:row.id,state:"ready"});
   if(row.state!=="verifying"||!bytes(Number(row.video_bytes),20*1024*1024)||!bytes(Number(row.thumbnail_bytes),512*1024))throw Error("reel_unavailable");
   const video=await readBounded(config,requireKey(row.video_key),Number(row.video_bytes),"video/mp4");
   const thumbnail=await readBounded(config,requireKey(row.thumbnail_key),Number(row.thumbnail_bytes),"image/jpeg");
   const info=inspectMP4(video);inspectJPEG(thumbnail);if(info.duration>60)throw Error("invalid_media");
   // Never publish a staging key signed for client PUT. Only verified bytes are copied to private immutable final keys.
   await putVerified(config,requireKey(row.final_video_key),video,"video/mp4");
   await putVerified(config,requireKey(row.final_thumbnail_key),thumbnail,"image/jpeg");
   const result=await rpc("student_reel_v2_finalize",{...base,p_width:info.width,p_height:info.height,p_duration_seconds:info.duration,p_video_bytes:video.length,p_thumbnail_bytes:thumbnail.length});
   return response({id:result.id,state:"ready"})
  }
  if(body.action==="view"){
   const row=await rpc("student_reel_v2_read_info",base),expires=300;if(!row)return response({error:"reel_not_found"},404);
   return response({video_url:await presign(config,"GET",requireKey(row.final_video_key),expires),thumbnail_url:await presign(config,"GET",requireKey(row.final_thumbnail_key),expires),expires_at:new Date(Date.now()+expires*1000).toISOString()})
  }
  if(body.action==="delete"){await rpc("student_reel_v2_remove",base);return response({ok:true})}
  return response({error:"bad_request"},400)
 }catch(e){const msg=allowedError(e instanceof Error?e.message:"");return response({error:msg},msg==="invalid_media"||msg==="upload_invalid"?400:msg==="storage_unavailable"?503:409)}
})

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";
import { AccessToken, RoomServiceClient, TrackSource, type ParticipantInfo } from "npm:livekit-server-sdk@2.18.0";
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const namespace = "student-room-v3-";
export const roomPattern = /^student-room-v3-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const validIdentity = (identity: string) => identity.split(":").length === 2 && identity.split(":").every(v => UUID.test(v));
export const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Cache-Control": "no-store" };
export const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: cors });
export const roomName = (id:string) => namespace + id;
export type Context = {room_name: string; audio_identity: string; can_publish: boolean; expires_at:string; room_role:string; display_name:string; is_owner?:boolean};
export function clients(authHeader?:string) {
  const url=Deno.env.get("SUPABASE_URL")?.replace(/\/$/,"");
  const secret=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const anon=Deno.env.get("SUPABASE_ANON_KEY");
  if(url !== "https://mlcbixsyizsuxxfjwrym.supabase.co" || !secret || !anon) throw Error("backend_unavailable");
  const auth={persistSession:false,autoRefreshToken:false};
  return { admin:createClient(url,secret,{auth}), user:createClient(url,anon,{auth,global:{headers:authHeader?{Authorization:authHeader}:{}}}) };
}
export function provider() {
  const url=Deno.env.get("LIVEKIT_URL")||"",key=Deno.env.get("LIVEKIT_API_KEY")||"",secret=Deno.env.get("LIVEKIT_API_SECRET")||"";
  if(!/^(wss|https):\/\//i.test(url)||!key||!secret) throw Error("audio_unavailable");
  return {url,key,secret,service:new RoomServiceClient(url.replace(/^wss:/,"https:"),key,secret)};
}
export function context(raw:unknown,room:string,user?:string) {
  const ctx=raw as Context;
  if(!ctx || ctx.room_name!==room || !validIdentity(String(ctx.audio_identity)) || (user && !ctx.audio_identity.startsWith(user+":")) || typeof ctx.can_publish!=="boolean") throw Error("access_denied");
  return ctx;
}
export function permission(canPublish:boolean) {
  return {canPublish,canSubscribe:true,canPublishData:false,canUpdateMetadata:false,canPublishSources:[TrackSource.MICROPHONE],hidden:false,recorder:false};
}
export function permissionMatches(p:ParticipantInfo,canPublish:boolean) {
  const x=p.permission;
  return !!x && x.canPublish===canPublish && x.canSubscribe && !x.canPublishData && !x.canUpdateMetadata &&
    x.canPublishSources.length===1 && x.canPublishSources[0]===TrackSource.MICROPHONE;
}
export async function issueToken(config:ReturnType<typeof provider>, ctx:Context,userId:string) {
  const remains=Math.floor((Date.parse(ctx.expires_at)-Date.now())/1000);
  if(!Number.isFinite(remains)||remains<1) throw Error("access_denied");
  const at=new AccessToken(config.key,config.secret,{identity:ctx.audio_identity,name:ctx.display_name?.slice(0,100)||"Student",ttl:Math.min(60,remains),metadata:JSON.stringify({user_id:userId,room_role:ctx.room_role})});
  at.addGrant({roomJoin:true,room:ctx.room_name,canSubscribe:true,canPublish:ctx.can_publish,canPublishSources:[TrackSource.MICROPHONE],canPublishData:false,canUpdateOwnMetadata:false});
  return at.toJwt();
}
// A missing participant is already disconnected. All other provider errors must be retried.
function isMissing(error:unknown) {
  const e=error as {code?:string;status?:number;message?:string};
  return e?.code==="not_found" || e?.status===404;
}
export async function remove(service:RoomServiceClient,room:string,identity:string) {
  try { await service.removeParticipant(room,identity); }
  catch(e){if(!isMissing(e))throw e;}
}
export async function close(service:RoomServiceClient,room:string) {
  try {await service.deleteRoom(room);}catch(e){if(!isMissing(e))throw e;}
}
export async function syncPermission(service:RoomServiceClient,room:string,identity:string,canPublish:boolean,requirePresent=false):Promise<boolean> {
  try {
    const current=await service.getParticipant(room,identity);
    // Never remotely open a mic; permission changes only, users still opt in.
    if(!permissionMatches(current,canPublish)) await service.updateParticipant(room,identity,{permission:permission(canPublish)});
    return true;
  }catch(e){if(!isMissing(e))throw e;return !requirePresent;}
}


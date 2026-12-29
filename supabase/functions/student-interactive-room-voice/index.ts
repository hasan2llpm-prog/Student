import { UUID, clients, provider, context, issueToken, roomName, reply, cors, remove, close, syncPermission, validIdentity } from "./common.ts";
import { TrackSource } from "npm:livekit-server-sdk@2.18.0";
import { inviteMicrophones } from "./inviteSpeakers.ts";
Deno.serve(async(req)=>{
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
  if(req.method!=="POST")return reply({error:"method_not_allowed"},405);
  try {
    const authorization=req.headers.get("Authorization")||"";
    if(!authorization.startsWith("Bearer "))return reply({error:"auth_required"},401);
    const {admin,user}=clients(authorization);
    const {data:auth,error:authError}=await user.auth.getUser();
    if(authError||!auth.user)return reply({error:"auth_required"},401);
    const body=await req.json();
    const id=typeof body.room_id==="string"?body.room_id.toLowerCase():"";
    if(!UUID.test(id))return reply({error:"invalid_room"},400);
    const action=body.action||"token";
    if(!["token","seat_sync","leave","kick","mute","unmute","approve_mic","decline_mic","close","invite"].includes(action))return reply({error:"invalid_action"},400);
    const name=roomName(id);
    const readContext=async()=>{
      const result=await user.rpc("student_rooms_v3_token_info",{p_room_id:id});
      if(result.error)throw Error("access_denied");
      return context(result.data,name,auth.user.id);
    };
    if(action==="token") {
      const ctx=await readContext(), configuration=provider();
      // Provider cap independently enforces the 25-person database contract.
      const providerRooms=await configuration.service.listRooms();
      const existing=providerRooms.find(room=>room.name===name);
      // Legacy rooms count toward the same free-project limit. Fail closed if
      // admitting another participant would exceed this app's conservative cap.
      const participantCount=providerRooms.reduce((total,room)=>total+Number(room.numParticipants||0),0);
      if(participantCount>=99){
        let alreadyConnected=false;
        if(existing){try{const p=await configuration.service.getParticipant(name,ctx.audio_identity);alreadyConnected=p.identity===ctx.audio_identity;}catch{}}
        if(!alreadyConnected)return reply({error:"audio_capacity_reached"},409);
      }
      if(!existing)await configuration.service.createRoom({name,maxParticipants:25,emptyTimeout:30,departureTimeout:20});
      const latest=await readContext();
      if(latest.audio_identity!==ctx.audio_identity)throw Error("access_denied");
      const token=await issueToken(configuration,latest,auth.user.id);
      return reply({url:configuration.url,token,identity:latest.audio_identity,can_publish:latest.can_publish,room_role:latest.room_role,expires_at:latest.expires_at});
    }
    if(action==="invite"){
      const ctx=await readContext();
      if(ctx.room_role!=="owner"&&ctx.is_owner!==true)return reply({error:"access_denied"},403);
      // Actual participants and published unmuted mic tracks are read from LiveKit.
      // The SQL RPC cross-checks the exact current membership leases and room privacy.
      const participants=await provider().service.listParticipants(name);
      const microphones=inviteMicrophones(participants,ctx.audio_identity,TrackSource.MICROPHONE,validIdentity);
      if(!microphones)return reply({status:"not_enough_speakers",count:0});
      const result=await admin.rpc("student_rooms_v3_send_invites",{p_room_id:id,p_actor_id:auth.user.id,p_owner_identity:ctx.audio_identity,p_live_mics:microphones});
      if(result.error)throw Error("request_failed");
      return reply(result.data);
    }
    if(action==="seat_sync") {
      const ctx=await readContext();
      let applied=false;
      try {applied=await syncPermission(provider().service,name,ctx.audio_identity,ctx.can_publish,true);}catch{}
      return reply({ok:true,applied,can_publish:ctx.can_publish});
    }
    if(action==="leave") {
      const ctx=await readContext();
      const result=await user.rpc("student_rooms_v3_leave",{p_room_id:id});
      if(result.error)return reply({error:"access_denied"},403);
      let applied=false;
      try{await remove(provider().service,name,ctx.audio_identity);applied=true;}catch{}
      return reply({ok:true,applied});
    }
    // The service-only RPC authorizes verified actor user id and target while
    // locking relevant rows, and persists moderation before acting on LiveKit.
    // A second worker reconciles any provider/network failures.
    if(action==="close") {
      const result=await admin.rpc("student_rooms_v3_close",{p_room_id:id,p_actor_id:auth.user.id});
      if(result.error||result.data!==true)return reply({error:"access_denied"},403);
      let applied=false;
      try{await close(provider().service,name);applied=true;}catch{}
      return reply({ok:true,applied});
    }
    const target=typeof body.user_id==="string"?body.user_id.toLowerCase():"";
    if(!UUID.test(target)||target===auth.user.id)return reply({error:"invalid_target"},400);
    const result=await admin.rpc("student_rooms_v3_moderate",{p_room_id:id,p_actor_id:auth.user.id,p_target_id:target,p_action:action});
    if(result.error||!result.data)return reply({error:"access_denied"},403);
    const ctx=context(result.data,name,target);
    let applied=false;
    try{
      const service=provider().service;
      if(action==="kick")await remove(service,name,ctx.audio_identity);
      else await syncPermission(service,name,ctx.audio_identity,ctx.can_publish);
      applied=true;
    }catch{}
    return reply({ok:true,applied});
  }catch(e){
    const code=e instanceof Error?e.message:"request_failed";
    return reply({error:["backend_unavailable","audio_unavailable","access_denied"].includes(code)?code:"request_failed"},code==="access_denied"?403:503);
  }
});


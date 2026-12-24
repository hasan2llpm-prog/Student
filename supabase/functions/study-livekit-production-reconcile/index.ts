// Production study-room reconciler. Only DB-authorized room prefix and exact project are accepted.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";
import { RoomServiceClient } from "npm:livekit-server-sdk@2.18.0";

type Member = { identity: string; can_publish: boolean };
type Snapshot = { room_name: string; active: boolean; members: Member[] };
const roomPattern = /^student-study-beta-[0-9a-f]{32}$/;
const response=(body:unknown,status=200)=>Response.json(body,{status});
const expectedProject="https://mlcbixsyizsuxxfjwrym.supabase.co";

Deno.serve(async (req)=>{
 if(req.method!=="POST")return response({error:"method_not_allowed"},405);
 const ts=req.headers.get("x-study-timestamp")||"", signature=req.headers.get("x-study-signature")||"", mode=req.headers.get("x-study-mode")||"";
 if(!/^\d{10}$/.test(ts)||!(/^[a-f0-9]{64}$/.test(signature))||!["probe","reconcile"].includes(mode)||Math.abs(Date.now()/1000-Number(ts))>90)return response({error:"unauthorized"},401);
 try {
   const url=Deno.env.get("SUPABASE_URL")||"", serviceRole=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
   if(url.replace(/\/$/,"")!==expectedProject||!serviceRole)return response({error:"project_mismatch"},503);
   const supabase=createClient(url,serviceRole,{auth:{persistSession:false,autoRefreshToken:false}});
   const auth=await supabase.rpc("student_study_worker_authorize_v1",{p_ts:Number(ts),p_mode:mode,p_signature:signature});
   if(auth.error||auth.data!==true)return response({error:"unauthorized"},401);
   const livekitUrl=Deno.env.get("LIVEKIT_URL")||"",apiKey=Deno.env.get("LIVEKIT_API_KEY")||"",apiSecret=Deno.env.get("LIVEKIT_API_SECRET")||"";
   if(!/^(wss|https):\/\//i.test(livekitUrl)||!apiKey||!apiSecret)return response({error:"livekit_not_configured"},503);
   const service=new RoomServiceClient(livekitUrl.replace(/^wss:/,"https:"),apiKey,apiSecret);
   const record=async()=>{const result=await supabase.rpc("student_study_worker_record_v1",{p_mode:mode});if(result.error)throw new Error("health_record_failed");};
   if(mode==="probe"){
     // Only our fresh, empty test room is touched. No actual student or audio content.
     const name="student-production-probe-"+crypto.randomUUID().replaceAll("-","");
     let created=false,listed=false,deleted=false;
     try {
       const room=await service.createRoom({name,emptyTimeout:30,maxParticipants:2});
       created=room.name===name;
       listed=(await service.listRooms([name])).some(r=>r.name===name);
     } finally {
       if(created){await service.deleteRoom(name);deleted=!(await service.listRooms([name])).some(r=>r.name===name);}
     }
     if(!created||!listed||!deleted)return response({error:"provider_probe_failed",created,listed,deleted},503);
     await record();
     return response({ready:true,created,listed,deleted});
   }
    // Client cannot supply arbitrary names, identities or permissions.
    const visibleRooms = (await service.listRooms()).map((r) => r.name).filter((name) => roomPattern.test(name));
    const snapshots = async (names: string[]): Promise<Snapshot[]> => {
      const { data, error } = await supabase.rpc("student_study_audio_snapshot_beta", { p_room_names: names });
      if (error || !Array.isArray(data)) throw new Error("study_snapshot_unavailable");
      return data as Snapshot[];
    };
    let closed = 0, removed = 0, failures = 0, inspected = 0;

    for (let i=0; i<visibleRooms.length; i+=50) {
      const batch = await snapshots(visibleRooms.slice(i,i+50));
      for (const state of batch) {
        if (!roomPattern.test(state.room_name)) continue;
        inspected++;
        try {
          const participants = await service.listParticipants(state.room_name).catch((error) => {
            if (state.active) throw error;
            return [];
          });
          if (!state.active) {
            // Persistent DB tombstone: remove tokens where supported, then force
            // disconnect. Later sweeps also catch a recreated closed session.
            for (const participant of participants) await service.removeParticipant(state.room_name, participant.identity).catch(() => {});
            await service.deleteRoom(state.room_name);
            closed++;
            continue;
          }
          const allowed = new Map((state.members || []).map((m) => [m.identity, m.can_publish]));
          for (const participant of participants) {
            const wrongPermission = participant.permission?.canPublish === true && allowed.get(participant.identity) !== true;
            const hasDataPublish = participant.permission?.canPublishData === true;
            if (allowed.has(participant.identity) && !wrongPermission && !hasDataPublish) continue;
            // Recheck against fresh DB membership; new generations are distinct.
            const latest = (await snapshots([state.room_name]))[0];
            if (!latest) continue;
            const member = latest.members?.find((m) => m.identity === participant.identity);
            const stillUnauthorized = !latest.active || !member ||
              (participant.permission?.canPublish === true && member.can_publish !== true) ||
              participant.permission?.canPublishData === true;
            if (stillUnauthorized) {
              await service.removeParticipant(state.room_name, participant.identity);
              removed++;
            }
          }
        } catch {
          // Next authenticated pass retries; never log identities or credentials.
          failures++;
        }
      }
    }
    if(!failures)await record();
    return response({ inspected, closed, removed, failures }, failures ? 207 : 200);
  } catch {
    return response({ error: "study_reconciliation_failed" }, 503);
  }
});

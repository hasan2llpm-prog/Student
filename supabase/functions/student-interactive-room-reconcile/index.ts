import { clients, provider, roomPattern, validIdentity, permissionMatches, syncPermission, remove, close } from "./common.ts";
import { cleanupCovers } from "./coverCleanup.ts";
type Row={room_name:string;audio_identity:string|null;can_publish:boolean;expires_at:string};
const reply=(body:unknown,status=200)=>Response.json(body,{status});
Deno.serve(async(req)=>{
  if(req.method!=="POST")return reply({error:"method_not_allowed"},405);
  const timestamp=req.headers.get("x-rooms-timestamp")||"", signature=req.headers.get("x-rooms-signature")||"";
  if(!/^\d{10}$/.test(timestamp)||!/^[a-f0-9]{64}$/.test(signature)||Math.abs(Date.now()/1000-Number(timestamp))>90)return reply({error:"unauthorized"},401);
  try {
    const {admin}=clients();
    const auth=await admin.rpc("student_rooms_v3_worker_authorize",{p_ts:Number(timestamp),p_signature:signature});
    if(auth.error||auth.data!==true)return reply({error:"unauthorized"},401);
    const covers=await cleanupCovers(admin as unknown as Parameters<typeof cleanupCovers>[0]);
    const {service}=provider();
    const read=async()=>{
      const result=await admin.rpc("student_rooms_v3_reconcile");
      if(result.error||!Array.isArray(result.data))throw Error("snapshot_unavailable");
      const map=new Map<string,Map<string,boolean>>();
      for(const row of result.data as Row[]) {
        if(!roomPattern.test(row.room_name))throw Error("invalid_snapshot");
        if(!map.has(row.room_name))map.set(row.room_name,new Map());
        if(row.audio_identity && validIdentity(row.audio_identity) && Date.parse(row.expires_at)>Date.now())map.get(row.room_name)!.set(row.audio_identity,row.can_publish===true);
      }
      return map;
    };
    let snapshot=await read(),inspected=0,closed=0,removed=0,synced=0,failures=0;
    for(const room of (await service.listRooms()).filter(r=>roomPattern.test(r.name))){
      inspected++;
      try {
        if(!snapshot.has(room.name)){
          // Refresh before any destructive action so newly admitted rooms survive.
          snapshot=await read();
          if(!snapshot.has(room.name)){await close(service,room.name);closed++;continue;}
        }
        for(const p of await service.listParticipants(room.name)){
          const allow=snapshot.get(room.name)?.get(p.identity);
          if(typeof allow==="boolean" && permissionMatches(p,allow))continue;
          snapshot=await read();
          const fresh=snapshot.get(room.name)?.get(p.identity);
          if(typeof fresh!=="boolean"){await remove(service,room.name,p.identity);removed++;}
          else if(!permissionMatches(p,fresh)){await syncPermission(service,room.name,p.identity,fresh);synced++;}
        }
      }catch{failures++;}
    }
    return reply({inspected,closed,removed,synced,cover_deleted:covers.deleted,cover_failures:covers.failures,failures:failures+covers.failures},failures||covers.failures?207:200);
  }catch{return reply({error:"reconciliation_failed"},503);}
});

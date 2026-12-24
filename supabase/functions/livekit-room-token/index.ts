import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";
import { AccessToken, RoomServiceClient } from "npm:livekit-server-sdk@2.18.0";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
function provider(study: boolean) {
  const prefix = study ? "STUDY_LIVEKIT_" : "LIVEKIT_";
  const url = Deno.env.get(prefix + "URL") || "";
  const apiKey = Deno.env.get(prefix + "API_KEY") || "";
  const apiSecret = Deno.env.get(prefix + "API_SECRET") || "";
  if (!url || !apiKey || !apiSecret) throw new Error(study ? "study_livekit_not_configured" : "livekit_not_configured");
  // Explicit isolated Beta credentials; never fall back to shared/Stable secrets.
  if (study && !/^wss:\/\/|^https:\/\//i.test(url)) throw new Error("study_livekit_insecure_url");
  if (study && Deno.env.get("LIVEKIT_URL") === url) throw new Error("study_livekit_must_be_isolated");
  return { url, apiKey, apiSecret };
}
function roomService(config: ReturnType<typeof provider>) {
  return new RoomServiceClient(config.url.replace(/^wss:/, "https:").replace(/^ws:/, "http:"), config.apiKey, config.apiSecret);
}
const betaRoom = /^student-study-beta-[0-9a-f]{32}$/;
const betaIdentity = /^u_[0-9a-f]{32}_s_[0-9a-f]{32}$/;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return new Response("Method Not Allowed", { status: 405, headers: cors });
  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) throw new Error("auth_required");

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const supabase = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } });
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData.user) throw new Error("auth_required");

    const { room_id, action = "token" } = await req.json();
    if (action === "study_health") {
      // Only a dedicated beta backend/provider may return ready; no credentials,
      // room names or participant data are returned to the client.
      if (Deno.env.get("STUDY_SUPABASE_PROJECT_URL")?.replace(/\/$/,"") !== supabaseUrl.replace(/\/$/,""))
        throw new Error("study_livekit_not_configured");
      const { error: dbError } = await supabase.rpc("student_study_rooms_list_beta",{p_query:"",p_limit:1});
      if (dbError) throw new Error("study_backend_unavailable");
      try { await roomService(provider(true)).listRooms(); } catch { throw new Error("study_livekit_not_configured"); }
      return Response.json({ready:true},{headers:cors});
    }
    if (!room_id) throw new Error("room_id_required");

    if (action === "end_study_room") {
      const { data: roomName, error: endError } = await supabase.rpc("student_study_room_end_beta", { p_room_id: room_id });
      if (endError || !roomName) throw new Error(endError?.message ?? "room_not_found");
      // DB is authoritative. Reconciliation worker retries against the persistent
      // closed-room tombstone even if this immediate audio action fails.
      let audioClosed = false;
      try {
        if (!betaRoom.test(roomName)) throw new Error("study_room_name_invalid");
        const service = roomService(provider(true));
        const participants = await service.listParticipants(roomName).catch(() => []);
        for (const participant of participants) {
          await service.removeParticipant(roomName, participant.identity).catch(() => {});
        }
        await service.deleteRoom(roomName);
        audioClosed = true;
      } catch { console.error("study_room_livekit_delete_failed"); }
      return new Response(JSON.stringify({closed:true,audio_closed:audioClosed}), {
        headers: {...cors,"Content-Type":"application/json"},
      });
    }
    if (action !== "token" && action !== "study_token") throw new Error("unknown_action");

    const { data: ctx, error: ctxError } = await supabase.rpc("student_voice_room_token_context_v24", { p_room_id: room_id });
    if (ctxError || !ctx) throw new Error(ctxError?.message ?? "room_not_found");

    const study = ctx.study_room_beta === true;
    const config = provider(study);
    const compactUser = userData.user.id.replaceAll("-", "");
    const identity = study ? String(ctx.audio_identity || "") : `u_${compactUser}`;
    let ttl = "2h";
    if (study) {
      if (!betaRoom.test(String(ctx.room_name)) || !betaIdentity.test(identity) || !identity.startsWith(`u_${compactUser}_s_`)) {
        throw new Error("invalid_study_audio_session");
      }
      const remains = Math.floor((Date.parse(String(ctx.expires_at)) - Date.now()) / 1000);
      if (!Number.isFinite(remains) || remains <= 0) throw new Error("room_expired");
      // Admission TTL is NOT connected-session termination. Worker removes stale
      // identities and deletes closed LiveKit sessions, with cooperative UI fallback.
      ttl = `${Math.min(120, remains)}s`;
    }
    const at = new AccessToken(config.apiKey, config.apiSecret, {
      identity,
      name: "Student user",
      ttl,
      metadata: JSON.stringify({ user_id: userData.user.id, room_role: ctx.room_role }),
    });
    at.addGrant({
      roomJoin: true,
      room: ctx.room_name,
      canSubscribe: true,
      canPublish: Boolean(ctx.can_publish),
      canPublishData: !study,
    });
    const token = await at.toJwt();
    return new Response(JSON.stringify({ url: config.url, token, can_publish: Boolean(ctx.can_publish), room_role: ctx.room_role }), {
      headers: { ...cors, "Content-Type": "application/json" },
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "unknown_error" }), {
      status: 400,
      headers: { ...cors, "Content-Type": "application/json" },
    });
  }
});

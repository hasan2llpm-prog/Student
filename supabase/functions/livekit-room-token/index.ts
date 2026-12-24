import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";
import { AccessToken, RoomServiceClient } from "npm:livekit-server-sdk@2.18.0";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) throw new Error("auth_required");

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const livekitUrl = Deno.env.get("LIVEKIT_URL")!;
    const apiKey = Deno.env.get("LIVEKIT_API_KEY")!;
    const apiSecret = Deno.env.get("LIVEKIT_API_SECRET")!;
    if (!livekitUrl || !apiKey || !apiSecret) throw new Error("livekit_not_configured");

    const supabase = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } });
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData.user) throw new Error("auth_required");

    const { room_id, action = "token" } = await req.json();
    if (!room_id) throw new Error("room_id_required");

    if (action === "end_study_room") {
      const { data: roomName, error: endError } = await supabase.rpc("student_study_room_end_beta", { p_room_id: room_id });
      if (endError || !roomName) throw new Error(endError?.message ?? "room_not_found");
      // The database transaction has already closed the room and revoked its memberships.
      // LiveKit deletion is best effort; clients also observe closure and disconnect.
      let audioClosed = false;
      try {
        const service = new RoomServiceClient(livekitUrl.replace(/^wss:/, "https:").replace(/^ws:/, "http:"), apiKey, apiSecret);
        await service.deleteRoom(roomName);
        audioClosed = true;
      } catch (error) { console.error("study_room_livekit_delete_failed", error instanceof Error ? error.message : "unknown"); }
      return new Response(JSON.stringify({closed:true,audio_closed:audioClosed}), {
        headers: {...cors,"Content-Type":"application/json"},
      });
    }
    if (action !== "token" && action !== "study_token") throw new Error("unknown_action");

    const { data: ctx, error: ctxError } = await supabase.rpc("student_voice_room_token_context_v24", { p_room_id: room_id });
    if (ctxError) throw new Error(ctxError.message);

    const identity = `u_${userData.user.id.replaceAll("-", "")}`; // pseudonymous identity; no name/email/phone
    const at = new AccessToken(apiKey, apiSecret, {
      identity,
      name: "Student user",
      ttl: ctx.study_room_beta === true ? "5m" : "2h",
      metadata: JSON.stringify({ user_id: userData.user.id, room_role: ctx.room_role }),
    });
    at.addGrant({
      roomJoin: true,
      room: ctx.room_name,
      canSubscribe: true,
      canPublish: Boolean(ctx.can_publish),
      canPublishData: ctx.study_room_beta !== true,
    });
    const token = await at.toJwt();
    return new Response(JSON.stringify({ url: livekitUrl, token, can_publish: Boolean(ctx.can_publish), room_role: ctx.room_role }), {
      headers: { ...cors, "Content-Type": "application/json" },
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "unknown_error" }), {
      status: 400,
      headers: { ...cors, "Content-Type": "application/json" },
    });
  }
});

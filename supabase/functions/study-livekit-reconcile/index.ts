// ISOLATED BETA ONLY. Never invoke against shared Stable provider credentials.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";
import { RoomServiceClient } from "npm:livekit-server-sdk@2.18.0";

type Member = { identity: string; can_publish: boolean };
type Snapshot = { room_name: string; active: boolean; members: Member[] };
const roomPattern = /^student-study-beta-[0-9a-f]{32}$/;
const encoder = new TextEncoder();
const response = (body: unknown, status = 200) => Response.json(body, { status });

async function authorized(req: Request): Promise<boolean> {
  const secret = Deno.env.get("STUDY_RECONCILE_SECRET") || "";
  const ts = req.headers.get("x-study-timestamp") || "";
  const hex = req.headers.get("x-study-signature") || "";
  if (secret.length < 32 || !/^\d{10}$/.test(ts) || !/^[a-f0-9]{64}$/i.test(hex)) return false;
  if (Math.abs(Math.floor(Date.now()/1000) - Number(ts)) > 90) return false;
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const signature = new Uint8Array(hex.match(/../g)!.map((byte) => parseInt(byte, 16)));
  return crypto.subtle.verify("HMAC", key, signature, encoder.encode(ts + ":student-study-reconcile-beta"));
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return response({ error: "method_not_allowed" }, 405);
  if (Deno.env.get("STUDY_RECONCILE_ENABLED") !== "true") return response({ error: "reconcile_disabled" }, 503);
  if (!await authorized(req)) return response({ error: "unauthorized" }, 401);
  try {
    const url = Deno.env.get("SUPABASE_URL") || "";
    const expectedUrl = Deno.env.get("STUDY_SUPABASE_PROJECT_URL") || "";
    const serviceRole = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    const livekitUrl = Deno.env.get("STUDY_LIVEKIT_URL") || "";
    const apiKey = Deno.env.get("STUDY_LIVEKIT_API_KEY") || "";
    const apiSecret = Deno.env.get("STUDY_LIVEKIT_API_SECRET") || "";
    if (!url || url.replace(/\/$/,"") !== expectedUrl.replace(/\/$/,"") || !serviceRole ||
        !/^wss:\/\/|^https:\/\//i.test(livekitUrl) || !apiKey || !apiSecret ||
        livekitUrl === Deno.env.get("LIVEKIT_URL")) {
      return response({ error: "isolated_study_provider_not_configured" }, 503);
    }
    const supabase = createClient(url, serviceRole, { auth: { persistSession: false, autoRefreshToken: false } });
    const service = new RoomServiceClient(livekitUrl.replace(/^wss:/, "https:"), apiKey, apiSecret);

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
    return response({ inspected, closed, removed, failures }, failures ? 207 : 200);
  } catch {
    return response({ error: "study_reconciliation_failed" }, 503);
  }
});

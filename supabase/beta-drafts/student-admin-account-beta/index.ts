// Draft only. Deploy to isolated Beta Supabase after review.
// The service-role key remains on the server, never in Android.
import { createClient } from "npm:@supabase/supabase-js@2";

Deno.serve(async (request) => {
  const reply = (status: number, data: unknown) => Response.json(data, { status });
  if (request.method !== "POST") return reply(405, { error: "method_not_allowed" });
  const token = request.headers.get("Authorization")?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) return reply(401, { error: "unauthorized" });
  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const caller = createClient(url, anon, { global: { headers: { Authorization: "Bearer " + token } }, auth: { persistSession: false } });
  const { data: auth, error: authError } = await caller.auth.getUser(token);
  if (authError || !auth.user) return reply(401, { error: "unauthorized" });
  const { data: allowed, error: accessError } = await caller.rpc("current_user_is_admin");
  if (accessError || allowed !== true) return reply(403, { error: "admin_only" });
  const input = await request.json().catch(() => null);
  const id = input?.userId;
  const banned = input?.banned;
  if (typeof id !== "string" || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) || typeof banned !== "boolean") return reply(400, { error: "invalid_request" });
  if (id === auth.user.id) return reply(403, { error: "cannot_change_own_account" });
  const admin = createClient(url, service, { auth: { persistSession: false } });
  const { data: target, error: targetError } = await admin.from("profiles").select("role").eq("id", id).single();
  if (targetError || !target) return reply(404, { error: "not_found" });
  if (target.role?.toLowerCase() === "admin") return reply(403, { error: "protected_admin" });
  const { error } = await admin.auth.admin.updateUserById(id, { ban_duration: banned ? "87600h" : "none" });
  if (error) return reply(500, { error: "account_update_failed" });
  return reply(200, { ok: true });
});

import { createClient } from "npm:@supabase/supabase-js@2";
import { GoogleAuth } from "npm:google-auth-library@9.15.1";

type NotificationRow = {
  id: string;
  user_id?: string | null;
  title?: string | null;
  body?: string | null;
  kind?: string | null;
  link?: string | null;
  actor_id?: string | null;
  metadata?: Record<string, unknown> | null;
  is_broadcast?: boolean | null;
  audience?: string | null;
};

type WebhookPayload = {
  type?: string;
  table?: string;
  record?: NotificationRow;
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const FIREBASE_PROJECT_ID = Deno.env.get("FIREBASE_PROJECT_ID") || "student-1fcba";
const FIREBASE_SERVICE_ACCOUNT_JSON = Deno.env.get("FIREBASE_SERVICE_ACCOUNT_JSON") || "";
const STUDENT_WEB_URL = Deno.env.get("STUDENT_WEB_URL") || "https://student-b1v.pages.dev/";

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});

function text(value: unknown, max = 900): string {
  return String(value ?? "").slice(0, max);
}

// Only verified retired static campaigns/fingerprints. Prevent background FCM
// notification payloads from auto-displaying an old campaign on any platform.
const retiredLearningFingerprints = new Set([
  "303844cd70a279257643afe888408e0611a48f7e0a22565cb39a871c2a569f7c",
  "cfd943df75a9265e1c03bff9695e0addae85b2528874ee2be6068a5942ae0437",
  "41826894aed807fc7cabc6d0cfb19910c928f2b018dfc3f4e0554e69a1ff5122",
  "b41b8bc78dbb003232e3cb729418b17b514a1814fbfe360ad5910a02addcd5f3",
  "774d83c8c64cf03cb63aa510e29f9a63a63fa595f61f6219f587b8f030f263a3",
  "0b3bbac0841ede8e9c9742b6953133a8482599e55414fb9edd4f8a3e25b244b8",
  "58c5629dcc696d4315ce9d316637f38793ee6cf16e995055eb798d9893cc3640",
  "1b446ece34765cb8a37d2ac4aaef26ac060817f0442973785f5fe23639d49094",
  "3654f219442001506388a14d69eaebc077ae9196a155eacd74d35e434bf4cc35",
  "c58817cc2036907672358eadfcd772a99f6b50879f19c01e47113dc0be3fef16",
  "14a0aa188a2d33218605581013e1e749fbe0f6d54db3c2afea359d2c061203d0",
  "e8e294b5de35e4ded64f382579bcd595d585233b55501c09d477da89be7ca3aa",
  "263da670ed0d78f934d6d439e824a36136ea63060c499d99ffbd679b28cc797b",
  "73016b2adae08b09ebb8e5b9fd2656e04d2d953af59ea9cad24da2fdba388a91",
  "5807ad08ab42ccc20138962c0f9fd49c9bb2ab1454ef8efe1e57a5e65cf8ebaa",
  "a86bca3ee94e98cd0dcfce63eba8f1a0680da9e51c4f0b2afa5db69fad63ea0e",
  "6ae8be367487dab4a41200703fbb3a34da7c05a00f7334cb945538e5ffde7d0c",
  "e50023604e18578fee4bc446afcd3a47a9ae1a202eafa03727e49e420386c7e9",
  "0b0f2e34da7ad59c45c663da6cd94e456ac01721c2e57c277341a90e59edb1c4",
  "15491fc271c864bd468b0f42a281ca0a042fae6aa31dcb65cfce73c3380e80e6",
  "c9c38c3f2b93f0b955f70710349913fc18c23048e1c175b2fdd5f299dc502e8f",
  "a2ef193f6a948cc1a5b61094bd739efcaaf40f865d2494fe84952bd21c2e8265",
  "5f98d272b1a0b0cfbf8537ebbb79245f2cef6fa6b858afccfc49022d16614a5c",
  "0c2c6b0e4651f2680f15ac13c95f0772877990e7813f9db84c60c2e1281a0a80",
  "3a39593cd2adbba7d0192d0c87c695ca891586058ad01b062a151662ce0dd710",
  "7e3ee51eb294a98fc15d949e5c6e29e5f67cdc0e7650b81d74acb21e519452a7",
  "a29adaa3d5c11b6b9123aa7741f049d9e493cb7668ff7d8aca62b07cc37966a6",
  "d9db87801bf63ee1b75d60812f710c5cd595d2307311786ea9e54d423ee51fe4",
  "1e03ca932ff9541eeb38b6f25130d45f1bdd27a76784e4f99ca3c2d7b4cf4f9e",
  "0084c6a9bf5b3cad00b91f170caa34ce2ac121d3ed452c4f369d83c14a4eccc4",
  "c7946659d03ee02f588fdf2dc90279cbbc8d69256cbe6245d9c9436d444a47e1",
  "0453a37ebd044df8074d35311cc92087fdc479c4ae704d2bcc5250511e9d4bda",
  "fbff21de2344f281b06b5ceacdee5d9b23a623f648b5c9fad0f066ee0f4517f9",
  "a3df76268a750d1b1b23bd29d9617a28acb50e7402240cff508b73bdc733d09c",
  "b7c9695ba0cf1b4cdc33122bfca362258abef2ec5f94965a4acd2d76f88454de",
  "9cbe88828f649e35cfbc2d09c633cf3acbb107e4c87f4ceecf8af761e4f71883",
  "95bcf6102b40c7190481b5178666f296452adaa620abf6c28331ba0c41fc7c04",
  "fb3be361cb9d72362ce7b08c7f5778b05e19f9278e5659f73072d029500f6673",
  "263866bc5fee4b7bee84d84b82a69776ffa356f62bfad24cebae3903503e0655",
  "c2f54f3ade42c20cd8421f38886177971214755512ea068ab29a7a984b6920b0",
  "32f2e0d8b50be6c5b2392c6d6ed513bf486477d377da83f1a20477a2e3885f07",
  "667ff74e2f609678e5cd8159a3abab62670c58a9b81a688d6aa99510829f8679",
  "5382d60fc0dcd2b3907b56332a8afef64c174efb72b6dafa778c38d7ce8c4a7d",
  "0b7f09c7978bf2124ea460010be03ea53ef18cd968cf9d6ebe548af566afdc5d",
  "f2a7918ff404aa81ff4b8f16b85dfa4e8083788ff30c0f9af179d3ebe2aa092d",
  "cd27f5c522d26dd92475fadc7a97c3d56b6074bb53dcd39f0e5d2a3e40e1a01d",
  "e83eb637ded2fb936b7cf64058999060b780eca7c7925e74a1e2b992b94efb54",
  "769ec5a568ddb0adfe7750c97a2c14baccd3633be6e58fe68c7532dbfcfeeb0e",
  "c364d4242c85afadf22397a02dbe6b42473947779010edb5d82e7ab2fcf1fdc9",
  "287dc2d2279da87f8b8ddccce9fce3d029ee3b08e1d00f99f000fe34ff441f7c",
  "b9731163c811736ff2f4e52bd9beafcb05881f97abb3e38133752cc9b20e605f",
  "8bbdaea217b7ba466c652f5cea65d2feb3b118e511ff80d469a3c55e9f6eaf1a",
  "759330e90520163d75f25a7cfed984999fe3fdea47c0f51a4c3bdc5a07f9b780",
  "4ad9a33ade5f2fb165cd32ef76be48516e9cb5e1daf2281a640f86b944251fd3",
  "93accaa5fa7a3cfdad50cbb3f14c406ac36c35222efdeb3e6f69178cc43ea180",
  "f80a4bb5b4c8bd1d5db2affbf2ebeee2507df1e2d9dd4731fff205a157049b2e",
  "985309b8c781ff9dd76c6425a7b8c0071b931a7836d866085dbe8b76b9513db3",
  "aed89ce19f10d010b643ea9c3e6e0e343259f64b6a4d6cc981ce00fa56d806c8",
  "d419d15df0909cd02336f039b8dd5cbe8de892bdb2e4a28e74d60f4fcef068ec",
  "6eb1e1f354db8c1a79a4f41de24dec543a62e935f07fc5e7a061cde1bd9e7962",
  "06cfe21014d20b136673a105168f459947bec8fb69ca8a207a9859a7d507e252",
  "009a70993ce84267fce53b90ab25b00a06b14a289eb76cef37e21823389245be",
  "4b1c290b591b7a43cc24a83c6d03082b7c0c6913524eb4f00d8e9d536404aec4",
  "e3707efd360f2935ceb34aaf9163ef369db73f214bd24ead5959b72962b64924",
  "7f0cc2102dd0c94f2ea9888c4bfe40bba2572148f6fa0dcc90fff18ad51ad2af"
]);
const retiredUpdateFingerprint = "4e87afa5d46f287f26d9fb10fd69b10fdeacb7563a9379fdb20ffd9a8d09cd45";
async function isRetiredStaticNotification(notification: NotificationRow): Promise<boolean> {
  if (notification.actor_id) return false;
  const kind = String(notification.kind || "").toLowerCase();
  const campaign = String(notification.metadata?.campaign || "").toLowerCase();
  const learning = kind === "daily_learning" || kind === "daily_learning_refresh";
  const update = kind === "app_update" || kind === "app_update_push";
  if (!learning && !update) return false;
  if (learning && ["complete_today_reminder_v1", "rotating_daily_learning_v1"].includes(campaign)) return true;
  if (update && (campaign === "v2.0.0-external-update" ||
    (String(notification.metadata?.version_code || "") === "21" && String(notification.link || "").includes("/releases/download/v2.0.0/")))) return true;
  if (!notification.title || !notification.body) return false;
  const bytes = new TextEncoder().encode(notification.title + "\n" + notification.body);
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)))
    .map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return learning ? retiredLearningFingerprints.has(digest) : digest === retiredUpdateFingerprint;
}

function appUrl(notificationId: string): string {
  const target = new URL("./index.html", STUDENT_WEB_URL);
  if (notificationId) target.searchParams.set("student_notification", notificationId);
  return target.href;
}

async function getAccessToken(): Promise<string> {
  if (!FIREBASE_SERVICE_ACCOUNT_JSON) throw new Error("FIREBASE_SERVICE_ACCOUNT_JSON_MISSING");
  const credentials = JSON.parse(FIREBASE_SERVICE_ACCOUNT_JSON);
  const auth = new GoogleAuth({
    credentials,
    scopes: ["https://www.googleapis.com/auth/firebase.messaging"]
  });
  const client = await auth.getClient();
  const result = await client.getAccessToken();
  const token = typeof result === "string" ? result : result?.token;
  if (!token) throw new Error("FIREBASE_ACCESS_TOKEN_FAILED");
  return token;
}

async function recipientUserIds(notification: NotificationRow): Promise<string[] | null> {
  // Do not create an external push back to the actor for their own action.
  if (notification.user_id && notification.actor_id && notification.user_id === notification.actor_id) return [];
  if (notification.user_id) return [notification.user_id];
  if (notification.is_broadcast !== true) return [];

  const audience = String(notification.audience || "all").toLowerCase();
  const kind = String(notification.kind || "").toLowerCase();
  const adminOnlyKinds = ["admin_", "verification_request", "verified_support", "recharge_request", "teacher_request", "store_order_admin"];
  const adminOnly = audience === "admin" || adminOnlyKinds.some((prefix) => kind.startsWith(prefix));
  if (adminOnly) {
    const { data, error } = await supabase
      .from("profiles")
      .select("id")
      .eq("role", "admin");
    if (error) throw error;
    return (data || []).map((row: { id: string }) => row.id);
  }

  // null means all active push tokens (broadcast to everyone).
  return null;
}

async function loadTokens(
  userIds: string[] | null,
  actorId?: string | null
): Promise<Array<{ id: string; fcm_token: string; user_id?: string | null; platform?: string | null }>> {
  if (Array.isArray(userIds) && !userIds.length) return [];
  const all: Array<{ id: string; fcm_token: string; user_id?: string | null; platform?: string | null }> = [];
  const pageSize = 500;
  for (let from = 0; from < 50000; from += pageSize) {
    let query = supabase
      .from("device_push_tokens")
      .select("id,fcm_token,user_id,platform")
      .eq("is_active", true)
      .range(from, from + pageSize - 1);
    if (Array.isArray(userIds)) query = query.in("user_id", userIds);
    if (actorId) query = query.neq("user_id", actorId);
    const { data, error } = await query;
    if (error) throw error;
    const rows = data || [];
    all.push(...rows);
    if (rows.length < pageSize) break;
  }
  return all;
}

const unreadCountCache = new Map<string, number>();

async function unreadCountForUser(userId?: string | null): Promise<number> {
  if (!userId) return 1;
  if (unreadCountCache.has(userId)) return unreadCountCache.get(userId)!;

  const { data: exact, error: exactError } = await supabase.rpc("student_push_unread_count_beta", { p_user_id: userId });
  if (!exactError && exact != null && Number.isFinite(Number(exact))) {
    const total = Math.max(1, Number(exact));
    unreadCountCache.set(userId, total);
    return total;
  }
  // Compatibility if the gated Beta SQL has not been applied yet.
  const { count: directCount, error: directError } = await supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("is_read", false);
  if (directError) throw directError;

  const { data: profile } = await supabase.from("profiles").select("role").eq("id", userId).maybeSingle();
  const role = String(profile?.role || "").toLowerCase();
  let broadcastQuery = supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .is("user_id", null)
    .eq("is_broadcast", true)
    .eq("is_read", false);
  broadcastQuery = role === "admin"
    ? broadcastQuery.in("audience", ["all", "admin"])
    : broadcastQuery.in("audience", ["all"]);
  const { count: broadcastCount, error: broadcastError } = await broadcastQuery;
  if (broadcastError) throw broadcastError;
  const total = Math.max(1, Number(directCount || 0) + Number(broadcastCount || 0));
  unreadCountCache.set(userId, total);
  return total;
}

async function sendOne(
  accessToken: string,
  tokenRow: { id: string; fcm_token: string; user_id?: string | null; platform?: string | null },
  notification: NotificationRow
) {
  const title = text(notification.title || "Student", 120);
  const body = text(notification.body || "لديك إشعار جديد", 600);
  const notificationId = text(notification.id, 100);
  const targetUrl = appUrl(notificationId);
  const iconUrl = new URL("./icon-192.png", STUDENT_WEB_URL).href;
  const unreadCount = await unreadCountForUser(tokenRow.user_id);

  const response = await fetch(
    `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(FIREBASE_PROJECT_ID)}/messages:send`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        message: {
          ...(tokenRow.fcm_token.length <= 64
            ? { fid: tokenRow.fcm_token }
            : { token: tokenRow.fcm_token }),

          // Notification payload makes Chrome/Android display the alert even
          // when Student has no open tab.
          ...(String(tokenRow.platform || "").toLowerCase() === "android-fcm" && notification.kind === "app_update"
            ? {} // Data-only high-priority Android update: run StudentUpdateChecks.
            : { notification: { title, body } }),

          // Native Android delivery is explicitly high-priority so a real FCM
          // registration can wake/display Student while the app is backgrounded.
          ...(String(tokenRow.platform || "").toLowerCase() === "android-fcm"
            ? {
                android: {
                  priority: "high",
                  ttl: "86400s",
                  ...(notification.kind === "app_update" ? {} : {
                    notification: {
                      channel_id: "student_main",
                      sound: "default",
                      tag: notificationId ? `student-${notificationId}` : "student-notification",
                      notification_count: unreadCount
                    }
                  })
                }
              }
            : {}),

          // Keep Student metadata for foreground handling and future routing.
          data: {
            title,
            body,
            notification_id: notificationId,
            kind: text(notification.kind, 80),
            link: text(notification.link, 500),
            actor_id: text(notification.actor_id, 100),
            metadata: text(JSON.stringify(notification.metadata || {}), 1800),
            unread_count: String(unreadCount)
          },

          webpush: {
            headers: {
              Urgency: "high",
              TTL: "86400"
            },
            notification: {
              icon: iconUrl,
              badge: iconUrl,
              tag: notificationId ? `student-${notificationId}` : "student-notification",
              renotify: true
            },
            fcm_options: {
              link: targetUrl
            }
          }
        }
      })
    }
  );

  if (response.ok) return { ok: true };

  const errorBody = await response.text();
  if (/UNREGISTERED|registration-token-not-registered|NOT_FOUND/i.test(errorBody)) {
    await supabase
      .from("device_push_tokens")
      .update({ is_active: false, updated_at: new Date().toISOString() })
      .eq("id", tokenRow.id);
  }
  return { ok: false, status: response.status, error: errorBody.slice(0, 800) };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method Not Allowed", { status: 405 });

  try {
    const payload = (await req.json()) as WebhookPayload;
    if (payload.type && payload.type !== "INSERT") {
      return Response.json({ ok: true, skipped: "not_insert" });
    }
    if (payload.table && payload.table !== "notifications") {
      return Response.json({ ok: true, skipped: "wrong_table" });
    }

    const notification = payload.record;
    if (!notification?.id) {
      return Response.json({ ok: false, error: "notification_record_missing" }, { status: 400 });
    }

    if (await isRetiredStaticNotification(notification)) {
      return Response.json({ ok: true, skipped: "retired_static_campaign" });
    }

    unreadCountCache.clear(); // one fanout only; don't reuse yesterday's badge count
    const users = await recipientUserIds(notification);
    let tokens = await loadTokens(users, notification.actor_id);

    // Respect the user's daily-learning reminder preference.
    if (["daily_learning", "daily_vocabulary"].includes(String(notification.kind || "").toLowerCase()) && tokens.length) {
      const userIds = [...new Set(tokens.map((t) => t.user_id).filter(Boolean))] as string[];
      if (userIds.length) {
        const { data: disabledRows, error: prefError } = await supabase
          .from("student_notification_preferences")
          .select("user_id")
          .in("user_id", userIds)
          .eq("daily_learning_reminder", false);
        if (!prefError) {
          const disabled = new Set((disabledRows || []).map((r: { user_id: string }) => r.user_id));
          tokens = tokens.filter((t) => !t.user_id || !disabled.has(t.user_id));
        }
      }
    }

    if (!tokens.length) return Response.json({ ok: true, sent: 0 });

    const accessToken = await getAccessToken();
    let sent = 0;
    let failed = 0;

    for (let i = 0; i < tokens.length; i += 25) {
      const batch = tokens.slice(i, i + 25);
      const results = await Promise.all(batch.map((row) => sendOne(accessToken, row, notification)));
      for (const result of results) result.ok ? sent++ : failed++;
      if (i > 0 && i % 500 === 0) await new Promise((resolve) => setTimeout(resolve, 250));
    }

    try { await supabase.from("student_push_delivery_log").insert({ notification_id: notification.id, sent_count: sent, failed_count: failed }); } catch (_) {}
    return Response.json({ ok: true, sent, failed });
  } catch (error) {
    console.error("send-push error", error);
    return Response.json({ ok: false, error: String(error?.message || error) }, { status: 500 });
  }
});

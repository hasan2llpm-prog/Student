package com.student.core.data

import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import java.io.Closeable
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/** Non-sensitive invalidation signals. Fetch current data with the user's token. */
enum class AdminClientScope { STORE, TASKS, ACCOUNT }

data class AdminClientAccountStatus(
    val banned: Boolean,
    val bannedUntil: String? = null,
    val identityLockedUntil: String? = null,
    val identityLockKnown: Boolean = false
) {
    companion object {
        fun decode(raw: String): AdminClientAccountStatus {
            val obj = JSONObject(raw)
            fun timestamp(name: String): String? =
                if (obj.isNull(name)) null else obj.optString(name).takeIf { it.isNotBlank() && it != "null" }
            return AdminClientAccountStatus(
                banned = obj.getBoolean("banned"),
                bannedUntil = timestamp("banned_until"),
                identityLockedUntil = timestamp("identity_locked_until"),
                identityLockKnown = obj.has("identity_locked_until")
            )
        }
    }
}

private val everyClientScope = AdminClientScope.values().toSet()

/** Realtime row-level security limits account events to the signed-in caller.
 * The client checks user_id again and does not treat payloads as authority.
 * No room, message, receipt, profile or financial data is subscribed here.
 */
internal fun observeAdminClientEvents(
    client: OkHttpClient,
    session: StudentSession,
    onChange: (Set<AdminClientScope>) -> Unit,
    onDisconnect: () -> Unit
): Closeable {
    val wsBase = StudentConfig.SUPABASE_URL.replaceFirst("https://", "wss://").replaceFirst("http://", "ws://")
    val request = Request.Builder().url("$wsBase/realtime/v1/websocket?apikey=${StudentConfig.SUPABASE_KEY}&vsn=1.0.0").build()
    val topic = "realtime:student-admin-client-${session.userId}"
    val closed = AtomicBoolean(false)
    val disconnected = AtomicBoolean(false)
    val ref = AtomicLong(2)
    val lastInbound = AtomicLong(System.nanoTime())
    val heartbeat = Executors.newSingleThreadScheduledExecutor { task ->
        Thread(task, "student-admin-client-realtime").apply { isDaemon = true }
    }
    fun disconnect() {
        heartbeat.shutdownNow()
        if (!closed.get() && disconnected.compareAndSet(false, true)) onDisconnect()
    }
    val socket = client.newWebSocket(request, object : WebSocketListener() {
        override fun onOpen(ws: WebSocket, response: Response) {
            if (closed.get()) { ws.cancel(); return }
            lastInbound.set(System.nanoTime())
            // Full subscription is deliberately limited to the server's
            // payload-free event table. Its policies are the security boundary.
            val payload = JSONObject().put("config", JSONObject()
                .put("broadcast", JSONObject().put("ack", false).put("self", false))
                .put("presence", JSONObject().put("key", ""))
                .put("postgres_changes", JSONArray().put(JSONObject()
                    .put("event", "*").put("schema", "public").put("table", "student_admin_client_events_v1"))))
                .put("access_token", session.accessToken)
            if (!ws.send(JSONObject().put("topic", topic).put("event", "phx_join").put("payload", payload).put("ref", "1").toString())) {
                disconnect(); ws.cancel(); return
            }
            runCatching {
                heartbeat.scheduleAtFixedRate({
                    if (!closed.get()) {
                        val stale = System.nanoTime() - lastInbound.get() > TimeUnit.SECONDS.toNanos(55)
                        if (stale || !ws.send(JSONObject().put("topic", "phoenix").put("event", "heartbeat")
                                .put("payload", JSONObject()).put("ref", ref.getAndIncrement().toString()).toString())) {
                            disconnect()
                            ws.cancel()
                        }
                    }
                }, 20, 20, TimeUnit.SECONDS)
            }
        }

        override fun onMessage(ws: WebSocket, text: String) {
            if (closed.get()) return
            lastInbound.set(System.nanoTime())
            runCatching {
                val root = JSONObject(text)
                val event = root.optString("event")
                when {
                    event == "phx_reply" && root.optString("ref") == "1" -> {
                        if (root.optJSONObject("payload")?.optString("status") == "ok") onChange(everyClientScope)
                        else { disconnect(); ws.cancel() }
                    }
                    event == "phx_error" || event == "phx_close" -> { disconnect(); ws.cancel() }
                    event == "postgres_changes" -> {
                        val data = root.optJSONObject("payload")?.optJSONObject("data")
                        val record = data?.optJSONObject("record") ?: return@runCatching
                        val scope = when (record.optString("scope")) {
                            "store" -> AdminClientScope.STORE
                            "tasks" -> AdminClientScope.TASKS
                            "account" -> if (record.optString("user_id") == session.userId) AdminClientScope.ACCOUNT else null
                            else -> null
                        }
                        scope?.let { onChange(setOf(it)) }
                    }
                }
            }
        }

        override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) { disconnect() }
        override fun onClosed(ws: WebSocket, code: Int, reason: String) { disconnect() }
    })
    return Closeable {
        closed.set(true)
        heartbeat.shutdownNow()
        socket.cancel()
    }
}

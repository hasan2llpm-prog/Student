package com.student.core.data

import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import org.json.JSONArray
import java.io.Closeable
import java.time.Duration
import java.time.Instant
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

data class LeisureWeeklyLeader(
    val rank: Int,
    val userId: String,
    val displayName: String,
    val avatarUrl: String?,
    val governorate: String?,
    val points: Long
)
data class LeisureWeeklyLeaderboard(
    val serverNow: Instant,
    val weekStart: Instant,
    val weekEnd: Instant,
    val leaders: List<LeisureWeeklyLeader>
) {
    companion object {
        fun decode(raw: String): LeisureWeeklyLeaderboard {
            val row = JSONObject(raw)
            val now = featureInstant(row.getString("server_now")) ?: error("Invalid server time")
            val start = featureInstant(row.getString("week_start")) ?: error("Invalid week start")
            val end = featureInstant(row.getString("week_end")) ?: error("Invalid week end")
            require(start.isBefore(end) && !now.isBefore(start) && now.isBefore(end))
            val rows = row.getJSONArray("leaders")
            require(rows.length() <= 2)
            val result = buildList {
                for (i in 0 until rows.length()) {
                    val leader = rows.getJSONObject(i)
                    val rank = leader.getInt("rank")
                    val points = leader.getLong("points")
                    require(rank == i + 1 && points > 0L)
                    add(LeisureWeeklyLeader(rank, UUID.fromString(leader.getString("user_id")).toString(),
                        cleanLeisureName(leader.getString("display_name")),
                        leader.optString("avatar_url").takeUnless { it.isBlank() || it == "null" },
                        leader.optString("governorate").takeUnless { it.isBlank() || it == "null" }?.take(80),
                        points))
                }
            }
            require(result.map { it.userId }.distinct().size == result.size)
            return LeisureWeeklyLeaderboard(now, start, end, result)
        }
    }
}

private val leisureModeKeys = setOf("odd_one_out", "word_wheel", "speed_true_false")
private fun cleanLeisureName(raw: String): String =
    raw.replace(Regex("[\\p{Cntrl}]"), " ").trim().take(80).also { require(it.isNotBlank()) }

data class LeisureLiveActivity(
    val id: String,
    val mode: String,
    val displayName: String,
    val createdAt: Instant,
    val expiresAt: Instant
) {
    companion object {
        fun decode(row: JSONObject): LeisureLiveActivity? = runCatching {
            val mode = row.getString("mode")
            require(mode in leisureModeKeys && row.getString("action") == "started")
            UUID.fromString(row.getString("user_id")) // validate but never expose in UI
            val created = featureInstant(row.getString("created_at")) ?: error("Invalid event time")
            val expires = featureInstant(row.getString("expires_at")) ?: error("Invalid event expiration")
            val lifetime = Duration.between(created, expires)
            require(!lifetime.isNegative && !lifetime.isZero && lifetime <= Duration.ofSeconds(6))
            LeisureLiveActivity(UUID.fromString(row.getString("id")).toString(), mode,
                cleanLeisureName(row.getString("display_name")), created, expires)
        }.getOrNull()
    }
}

/** Receive-only private topic. Only authenticated server-originated activity is
 * allowed by the backend RLS policy; never send a broadcast from the client.
 * No history query, database change or room connection is involved.
 */
internal fun observeLeisureActivity(
    client: OkHttpClient,
    session: StudentSession,
    onActivity: (LeisureLiveActivity) -> Unit,
    onConnected: () -> Unit,
    onDisconnect: () -> Unit
): Closeable {
    val uid = UUID.fromString(session.userId).toString()
    val wsBase = StudentConfig.SUPABASE_URL.replaceFirst("https://", "wss://").replaceFirst("http://", "ws://")
    val request = Request.Builder().url("$wsBase/realtime/v1/websocket?apikey=${StudentConfig.SUPABASE_KEY}&vsn=1.0.0").build()
    val topic = "realtime:student-leisure-activity:$uid"
    val closed = AtomicBoolean(false)
    val disconnected = AtomicBoolean(false)
    val joined = AtomicBoolean(false)
    val ref = AtomicLong(2)
    val lastInbound = AtomicLong(System.nanoTime())
    val openedAt = AtomicLong(System.nanoTime())
    val heartbeat = Executors.newSingleThreadScheduledExecutor { task ->
        Thread(task, "student-leisure-realtime").apply { isDaemon = true }
    }
    fun disconnect() {
        heartbeat.shutdownNow()
        if (!closed.get() && disconnected.compareAndSet(false, true)) onDisconnect()
    }
    val socket = client.newWebSocket(request, object : WebSocketListener() {
        override fun onOpen(ws: WebSocket, response: Response) {
            if (closed.get()) { ws.cancel(); return }
            lastInbound.set(System.nanoTime())
            openedAt.set(System.nanoTime())
            val payload = JSONObject().put("config", JSONObject()
                .put("broadcast", JSONObject().put("ack", false).put("self", false))
                .put("presence", JSONObject().put("key", ""))
                .put("postgres_changes", JSONArray()).put("private", true))
                .put("access_token", session.accessToken)
            if (!ws.send(JSONObject().put("topic", topic).put("event", "phx_join").put("payload", payload).put("ref", "1").toString())) {
                disconnect(); ws.cancel(); return
            }
            runCatching {
                heartbeat.scheduleAtFixedRate({
                    if (!closed.get()) {
                        val age = System.nanoTime() - lastInbound.get()
                        if (age > TimeUnit.SECONDS.toNanos(55) || (!joined.get() && System.nanoTime() - openedAt.get() > TimeUnit.SECONDS.toNanos(35)) || !ws.send(
                                JSONObject().put("topic", "phoenix").put("event", "heartbeat").put("payload", JSONObject())
                                    .put("ref", ref.getAndIncrement().toString()).toString()
                            )) { disconnect(); ws.cancel() }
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
                    event == "phx_reply" && root.optString("ref") == "1" && root.optString("topic") == topic -> {
                        if (root.optJSONObject("payload")?.optString("status") == "ok") {
                            joined.set(true); onConnected()
                        } else { disconnect(); ws.cancel() }
                    }
                    root.optString("topic") != topic -> Unit
                    event == "phx_close" || event == "phx_error" -> { disconnect(); ws.cancel() }
                    event == "broadcast" && joined.get() -> {
                        val payload = root.optJSONObject("payload") ?: return@runCatching
                        if (payload.optString("event") != "leisure_activity_v1") return@runCatching
                        val activity = payload.optJSONObject("payload")?.let { LeisureLiveActivity.decode(it) }
                        activity?.let(onActivity)
                    }
                }
            }
        }
        override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) { disconnect() }
        override fun onClosed(ws: WebSocket, code: Int, reason: String) { disconnect() }
    })
    return Closeable { closed.set(true); heartbeat.shutdownNow(); socket.cancel() }
}

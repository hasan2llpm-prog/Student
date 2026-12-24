package com.student.feature.home

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.student.core.data.*
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant

private fun SmartNotification.isRetiredStatic(): Boolean =
    actorCount == 0 && StudentLegacyNotifications.isRetired(kind, title = title, body = body, link = link)

// Persist only real server rows, scoped to the signed-in account. Logout clears this store.
private class SmartCache(context: Context, user: String) {
    private val prefs = context.getSharedPreferences("student_native_offline", Context.MODE_PRIVATE)
    private val rows = "smart_notifications_$user"
    private val reads = "smart_reads_$user"
    fun load(): List<SmartNotification> {
        val raw = runCatching { SmartNotification.decodePage(prefs.getString(rows,"[]") ?: "[]") }.getOrDefault(emptyList())
        val visible = raw.filterNot { it.isRetiredStatic() }
        if (visible.size != raw.size) save(visible)
        return visible
    }
    fun save(items: List<SmartNotification>) {
        prefs.edit().putString(rows,JSONArray().apply { items.filterNot { it.isRetiredStatic() }.take(60).forEach { put(it.json()) } }.toString()).apply()
    }
    fun pending() = runCatching {
        val a = JSONArray(prefs.getString(reads,"[]") ?: "[]")
        (0 until a.length()).map { a.getJSONObject(it).let { o ->
            PendingRead(o.optString("key").ifBlank { null },o.getString("cutoff"),o.getBoolean("all"))
        } }
    }.getOrDefault(emptyList())
    fun savePending(items: List<PendingRead>) {
        prefs.edit().putString(reads,JSONArray().apply { items.forEach {
            put(JSONObject().put("key",it.key.orEmpty()).put("cutoff",it.cutoff).put("all",it.all))
        } }.toString()).apply()
    }
}
private data class PendingRead(val key: String?, val cutoff: String, val all: Boolean)
internal data class SmartFeedState(
    val rows: List<SmartNotification> = emptyList(),
    val requests: List<FollowRequestItem> = emptyList(),
    val unread: Int = 0, val loading: Boolean = false, val more: Boolean = false,
    val pageError: Boolean = false, val refreshError: Boolean = false, val message: String? = null
)

internal class SmartNotificationController(
    context: Context, private val api: SupabaseApi, private val session: StudentSession,
    private val scope: CoroutineScope
) {
    private val cache = SmartCache(context.applicationContext, session.userId)
    private var pending = cache.pending()
    // Reads and page requests share one mutex: a server response started before a
    // read receipt cannot overwrite that receipt with stale unread data.
    private val sync = Mutex()
    private var cursor: SmartNotification? = null

    private fun PendingRead.covers(row: SmartNotification): Boolean {
        val eventTime = notificationInstant(row.createdAt) ?: return false
        val until = notificationInstant(cutoff) ?: return false
        return (all || key == row.groupKey) && !eventTime.isAfter(until)
    }

    private fun overlay(rows: List<SmartNotification>) = rows.filterNot { it.isRetiredStatic() }.map { row ->
        if (pending.any { it.covers(row) }) row.copy(unreadCount = 0) else row
    }

    var state by mutableStateOf(overlay(cache.load()).let { rows ->
        SmartFeedState(rows = rows, unread = rows.sumOf { it.unreadCount })
    })
        private set

    // Called only while sync is held. Receipts are an idempotent server operation,
    // and persist per account until a successful reconnect.
    private suspend fun flushLocked(): Int? {
        for (read in pending.toList()) {
            val result = withContext(Dispatchers.IO) {
                api.smartNotificationMark(session, read.key, read.cutoff, read.all)
            }
            if (result.isFailure) break
            pending = pending - read
            cache.savePending(pending)
        }
        if (pending.isNotEmpty()) {
            state = state.copy(message = "ستتم مزامنة القراءة عند الاتصال.")
            return null
        }
        val count = withContext(Dispatchers.IO) { api.smartNotificationUnread(session) }.getOrNull()
        // Another tap may enqueue a receipt while the request is suspended.
        if (pending.isNotEmpty()) return null
        if (count != null) {
            state = state.copy(
                unread = count,
                message = state.message.takeUnless { it == "ستتم مزامنة القراءة عند الاتصال." }
            )
        }
        return count
    }

    private suspend fun flush() = sync.withLock { flushLocked() }

    fun retryPendingReads() {
        if (pending.isNotEmpty() && !sync.isLocked) scope.launch { flush() }
    }

    fun refresh() {
        if (state.loading) return
        state = state.copy(loading = true, pageError = false, refreshError = false, message = null)
        scope.launch {
            try {
                sync.withLock {
                    val count = flushLocked()
                    val page = withContext(Dispatchers.IO) { api.smartNotificationPage(session) }
                    page.onSuccess {
                        cursor = it.lastOrNull()
                        val rows = overlay(it)
                        state = state.copy(
                            rows = rows, more = it.size == PAGE_SIZE,
                            unread = if (count != null && pending.isEmpty()) count
                                else maxOf(state.unread, rows.sumOf { row -> row.unreadCount })
                        )
                        cache.save(rows)
                    }.onFailure {
                        state = state.copy(
                            refreshError = true,
                            message = if (state.rows.isEmpty()) "تعذر جلب الإشعارات. حاول مجدداً."
                                else "تُعرض آخر الإشعارات المحفوظة."
                        )
                    }
                }
                withContext(Dispatchers.IO) { api.incomingFollowRequests(session) }
                    .onSuccess { state = state.copy(requests = it) }
            } finally {
                state = state.copy(loading = false)
            }
        }
    }

    fun loadMore() {
        val next = cursor ?: return
        if (state.loading || !state.more || state.refreshError) return
        state = state.copy(loading = true, pageError = false)
        scope.launch {
            try {
                sync.withLock {
                    // Recheck the cursor after taking the lock.
                    if (cursor != next) return@withLock
                    val page = withContext(Dispatchers.IO) { api.smartNotificationPage(session, next) }
                    page.onSuccess {
                        val tail = it.lastOrNull()
                        cursor = tail ?: next
                        val advanced = tail != null && (tail.id != next.id || tail.createdAt != next.createdAt)
                        val rows = overlay((state.rows + it).distinctBy { row -> row.groupKey })
                        state = state.copy(rows = rows, more = it.size == PAGE_SIZE && advanced)
                        cache.save(rows)
                    }.onFailure { state = state.copy(pageError = true) }
                }
            } finally {
                state = state.copy(loading = false)
            }
        }
    }

    fun mark(row: SmartNotification? = null) {
        if (row?.isRead == true) return
        // A mark-all applies to the last known server timestamp, not the phone's
        // potentially incorrect clock. Future arrivals remain unread.
        val cutoff = row?.createdAt ?: state.rows.firstOrNull()?.createdAt ?: Instant.now().toString()
        val read = PendingRead(row?.groupKey, cutoff, row == null)
        val until = notificationInstant(cutoff) ?: return
        fun PendingRead.reaches(time: Instant) = notificationInstant(this.cutoff)?.let { !it.isBefore(time) } == true
        if (pending.none { (it.all || (!read.all && it.key == read.key)) && it.reaches(until) }) {
            // Keep only the newest equivalent receipt and drop receipts covered by mark-all.
            pending = pending.filterNot {
                val old = notificationInstant(it.cutoff)
                old != null && !old.isAfter(until) && (read.all || (!it.all && it.key == read.key))
            } + read
            cache.savePending(pending)
        }
        val rows = overlay(state.rows)
        state = state.copy(
            rows = rows,
            unread = if (row == null) 0 else (state.unread - row.unreadCount).coerceAtLeast(0)
        )
        cache.save(rows)
        scope.launch { flush() }
    }

    private companion object {
        const val PAGE_SIZE = 15
    }

    fun decide(req: FollowRequestItem, accept: Boolean) {
        scope.launch {
            withContext(Dispatchers.IO) { api.decideFollowRequest(session,req.id,accept) }
                .onSuccess { state=state.copy(requests=state.requests.filterNot { it.id==req.id }) }
                .onFailure { state=state.copy(message="تعذر تحديث الطلب.") }
        }
    }
    fun broadcast(title: String, body: String, link: String?, done: (Boolean)->Unit) {
        if(state.loading) return
        state=state.copy(loading=true)
        scope.launch {
            val result=withContext(Dispatchers.IO) { api.adminBroadcast(session,title,body,link) }
            state=state.copy(loading=false,message=if(result.isSuccess) "تم إرسال الإشعار." else "تعذر بث الإشعار.")
            done(result.isSuccess)
            if(result.isSuccess) refresh()
        }
    }
}

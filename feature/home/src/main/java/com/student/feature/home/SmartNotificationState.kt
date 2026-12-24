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

// Persist only real server rows, scoped to the signed-in account. Logout clears this store.
private class SmartCache(context: Context, user: String) {
    private val prefs = context.getSharedPreferences("student_native_offline", Context.MODE_PRIVATE)
    private val rows = "smart_notifications_$user"
    private val reads = "smart_reads_$user"
    fun load() = runCatching { SmartNotification.decodePage(prefs.getString(rows,"[]") ?: "[]") }.getOrDefault(emptyList())
    fun save(items: List<SmartNotification>) {
        prefs.edit().putString(rows,JSONArray().apply { items.take(60).forEach { put(it.json()) } }.toString()).apply()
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
    val pageError: Boolean = false, val message: String? = null
)

internal class SmartNotificationController(
    context: Context, private val api: SupabaseApi, private val session: StudentSession,
    private val scope: CoroutineScope
) {
    private val cache = SmartCache(context.applicationContext,session.userId)
    private var pending = cache.pending()
    private val sync = Mutex()
    private var cursor: SmartNotification? = null
    private fun overlay(rows: List<SmartNotification>) = rows.map { row ->
        if (pending.any { (it.all || it.key == row.groupKey) &&
            runCatching { !Instant.parse(row.createdAt).isAfter(Instant.parse(it.cutoff)) }.getOrDefault(false) })
            row.copy(unreadCount=0) else row
    }
    var state by mutableStateOf(overlay(cache.load()).let { SmartFeedState(rows=it,unread=it.sumOf { row -> row.unreadCount }) })
        private set

    private suspend fun flush() = sync.withLock {
        for (read in pending.toList()) {
            if (withContext(Dispatchers.IO) { api.smartNotificationMark(session,read.key,read.cutoff,read.all) }.isFailure) break
            pending = pending - read
            cache.savePending(pending)
        }
        if (pending.isEmpty()) withContext(Dispatchers.IO) { api.smartNotificationUnread(session) }
            .onSuccess { if (pending.isEmpty()) state=state.copy(unread=it) }
        else state=state.copy(message="ستتم مزامنة القراءة عند الاتصال.")
    }

    fun refresh() {
        if (state.loading) return
        state=state.copy(loading=true,pageError=false,message=null)
        scope.launch {
            try {
                flush()
                val page=withContext(Dispatchers.IO) { api.smartNotificationPage(session) }
                page.onSuccess {
                    cursor=it.lastOrNull()
                    val rows=overlay(it)
                    state=state.copy(rows=rows,more=it.size==15)
                    cache.save(rows)
                }.onFailure {
                    state=state.copy(message=if(state.rows.isEmpty()) "تعذر جلب الإشعارات. حاول مجدداً." else "تُعرض آخر الإشعارات المحفوظة.")
                }
                withContext(Dispatchers.IO) { api.incomingFollowRequests(session) }.onSuccess { state=state.copy(requests=it) }
            } finally { state=state.copy(loading=false) }
        }
    }
    fun loadMore() {
        val next=cursor ?: return
        if(state.loading || !state.more) return
        state=state.copy(loading=true,pageError=false)
        scope.launch {
            try {
                val page=withContext(Dispatchers.IO) { api.smartNotificationPage(session,next) }
                page.onSuccess {
                    cursor=it.lastOrNull() ?: next
                    val rows=overlay((state.rows+it).distinctBy { row -> row.groupKey })
                    state=state.copy(rows=rows,more=it.size==15)
                    cache.save(rows)
                }.onFailure { state=state.copy(pageError=true) }
            } finally { state=state.copy(loading=false) }
        }
    }

    fun mark(row: SmartNotification? = null) {
        if(row?.isRead == true) return
        val read=PendingRead(row?.groupKey,row?.createdAt ?: Instant.now().toString(),row==null)
        pending=pending+read
        cache.savePending(pending)
        val rows=overlay(state.rows)
        state=state.copy(rows=rows,unread=if(row==null) 0 else (state.unread-row.unreadCount).coerceAtLeast(0))
        cache.save(rows)
        scope.launch { flush() }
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

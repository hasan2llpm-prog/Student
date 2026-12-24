package com.student.feature.home

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.student.core.data.ConversationItem
import com.student.core.data.MessageItem
import com.student.core.data.SocialRoomItem
import com.student.core.data.SocialRoomMessage
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

internal const val CHAT_PAGE_SIZE = 20

/** API 24-safe instant ordering, including PostgreSQL's fractional seconds and numeric offsets. */
private val chatTimePattern=Regex("^(\\d{4}-\\d{2}-\\d{2})[T ](\\d{2}:\\d{2}:\\d{2})(?:\\.(\\d{1,9}))?(Z|[+-]\\d{2}(?::?\\d{2})?)$")
private val chatTimeFormatter=ThreadLocal<SimpleDateFormat>()
internal fun chatTimestampMicros(value:String):Long? = runCatching {
    val parts=chatTimePattern.matchEntire(value) ?: return@runCatching null
    val zone=parts.groupValues[4].let{if(it.length==3)it+":00" else if(it.length==5)it.substring(0,3)+":"+it.substring(3) else it}
    // SimpleDateFormat construction during every sort comparator was expensive.
    val formatter=chatTimeFormatter.get() ?: SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssXXX",Locale.US).apply { isLenient=false }.also(chatTimeFormatter::set)
    val millis=formatter.parse(parts.groupValues[1]+"T"+parts.groupValues[2]+zone)?.time ?: return@runCatching null
    val micros=parts.groupValues[3].padEnd(6,'0').take(6).toLongOrNull() ?: 0L
    millis*1000L+micros
}.getOrNull()
internal fun chatNowIso():String=SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",Locale.US).apply{timeZone=TimeZone.getTimeZone("UTC")}.format(Date())
internal fun chatLessThan(time:String,id:String,otherTime:String,otherId:String):Boolean {
    val left=chatTimestampMicros(time) ?: 0L
    val right=chatTimestampMicros(otherTime) ?: 0L
    return left < right || (left==right && id < otherId)
}

/** State for a single active thread. Responses from a previous activation cannot replace another thread. */
internal class ChatHistory<T>(private val id: (T) -> String, private val time: (T) -> String) {
    var items by mutableStateOf<List<T>>(emptyList())
    var loadingOlder by mutableStateOf(false)
    var canLoadOlder by mutableStateOf(true)
    var threadId: String? = null
        private set
    var generation = 0L
        private set
    private var request = 0L

    private val instants = LinkedHashMap<String, Long>()
    private fun instant(row: T): Long {
        val stamp=time(row)
        return instants[stamp] ?: (chatTimestampMicros(stamp) ?: 0L).also { parsed ->
            if(instants.size>=1500) instants.remove(instants.keys.first())
            instants[stamp]=parsed
        }
    }
    private val order = compareBy<T>({ instant(it) }, { id(it) })

    fun open(key: String, cached: List<T>) {
        generation++
        request = 0L
        instants.clear()
        threadId = key
        items = cached.distinctBy(id).sortedWith(order)
        loadingOlder = false
        canLoadOlder = true
    }

    fun close() {
        generation++
        threadId = null
        instants.clear()
        items = emptyList()
        loadingOlder = false
        canLoadOlder = true
    }

    fun restoreCached(rows: List<T>) {
        if(items.isEmpty()) items=rows.distinctBy(id).sortedWith(order)
    }

    fun matches(key: String, epoch: Long) = threadId == key && generation == epoch
    fun latestRequest(): Long = ++request
    fun isLatest(number: Long) = number == request

    /** Older pages are not discarded when a WebSocket refresh fetches the newest 20. */
    fun mergeTail(rows: List<T>) {
        if (rows.isEmpty()) {
            items = items.filter { id(it).startsWith("local-") }
            canLoadOlder = false
            return
        }
        val oldest = rows.minWithOrNull(order) ?: return
        val older = items.filter { order.compare(it, oldest) < 0 || id(it).startsWith("local-") }
        items = (older + rows).associateBy(id).values.sortedWith(order)
        if (older.isEmpty()) canLoadOlder = rows.size >= CHAT_PAGE_SIZE
    }

    fun prepend(rows: List<T>) {
        val existing = items.associateBy(id)
        val fresh = rows.filterNot { id(it) in existing }
        items = (fresh + items).distinctBy(id).sortedWith(order)
        canLoadOlder = rows.size >= CHAT_PAGE_SIZE && fresh.isNotEmpty()
    }
}

/** User-scoped bounded cache, cleared by the app's existing OfflineStore logout path. */
internal class ChatHistoryCache(context: Context, private val userId: String) {
    private val prefs by lazy { context.applicationContext.getSharedPreferences("student_native_offline", Context.MODE_PRIVATE) }
    private fun key(type: String, id: String = "") = "chat_v2_${userId}_${type}_$id"
    private fun write(type: String, id: String, rows: List<JSONObject>) {
        val a = JSONArray(); rows.forEach { a.put(it) }
        val encoded=a.toString()
        val cacheKey=key(type,id)
        if(prefs.getString(cacheKey,null)!=encoded) prefs.edit().putString(cacheKey,encoded).apply()
    }
    private fun <T> read(type: String, id: String, decode: (JSONObject) -> T): List<T> = runCatching {
        val rows = JSONArray(prefs.getString(key(type,id), "[]"))
        List(rows.length()) { decode(rows.getJSONObject(it)) }
    }.getOrDefault(emptyList())
    private fun JSONObject.str(name: String): String? = if (has(name) && !isNull(name)) optString(name).takeIf { it.isNotBlank() } else null

    @Synchronized fun saveDirect(id: String, rows: List<MessageItem>) = write("direct",id,(if (rows.isEmpty()) emptyList() else direct(id).filter { chatLessThan(it.createdAt,it.id,rows.first().createdAt,rows.first().id) } + rows).filterNot { it.id.startsWith("local-") }.distinctBy { it.id }.takeLast(300).map { m ->
        JSONObject().put("id",m.id).put("conversation",m.conversationId).put("sender",m.senderId)
            .put("body",m.body).put("type",m.messageType).put("media",m.mediaUrl ?: JSONObject.NULL)
            .put("file",m.fileName ?: JSONObject.NULL).put("created",m.createdAt)
            .put("edited",m.editedAt ?: JSONObject.NULL).put("deleted",m.deletedAt ?: JSONObject.NULL)
            .put("reads",m.readCount).put("reply",m.replyTo ?: JSONObject.NULL)
            .put("size",m.fileSize ?: JSONObject.NULL).put("reply_body",m.replyBody ?: JSONObject.NULL)
    })
    fun direct(id: String): List<MessageItem> = read("direct",id) { o ->
        MessageItem(o.optString("id"),o.optString("conversation"),o.optString("sender"),o.optString("body"),o.optString("type","text"),
            o.str("media"),o.str("file"),o.optString("created"),o.str("edited"),o.str("deleted"),o.optInt("reads"),o.str("reply"),
            o.optLong("size",-1L).takeIf { it>=0 },o.str("reply_body"))
    }

    @Synchronized fun saveRoom(id: String, rows: List<SocialRoomMessage>) = write("room",id,(if (rows.isEmpty()) emptyList() else room(id).filter { chatLessThan(it.createdAt,it.id,rows.first().createdAt,rows.first().id) } + rows).distinctBy { it.id }.takeLast(300).map { m ->
        JSONObject().put("id",m.id).put("room",m.roomId).put("sender",m.senderId).put("name",m.senderName).put("role",m.senderRole)
            .put("avatar",m.senderAvatarUrl ?: JSONObject.NULL).put("frame",m.senderFrameUrl ?: JSONObject.NULL)
            .put("verified",m.senderVerified).put("color",m.senderVerificationColor ?: JSONObject.NULL)
            .put("body",m.body).put("type",m.messageType).put("media",m.mediaUrl ?: JSONObject.NULL)
            .put("file",m.fileName ?: JSONObject.NULL).put("reply",m.replyTo ?: JSONObject.NULL).put("created",m.createdAt)
            .put("size",m.fileSize ?: JSONObject.NULL).put("reads",m.readCount ?: JSONObject.NULL).put("reply_body",m.replyBody ?: JSONObject.NULL)
    })
    fun room(id: String): List<SocialRoomMessage> = read("room",id) { o ->
        SocialRoomMessage(o.optString("id"),o.optString("room"),o.optString("sender"),o.optString("name"),o.optString("role"),
            o.str("avatar"),o.str("frame"),o.optBoolean("verified"),o.str("color"),o.optString("body"),o.optString("type","text"),
            o.str("media"),o.str("file"),o.str("reply"),o.optString("created"),o.optLong("size",-1L).takeIf{it>=0L},o.optInt("reads",-1).takeIf{it>=0},o.str("reply_body"))
    }

    @Synchronized fun saveConversations(rows: List<ConversationItem>) = write("conversations","",rows.take(300).map { c ->
        JSONObject().put("id",c.id).put("title",c.title).put("kind",c.kind).put("peer",c.otherUserId ?: JSONObject.NULL)
            .put("last",c.lastMessage).put("time",c.lastMessageAt).put("unread",c.unreadCount)
            .put("avatar",c.avatarUrl ?: JSONObject.NULL).put("frame",c.profileFrameUrl ?: JSONObject.NULL)
            .put("verified",c.isVerified).put("color",c.verificationColor ?: JSONObject.NULL).put("role",c.otherRole)
            .put("active",c.lastActiveAt ?: JSONObject.NULL).put("last_sender",c.lastSenderId ?: JSONObject.NULL)
            .put("last_reads",c.lastReadCount).put("pinned",c.pinnedMessageId ?: JSONObject.NULL).put("my_role",c.myRole)
    })
    fun conversations(): List<ConversationItem> = read("conversations","") { o ->
        ConversationItem(o.optString("id"),o.optString("title"),o.optString("kind","direct"),o.str("peer"),
            o.optString("last"),o.optString("time"),o.optInt("unread"),o.str("avatar"),o.str("frame"),
            o.optBoolean("verified"),o.str("color"),o.optString("role","student"),o.str("active"),
            o.str("last_sender"),o.optInt("last_reads"),o.str("pinned"),o.optString("my_role","member"))
    }

    @Synchronized fun saveRooms(rows: List<SocialRoomItem>) = write("rooms","",rows.take(300).map { r ->
        JSONObject().put("id",r.id).put("owner",r.ownerId).put("kind",r.kind).put("name",r.name).put("description",r.description)
            .put("avatar",r.avatarUrl ?: JSONObject.NULL).put("username",r.username ?: JSONObject.NULL).put("public",r.isPublic)
            .put("role",r.memberRole).put("created",r.createdAt).put("text",r.membersCanText).put("media",r.membersCanMedia).put("files",r.membersCanFiles)
            .put("last",r.lastMessage).put("last_at",r.lastMessageAt ?: JSONObject.NULL).put("unread",r.unreadCount)
            .put("last_sender",r.lastSenderId ?: JSONObject.NULL).put("last_reads",r.lastReadCount).put("pin",r.pinnedMessageId ?: JSONObject.NULL)
            .put("pin_body",r.pinnedBody ?: JSONObject.NULL).put("pin_url",r.pinnedMediaUrl ?: JSONObject.NULL).put("pin_type",r.pinnedMessageType ?: JSONObject.NULL).put("pin_file",r.pinnedFileName ?: JSONObject.NULL)
    })
    fun rooms(): List<SocialRoomItem> = read("rooms","") { o ->
        SocialRoomItem(o.optString("id"),o.optString("owner"),o.optString("kind","group"),o.optString("name"),
            o.optString("description"),o.str("avatar"),o.str("username"),o.optBoolean("public"),o.optString("role"),
            o.optString("created"),o.optBoolean("text"),o.optBoolean("media"),o.optBoolean("files"),o.optString("last"),o.str("last_at"),o.optInt("unread"),o.str("last_sender"),o.optInt("last_reads"),o.str("pin"),o.str("pin_body"),o.str("pin_url"),o.str("pin_type"),o.str("pin_file"))
    }
}

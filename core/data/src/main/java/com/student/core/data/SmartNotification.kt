package com.student.core.data

import org.json.JSONArray
import org.json.JSONObject

private fun JSONObject.value(key: String): String? =
    optString(key, "").takeIf { it.isNotBlank() && it != "null" }

data class SmartActor(val id: String, val name: String?, val avatar: String?)

data class SmartNotification(
    val id: String, val groupKey: String, val kind: String, val title: String,
    val body: String, val createdAt: String, val unreadCount: Int,
    val actorCount: Int, val actors: List<SmartActor>, val targetType: String?,
    val targetId: String?, val commentId: String?, val link: String?,
    val thumbnail: String?, val excerpt: String,
    val postType: String? = null,
    val targetAvailable: Boolean? = null
) {
    val isRead get() = unreadCount == 0
    // Only known routes are synthesized; legacy links remain available.
    val destination: String? get() = when {
        targetAvailable == false || targetType == "story" -> null
        targetType == "wallet" -> "wallet"
        targetType == "post" && targetId != null -> "post/$targetId" +
            (commentId?.let { "/comment/$it" } ?: "")
        targetType in setOf("reel", "message", "profile") && targetId != null -> "$targetType/$targetId"
        else -> link
    }

    fun json() = JSONObject().put("id", id).put("group_key", groupKey)
        .put("kind",kind).put("title",title).put("body",body).put("created_at",createdAt)
        .put("unread_count",unreadCount).put("actor_count",actorCount)
        .put("actors",JSONArray().apply { actors.forEach {
            put(JSONObject().put("id",it.id).put("name",it.name).put("avatar_url",it.avatar))
        } }).put("target_type",targetType).put("target_id",targetId).put("comment_id",commentId)
        .put("link",link).put("thumbnail_url",thumbnail).put("excerpt",excerpt).put("post_type",postType).put("target_available",targetAvailable ?: JSONObject.NULL)

    companion object {
        fun decode(o: JSONObject): SmartNotification {
            val a = o.optJSONArray("actors") ?: JSONArray()
            return SmartNotification(o.getString("id"),o.getString("group_key"),
                o.optString("kind"),o.optString("title"),o.optString("body"),o.getString("created_at"),
                o.optInt("unread_count"),o.optInt("actor_count"),
                (0 until a.length()).map { a.getJSONObject(it).let { x -> SmartActor(x.getString("id"),x.value("name"),x.value("avatar_url")) } },
                o.value("target_type"),o.value("target_id"),o.value("comment_id"),o.value("link"),
                o.value("thumbnail_url"),o.optString("excerpt"),o.value("post_type"),
                if (o.has("target_available") && !o.isNull("target_available")) o.optBoolean("target_available") else null)
        }
        fun decodePage(raw: String): List<SmartNotification> = JSONArray(raw).let { a ->
            (0 until a.length()).map { decode(a.getJSONObject(it)) }
        }
    }
}

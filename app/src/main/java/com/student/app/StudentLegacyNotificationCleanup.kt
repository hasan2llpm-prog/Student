package com.student.app

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import com.student.core.data.StudentLegacyNotifications
import com.student.core.data.SessionStore
import org.json.JSONArray
import org.json.JSONObject

/** Removes only confirmed legacy static rows/alerts, never the entire cache or channel. */
object StudentLegacyNotificationCleanup {
    fun shouldIgnoreIntent(intent: Intent): Boolean {
        val data = runCatching {
            JSONObject(intent.getStringExtra("metadata") ?: intent.getStringExtra("student_metadata") ?: "")
        }.getOrNull()
        return StudentLegacyNotifications.fromMetadata(
            intent.getStringExtra("kind") ?: intent.getStringExtra("student_kind"),
            data,
            title = intent.getStringExtra("title"), body = intent.getStringExtra("body"),
            link = intent.getStringExtra("link") ?: intent.getStringExtra("student_link"),
            actorId = intent.getStringExtra("actor_id")
        )
    }

    fun run(context: Context) {
        runCatching {
            val prefs = context.getSharedPreferences("student_native_offline", Context.MODE_PRIVATE)
            val currentUser = SessionStore(context).load()?.userId
            val removedIds = mutableSetOf<String>()
            val unreadIds = mutableSetOf<String>()
            val editor = prefs.edit()
            var changed = false
            prefs.all.filterKeys { it == "notifications" || it.startsWith("smart_notifications_") }
                .forEach { (key, value) ->
                    val array = runCatching { JSONArray(value as? String ?: "[]") }.getOrNull() ?: return@forEach
                    val kept = JSONArray()
                    val removedGroups = mutableSetOf<String>()
                    for (i in 0 until array.length()) {
                        val row = array.optJSONObject(i)
                        if (row == null || !StudentLegacyNotifications.fromCachedRow(row)) {
                            kept.put(array.get(i))
                            continue
                        }
                        val id = row.optString("id").takeIf { it.isNotBlank() && it != "null" }
                        if (id != null) {
                            removedIds += id
                            if (currentUser != null && (key == "notifications" || key == "smart_notifications_$currentUser") &&
                                (!row.optBoolean("is_read", false) || row.optInt("unread_count", 0) > 0)) unreadIds += id
                            removedGroups += "event:$id"
                        }
                        row.optString("group_key").takeIf { it.isNotBlank() }?.let(removedGroups::add)
                    }
                    if (kept.length() != array.length()) {
                        editor.putString(key, kept.toString())
                        changed = true
                        if (key.startsWith("smart_notifications_") && removedGroups.isNotEmpty()) {
                            val readKey = "smart_reads_" + key.removePrefix("smart_notifications_")
                            val reads = runCatching { JSONArray(prefs.getString(readKey, "[]")) }.getOrNull()
                            if (reads != null) {
                                val keptReads = JSONArray()
                                for (i in 0 until reads.length()) {
                                    val row = reads.optJSONObject(i)
                                    if (row == null || row.optBoolean("all") || row.optString("key") !in removedGroups)
                                        keptReads.put(reads.get(i))
                                }
                                if (keptReads.length() != reads.length()) editor.putString(readKey, keptReads.toString())
                            }
                        }
                    }
                }
            if (changed) editor.apply()

            // Current app notifications only. Match exact record IDs or retired
            // text fingerprints from the previous builds, never channel-wide.
            val manager = context.getSystemService(NotificationManager::class.java)
            val hashedIds = removedIds.map { it.hashCode() }.toSet()
            manager?.activeNotifications?.forEach { active ->
                val extras = active.notification.extras
                val kind = extras.getString("student_kind")
                val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()
                val body = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()
                    ?: extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()
                val tagId = active.tag?.removePrefix("student-")
                val byId = (tagId != null && tagId in removedIds) || (active.tag == null && active.id in hashedIds)
                val byMetadata = StudentLegacyNotifications.isRetired(
                    kind, extras.getString("student_campaign"), extras.getString("student_version_code"),
                    title, body
                )
                val oldWithoutMetadata = kind.isNullOrBlank() && StudentLegacyNotifications.matchesRetiredText(title, body)
                if (byId || byMetadata || oldWithoutMetadata) manager?.cancel(active.tag, active.id)
            }

            // Do not reset the shared badge: subtract only uniquely identified
            // unread retired cache entries until the next server refresh.
            if (unreadIds.isNotEmpty()) {
                val push = context.getSharedPreferences("student_push", Context.MODE_PRIVATE)
                val count = push.getInt("unread_badge_count", 0)
                push.edit().putInt("unread_badge_count", (count - unreadIds.size).coerceAtLeast(0)).apply()
            }
        }
    }
}

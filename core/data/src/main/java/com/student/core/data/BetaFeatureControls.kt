package com.student.core.data

import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneId

enum class FeatureAvailability(val label: String) {
    ACTIVE("مفعّلة"), HIDDEN("مخفية"), COMING_SOON("سيتوفر قريباً"), SCHEDULED("مجدولة")
}

enum class StudentFeature(val key: String, val label: String, val defaultAvailability: FeatureAvailability = FeatureAvailability.ACTIVE) {
    STORIES("stories", "الستوري", FeatureAvailability.HIDDEN),
    REELS("reels", "ريلز"),
    POSTS("posts", "المنشورات"),
    CHATS("chats", "المحادثات"),
    ROOMS("rooms", "الغرف الصوتية"),
    STORE("store", "المتجر", FeatureAvailability.COMING_SOON),
    DIAMONDS("diamonds", "الألماس والمحفظة"),
    FILE_READER("file_reader", "قارئ الملفات"),
    SPEECH("speech", "النطق"),
    EDUCATION("education", "التعليم", FeatureAvailability.COMING_SOON),
    DICTIONARY("dictionary", "القاموس"),
    GAME_HUB("game_hub", "ساحة التحديات والألعاب"),
    LEISURE_HUB("leisure_hub", "التسلية التعليمية"),
    ODD_ONE_OUT("odd_one_out", "الكلمة المختلفة"),
    WORD_WHEEL("word_wheel", "عجلة الكلمات"),
    SPEED_TRUE_FALSE("speed_true_false", "صح أم خطأ"),
    GUESS_GAME("guess_game", "التخمين البصري الذكي"),
    WORD_DUEL("word_duel", "مناظرة الكلمات"),
    CONTEXT_RUN("context_run", "سباق السياق والجمل"),
    LISTEN_SPELL("listen_spell", "تحدي الاستماع والإملاء"),
    GUESS_GAME_DIAMONDS("guess_game_diamonds", "ربط مكافآت الألعاب بالألماس", FeatureAvailability.HIDDEN);

    companion object {
        // Extra staged keys must not reject an otherwise complete older snapshot.
        val rollingOptionalFeatures = setOf(DICTIONARY, LEISURE_HUB, ODD_ONE_OUT, WORD_WHEEL, SPEED_TRUE_FALSE)
        fun fromKey(raw: String): StudentFeature? {
            val key = when (raw.trim().lowercase()) {
                "story" -> "stories"
                "reel" -> "reels"
                "post", "community", "create" -> "posts"
                "chat", "messages", "message" -> "chats"
                "room", "live_rooms", "voice_rooms" -> "rooms"
                "wallet", "diamond" -> "diamonds"
                "files", "reader", "file", "file_viewer" -> "file_reader"
                "voice", "tts" -> "speech"
                "lesson", "subject" -> "education"
                "dictionary", "vocabulary", "english_vocabulary" -> "dictionary"
                "game", "games", "games_hub", "language_games" -> "game_hub"
                "leisure", "educational_entertainment" -> "leisure_hub"
                "guessing", "oxford_game" -> "guess_game"
                "duel" -> "word_duel"
                "context", "speed_run" -> "context_run"
                "spelling", "listen" -> "listen_spell"
                else -> raw.trim().lowercase()
            }
            return values().firstOrNull { it.key == key }
        }
    }
}

val studentFeatureZone: ZoneId = ZoneId.of("Asia/Baghdad")

// PostgreSQL timestamps may use Z or +00:00. UTC is stored; Baghdad is a display zone.
fun featureInstant(value: String?): Instant? = value?.takeIf(String::isNotBlank)?.let { raw ->
    runCatching { Instant.parse(raw) }.recoverCatching { OffsetDateTime.parse(raw).toInstant() }.getOrNull()
}

data class StudentFeatureControl(
    val feature: StudentFeature,
    val availability: FeatureAvailability = feature.defaultAvailability,
    val customMessage: String = "",
    val launchAt: Instant? = null,
    val updatedAt: String? = null,
    val displayName: String = "",
    val description: String = ""
) {
    fun effectiveAt(now: Instant): FeatureAvailability =
        if (availability == FeatureAvailability.SCHEDULED && launchAt != null && !now.isBefore(launchAt))
            FeatureAvailability.ACTIVE else availability

    fun messageAt(now: Instant): String = customMessage.takeIf(String::isNotBlank) ?: when (effectiveAt(now)) {
        FeatureAvailability.HIDDEN -> "هذه الميزة غير متاحة الآن"
        FeatureAvailability.COMING_SOON -> "سيتوفر قريباً"
        FeatureAvailability.SCHEDULED -> "سيتوفر قريباً"
        FeatureAvailability.ACTIVE -> ""
    }

    fun label(fallback: String = feature.label): String =
        displayName.takeIf { feature != StudentFeature.ROOMS && it.isNotBlank() } ?: fallback

    fun detail(fallback: String = ""): String =
        description.takeIf { feature != StudentFeature.ROOMS && it.isNotBlank() } ?: fallback

    fun json(): JSONObject = JSONObject()
        .put("feature_key", feature.key)
        .put("availability", availability.name)
        .put("custom_message", customMessage)
        .put("launch_at", launchAt?.toString() ?: JSONObject.NULL)
        .put("updated_at", updatedAt ?: JSONObject.NULL)
        .put("display_name", displayName)
        .put("description", description)

    companion object {
        fun decode(row: JSONObject): StudentFeatureControl? {
            val feature = StudentFeature.fromKey(row.optString("feature_key")) ?: return null
            val availability = runCatching { FeatureAvailability.valueOf(row.getString("availability").uppercase()) }
                .getOrNull() ?: return null
            return StudentFeatureControl(
                feature, availability,
                row.optString("custom_message", "").take(500),
                featureInstant(row.optString("launch_at", "")),
                row.optString("updated_at", "").takeUnless { it.isBlank() || it == "null" },
                row.optString("display_name", "").trim().takeUnless { it == "null" }.orEmpty().take(80),
                row.optString("description", "").trim().takeUnless { it == "null" }.orEmpty().take(300)
            )
        }
    }
}

data class BetaFeatureSnapshot(val serverNow: Instant, val controls: List<StudentFeatureControl>) {
    companion object {
        fun decode(raw: String): BetaFeatureSnapshot {
            val obj = JSONObject(raw)
            val now = featureInstant(obj.getString("server_now")) ?: error("Invalid feature server time")
            val rows = obj.getJSONArray("controls")
            val controls = (0 until rows.length()).mapNotNull { StudentFeatureControl.decode(rows.getJSONObject(it)) }
            // Incomplete server payload must never silently replace an enforced cached policy.
            require(StudentFeature.values().filterNot { it in StudentFeature.rollingOptionalFeatures }.all { feature -> controls.any { it.feature == feature } }) {
                "Incomplete feature settings"
            }
            return BetaFeatureSnapshot(now, controls)
        }
    }
}

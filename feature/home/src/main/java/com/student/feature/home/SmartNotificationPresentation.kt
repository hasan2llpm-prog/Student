package com.student.feature.home

import com.student.core.data.SmartNotification
import java.time.DayOfWeek
import java.time.Duration
import java.time.Instant
import java.time.OffsetDateTime
import java.time.YearMonth
import java.time.ZoneId
import java.time.temporal.TemporalAdjusters

// Supabase returns timestamptz strings with either Z or an explicit UTC offset.
internal fun notificationInstant(value: String): Instant? =
    runCatching { Instant.parse(value) }
        .recoverCatching { OffsetDateTime.parse(value).toInstant() }
        .getOrNull()

private val notificationZone = ZoneId.of("Asia/Baghdad")

internal fun smartSection(value: String, now: Instant): String {
    val today = now.atZone(notificationZone).toLocalDate()
    val date = notificationInstant(value)?.atZone(notificationZone)?.toLocalDate() ?: return "أقدم"
    return when {
        date >= today -> "اليوم"
        // Iraq's working week starts on Sunday.
        !date.isBefore(today.with(TemporalAdjusters.previousOrSame(DayOfWeek.SUNDAY))) -> "هذا الأسبوع"
        YearMonth.from(date) == YearMonth.from(today) -> "هذا الشهر"
        else -> "أقدم"
    }
}

internal fun smartTime(value: String, now: Instant): String {
    val time = notificationInstant(value) ?: return ""
    val minutes = Duration.between(time, now).toMinutes().coerceAtLeast(0)
    return when {
        minutes < 1 -> "الآن"
        minutes < 60 -> "منذ ${minutes} دقيقة"
        minutes < 1440 -> "منذ ${minutes / 60} ساعة"
        else -> "منذ ${minutes / 1440} يوم"
    }
}

internal fun SmartNotification.icon(): String = when {
    targetType == "wallet" || kind.contains("diamond") -> "💎"
    kind.contains("like") || kind.contains("reaction") -> "♥"
    kind.contains("comment") || kind.contains("reply") || kind.contains("message") -> "💬"
    kind.contains("follow") || kind.contains("friend") -> "👤"
    else -> "🔔"
}

internal fun SmartNotification.actorText(): String {
    // Actor names are server-backed profile names, not generic sample names.
    val names = actors.mapNotNull { it.name?.trim()?.takeIf(String::isNotBlank) }
    val others = (actorCount - names.size).coerceAtLeast(0)
    return when {
        names.isEmpty() && others == 1 -> "حساب واحد"
        names.isEmpty() && others > 1 -> "$others حسابات"
        others > 0 -> names.joinToString("، ") + "، و$others آخرون"
        else -> names.joinToString("، ")
    }
}

internal fun SmartNotification.actionText(): String {
    val objectName = when (targetType) {
        "reel" -> "فيديو الريلز الخاص بك"
        "story" -> "قصتك"
        "post" -> when (postType) {
            "image" -> "صورتك"
            "video" -> "فيديوك"
            else -> "منشورك"
        }
        else -> "محتواك"
    }
    val plural = actorCount > 1
    val quote = excerpt.trim().takeIf(String::isNotBlank)?.let {
        if (plural) " · آخر تعليق: «$it»" else ": «$it»"
    }.orEmpty()
    val actorPresent = actorCount > 0
    val serverText = listOf(title, body).map(String::trim).filter(String::isNotBlank).distinct().joinToString(" · ")
    // Legacy events may have only a server-authored title (no actor_id).
    // Never replace an actual name in that title with a fabricated identity.
    if (!actorPresent && serverText.isNotBlank()) return serverText
    return when {
        kind == "comment_reaction" -> if (plural) "تفاعلوا مع تعليقك" else "تفاعل مع تعليقك"
        kind.contains("like") -> (if (plural) "أعجبوا ب" else "أعجب ب") + objectName
        kind.contains("reaction") -> (if (plural) "تفاعلوا مع " else "تفاعل مع ") + objectName
        kind == "comment_reply" || kind == "post_comment_reply" || kind == "reel_comment_reply" ->
            (if (plural) "ردّوا على تعليقك" else "ردّ على تعليقك") + quote
        kind == "story_reply" -> (if (plural) "ردّوا على قصتك" else "ردّ على قصتك") + quote
        kind.contains("comment") -> (if (plural) "علّقوا على " else "علّق على ") + objectName + quote
        kind == "follow_request" -> "أرسل إليك طلب متابعة"
        kind == "friend_request" -> "أرسل إليك طلب صداقة"
        kind == "follow" -> "بدأ متابعتك"
        kind.contains("message") && actorPresent ->
            "أرسل إليك رسالة" + body.trim().takeIf(String::isNotBlank)?.let { ": «$it»" }.orEmpty()
        // Preserve real server status text for wallet updates, administrative notices and
        // notifications without a known actor. Avoid repeating identical title/body strings.
        else -> serverText
    }
}

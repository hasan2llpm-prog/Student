package com.student.feature.home

import android.os.SystemClock
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.student.core.data.*
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.Duration
import java.time.Instant
import java.time.format.DateTimeFormatter

/** Display only one latest six-second event. No local ranking or persisted ticker history. */
internal class LeisureOnlineState {
    var leaderboard by mutableStateOf<LeisureWeeklyLeaderboard?>(null)
        internal set
    var leaderboardFailed by mutableStateOf(false)
        internal set
    var activityReady by mutableStateOf(false)
        internal set
    var activity by mutableStateOf<LeisureLiveActivity?>(null)
        internal set
    var activityUntilElapsed by mutableLongStateOf(0L)
        internal set
    var revision by mutableIntStateOf(0)
        private set
    private var serverClock: Pair<Instant, Long>? = null
    private val seen = LinkedHashSet<String>()

    fun retry() { revision++ }
    fun syncClock(now: Instant, midpoint: Long) { serverClock = now to midpoint }
    private fun now(): Instant = serverClock?.let { (anchor, midpoint) ->
        anchor.plusMillis((SystemClock.elapsedRealtime() - midpoint).coerceAtLeast(0L))
    } ?: Instant.now()

    fun accept(event: LeisureLiveActivity) {
        if (!activityReady || event.id in seen) return
        val clock = now()
        val remaining = Duration.between(clock, event.expiresAt).toMillis()
        // Never replay stale events or display one for longer than six seconds.
        // A wildly wrong local clock without a server anchor hides the item.
        if (remaining <= 0 || remaining > 6_500L || event.createdAt.isAfter(clock.plusSeconds(1))) return
        seen += event.id
        while (seen.size > 16) seen.remove(seen.first())
        activity = event
        activityUntilElapsed = SystemClock.elapsedRealtime() + remaining.coerceAtMost(6_000L)
    }
}

@Composable
internal fun rememberLeisureOnline(api: SupabaseApi, session: StudentSession, visible: Boolean): LeisureOnlineState {
    val state = remember(api, session.userId, session.accessToken) { LeisureOnlineState() }
    LaunchedEffect(state, visible, state.revision) {
        if (!visible) return@LaunchedEffect
        while (isActive) {
            val start = SystemClock.elapsedRealtime()
            val result = withContext(Dispatchers.IO) { api.leisureLeaderboard(session) }
            val end = SystemClock.elapsedRealtime()
            result.onSuccess { confirmed ->
                state.syncClock(confirmed.serverNow, start + (end - start) / 2)
                state.leaderboard = confirmed
                state.leaderboardFailed = false
            }.onFailure {
                // No stale pseudo-ranking if a new verified snapshot is unavailable.
                state.leaderboard = null
                state.leaderboardFailed = true
            }
            delay(60_000L)
        }
    }
    LaunchedEffect(state, visible) {
        if (!visible) { state.activity = null; return@LaunchedEffect }
        var backoff = 2_000L
        while (isActive) {
            val ready = withContext(Dispatchers.IO) { api.leisureActivityReady(session).getOrDefault(false) }
            state.activityReady = ready
            if (!ready) {
                state.activity = null
                delay(60_000L)
                continue
            }
            coroutineScope {
                val ended = CompletableDeferred<Unit>()
                val events = Channel<LeisureLiveActivity>(Channel.CONFLATED)
                val consumer = launch { for (event in events) state.accept(event) }
                val socket = runCatching {
                    api.observeLeisureActivity(session, onActivity = { events.trySend(it) },
                        onConnected = { /* server-topic join succeeded */ },
                        onDisconnect = { ended.complete(Unit) })
                }.getOrNull()
                try {
                    if (socket != null) ended.await()
                } finally {
                    socket?.close()
                    consumer.cancel()
                    events.close()
                    state.activity = null
                }
            }
            backoff = (backoff * 2).coerceAtMost(60_000L)
            delay(backoff)
        }
    }
    LaunchedEffect(state.activity?.id, state.activityUntilElapsed) {
        if (state.activity == null) return@LaunchedEffect
        delay((state.activityUntilElapsed - SystemClock.elapsedRealtime()).coerceAtLeast(0L))
        state.activity = null
    }
    return state
}

@Composable
internal fun LeisureTicker(activity: LeisureLiveActivity) {
    val mode = LeisureMode.values().firstOrNull { it.feature.key == activity.mode } ?: return
    val manager = LocalStudentFeatureManager.current
    val label = manager?.label(mode.feature, mode.fallbackTitle) ?: mode.fallbackTitle
    Surface(shape = MaterialTheme.shapes.medium, color = MaterialTheme.colorScheme.secondaryContainer) {
        Row(Modifier.fillMaxWidth().padding(10.dp), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(Icons.Rounded.Bolt, "نشاط مباشر", tint = MaterialTheme.colorScheme.onSecondaryContainer)
            Text("بدأ ${activity.displayName} جولة $label", color = MaterialTheme.colorScheme.onSecondaryContainer,
                style = MaterialTheme.typography.bodyMedium, maxLines = 2)
        }
    }
}

@Composable
internal fun LeisureWeeklyPodium(snapshot: LeisureWeeklyLeaderboard?, failed: Boolean, onRetry: () -> Unit) {
    // Omit the entire widget until there is an actual response or error.
    if (snapshot == null && !failed) return
    StudentOutlinedCard(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("أفضل متعلّم هذا الأسبوع", fontWeight = FontWeight.Black, style = MaterialTheme.typography.titleLarge)
            when {
                failed -> TextButton(onClick = onRetry) { Text("تعذر تحميل الترتيب • إعادة المحاولة") }
                snapshot != null -> {
                    val formatter = remember { DateTimeFormatter.ofPattern("dd/MM") }
                    Text("${formatter.format(snapshot.weekStart.atZone(studentFeatureZone))} — ${formatter.format(snapshot.weekEnd.atZone(studentFeatureZone))}",
                        style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    if (snapshot.leaders.isEmpty()) Text("لا توجد نتائج موثقة هذا الأسبوع.", color = MaterialTheme.colorScheme.onSurfaceVariant)
                    snapshot.leaders.forEach { leader ->
                        val medal = if (leader.rank == 1) Color(0xFFD4AF37) else Color(0xFF9AA6B2)
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Icon(Icons.Rounded.EmojiEvents, if (leader.rank == 1) "المركز الأول" else "المركز الثاني", tint = medal,
                                modifier = Modifier.size(30.dp))
                            StudentAvatar(leader.displayName, leader.avatarUrl, null, 42.dp)
                            Column(Modifier.weight(1f)) {
                                Text(leader.displayName, fontWeight = FontWeight.Bold, maxLines = 1)
                                leader.governorate?.takeIf(String::isNotBlank)?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
                            }
                            Text("${leader.points} نقطة", fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.primary)
                        }
                    }
                    Text("نتائج موثّقة من الخادم", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
                }
            }
        }
    }
}

package com.student.feature.home

import android.os.SystemClock
import androidx.compose.runtime.*
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.student.core.data.AdminClientScope
import com.student.core.data.StudentSession
import com.student.core.data.SupabaseApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.util.concurrent.atomic.AtomicInteger

/** Revisions do not store account/customer data and are scoped to one session. */
class StudentAdminLiveEvents internal constructor(private val appVersion: String) {
    private val reportedAt = mutableMapOf<String, Long>()
    // Invoked on the UI coroutine; only fixed identifiers, never raw exception, URL or user content.
    suspend fun reportFailure(api: SupabaseApi, session: StudentSession, code: String, component: String) {
        val now = SystemClock.elapsedRealtime()
        if (reportedAt[component]?.let { now - it < 60_000L } == true) return
        reportedAt[component] = now
        withContext(Dispatchers.IO) { api.reportClientError(session, code, component, appVersion) }
    }

    var storeRevision by mutableIntStateOf(0)
        private set
    var tasksRevision by mutableIntStateOf(0)
        private set
    var accountRevision by mutableIntStateOf(0)
        private set

    internal fun refresh(mask: Int) {
        if ((mask and 1) != 0) storeRevision++
        if ((mask and 2) != 0) tasksRevision++
        if ((mask and 4) != 0) accountRevision++
    }
}

val LocalStudentAdminLiveEvents = compositionLocalOf<StudentAdminLiveEvents?> { null }

/** One cancellable shared socket, not a socket for each card. Account status
 * falls back to a modest poll every 30s; active catalog views every 60s.
 */
@Composable
fun rememberStudentAdminLiveEvents(api: SupabaseApi, session: StudentSession, appVersion: String): StudentAdminLiveEvents {
    val live = remember(api, session.userId, session.accessToken) { StudentAdminLiveEvents(appVersion) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var foreground by remember(lifecycle) { mutableStateOf(lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) }
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, _ -> foreground = lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED) }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
    LaunchedEffect(live, foreground) {
        if (!foreground) return@LaunchedEffect
        // The observer's socket callbacks run on worker threads. Conflate
        // all scopes using a bitmask so a burst never loses account invalidation.
        val pending = AtomicInteger(0)
        val wake = Channel<Unit>(Channel.CONFLATED)
        fun signal(mask: Int) {
            pending.getAndUpdate { old -> old or mask }
            wake.trySend(Unit)
        }
        fun maskFor(scopes: Set<AdminClientScope>): Int =
            scopes.fold(0) { mask, scope -> mask or when (scope) {
                AdminClientScope.STORE -> 1
                AdminClientScope.TASKS -> 2
                AdminClientScope.ACCOUNT -> 4
            } }
        coroutineScope {
            launch {
                signal(7)
                for (event in wake) {
                    delay(100L)
                    live.refresh(pending.getAndSet(0))
                }
            }
            launch {
                var count = 0
                while (isActive) {
                    delay(30_000L)
                    count++
                    signal(if (count % 2 == 0) 7 else 4)
                }
            }
            launch {
                var retry = 2_000L
                while (isActive) {
                    val ended = CompletableDeferred<Unit>()
                    val heard = java.util.concurrent.atomic.AtomicBoolean(false)
                    val socket = runCatching { api.observeAdminClientChanges(session, onChange = {
                        heard.set(true)
                        signal(maskFor(it))
                    }, onDisconnect = { ended.complete(Unit) }) }.getOrNull()
                    if (socket != null) {
                        try { ended.await() } finally { socket.close() }
                    }
                    retry = if (heard.get()) 2_000L else (retry * 2).coerceAtMost(60_000L)
                    delay(retry)
                }
            }
        }
    }
    return live
}

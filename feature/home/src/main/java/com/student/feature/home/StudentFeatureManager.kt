package com.student.feature.home

import android.content.Context
import android.os.SystemClock
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import com.student.core.data.*
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import java.time.Duration
import java.time.Instant

// Last confirmed settings are cached by signed-in account. Offline startup never
// needs a request just to decide whether a button or screen may appear.
private class StudentFeatureCache(context: Context, userId: String) {
    private val prefs = context.getSharedPreferences("student_native_offline", Context.MODE_PRIVATE)
    private val key = "beta_feature_controls_v1_$userId"

    fun load(): Map<StudentFeature, StudentFeatureControl> = runCatching {
        val array = JSONArray(prefs.getString(key, "[]") ?: "[]")
        (0 until array.length()).mapNotNull {
            StudentFeatureControl.decode(array.getJSONObject(it))
        }.associateBy { it.feature }
    }.getOrDefault(emptyMap())

    fun save(rows: Collection<StudentFeatureControl>) {
        val array = JSONArray().apply { rows.forEach { put(it.json()) } }
        prefs.edit().putString(key, array.toString()).apply()
    }
}

private data class FeatureClock(val serverTime: Instant, val observedElapsedMillis: Long)

class StudentFeatureManager internal constructor(
    context: Context,
    private val api: SupabaseApi,
    private val session: StudentSession,
    private val adminLive: StudentAdminLiveEvents? = null
) {
    private val cache = StudentFeatureCache(context.applicationContext, session.userId)
    private val refreshRequests = Channel<Unit>(Channel.CONFLATED)
    private val sync = Mutex()
    private var clock by mutableStateOf<FeatureClock?>(null)

    var controls by mutableStateOf(
        StudentFeature.values().associateWith { StudentFeatureControl(it) } + cache.load()
    )
        private set
    var connected by mutableStateOf(false)
        private set
    var loading by mutableStateOf(false)
        private set
    var saving by mutableStateOf(false)
        private set
    var clockRevision by mutableIntStateOf(0)
        private set

    // Use the newest server UTC clock anchored to Android's monotonic elapsed
    // time while the process runs, so a wall-clock setting cannot alter countdown.
    fun now(): Instant {
        @Suppress("UNUSED_VARIABLE")
        val observedRevision = clockRevision
        val anchor = clock ?: return Instant.now()
        return anchor.serverTime.plusMillis((SystemClock.elapsedRealtime() - anchor.observedElapsedMillis).coerceAtLeast(0))
    }

    fun control(feature: StudentFeature): StudentFeatureControl =
        controls[feature] ?: StudentFeatureControl(feature)

    fun label(feature: StudentFeature, fallback: String = feature.label): String = control(feature).label(fallback)
    fun detail(feature: StudentFeature, fallback: String = ""): String = control(feature).detail(fallback)

    fun effectiveStatus(feature: StudentFeature): FeatureAvailability = control(feature).effectiveAt(now())
    fun isActive(feature: StudentFeature): Boolean = effectiveStatus(feature) == FeatureAvailability.ACTIVE
    fun isVisible(feature: StudentFeature): Boolean = effectiveStatus(feature) != FeatureAvailability.HIDDEN
    fun permit(feature: StudentFeature): Boolean = isActive(feature)
    fun isActive(key: String): Boolean = StudentFeature.fromKey(key)?.let { isActive(it) } ?: true
    fun isVisible(key: String): Boolean = StudentFeature.fromKey(key)?.let { isVisible(it) } ?: true
    fun permit(key: String): Boolean = isActive(key)

    internal fun nextLaunchAt(): Instant? {
        val now = now()
        return controls.values.asSequence().filter { it.availability == FeatureAvailability.SCHEDULED }
            .mapNotNull { it.launchAt }.filter { it.isAfter(now) }.minOrNull()
    }

    internal fun advanceClock() { clockRevision++ }
    fun requestRefresh() { refreshRequests.trySend(Unit) }

    internal suspend fun runRefreshLoop() {
        requestRefresh()
        for (unused in refreshRequests) refresh()
    }

    private suspend fun applySnapshot(snapshot: BetaFeatureSnapshot, requestStarted: Long) {
        val observed = SystemClock.elapsedRealtime()
        // Estimate the response midpoint, not client wall clock.
        clock = FeatureClock(snapshot.serverNow, requestStarted + (observed - requestStarted) / 2)
        val confirmed = snapshot.controls.associateBy { it.feature }
        // During migration an older snapshot lacks only the new dictionary key.
        // Never discard its previously confirmed state or metadata if the RPC temporarily rolls back.
        controls = (controls[StudentFeature.DICTIONARY]?.let { mapOf(it.feature to it) } ?: emptyMap()) + confirmed
        withContext(Dispatchers.IO) { runCatching { cache.save(controls.values) } }
        connected = true
        advanceClock()
    }

    private suspend fun refresh() = sync.withLock {
        loading = true
        try {
            val started = SystemClock.elapsedRealtime()
            val result = withContext(Dispatchers.IO) { api.betaFeatureSnapshot(session) }
            result.onSuccess { applySnapshot(it, started) }
                .onFailure { connected = false; adminLive?.reportFailure(api, session, "FEATURE_SNAPSHOT_FAILED", "feature") }
        } finally {
            loading = false
        }
    }

    suspend fun save(
        previous: StudentFeatureControl,
        availability: FeatureAvailability,
        message: String,
        launchAt: Instant?
    ): Result<Unit> = sync.withLock {
        val expectedVersion = previous.updatedAt
        if (!connected || expectedVersion == null)
            return@withLock Result.failure(IllegalStateException("حدّث إعدادات Beta أولاً."))
        val current = control(previous.feature)
        if (current.updatedAt != previous.updatedAt)
            return@withLock Result.failure(IllegalStateException("تغيرت الإعدادات. افتح التعديل مجدداً."))
        if (availability == FeatureAvailability.SCHEDULED && (launchAt == null || !launchAt.isAfter(now())))
            return@withLock Result.failure(IllegalArgumentException("اختر موعداً في المستقبل."))
        saving = true
        try {
            val started = SystemClock.elapsedRealtime()
            val result = withContext(Dispatchers.IO) {
                api.adminSaveBetaFeatureControl(
                    session, previous.feature, availability, message.trim().take(500),
                    launchAt.takeIf { availability == FeatureAvailability.SCHEDULED }, expectedVersion
                )
            }
            result.map { (serverNow, confirmed) ->
                val observed = SystemClock.elapsedRealtime()
                clock = FeatureClock(serverNow, started + (observed - started) / 2)
                val updated = controls + (confirmed.feature to confirmed)
                controls = updated
                withContext(Dispatchers.IO) { runCatching { cache.save(updated.values) } }
                advanceClock()
            }.onFailure { requestRefresh() }
        } finally {
            saving = false
        }
    }
}

val LocalStudentFeatureManager = compositionLocalOf<StudentFeatureManager?> { null }

@Composable
fun rememberStudentFeatureManager(api: SupabaseApi, session: StudentSession): StudentFeatureManager {
    val context = LocalContext.current
    val adminLive = LocalStudentAdminLiveEvents.current
    val manager = remember(api, session.userId, session.accessToken, adminLive) {
        StudentFeatureManager(context, api, session, adminLive)
    }
    LaunchedEffect(manager) {
        coroutineScope {
            launch { manager.runRefreshLoop() }
            // A missed push or offline period is repaired automatically. Only a small
            // ten-row snapshot is fetched; no individual screen polls its own status.
            launch {
                while (isActive) { delay(60_000); manager.requestRefresh() }
            }
            launch {
                var retryDelay = 5_000L
                while (isActive) {
                    if (!manager.connected) { delay(5_000); continue }
                    val subscribed = java.util.concurrent.atomic.AtomicBoolean(false)
                    val disconnected = CompletableDeferred<Unit>()
                    val subscription = runCatching {
                        api.observeBetaFeatureControls(
                            session, onChange = { subscribed.set(true); manager.requestRefresh() },
                            onDisconnect = { disconnected.complete(Unit) }
                        )
                    }.getOrNull()
                    if (subscription != null) {
                        try { disconnected.await() } finally { subscription.close() }
                    }
                    // Rejoin after socket interruption, avoiding a tight retry loop.
                    retryDelay = if (subscribed.get()) 5_000L else (retryDelay * 2).coerceAtMost(60_000L)
                    delay(retryDelay)
                }
            }
        }
    }

    // One deadline timer in the whole application. No ticking at frame rate or
    // every second while the user is on unrelated screens.
    LaunchedEffect(manager, manager.controls, manager.clockRevision) {
        val next = manager.nextLaunchAt() ?: return@LaunchedEffect
        delay(Duration.between(manager.now(), next).toMillis().coerceAtLeast(1))
        manager.advanceClock()
    }
    return manager
}

package com.student.feature.home

import android.speech.tts.TextToSpeech
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import java.util.Locale
import com.student.core.data.StudentFeature

class StudentSpeechController(
    context: android.content.Context,
    private val visibleCheck: () -> Boolean = { true },
    private val activeCheck: () -> Boolean = { true },
    private val onFeatureGate: () -> Unit = {}
) {
    val isVisible: Boolean get() = visibleCheck()
    val isActive: Boolean get() = isVisible && activeCheck()

    /** Only the enabled feature may start any speech/recognition action. */
    fun requestAccess(): Boolean {
        if (isActive) return true
        stop()
        if (isVisible) onFeatureGate()
        return false
    }
    private var engine: TextToSpeech? = null
    var isReady by mutableStateOf(false)
        private set
    var initializationFailed by mutableStateOf(false)
        private set
    @Volatile private var disposed = false
    private var pending: Triple<String, String, String>? = null

    init {
        engine = TextToSpeech(context.applicationContext) { status ->
            if (!disposed) {
                isReady = status == TextToSpeech.SUCCESS
                initializationFailed = !isReady
                if (isReady) {
                    pending?.let { (text, accent, speed) ->
                        pending = null
                        if (isActive) speak(text, accent, speed)
                    }
                }
            }
        }
    }

    fun speak(text: String, accent: String, slow: Boolean): Boolean =
        speak(text, accent, if (slow) "slow" else "normal")

    fun speak(text: String, accent: String, speed: String): Boolean {
        // A visible but unavailable feature has shown its gate, not a device error.
        if (!requestAccess()) return isVisible
        if (text.isBlank()) return false
        if (!isReady) {
            pending = Triple(text, accent, speed)
            return true
        }

        val locale = if (accent.equals("british", true)) Locale.UK else Locale.US
        val tts = engine ?: return false
        val result = tts.setLanguage(locale)
        if (result == TextToSpeech.LANG_MISSING_DATA || result == TextToSpeech.LANG_NOT_SUPPORTED) return false

        runCatching {
            val desiredCountry = locale.country
            val candidates = tts.voices
                ?.filter { it.locale.language.equals("en", true) && it.locale.country.equals(desiredCountry, true) }
                .orEmpty()

            // Prefer a high-quality local voice so pronunciation keeps working offline.
            val voice = candidates
                 .filter { !it.isNetworkConnectionRequired }
                .sortedWith(compareByDescending<android.speech.tts.Voice> { it.quality }.thenBy { it.latency })
                .firstOrNull()
                ?: candidates.sortedWith(compareByDescending<android.speech.tts.Voice> { it.quality }.thenBy { it.latency }).firstOrNull()

            if (voice != null) tts.voice = voice
        }

        tts.setPitch(1.0f)
        val rate = when (speed.lowercase()) {
            "slow" -> 0.64f
            "fast" -> 1.22f
            else -> 1.0f
        }
        tts.setSpeechRate(rate)
        tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "student-${System.nanoTime()}")
        return true
    }

    /**
     * Game-only offline path: require the engine and an installed local voice of
     * the requested accent. Do not queue a word while the engine initializes or
     * silently fall back to network speech, because the practice timer starts only
     * when the platform has accepted an actual local pronunciation request.
     */
    fun speakOffline(text: String, accent: String, speed: String = "normal"): Boolean {
        if (!requestAccess() || !isReady || disposed || text.isBlank()) return false
        val locale = if (accent.equals("british", true)) Locale.UK else Locale.US
        val tts = engine ?: return false
        return runCatching {
            val voice = tts.voices.orEmpty()
                 .filter { !it.isNetworkConnectionRequired &&
                    it.features?.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED) != true &&
                    it.locale.language.equals("en", true) && it.locale.country.equals(locale.country, true) }
                .sortedWith(compareByDescending<android.speech.tts.Voice> { it.quality }.thenBy { it.latency })
                .firstOrNull() ?: return@runCatching false
            // setVoice also selects its locale; avoid setLanguage first, which could
            // select and start downloading an unrelated default voice.
            if (tts.setVoice(voice) != TextToSpeech.SUCCESS) return@runCatching false
            tts.setPitch(1.0f)
            tts.setSpeechRate(when (speed.lowercase()) { "slow" -> 0.64f; "fast" -> 1.22f; else -> 1.0f })
            tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "student-game-" + System.nanoTime()) == TextToSpeech.SUCCESS
        }.getOrDefault(false)
    }

    fun stop() { engine?.stop(); pending = null }
    fun shutdown() { disposed = true; engine?.stop(); engine?.shutdown(); engine = null; isReady = false; pending = null }
}

@Composable
fun rememberStudentSpeechController(): StudentSpeechController {
    val context = LocalContext.current
    val manager = LocalStudentFeatureManager.current
    var gateOpen by remember(manager) { mutableStateOf(false) }
    val controller = remember(context, manager) {
        StudentSpeechController(
            context,
            visibleCheck = { manager?.isVisible(StudentFeature.SPEECH) != false },
            activeCheck = { manager?.isActive(StudentFeature.SPEECH) != false },
            onFeatureGate = { gateOpen = true }
        )
    }
    val visible = controller.isVisible
    val active = controller.isActive
    DisposableEffect(controller) { onDispose { controller.shutdown() } }
    LaunchedEffect(controller, visible, active) {
        if (!active) controller.stop()
        if (!visible || active) gateOpen = false
    }
    if (gateOpen && manager != null && visible && !active) {
        StudentFeatureGateDialog(manager, StudentFeature.SPEECH, onDismiss = { gateOpen = false }, onAvailable = { gateOpen = false })
    }
    return controller
}

package com.student.feature.home

import android.os.SystemClock
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.student.core.data.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlin.math.PI
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin

private fun leisureModeIcon(mode: LeisureMode) = when (mode) {
    LeisureMode.ODD -> Icons.Rounded.Category
    LeisureMode.WHEEL -> Icons.Rounded.TextFields
    LeisureMode.RUSH -> Icons.Rounded.FactCheck
}

@Composable
private fun rememberLeisureForeground(): Boolean {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var foreground by remember(lifecycle) { mutableStateOf(lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) }
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, _ ->
            foreground = lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
    return foreground
}

/** The three games run with the already bundled Oxford bank. Network widgets
 * are independent and optional; no network, wallet or reward gates block play.
 */
@Composable
fun LeisureHubScreen(api: SupabaseApi, session: StudentSession, onBack: () -> Unit) {
    val manager = LocalStudentFeatureManager.current
    val context = LocalContext.current
    val foreground = rememberLeisureForeground()
    if (manager != null && !manager.isActive(StudentFeature.LEISURE_HUB)) {
        StudentFeatureUnavailableContent(manager, StudentFeature.LEISURE_HUB)
        return
    }
    var selected by remember(session.userId) { mutableStateOf<LeisureMode?>(null) }
    var gate by remember { mutableStateOf<StudentFeature?>(null) }
    var practiceRevision by remember { mutableIntStateOf(0) }

    // Podium/ticker exist only in the lobby. The server can keep the private
    // broadcast unavailable; the offline games remain usable.
    val online = rememberLeisureOnline(api, session, foreground && selected == null)
    val selectedMode = selected
    if (selectedMode != null) {
        val active = manager?.isActive(selectedMode.feature) != false
        LaunchedEffect(selectedMode, active) {
            if (!active) { selected = null; practiceRevision++ }
        }
        if (!active && manager != null) {
            StudentFeatureUnavailableContent(manager, selectedMode.feature)
            return
        }
        BackHandler {
            selected = null
            practiceRevision++
        }
        LeisurePlayScreen(api, session, selectedMode, foreground, online.activityReady,
            onBack = { selected = null; practiceRevision++ })
        return
    }

    val practice = remember(context, session.userId) { GamePracticeStore(context, session.userId) }
    var summary by remember(session.userId) { mutableStateOf<GamePracticeSummary?>(null) }
    LaunchedEffect(session.userId, foreground, practiceRevision) {
        if (foreground) summary = practice.today()
    }
    gate?.let { feature ->
        if (manager != null && manager.isVisible(feature)) {
            StudentFeatureGateDialog(manager, feature, onDismiss = { gate = null },
                onAvailable = {
                    gate = null
                    LeisureMode.values().firstOrNull { it.feature == feature }?.let { selected = it }
                })
        } else LaunchedEffect(feature) { gate = null }
    }
    val modes = LeisureMode.values().filter { manager?.isVisible(it.feature) != false }
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        LeisureTopBar(manager?.label(StudentFeature.LEISURE_HUB, "التسلية التعليمية") ?: "التسلية التعليمية", onBack)
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (online.activityReady && online.activity != null) item(key = "leisure-live") {
                LeisureTicker(checkNotNull(online.activity))
            }
            item(key = "leisure-summary") {
                StudentOutlinedCard(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(manager?.detail(StudentFeature.LEISURE_HUB, "ألعاب تعليمية مجانية بدون إنترنت") ?: "ألعاب تعليمية مجانية بدون إنترنت",
                            style = MaterialTheme.typography.bodyMedium)
                        val current = summary
                        if (current != null) {
                            Text("تدريب اليوم", fontWeight = FontWeight.SemiBold)
                            val completed = LeisureMode.values().sumOf { current.byMode[it.feature.key] ?: 0 }
                            Row(horizontalArrangement = Arrangement.spacedBy(15.dp)) {
                                Text("$completed جولات ترفيهية", color = MaterialTheme.colorScheme.primary)
                                Text("كل الألعاب: ${current.correct} / ${current.answered} صحيحة", style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                }
            }
            items(modes.size, key = { modes[it].feature.key }) { i ->
                val mode = modes[i]
                val allowed = manager?.isActive(mode.feature) != false
                StudentOutlinedCard(Modifier.fillMaxWidth().clickable {
                    if (allowed) selected = mode else gate = mode.feature
                }) {
                    Row(Modifier.fillMaxWidth().padding(16.dp), verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Surface(shape = MaterialTheme.shapes.medium, color = MaterialTheme.colorScheme.primaryContainer) {
                            Box(Modifier.size(52.dp), contentAlignment = Alignment.Center) {
                                Icon(leisureModeIcon(mode), null, tint = MaterialTheme.colorScheme.onPrimaryContainer)
                            }
                        }
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(manager?.label(mode.feature, mode.fallbackTitle) ?: mode.fallbackTitle,
                                style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                            val desc = manager?.detail(mode.feature, mode.fallbackDescription) ?: mode.fallbackDescription
                            if (desc.isNotBlank()) Text(desc, style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant)
                            Text(if (allowed) "مجاني" else "سيتوفر قريبًا", style = MaterialTheme.typography.labelMedium,
                                color = if (allowed) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        Icon(Icons.Rounded.ChevronRight, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
            if (modes.isEmpty()) item {
                Text("لا توجد ألعاب متاحة الآن.", color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            item(key = "leisure-weekly") {
                LeisureWeeklyPodium(online.leaderboard, online.leaderboardFailed, online::retry)
            }
        }
    }
}

@Composable
private fun LeisureTopBar(title: String, onBack: () -> Unit) {
    Surface(color = MaterialTheme.colorScheme.surface, tonalElevation = 1.dp) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onBack) { Icon(Icons.Rounded.ArrowBack, "رجوع") }
            Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold,
                modifier = Modifier.weight(1f), maxLines = 2)
        }
    }
}

@Composable
private fun LeisurePlayScreen(
    api: SupabaseApi,
    session: StudentSession,
    mode: LeisureMode,
    foreground: Boolean,
    activityReady: Boolean,
    onBack: () -> Unit
) {
    val context = LocalContext.current
    val manager = LocalStudentFeatureManager.current
    val practice = remember(context, session.userId) { GamePracticeStore(context, session.userId) }
    var retry by remember(mode) { mutableIntStateOf(0) }
    var round by remember(mode) { mutableStateOf<LeisureProgress?>(null) }
    var loading by remember(mode) { mutableStateOf(true) }
    var failed by remember(mode) { mutableStateOf(false) }
    var saved by remember(mode) { mutableStateOf<Boolean?>(null) }

    LaunchedEffect(mode, retry, session.userId) {
        round = null
        saved = null
        failed = false
        loading = true
        try {
            val bank = loadGameVocabulary(context)
            val deck = withContext(Dispatchers.Default) { buildLeisureQuestions(mode, bank) }
            if (deck.isEmpty()) failed = true else round = LeisureProgress(mode = mode, questions = deck)
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (_: Exception) {
            failed = true
        } finally { loading = false }
    }
    val currentRound = round
    // At most one harmless server-start request per newly prepared round, and
    // only when the private live ticker is explicitly confirmed available.
    var announced by remember(currentRound?.id) { mutableStateOf(false) }
    LaunchedEffect(currentRound?.id, foreground) {
        if (currentRound != null && foreground && !announced) {
            announced = true
            if (activityReady) withContext(Dispatchers.IO) {
                api.announceLeisureRoundStarted(session, mode.feature.key)
            }
        }
    }
    fun answer(index: Int, selection: LeisureAnswer?) {
        if (!foreground) return
        val old = round ?: return
        round = old.answer(index, selection)
    }

    val index = currentRound?.index ?: -1
    val feedback = currentRound?.feedback
    val duration = mode.timeLimitMs
    var remainingMs by remember(currentRound?.id, index) { mutableLongStateOf(duration ?: 0L) }
    LaunchedEffect(currentRound?.id, index, feedback, foreground) {
        if (currentRound == null || currentRound.complete || feedback != null || !foreground || duration == null) return@LaunchedEffect
        var last = SystemClock.elapsedRealtime()
        while (remainingMs > 0L) {
            delay(minOf(75L, remainingMs))
            val now = SystemClock.elapsedRealtime()
            remainingMs = (remainingMs - (now - last).coerceAtLeast(0L)).coerceAtLeast(0L)
            last = now
        }
        answer(index, null)
    }
    LaunchedEffect(currentRound?.id, index, feedback, foreground) {
        if (feedback == null || !foreground || currentRound?.complete != false) return@LaunchedEffect
        delay(mode.feedbackMs)
        round = round?.advance(index)
    }
    LaunchedEffect(currentRound?.id, currentRound?.complete) {
        if (currentRound?.complete == true) {
            saved = practice.recordCompleted(mode.feature.key, currentRound.id, currentRound.correct, currentRound.questions.size).isSuccess
        }
    }

    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        LeisureTopBar(manager?.label(mode.feature, mode.fallbackTitle) ?: mode.fallbackTitle, onBack)
        when {
            loading -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
            failed || currentRound == null -> Box(Modifier.fillMaxSize().padding(20.dp), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("تعذر تجهيز أسئلة حقيقية من المفردات.")
                    Button(onClick = { retry++ }) { Text("إعادة المحاولة") }
                }
            }
            currentRound.complete -> LeisureResults(currentRound, saved, onReplay = { retry++ }, onBack = onBack)
            else -> {
                val question = currentRound.current ?: return
                val enabled = feedback == null && foreground
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    item(key = "status") {
                        StudentOutlinedCard(Modifier.fillMaxWidth()) {
                            Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                    Text("${index + 1} / ${currentRound.questions.size}", fontWeight = FontWeight.Bold)
                                    Text("${currentRound.correct} صحيحة", color = MaterialTheme.colorScheme.primary)
                                    if (mode == LeisureMode.RUSH) Text("Combo ${currentRound.streak}", color = MaterialTheme.colorScheme.tertiary)
                                }
                                if (duration != null) {
                                    LinearProgressIndicator(progress = { (remainingMs.toFloat() / duration.toFloat()).coerceIn(0f, 1f) }, modifier = Modifier.fillMaxWidth())
                                    Text("${ceil(remainingMs / 1000.0).toInt()} ث", style = MaterialTheme.typography.labelLarge)
                                }
                            }
                        }
                    }
                    item(key = "question-${currentRound.id}-$index") {
                        when (question) {
                            is LeisureQuestion.Odd -> OddQuestionCard(question, feedback, enabled) { answer(index, it) }
                            is LeisureQuestion.Wheel -> WordWheelCard(question, currentRound.id + ":$index", feedback, enabled) { answer(index, it) }
                            is LeisureQuestion.Rush -> TrueFalseCard(question, currentRound.id + ":$index", feedback, enabled) { answer(index, it) }
                        }
                    }
                    if (feedback != null) item(key = "feedback-$index") {
                        Surface(shape = MaterialTheme.shapes.medium,
                            color = if (feedback.correct) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.errorContainer) {
                            Row(Modifier.fillMaxWidth().padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                                Text(when {
                                    feedback.comboBonus -> "Combo ×${currentRound.streak} • +2 نقطة تدريب"
                                    feedback.correct -> "إجابة صحيحة"
                                    feedback.answer == null -> "انتهى الوقت"
                                    else -> "إجابة غير صحيحة"
                                }, modifier = Modifier.weight(1f), fontWeight = FontWeight.Bold)
                                TextButton(enabled = foreground, onClick = { round = round?.advance(index) }) { Text("التالي") }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun OddQuestionCard(question: LeisureQuestion.Odd, feedback: LeisureFeedback?, enabled: Boolean, onAnswer: (LeisureAnswer) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("اختر الكلمة المختلفة", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
        question.options.forEachIndexed { i, word ->
            val solution = feedback != null && i == question.oddIndex
            val wrong = feedback != null && (feedback.answer as? LeisureAnswer.Option)?.index == i && !solution
            val color = when {
                solution -> MaterialTheme.colorScheme.primaryContainer
                wrong -> MaterialTheme.colorScheme.errorContainer
                else -> MaterialTheme.colorScheme.surface
            }
            Surface(Modifier.fillMaxWidth().clickable(enabled = enabled) { onAnswer(LeisureAnswer.Option(i)) },
                shape = MaterialTheme.shapes.medium, color = color, border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant)) {
                Row(Modifier.padding(18.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(word.word, modifier = Modifier.weight(1f), style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Start)
                    if (solution) Icon(Icons.Rounded.CheckCircle, "الإجابة الصحيحة")
                    else if (wrong) Icon(Icons.Rounded.Cancel, "إجابة غير صحيحة")
                }
            }
        }
        if (feedback != null) {
            Text("المجموعة: ${question.category}", fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.primary)
            Text("${question.options[question.oddIndex].word} — ${question.options[question.oddIndex].meaningAr}")
        }
    }
}

@Composable
private fun WordWheelCard(question: LeisureQuestion.Wheel, key: String, feedback: LeisureFeedback?, enabled: Boolean, onAnswer: (LeisureAnswer) -> Unit) {
    var chosen by remember(key) { mutableStateOf<List<Int>>(emptyList()) }
    val selectedText = chosen.joinToString("") { question.letters[it].uppercaseChar().toString() }
    fun select(next: List<Int>, submitFull: Boolean = false) {
        if (!enabled) return
        chosen = next.distinct().filter { it in question.letters.indices }
        if (submitFull && chosen.size == question.letters.size) {
            onAnswer(LeisureAnswer.Letters(chosen.joinToString("") { question.letters[it].toString() }))
        }
    }
    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Text(question.target.meaningAr, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
        Row(horizontalArrangement = Arrangement.spacedBy(5.dp)) {
            repeat(question.letters.size) { i ->
                Surface(Modifier.size(40.dp), shape = MaterialTheme.shapes.small,
                    color = if (i < selectedText.length) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceVariant) {
                    Box(contentAlignment = Alignment.Center) {
                        Text(selectedText.getOrNull(i)?.toString() ?: "∙", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleLarge)
                    }
                }
            }
        }
        }
        LetterWheel(question.letters, chosen, key, enabled, onSelection = { select(it, false) },
            onComplete = { select(it, true) })
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            OutlinedButton(enabled = enabled && chosen.isNotEmpty(), onClick = { chosen = emptyList() }) {
                Icon(Icons.Rounded.Refresh, null, Modifier.size(18.dp)); Spacer(Modifier.width(4.dp)); Text("مسح")
            }
            Button(enabled = enabled && chosen.size == question.letters.size, onClick = { select(chosen, true) }) { Text("تأكيد") }
        }
        if (feedback != null) Text(question.target.word.uppercase(), fontWeight = FontWeight.Bold, style = MaterialTheme.typography.headlineSmall,
            color = MaterialTheme.colorScheme.primary)
    }
}

/** Physical pointer coordinates are LTR within the English letter wheel only.
 * Slots are indexed, so repeated letters remain independently selectable.
 */
@Composable
private fun LetterWheel(
    letters: List<Char>, selected: List<Int>, key: String, enabled: Boolean,
    onSelection: (List<Int>) -> Unit, onComplete: (List<Int>) -> Unit
) {
    val current by rememberUpdatedState(selected)
    val update by rememberUpdatedState(onSelection)
    val complete by rememberUpdatedState(onComplete)
    val density = LocalDensity.current
    BoxWithConstraints(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        val wheelSize = minOf(maxWidth, 300.dp)
        val nodeSize = minOf(54.dp, wheelSize / 5f)
        val sizePx = with(density) { wheelSize.toPx() }
        val nodePx = with(density) { nodeSize.toPx() }
        val ringRadius = (sizePx / 2 - nodePx * .63f).coerceAtLeast(nodePx)
        val center = sizePx / 2
        val centers = remember(sizePx, nodePx, letters.size) {
            List(letters.size) { index ->
                val angle = -PI / 2 + 2 * PI * index / letters.size
                Offset(center + (cos(angle) * ringRadius).toFloat(), center + (sin(angle) * ringRadius).toFloat())
            }
        }
        val lineColor = MaterialTheme.colorScheme.primary
        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
            Box(Modifier.size(wheelSize).pointerInput(key, centers, enabled) {
                if (!enabled) return@pointerInput
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                    fun hit(point: Offset): Int? = centers.indices.minByOrNull { (centers[it] - point).getDistance() }
                        ?.takeIf { (centers[it] - point).getDistance() <= nodePx * .58f }
                    val first = hit(down.position) ?: return@awaitEachGesture
                    down.consume()
                    val local = current.toMutableList()
                    fun append(point: Offset) {
                        hit(point)?.let { slot ->
                            if (slot !in local && local.size < letters.size) {
                                local += slot
                                update(local.toList())
                            }
                        }
                    }
                    if (first !in local) { local += first; update(local.toList()) }
                    var previous = down.position
                    while (true) {
                        val event = awaitPointerEvent(PointerEventPass.Initial)
                        val change = event.changes.firstOrNull { it.id == down.id } ?: break
                        val next = change.position
                        val difference = next - previous
                        val samples = (difference.getDistance() / (nodePx * .30f).coerceAtLeast(1f)).toInt().coerceIn(1, 12)
                        for (part in 1..samples) append(previous + difference * (part.toFloat() / samples.toFloat()))
                        change.consume()
                        previous = next
                        if (!change.pressed) {
                            if (local.size == letters.size) complete(local.toList())
                            break
                        }
                    }
                }
            }) {
                Canvas(Modifier.fillMaxSize()) {
                    selected.zipWithNext().forEach { (a, b) ->
                        if (a in centers.indices && b in centers.indices)
                            drawLine(lineColor, centers[a], centers[b], strokeWidth = 4.dp.toPx())
                    }
                }
                centers.forEachIndexed { i, position ->
                    val active = i in selected
                    Surface(
                        modifier = Modifier.offset { IntOffset((position.x - nodePx / 2).roundToInt(), (position.y - nodePx / 2).roundToInt()) }
                            .size(nodeSize).clickable(enabled = enabled && !active) {
                                val next = selected + i
                                if (next.size == letters.size) onComplete(next) else onSelection(next)
                            }.semantics { contentDescription = "الحرف ${letters[i].uppercaseChar()} رقم ${i + 1}" },
                        shape = CircleShape,
                        color = if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceVariant,
                        contentColor = if (active) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurfaceVariant,
                        border = BorderStroke(1.dp, lineColor)
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Text(letters[i].uppercaseChar().toString(), style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Black)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun TrueFalseCard(question: LeisureQuestion.Rush, key: String, feedback: LeisureFeedback?, enabled: Boolean, onAnswer: (LeisureAnswer) -> Unit) {
    var drag by remember(key) { mutableFloatStateOf(0f) }
    val submit by rememberUpdatedState(onAnswer)
    val threshold = with(LocalDensity.current) { 72.dp.toPx() }
    val limit = with(LocalDensity.current) { 80.dp.toPx() }
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp)) {
        StudentOutlinedCard(Modifier.fillMaxWidth()
            .pointerInput(key, enabled) {
                if (!enabled) return@pointerInput
                detectHorizontalDragGestures(
                    onDragStart = { drag = 0f },
                    onDragCancel = { drag = 0f },
                    onDragEnd = {
                        val value = drag
                        drag = 0f
                        if (value > threshold) submit(LeisureAnswer.Truth(true))
                        else if (value < -threshold) submit(LeisureAnswer.Truth(false))
                    },
                    onHorizontalDrag = { change, amount -> change.consume(); drag += amount }
                )
            }.graphicsLayer { translationX = drag.coerceIn(-limit, limit) }) {
            Column(Modifier.fillMaxWidth().padding(vertical = 32.dp, horizontal = 20.dp),
                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(18.dp)) {
                Text(question.target.word, style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Black)
                HorizontalDivider()
                Text(question.shownMeaning, style = MaterialTheme.typography.headlineSmall, textAlign = TextAlign.Center)
            }
        }
        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                OutlinedButton(onClick = { onAnswer(LeisureAnswer.Truth(false)) }, enabled = enabled, modifier = Modifier.weight(1f)) {
                    Icon(Icons.Rounded.Close, null); Spacer(Modifier.width(4.dp)); Text("خطأ ←")
                }
                Button(onClick = { onAnswer(LeisureAnswer.Truth(true)) }, enabled = enabled, modifier = Modifier.weight(1f)) {
                    Text("صح →"); Spacer(Modifier.width(4.dp)); Icon(Icons.Rounded.Check, null)
                }
            }
        }
        if (feedback != null) {
            Text("${question.target.word} — ${question.target.meaningAr}", fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.primary, textAlign = TextAlign.Center)
        }
    }
}

@Composable
private fun LeisureResults(progress: LeisureProgress, saved: Boolean?, onReplay: () -> Unit, onBack: () -> Unit) {
    Column(Modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
        Icon(Icons.Rounded.EmojiEvents, null, modifier = Modifier.size(70.dp), tint = MaterialTheme.colorScheme.primary)
        Text("اكتملت الجولة", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Black)
        Spacer(Modifier.height(12.dp))
        Text("${progress.correct} / ${progress.questions.size} إجابة صحيحة", style = MaterialTheme.typography.titleLarge)
        if (progress.mode == LeisureMode.RUSH) {
            Text("أطول سلسلة: ${progress.bestStreak}")
            Text("${progress.practicePoints} نقطة تدريب محلية")
        }
        if (saved == false) Text("تعذر حفظ سجل الجولة على هذا الجهاز.", color = MaterialTheme.colorScheme.error)
        Spacer(Modifier.height(16.dp))
        Button(onClick = onReplay, modifier = Modifier.fillMaxWidth()) { Text("جولة جديدة") }
        TextButton(onClick = onBack) { Text("رجوع") }
    }
}

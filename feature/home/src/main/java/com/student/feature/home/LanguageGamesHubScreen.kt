@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package com.student.feature.home

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.BorderStroke
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.student.core.data.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.Locale

private enum class LanguageGameMode(
    val feature: StudentFeature, val title: String, val subtitle: String,
    val icon: ImageVector, val needsSpeech: Boolean = false
) {
    GUESS(StudentFeature.GUESS_GAME, "Smart Guess", "تخمين من صورة أو تعريف", Icons.Rounded.Lightbulb),
    DUEL(StudentFeature.WORD_DUEL, "Word Duel", "تحدّي مع بوت أو صديق", Icons.Rounded.EmojiEvents),
    CONTEXT(StudentFeature.CONTEXT_RUN, "Context Speed Run", "أكمل الجملة الصحيحة خلال 15 ثانية", Icons.Rounded.Timer),
    LISTEN(StudentFeature.LISTEN_SPELL, "Listen & Spell", "استمع ورتّب حروف الكلمة", Icons.Rounded.Headphones, true)
}

private fun LanguageGameMode.visible(manager: StudentFeatureManager?): Boolean =
    manager?.isVisible(feature) != false && (!needsSpeech || manager?.isVisible(StudentFeature.SPEECH) != false)

private fun LanguageGameMode.blockedBy(manager: StudentFeatureManager?): StudentFeature? = when {
    manager?.isActive(feature) == false -> feature
    needsSpeech && manager?.isActive(StudentFeature.SPEECH) == false -> StudentFeature.SPEECH
    else -> null
}

@Composable
fun LanguageGamesHubScreen(api: SupabaseApi, session: StudentSession, onOpenLeisure: (() -> Unit)? = null, onBack: () -> Unit) {
    val manager = LocalStudentFeatureManager.current
    if (manager != null && !manager.isActive(StudentFeature.GAME_HUB)) {
        Column(Modifier.fillMaxSize()) {
            LanguageGameTopBar("ألعاب اللغة", null, onBack)
            StudentFeatureUnavailableContent(manager, StudentFeature.GAME_HUB)
        }
        return
    }
    val context = LocalContext.current.applicationContext
    val practiceStore = remember(context, session.userId) { GamePracticeStore(context, session.userId) }
    var mode by remember { mutableStateOf<LanguageGameMode?>(null) }
    var gatedFeature by remember { mutableStateOf<StudentFeature?>(null) }
    var pendingMode by remember { mutableStateOf<LanguageGameMode?>(null) }
    var daily by remember { mutableStateOf<GamePracticeSummary?>(null) }
    var dailyError by remember { mutableStateOf(false) }
    var dailyRetry by remember { mutableIntStateOf(0) }
    val foreground = rememberLanguageGameForeground()

    fun openMode(next: LanguageGameMode) {
        if (!next.visible(manager)) return
        val blocked = next.blockedBy(manager)
        if (blocked != null) {
            pendingMode = next
            gatedFeature = blocked
        } else {
            pendingMode = null
            gatedFeature = null
            mode = next
        }
    }

    val selected = mode
    val selectedVisible = selected?.visible(manager) != false
    val selectedBlocked = selected?.blockedBy(manager)
    LaunchedEffect(selected, selectedVisible, selectedBlocked) {
        if (selected != null && (!selectedVisible || selectedBlocked != null)) {
            mode = null
            if (selectedVisible && selectedBlocked != null && manager?.isVisible(selectedBlocked) == true) {
                pendingMode = selected
                gatedFeature = selectedBlocked
            }
        }
    }
    val gate = gatedFeature
    val gateVisible = gate == null || manager?.isVisible(gate) != false
    LaunchedEffect(gateVisible) {
        if (!gateVisible) { gatedFeature = null; pendingMode = null }
    }
    if (gate != null && gateVisible && manager != null) {
        StudentFeatureGateDialog(manager, gate,
            onDismiss = { gatedFeature = null; pendingMode = null },
            onAvailable = {
                gatedFeature = null
                val next = pendingMode
                pendingMode = null
                next?.let { openMode(it) }
            })
    }
    BackHandler(enabled = selected != null) { mode = null }
    LaunchedEffect(mode, foreground, dailyRetry) {
        if (mode == null && foreground) {
            dailyError = false
            daily = null
            try {
                daily = practiceStore.today()
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (_: Exception) {
                daily = null
                dailyError = true
            }
        }
    }

    if (selected != null && selectedVisible && selectedBlocked == null) {
        when (selected) {
            LanguageGameMode.GUESS -> SmartGuessGameScreen(api, session) { mode = null }
            LanguageGameMode.DUEL -> WordDuelScreen(api, session) { mode = null }
            LanguageGameMode.CONTEXT -> ContextSpeedRunScreen(session) { mode = null }
            LanguageGameMode.LISTEN -> ListenAndSpellScreen(session) { mode = null }
        }
        return
    }

    val visibleModes = LanguageGameMode.values().filter { it.visible(manager) }
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        LanguageGameTopBar("ألعاب اللغة", "تدرّب وتقدّم بأسلوب ممتع", onBack)
        LazyVerticalGrid(
            columns = GridCells.Adaptive(150.dp),
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(StudentDimens.ScreenPadding),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            item(span = { GridItemSpan(maxLineSpan) }) {
                Surface(
                    shape = MaterialTheme.shapes.large,
                    color = MaterialTheme.colorScheme.primaryContainer,
                    contentColor = MaterialTheme.colorScheme.onPrimaryContainer
                ) {
                    Column(Modifier.fillMaxWidth().padding(18.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Rounded.AutoAwesome, null, modifier = Modifier.size(28.dp))
                            Spacer(Modifier.width(10.dp))
                            Text("تدريب اليوم", style = MaterialTheme.typography.titleLarge)
                        }
                        Text("تدريب مجاني • Oxford 5000",
                            style = MaterialTheme.typography.bodyMedium)
                        HorizontalDivider(color = MaterialTheme.colorScheme.onPrimaryContainer.copy(alpha = .16f))
                        Text("السجل محفوظ على الجهاز", style = MaterialTheme.typography.labelMedium)
                        val summary = daily
                        when {
                            summary != null -> Row(horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                                Column {
                                    Text(summary.completed.toString(), style = MaterialTheme.typography.headlineSmall)
                                    Text("ألعاب مكتملة", style = MaterialTheme.typography.labelSmall)
                                }
                                Column {
                                    Text("${summary.correct} / ${summary.answered}", style = MaterialTheme.typography.headlineSmall)
                                    Text("إجابات صحيحة", style = MaterialTheme.typography.labelSmall)
                                }
                            }
                            dailyError -> TextButton(onClick = { dailyRetry++ }) { Text("تعذر قراءة سجل التدريب، إعادة المحاولة") }
                            else -> CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp,
                                color = MaterialTheme.colorScheme.onPrimaryContainer)
                        }
                        Text("لا يشمل مكافآت أو مهام الخادم.", style = MaterialTheme.typography.labelSmall)
                    }
                }
            }
            items(visibleModes, key = { it.name }) { game ->
                val blocked = game.blockedBy(manager)
                val status = if (blocked == null) "مجاني" else
                    if (manager?.effectiveStatus(blocked) == FeatureAvailability.SCHEDULED) "مجدولة" else "سيتوفر قريبًا"
                LanguageModeCard(game, status) { openMode(game) }
            }
            if (onOpenLeisure != null && manager?.isVisible(StudentFeature.LEISURE_HUB) != false) item(span = { GridItemSpan(maxLineSpan) }) {
                StudentOutlinedCard(Modifier.fillMaxWidth().clickable(onClick = onOpenLeisure)) {
                    Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Icon(Icons.Rounded.Extension, null, tint = MaterialTheme.colorScheme.primary)
                        Column(Modifier.weight(1f)) {
                            Text(manager?.label(StudentFeature.LEISURE_HUB, "التسلية التعليمية") ?: "التسلية التعليمية", fontWeight = FontWeight.Bold)
                            Text(manager?.detail(StudentFeature.LEISURE_HUB, "ألعاب مجانية بدون إنترنت") ?: "ألعاب مجانية بدون إنترنت", style = MaterialTheme.typography.bodySmall)
                        }
                        Icon(Icons.Rounded.ChevronRight, null)
                    }
                }
            }
            if (visibleModes.isEmpty() && (onOpenLeisure == null || manager?.isVisible(StudentFeature.LEISURE_HUB) == false)) item(span = { GridItemSpan(maxLineSpan) }) {
                StudentOutlinedCard(Modifier.fillMaxWidth()) {
                    Text("لا توجد ألعاب متاحة حاليًا.", Modifier.padding(18.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }
}

@Composable
private fun LanguageModeCard(mode: LanguageGameMode, status: String, onClick: () -> Unit) {
    val manager = LocalStudentFeatureManager.current
    val primary = mode == LanguageGameMode.GUESS || mode == LanguageGameMode.CONTEXT
    val colors = MaterialTheme.colorScheme
    Surface(
        modifier = Modifier.fillMaxWidth().heightIn(min = 170.dp).clip(MaterialTheme.shapes.medium).clickable(onClick = onClick),
        shape = MaterialTheme.shapes.medium, color = colors.surface, contentColor = colors.onSurface,
        border = BorderStroke(StudentDimens.Hairline, colors.outlineVariant),
        shadowElevation = StudentDimens.SoftElevation
    ) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(9.dp)) {
            Surface(shape = MaterialTheme.shapes.small,
                color = if (primary) colors.primaryContainer else colors.secondaryContainer,
                contentColor = if (primary) colors.onPrimaryContainer else colors.onSecondaryContainer) {
                Box(Modifier.size(50.dp), contentAlignment = Alignment.Center) {
                    Icon(mode.icon, contentDescription = null, modifier = Modifier.size(26.dp))
                }
            }
            Text(manager?.label(mode.feature, mode.title) ?: mode.title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
            val detail = manager?.detail(mode.feature, mode.subtitle) ?: mode.subtitle
            if (detail.isNotBlank()) Text(detail, style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
            Text(status, style = MaterialTheme.typography.labelMedium,
                color = if (status == "مجاني") colors.primary else colors.onSurfaceVariant)
        }
    }
}
    
@Composable
private fun LanguageGameTopBar(title: String, subtitle: String?, onBack: () -> Unit) {
    Surface(color = MaterialTheme.colorScheme.surface, contentColor = MaterialTheme.colorScheme.onSurface,
        tonalElevation = StudentDimens.SoftElevation) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onBack) { Icon(Icons.Rounded.ArrowBack, contentDescription = "رجوع") }
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.titleLarge)
                subtitle?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            }
        }
    }
}

@Composable
private fun rememberLanguageGameForeground(): Boolean {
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

private data class LanguageRoundLoad<T>(val rounds: List<T>?, val error: String?, val retry: () -> Unit)

/** Vocabulary is loaded once from the shared local source and shuffled off the UI thread. */
@Composable
private fun <T> rememberLanguageRounds(runKey: Int, makeRounds: (List<GameVocabularyWord>) -> List<T>): LanguageRoundLoad<T> {
    val context = LocalContext.current.applicationContext
    var words by remember(context) { mutableStateOf<List<GameVocabularyWord>?>(null) }
    var readError by remember(context) { mutableStateOf<String?>(null) }
    var retry by remember(context) { mutableIntStateOf(0) }
    var rounds by remember(words, runKey, retry) { mutableStateOf<List<T>?>(null) }
    var roundError by remember(words, runKey, retry) { mutableStateOf<String?>(null) }
    LaunchedEffect(context, retry) {
        readError = null
        words = null
        try {
            words = loadGameVocabulary(context)
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (_: Exception) {
            readError = "تعذر قراءة المفردات المحفوظة على الجهاز."
        }
    }
    LaunchedEffect(words, runKey, retry) {
        val source = words ?: return@LaunchedEffect
        try {
            rounds = withContext(Dispatchers.Default) { makeRounds(source) }
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (_: Exception) {
            roundError = "تعذر إعداد جولة من المفردات المحلية."
        }
    }
    return LanguageRoundLoad(rounds, readError ?: roundError) { retry++ }
}

@Composable
private fun LanguageRoundCountdown(clock: LanguageRoundClock, foreground: Boolean, finished: Boolean, onTimeout: () -> Unit) {
    val latestTimeout by rememberUpdatedState(onTimeout)
    LaunchedEffect(clock, clock.started, foreground, finished) {
        if (!foreground || finished) {
            clock.pause()
            return@LaunchedEffect
        }
        if (!clock.started) return@LaunchedEffect
        clock.resume()
        while (true) {
            val remaining = clock.tick()
            if (remaining <= 0) {
                clock.pause()
                latestTimeout()
                break
            }
            delay(minOf(200L, remaining))
        }
    }
}

@Composable
private fun LanguageRoundHeader(index: Int, total: Int, score: Int, clock: LanguageRoundClock) {
    val remaining = clock.remainingMillis
    val colors = MaterialTheme.colorScheme
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Text("الجولة ${index + 1} / $total", style = MaterialTheme.typography.titleMedium)
            Surface(shape = CircleShape, color = colors.primaryContainer, contentColor = colors.onPrimaryContainer) {
                Text("الصحيحة: $score", Modifier.padding(horizontal = 10.dp, vertical = 5.dp), style = MaterialTheme.typography.labelMedium)
            }
            Text(if (clock.started) "${(remaining + 999L) / 1000L} ث" else "15 ث",
                style = MaterialTheme.typography.titleMedium,
                color = if (remaining <= 4_000L) colors.error else colors.onSurface)
        }
        LinearProgressIndicator(progress = { remaining.toFloat() / LANGUAGE_GAME_ROUND_MS.toFloat() },
            modifier = Modifier.fillMaxWidth().height(7.dp).clip(CircleShape),
            color = if (remaining <= 4_000L) colors.error else colors.primary,
            trackColor = colors.surfaceVariant)
    }
}

@Composable
private fun LanguageGameLoading(error: String?, empty: Boolean, retry: () -> Unit) {
    Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
        if (error == null && !empty) CircularProgressIndicator()
        else StudentOutlinedCard(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(18.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Icon(Icons.Rounded.Info, contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(32.dp))
                Text(error ?: "لا تتوفر بيانات حقيقية كافية لهذه الجولة.", style = MaterialTheme.typography.bodyMedium)
                OutlinedButton(onClick = retry) { Text("إعادة المحاولة") }
            }
        }
    }
}

@Composable
private fun LanguageGameSummary(
    mode: String, total: Int, progress: LanguageRunProgress, session: StudentSession,
    onRestart: () -> Unit, onBack: () -> Unit
) {
    val context = LocalContext.current.applicationContext
    val store = remember(context, session.userId) { GamePracticeStore(context, session.userId) }
    var saved by remember(progress.gameId) { mutableStateOf<Boolean?>(null) }
    var retry by remember(progress.gameId) { mutableIntStateOf(0) }
    LaunchedEffect(progress.gameId, retry) {
        saved = null
        try {
            saved = store.recordCompleted(mode, progress.gameId, progress.correct, total).isSuccess
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (_: Exception) {
            saved = false
        }
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(StudentDimens.ScreenPadding),
        verticalArrangement = Arrangement.spacedBy(12.dp)) {
        StudentOutlinedCard(Modifier.fillMaxWidth()) {
            Column(Modifier.fillMaxWidth().padding(22.dp), horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Surface(shape = CircleShape, color = MaterialTheme.colorScheme.primaryContainer,
                    contentColor = MaterialTheme.colorScheme.onPrimaryContainer) {
                    Box(Modifier.size(72.dp), contentAlignment = Alignment.Center) {
                        Icon(Icons.Rounded.EmojiEvents, null, modifier = Modifier.size(42.dp))
                    }
                }
                Text("اكتملت الجولة", style = MaterialTheme.typography.headlineSmall)
                Text("${progress.correct} / $total", style = MaterialTheme.typography.displaySmall,
                    color = MaterialTheme.colorScheme.primary)
                Text("إجابات صحيحة • ${total - progress.correct} غير صحيحة")
                if (progress.reviewSaved > 0) Text("حُفظت ${progress.reviewSaved} كلمة للمراجعة المحلية.",
                    color = MaterialTheme.colorScheme.tertiary, style = MaterialTheme.typography.bodySmall)
                Text(when (saved) {
                    true -> "سُجلت اللعبة في تدريب اليوم على هذا الجهاز."
                    false -> "تعذر حفظ سجل التدريب المحلي."
                    null -> "جارٍ حفظ سجل التدريب المحلي..."
                }, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                if (saved == false) TextButton(onClick = { retry++ }) { Text("إعادة حفظ التدريب") }
            }
        }
        Button(onClick = onRestart, enabled = saved != null, modifier = Modifier.fillMaxWidth()) { Text("جولة جديدة") }
        OutlinedButton(onClick = onBack, modifier = Modifier.fillMaxWidth()) { Text("العودة إلى الألعاب") }
    }
}

@Composable
private fun LanguageFeedback(answer: LanguageRoundAnswer, target: GameVocabularyWord) {
    val colors = MaterialTheme.colorScheme
    Surface(shape = MaterialTheme.shapes.medium,
        color = if (answer.correct) colors.tertiaryContainer else colors.errorContainer,
        contentColor = if (answer.correct) colors.onTertiaryContainer else colors.onErrorContainer) {
        Column(Modifier.fillMaxWidth().padding(13.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(if (answer.correct) Icons.Rounded.CheckCircle else Icons.Rounded.Info, null)
                Spacer(Modifier.width(7.dp))
                Text(if (answer.correct) "إجابة صحيحة" else if (answer.timedOut) "انتهت المهلة" else "إجابة غير صحيحة",
                    style = MaterialTheme.typography.titleMedium)
            }
            Text(target.word + if (target.meaningAr.isNotBlank()) " — " + target.meaningAr else "",
                style = MaterialTheme.typography.bodyMedium)
        }
    }
}

@Composable
private fun ContextSpeedRunScreen(session: StudentSession, onBack: () -> Unit) {
    val context = LocalContext.current.applicationContext
    val reviewStore = remember(context, session.userId) { GameReviewStore(context, session.userId) }
    val scope = rememberCoroutineScope()
    var runKey by remember { mutableIntStateOf(0) }
    val progress = remember(runKey) { LanguageRunProgress() }
    val load = rememberLanguageRounds(runKey) { contextRunRounds(it) }
    val rounds = load.rounds
    val foreground = rememberLanguageGameForeground()
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        LanguageGameTopBar("Context Speed Run", "اختر الكلمة التي تكمل المثال", onBack)
        if (rounds == null || rounds.isEmpty()) {
            LanguageGameLoading(load.error, rounds?.isEmpty() == true, load.retry)
        } else if (progress.index >= rounds.size) {
            LanguageGameSummary("context_run", rounds.size, progress, session, onRestart = { runKey++ }, onBack = onBack)
        } else {
            val question = rounds[progress.index]
            val example = maskedGameExample(question.target)
            if (example == null) {
                LanguageGameLoading("هذا المثال غير صالح للسؤال؛ لا نعرض أمثلة بديلة غير موثوقة.", true, { runKey++ })
            } else {
                val clock = remember(runKey, progress.index) { LanguageRoundClock(autoStart = true) }

                fun finish(option: Int?, timeout: Boolean = false) {
                    val expired = timeout || clock.expired()
                    val response = LanguageRoundAnswer(!expired && option == question.correctIndex,
                        timedOut = expired, selectedOption = option.takeUnless { expired })
                    if (progress.finish(response)) {
                        clock.pause()
                        if (!response.correct) scope.launch {
                            if (reviewStore.add(question.target).isSuccess) progress.markReviewSaved()
                        }
                    }
                }

                val feedback = progress.feedback
                LanguageRoundCountdown(clock, foreground, feedback != null) { finish(null, timeout = true) }
                LaunchedEffect(feedback, foreground, progress.index) {
                    if (feedback != null && foreground) { delay(1800); progress.advance() }
                }
                Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(StudentDimens.ScreenPadding),
                    verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    LanguageRoundHeader(progress.index, rounds.size, progress.correct, clock)
                    StudentOutlinedCard(Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Text("اختر الكلمة المناسبة للسياق", style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.primary)
                            CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
                                Text(example, Modifier.fillMaxWidth(),
                                    style = MaterialTheme.typography.headlineSmall.copy(textDirection = TextDirection.Ltr))
                            }
                            if (question.target.level.isNotBlank()) Text(question.target.level,
                                color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
                        }
                    }
                    question.choices.forEachIndexed { index, choice ->
                        val colors = MaterialTheme.colorScheme
                        val correctChoice = feedback != null && index == question.correctIndex
                        val wrongChoice = feedback?.let { it.selectedOption == index && !it.correct } == true
                        Surface(
                            modifier = Modifier.fillMaxWidth().clip(MaterialTheme.shapes.small)
                                .clickable(enabled = feedback == null && foreground) { finish(index) },
                            shape = MaterialTheme.shapes.small,
                            color = when {
                                correctChoice -> colors.tertiaryContainer
                                wrongChoice -> colors.errorContainer
                                else -> colors.surface
                            },
                            contentColor = when {
                                correctChoice -> colors.onTertiaryContainer
                                wrongChoice -> colors.onErrorContainer
                                else -> colors.onSurface
                            },
                            border = BorderStroke(StudentDimens.Hairline, colors.outlineVariant)
                        ) {
                            Text(choice, Modifier.fillMaxWidth().padding(15.dp),
                                style = MaterialTheme.typography.titleMedium.copy(textDirection = TextDirection.Ltr))
                        }
                    }
                    feedback?.let { LanguageFeedback(it, question.target) }
                }
            }
        }
    }
}

@Composable
private fun ListenAndSpellScreen(session: StudentSession, onBack: () -> Unit) {
    val context = LocalContext.current.applicationContext
    val reviewStore = remember(context, session.userId) { GameReviewStore(context, session.userId) }
    val speech = rememberStudentSpeechController()
    val foreground = rememberLanguageGameForeground()
    val scope = rememberCoroutineScope()
    var runKey by remember { mutableIntStateOf(0) }
    val progress = remember(runKey) { LanguageRunProgress() }
    val load = rememberLanguageRounds(runKey) { listenSpellingRounds(it) }
    val rounds = load.rounds
    LaunchedEffect(foreground) { if (!foreground) speech.stop() }

    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        LanguageGameTopBar("Listen & Spell", "استمع ثم رتّب الحروف", onBack)
        if (rounds == null || rounds.isEmpty()) {
            LanguageGameLoading(load.error, rounds?.isEmpty() == true, load.retry)
        } else if (progress.index >= rounds.size) {
            LanguageGameSummary("listen_spell", rounds.size, progress, session,
                onRestart = { runKey++ }, onBack = onBack)
        } else {
            val round = rounds[progress.index]
            val clock = remember(runKey, progress.index) { LanguageRoundClock(autoStart = false) }
            var selection by remember(runKey, progress.index) { mutableStateOf<List<Int>>(emptyList()) }
            var audioMessage by remember(runKey, progress.index) { mutableStateOf<String?>(null) }
            val expected = round.target.word.lowercase(Locale.ROOT)
            val feedback = progress.feedback

            fun finish(timeout: Boolean = false) {
                val expired = timeout || clock.expired()
                val spelling = selection.joinToString("") { round.shuffledLetters[it].toString() }
                val response = LanguageRoundAnswer(!expired && spelling == expected, timedOut = expired)
                if (progress.finish(response)) {
                    clock.pause()
                    speech.stop()
                    if (!response.correct) scope.launch {
                        if (reviewStore.add(round.target).isSuccess) progress.markReviewSaved()
                    }
                }
            }

            fun play(accent: String) {
                if (feedback != null || !foreground) return
                if (clock.expired()) { finish(timeout = true); return }
                if (speech.speakOffline(round.target.word, accent)) {
                    audioMessage = null
                    // A replay never restarts or extends the timer.
                    clock.start()
                } else {
                    val accentName = if (accent == "british") "البريطاني" else "الأمريكي"
                    audioMessage = "تعذر تشغيل الصوت $accentName دون اتصال. ثبّت صوت الإنجليزية المناسب في إعدادات النطق بالجهاز أو جرّب اللهجة الأخرى."
                }
            }

            LanguageRoundCountdown(clock, foreground, feedback != null) { finish(timeout = true) }
            LaunchedEffect(feedback, foreground, progress.index) {
                if (feedback != null && foreground) { delay(1800); progress.advance() }
            }
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(StudentDimens.ScreenPadding),
                verticalArrangement = Arrangement.spacedBy(12.dp)) {
                LanguageRoundHeader(progress.index, rounds.size, progress.correct, clock)
                StudentOutlinedCard(Modifier.fillMaxWidth()) {
                    Column(Modifier.fillMaxWidth().padding(16.dp), horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(11.dp)) {
                        Icon(Icons.Rounded.VolumeUp, null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(45.dp))
                        Text("اختر صوتًا للاستماع إلى الكلمة", style = MaterialTheme.typography.titleMedium)
                        Text(if (!clock.started) "تبدأ مهلة 15 ثانية بعد أول طلب تشغيل ناجح." else "يمكنك إعادة الاستماع دون تمديد المهلة.",
                            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedButton(onClick = { play("american") }, modifier = Modifier.weight(1f),
                                enabled = foreground && speech.isReady && feedback == null) { Text("🇺🇸 أمريكي") }
                            OutlinedButton(onClick = { play("british") }, modifier = Modifier.weight(1f),
                                enabled = foreground && speech.isReady && feedback == null) { Text("🇬🇧 بريطاني") }
                        }
                        if (speech.initializationFailed) Text("محرك النطق غير متاح على هذا الجهاز.",
                            color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                        else if (!speech.isReady) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                        audioMessage?.let { Text(it, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall) }
                    }
                }
                val enabled = clock.started && feedback == null && foreground
                CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
                    StudentOutlinedCard(Modifier.fillMaxWidth()) {
                        Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            Text("ترتيب الحروف", style = MaterialTheme.typography.titleSmall)
                            FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(5.dp),
                                verticalArrangement = Arrangement.spacedBy(5.dp)) {
                                repeat(round.shuffledLetters.size) { position ->
                                    val tile = selection.getOrNull(position)
                                    Surface(
                                        modifier = Modifier.size(38.dp).clip(MaterialTheme.shapes.small)
                                            .clickable(enabled = enabled && tile != null) {
                                                selection = selection.filterIndexed { index, _ -> index != position }
                                            },
                                        shape = MaterialTheme.shapes.small,
                                        color = if (tile != null) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceVariant,
                                        contentColor = if (tile != null) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.onSurfaceVariant
                                    ) {
                                        Box(contentAlignment = Alignment.Center) {
                                            Text(tile?.let { round.shuffledLetters[it].uppercaseChar().toString() } ?: "_",
                                                style = MaterialTheme.typography.titleLarge)
                                        }
                                    }
                                }
                            }
                            FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                round.shuffledLetters.forEachIndexed { index, letter ->
                                    val used = index in selection
                                    Surface(
                                        modifier = Modifier.size(45.dp).clip(MaterialTheme.shapes.small)
                                            .clickable(enabled = enabled && !used) {
                                                if (selection.size < round.shuffledLetters.size) selection = selection + index
                                            },
                                        shape = MaterialTheme.shapes.small,
                                        color = if (used) MaterialTheme.colorScheme.surfaceVariant else MaterialTheme.colorScheme.secondaryContainer,
                                        contentColor = if (used) MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = .55f) else MaterialTheme.colorScheme.onSecondaryContainer
                                    ) {
                                        Box(contentAlignment = Alignment.Center) {
                                            Text(letter.uppercaseChar().toString(), style = MaterialTheme.typography.titleLarge)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = { selection = emptyList() }, enabled = enabled && selection.isNotEmpty(),
                        modifier = Modifier.weight(1f)) { Text("مسح الترتيب") }
                    Button(onClick = { finish() }, enabled = enabled && selection.size == round.shuffledLetters.size,
                        modifier = Modifier.weight(1f)) { Text("تحقّق") }
                }
                feedback?.let { LanguageFeedback(it, round.target) }
            }
        }
    }
}

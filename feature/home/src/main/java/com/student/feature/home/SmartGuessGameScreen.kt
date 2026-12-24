package com.student.feature.home

import android.os.SystemClock
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ArrowBack
import androidx.compose.material.icons.rounded.BookmarkBorder
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ImageSearch
import androidx.compose.material.icons.rounded.Info
import androidx.compose.material.icons.rounded.Lightbulb
import androidx.compose.material.icons.rounded.MenuBook
import androidx.compose.material.icons.rounded.Replay
import androidx.compose.material.icons.rounded.Timer
import androidx.compose.material.icons.rounded.Translate
import androidx.compose.material.icons.rounded.VolumeUp
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.student.core.data.*
import kotlinx.coroutines.*
import java.util.UUID
import kotlin.math.ceil
import kotlin.random.Random

private enum class GuessPhase { PREPARING, ANSWERING, FEEDBACK, COMPLETE }
private data class GuessAnswer(val question: GameVocabularyQuestion, val selected: Int?) {
    val correct: Boolean get() = selected == question.correctIndex
}
private data class GuessPracticeGame(
    val id: String,
    val questions: List<GameVocabularyQuestion>,
    val index: Int = 0,
    val phase: GuessPhase = GuessPhase.PREPARING,
    val answers: List<GuessAnswer> = emptyList(),
    val fiftyUsed: Boolean = false,
    val translationUsed: Boolean = false,
    val removed: Set<Int> = emptySet(),
    val translationShown: Boolean = false
) {
    val current: GameVocabularyQuestion get() = questions[index]
    val score: Int get() = answers.count { it.correct }

    fun answer(choice: Int?): GuessPracticeGame {
        if (phase != GuessPhase.ANSWERING ||
            (choice != null && (choice !in current.choices.indices || choice in removed))) return this
        return copy(answers = answers + GuessAnswer(current, choice), phase = GuessPhase.FEEDBACK)
    }
    fun next(): GuessPracticeGame {
        if (phase != GuessPhase.FEEDBACK) return this
        return if (index == questions.lastIndex) copy(phase = GuessPhase.COMPLETE)
        else copy(index = index + 1, phase = GuessPhase.PREPARING, removed = emptySet(), translationShown = false)
    }
    fun helpFifty(): GuessPracticeGame {
        if (phase != GuessPhase.ANSWERING || fiftyUsed) return this
        val hide = current.choices.indices.filter { it != current.correctIndex }.shuffled(Random.Default).take(2).toSet()
        return copy(fiftyUsed = true, removed = hide)
    }
    fun helpTranslation(): GuessPracticeGame =
        if (phase == GuessPhase.ANSWERING && !translationUsed) copy(translationUsed = true, translationShown = true)
        else this
}

private val GuessDarkScheme = darkColorScheme(
    primary = Color(0xFF88B6FF),
    onPrimary = Color(0xFF0A2547),
    background = Color(0xFF101820),
    onBackground = Color(0xFFEAF1F8),
    surface = Color(0xFF1C2835),
    onSurface = Color(0xFFEAF1F8),
    surfaceVariant = Color(0xFF243648),
    outline = Color(0xFF5D7990),
    error = Color(0xFFFFB4AB)
)

@Composable
internal fun rememberGuessForeground(): Boolean {
    val owner = LocalLifecycleOwner.current
    var foreground by remember(owner) {
        mutableStateOf(owner.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED))
    }
    DisposableEffect(owner) {
        val observer = LifecycleEventObserver { source, _ ->
            foreground = source.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)
        }
        owner.lifecycle.addObserver(observer)
        onDispose { owner.lifecycle.removeObserver(observer) }
    }
    return foreground
}

@Composable
fun SmartGuessGameScreen(api: SupabaseApi, session: StudentSession, onBack: () -> Unit) {
    val manager = LocalStudentFeatureManager.current
    if (manager != null && !manager.isVisible(StudentFeature.GUESS_GAME)) {
        LaunchedEffect(manager) { onBack() }
        return
    }
    if (manager != null && !manager.isActive(StudentFeature.GUESS_GAME)) {
        StudentFeatureGateDialog(manager, StudentFeature.GUESS_GAME, onDismiss = onBack, onAvailable = {})
        return
    }
    MaterialTheme(colorScheme = GuessDarkScheme) {
        SmartGuessBody(api, session, onBack)
    }
}

@Composable
private fun SmartGuessBody(api: SupabaseApi, session: StudentSession, onBack: () -> Unit) {
    val context = LocalContext.current
    val app = context.applicationContext
    val scope = rememberCoroutineScope()
    val manager = LocalStudentFeatureManager.current
    val foreground = rememberGuessForeground()
    val speech = rememberStudentSpeechController()
    val review = remember(app, session.userId) { GameReviewStore(app, session.userId) }
    val practice = remember(app, session.userId) { GamePracticeStore(app, session.userId) }
    var words by remember { mutableStateOf<List<GameVocabularyWord>>(emptyList()) }
    var loadingWords by remember { mutableStateOf(true) }
    var preparingGame by remember { mutableStateOf(false) }
    var game by remember { mutableStateOf<GuessPracticeGame?>(null) }
    var photo by remember { mutableStateOf<GameVisualPhoto?>(null) }
    var visualEnabled by remember { mutableStateOf(true) }
    var remainingMillis by remember { mutableLongStateOf(15_000L) }
    val remainingSeconds by remember { derivedStateOf { ceil(remainingMillis / 1000.0).toInt() } }
    var reviewOpen by remember { mutableStateOf(false) }
    var reviewWords by remember { mutableStateOf<List<GameVocabularyWord>>(emptyList()) }
    var creditPhoto by remember { mutableStateOf<GameVisualPhoto?>(null) }
    var showSources by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }

    // Financial endpoints are never called in the default/free configuration.
    // The independently hidden flag + all global controls + a read-only server
    // readiness check must explicitly allow the optional future reward mode.
    val rewardFlags = manager != null &&
        manager.isActive(StudentFeature.GAME_HUB) &&
        manager.isActive(StudentFeature.GUESS_GAME) &&
        manager.isActive(StudentFeature.DIAMONDS) &&
        manager.isActive(StudentFeature.GUESS_GAME_DIAMONDS)
    var paidStatus by remember { mutableStateOf<OxfordGamePaidStatus?>(null) }
    var paidOpen by remember { mutableStateOf(false) }
    var paidConfirm by remember { mutableStateOf(false) }
    var paidCheck by remember { mutableIntStateOf(0) }

    LaunchedEffect(rewardFlags, session.userId, paidCheck) {
        paidStatus = null
        if (rewardFlags) {
            paidStatus = runCatching {
                withContext(Dispatchers.IO) { api.oxfordGamePaidStatus(session) }.getOrNull()
            }.getOrNull()?.takeIf { it.available }
        } else {
            paidOpen = false
            paidConfirm = false
        }
    }

    LaunchedEffect(Unit) {
        words = loadGameVocabulary(app)
        reviewWords = review.list()
        loadingWords = false
        if (words.isEmpty()) message = "تعذر تحميل قاموس الكلمات المحلي."
    }
    LaunchedEffect(message) {
        if (message != null) {
            delay(3500L)
            message = null
        }
    }

    val gameId = game?.id
    val gameIndex = game?.index
    val visuals = remember(gameId) { GameVisualCues(app) }

    fun startPractice() {
        if (preparingGame || loadingWords || words.isEmpty()) return
        scope.launch {
            preparingGame = true
            try {
                val questions = withContext(Dispatchers.Default) { visualGuessQuestions(words, 10, visualEnabled) }
                if (questions.size < 10) {
                    message = "لا توجد عشر كلمات مؤهلة بتعريفات حقيقية في القاموس الحالي."
                    return@launch
                }
                speech.stop()
                game = GuessPracticeGame(UUID.randomUUID().toString(), questions)
            } finally { preparingGame = false }
        }
    }

    // A click and a simultaneous timeout can only resolve the currently active
    // question once. No duplicate score, review entry, or completed game.
    fun submitChoice(selection: Int?) {
        val current = game ?: return
        val updated = current.answer(if (remainingMillis <= 0L) null else selection)
        if (updated === current) return
        game = updated
        val latest = updated.answers.last()
        if (!latest.correct) scope.launch {
            review.add(latest.question.target).onSuccess { reviewWords = review.list() }
                .onFailure { message = it.message ?: "تعذر حفظ كلمة المراجعة." }
        }
    }

    LaunchedEffect(gameId, gameIndex) {
        val current = game ?: return@LaunchedEffect
        photo = null
        creditPhoto = null
        remainingMillis = 15_000L
        val target = current.current.target
        if (visualEnabled && target.imageQuery != null) {
            // The timed wait and request have independent coroutine lifetimes.
            // A blocked endpoint never delays clue availability beyond 900ms.
            val pending = async { runCatching { visuals.get(target) }.getOrNull() }
            val actual = withTimeoutOrNull(900L) { pending.await() }
            if (actual == null) pending.cancel()
            if (game?.id == current.id && game?.index == current.index) photo = actual
        }
        if (game?.id == current.id && game?.index == current.index && game?.phase == GuessPhase.PREPARING) {
            game = game?.copy(phase = GuessPhase.ANSWERING)
        }

        // Preload at most the next concrete visual question; no abstract-word
        // network request and no full list download.
        if (visualEnabled) {
            val next = current.questions.getOrNull(current.index + 1)?.target
            if (next?.imageQuery != null) {
                delay(150L)
                runCatching { visuals.get(next) }
            }
        }
    }

    LaunchedEffect(gameId, gameIndex, game?.phase, foreground, creditPhoto != null, showSources) {
        if (game?.phase != GuessPhase.ANSWERING || !foreground || creditPhoto != null || showSources) return@LaunchedEffect
        var last = SystemClock.elapsedRealtime()
        while (isActive && remainingMillis > 0L && game?.phase == GuessPhase.ANSWERING) {
            delay(70L)
            val now = SystemClock.elapsedRealtime()
            remainingMillis = (remainingMillis - (now - last).coerceAtLeast(0L)).coerceAtLeast(0L)
            last = now
        }
        if (isActive && remainingMillis == 0L && game?.phase == GuessPhase.ANSWERING) submitChoice(null)
    }

    LaunchedEffect(gameId, game?.phase) {
        val done = game?.takeIf { it.phase == GuessPhase.COMPLETE } ?: return@LaunchedEffect
        practice.recordCompleted("guess_game", done.id, done.score, done.questions.size)
        reviewWords = review.list()
    }

    fun saveToGeneralReview(word: GameVocabularyWord) {
        scope.launch {
            review.add(word).onSuccess { reviewWords = review.list() }
            withContext(Dispatchers.IO) { api.rememberEnglishWord(session, word.word) }
                .onSuccess { message = "تمت إضافة الكلمة إلى مراجعة Student." }
                .onFailure { message = "تعذر مزامنة الكلمة. تبقى محفوظة في قائمة اللعبة المحلية." }
        }
    }

    fun back() {
        speech.stop()
        when {
            reviewOpen -> reviewOpen = false
            creditPhoto != null -> creditPhoto = null
            showSources -> showSources = false
            paidOpen -> { paidOpen = false; paidConfirm = false; paidCheck++ }
            game != null -> { game = null; photo = null }
            else -> onBack()
        }
    }
    BackHandler(onBack = ::back)

    if (paidOpen && rewardFlags) {
        OptionalPaidGuessScreen(api, session, onClose = { paidOpen = false; paidCheck++ })
        return
    }

    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Column(Modifier.fillMaxSize().padding(horizontal = 14.dp, vertical = 8.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = ::back) { Icon(Icons.Rounded.ArrowBack, "رجوع") }
                Column(Modifier.weight(1f)) {
                    Text("تحدي تخمين الكلمات", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Black)
                    Text("Visual & Definition Guess", style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.primary)
                }
                val playing = game?.phase == GuessPhase.PREPARING || game?.phase == GuessPhase.ANSWERING
                if (!playing) IconButton(onClick = { reviewOpen = true }) {
                    Icon(Icons.Rounded.BookmarkBorder, "كلمات المراجعة")
                }
                IconButton(onClick = { showSources = true }) { Icon(Icons.Rounded.Info, "مصادر الكلمات والصور") }
            }

            message?.let {
                Surface(Modifier.fillMaxWidth(), color = MaterialTheme.colorScheme.surfaceVariant,
                    shape = MaterialTheme.shapes.medium) { Text(it, Modifier.padding(9.dp)) }
            }

            when {
                loadingWords || preparingGame -> Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        CircularProgressIndicator()
                        Text(if (loadingWords) "جارٍ تحميل قاموس الكلمات…" else "جارٍ تجهيز عشر كلمات…")
                    }
                }
                game == null -> {
                    val definitionCount = remember(words) { words.count { !it.definition.isNullOrBlank() } }
                    Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()),
                        verticalArrangement = Arrangement.spacedBy(14.dp)) {
                        OutlinedCard(Modifier.fillMaxWidth()) {
                            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                Icon(Icons.Rounded.ImageSearch, null, tint = MaterialTheme.colorScheme.primary,
                                    modifier = Modifier.size(48.dp))
                                Text("خمّن الكلمة من صورة أو تعريف", style = MaterialTheme.typography.headlineSmall,
                                    fontWeight = FontWeight.Bold)
                                Text("10 أسئلة • 4 اختيارات • 15 ثانية لكل سؤال")
                                Text("تلميح 50/50 وترجمة مجانيان مرة واحدة لكل لعبة. راجع الكلمات التي أخطأت بها بعد الانتهاء.")
                                Text("تعريفات حقيقية متاحة: $definitionCount من قاموس الجهاز.",
                                    color = MaterialTheme.colorScheme.primary)
                                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                    Column(Modifier.weight(1f)) {
                                        Text("صور للكلمات المحسوسة")
                                        Text("عند تعذر الصورة يظهر التعريف الحقيقي تلقائيًا.", style = MaterialTheme.typography.bodySmall)
                                    }
                                    Switch(checked = visualEnabled, onCheckedChange = { visualEnabled = it })
                                }
                                Button(onClick = ::startPractice, enabled = words.isNotEmpty(),
                                    modifier = Modifier.fillMaxWidth()) { Text("ابدأ التدريب المجاني") }
                            }
                        }
                        OutlinedButton(onClick = { reviewOpen = true }, modifier = Modifier.fillMaxWidth()) {
                            Icon(Icons.Rounded.MenuBook, null)
                            Spacer(Modifier.width(8.dp)); Text("كلماتي للمراجعة (${reviewWords.size})")
                        }
                        paidStatus?.let { status ->
                            if (rewardFlags) OutlinedButton(
                                onClick = { paidConfirm = true }, modifier = Modifier.fillMaxWidth()
                            ) { Text("تحدي المكافآت الاختياري") }
                        }
                        Text("تعريفات وأمثلة WordNet 3.0. الصور عبر Openverse، دون اعتماد أو تأييد من Openverse.",
                            style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.outline)
                    }
                }
                game?.phase == GuessPhase.COMPLETE -> {
                    val done = game!!
                    LazyColumn(Modifier.weight(1f).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp),
                        contentPadding = PaddingValues(bottom = 16.dp)) {
                        item {
                            OutlinedCard(Modifier.fillMaxWidth()) {
                                Column(Modifier.padding(20.dp), horizontalAlignment = Alignment.CenterHorizontally,
                                    verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Icon(Icons.Rounded.CheckCircle, null, modifier = Modifier.size(54.dp),
                                        tint = MaterialTheme.colorScheme.primary)
                                    Text("${done.score} / ${done.questions.size}", fontSize = 40.sp,
                                        fontWeight = FontWeight.Black, color = MaterialTheme.colorScheme.primary)
                                    Text("انتهى التدريب", style = MaterialTheme.typography.titleLarge)
                                    Text("تقدم تعليمي محلي فقط.")
                                    Button(onClick = { game = null; startPractice() }, enabled = !preparingGame,
                                        modifier = Modifier.fillMaxWidth()) {
                                        Icon(Icons.Rounded.Replay, null); Spacer(Modifier.width(6.dp)); Text("لعبة جديدة")
                                    }
                                }
                            }
                        }
                        val wrong = done.answers.filterNot { it.correct }
                        item {
                            Text(if (wrong.isEmpty()) "لم تخطئ في أي كلمة!" else "راجع الكلمات التي أخطأت بها",
                                style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                        }
                        items(wrong, key = { gameWordKey(it.question.target.word) }) {
                            GuessReviewCard(it.question.target, speech, onSave = { saveToGeneralReview(it.question.target) })
                        }
                    }
                }
                else -> {
                    val active = game ?: return@Column
                    val question = active.current
                    val feedback = active.answers.lastOrNull()?.takeIf { active.phase == GuessPhase.FEEDBACK }
                    val selected = feedback?.selected
                    Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()),
                        verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically) {
                            Text("السؤال ${active.index + 1} / ${active.questions.size}", fontWeight = FontWeight.Bold)
                            Text("الصحيح: ${active.score}", color = MaterialTheme.colorScheme.primary)
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(Icons.Rounded.Timer, null, modifier = Modifier.size(19.dp))
                                Spacer(Modifier.width(4.dp))
                                Text("\u0024remainingSeconds ث", color = if (remainingSeconds <= 5) MaterialTheme.colorScheme.error
                                    else MaterialTheme.colorScheme.onSurface, fontWeight = FontWeight.Bold)
                            }
                        }
                        LinearProgressIndicator(progress = { remainingMillis / 15_000f },
                            modifier = Modifier.fillMaxWidth().height(6.dp),
                            color = if (remainingSeconds <= 5) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary)

                        OutlinedCard(Modifier.fillMaxWidth()) {
                            Column(Modifier.fillMaxWidth().padding(12.dp), horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                if (active.phase == GuessPhase.PREPARING) {
                                    CircularProgressIndicator(Modifier.size(28.dp), strokeWidth = 2.5.dp)
                                    Text("جارٍ تجهيز السؤال…")
                                } else {
                                    val currentPhoto = photo
                                    if (currentPhoto != null) {
                                        // The bitmap already decoded successfully; no placeholder,
                                        // fake URL or broken network image is rendered.
                                        Image(currentPhoto.bitmap.asImageBitmap(), "صورة تعليمية للتخمين",
                                            Modifier.fillMaxWidth().heightIn(min = 120.dp, max = 210.dp),
                                            contentScale = ContentScale.Fit)
                                        TextButton(onClick = { creditPhoto = currentPhoto }) {
                                            Text("مصدر الصورة • Openverse", fontSize = 11.sp)
                                        }
                                        Text("What is this?", style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center)
                                    } else {
                                        val definition = maskedGameDefinition(question.target)
                                        val example = maskedGameExample(question.target)
                                        Icon(Icons.Rounded.MenuBook, null, modifier = Modifier.size(30.dp),
                                            tint = MaterialTheme.colorScheme.primary)
                                        Text(if (definition != null) "Guess the word" else "Complete the example",
                                            style = MaterialTheme.typography.titleMedium)
                                        Text(definition ?: example.orEmpty(),
                                            style = MaterialTheme.typography.titleLarge.copy(textDirection = TextDirection.Content),
                                            textAlign = TextAlign.Center)
                                        if (definition != null && example != null && feedback != null) {
                                            Text(example, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center)
                                        }
                                    }
                                    Text("النوع: ${question.target.pos} • ${question.target.level}",
                                        style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.outline)
                                }
                            }
                        }

                        question.choices.chunked(2).forEachIndexed { rowIndex, row ->
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                row.forEachIndexed { col, choice ->
                                    val i = rowIndex * 2 + col
                                    val correctColor = Color(0xFF285B43)
                                    val wrongColor = Color(0xFF793A42)
                                    val color = when {
                                        feedback != null && i == question.correctIndex -> correctColor
                                        feedback != null && selected == i -> wrongColor
                                        else -> MaterialTheme.colorScheme.surface
                                    }
                                    OutlinedButton(
                                        onClick = { submitChoice(i) },
                                        enabled = active.phase == GuessPhase.ANSWERING && remainingMillis > 0L && i !in active.removed,
                                        modifier = Modifier.weight(1f).heightIn(min = 54.dp),
                                        colors = ButtonDefaults.outlinedButtonColors(
                                            containerColor = color,
                                            disabledContainerColor = color,
                                            disabledContentColor = if (i in active.removed) MaterialTheme.colorScheme.outline
                                                else MaterialTheme.colorScheme.onSurface
                                        )
                                    ) {
                                        Text(if (i in active.removed) "—" else choice,
                                            textAlign = TextAlign.Center, fontWeight = FontWeight.Bold,
                                            style = MaterialTheme.typography.bodyLarge.copy(textDirection = TextDirection.Content))
                                    }
                                }
                            }
                        }

                        if (active.phase == GuessPhase.ANSWERING) {
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                OutlinedButton(onClick = { game = game?.helpFifty() }, enabled = !active.fiftyUsed && remainingMillis > 0L,
                                    modifier = Modifier.weight(1f)) {
                                    Icon(Icons.Rounded.Lightbulb, null); Spacer(Modifier.width(4.dp)); Text("50/50")
                                }
                                OutlinedButton(onClick = { game = game?.helpTranslation() }, enabled = !active.translationUsed && remainingMillis > 0L,
                                    modifier = Modifier.weight(1f)) {
                                    Icon(Icons.Rounded.Translate, null); Spacer(Modifier.width(4.dp)); Text("ترجمة")
                                }
                            }
                            if (active.translationShown) Text("معاني الكلمة في القاموس: ${question.target.meaningAr}",
                                color = MaterialTheme.colorScheme.primary)
                        }
                        feedback?.let { result ->
                            val target = result.question.target
                            Card(Modifier.fillMaxWidth(), colors = CardDefaults.cardColors(
                                containerColor = if (result.correct) Color(0xFF214F3C) else Color(0xFF663138))) {
                                Column(Modifier.padding(13.dp), verticalArrangement = Arrangement.spacedBy(7.dp)) {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Icon(if (result.correct) Icons.Rounded.CheckCircle else Icons.Rounded.Close, null, tint = Color.White)
                                        Spacer(Modifier.width(7.dp))
                                        Text(if (result.correct) "إجابة صحيحة!" else if (result.selected == null) "انتهى الوقت." else "إجابة غير صحيحة.",
                                            color = Color.White, fontWeight = FontWeight.Bold)
                                    }
                                    Text(target.word, color = Color.White, style = MaterialTheme.typography.titleLarge)
                                    Text("معانيها في قاموس Student: ${target.meaningAr}", color = Color.White)
                                    target.definition?.let { Text(it, color = Color.White) }
                                    target.example?.let { Text(it, color = Color.White.copy(alpha = .88f)) }
                                    if (speech.isVisible) Row {
                                        TextButton(onClick = { speech.speak(target.word, "american", "normal") }) {
                                            Icon(Icons.Rounded.VolumeUp, null, tint = Color.White); Text(" US", color = Color.White)
                                        }
                                        TextButton(onClick = { speech.speak(target.word, "british", "normal") }) {
                                            Icon(Icons.Rounded.VolumeUp, null, tint = Color.White); Text(" UK", color = Color.White)
                                        }
                                    }
                                }
                            }
                            Button(onClick = { speech.stop(); game = game?.next() }, modifier = Modifier.fillMaxWidth()) {
                                Text(if (active.index == active.questions.lastIndex) "عرض النتيجة" else "السؤال التالي")
                            }
                        }
                    }
                }
            }
        }
    }

    if (reviewOpen) {
        AlertDialog(onDismissRequest = { reviewOpen = false }, title = { Text("مراجعة الكلمات") }, text = {
            if (reviewWords.isEmpty()) Text("ستظهر الكلمات التي لم تُجب عنها بشكل صحيح هنا.")
            else LazyColumn(Modifier.fillMaxWidth().heightIn(max = 420.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                items(reviewWords, key = { gameWordKey(it.word) }) { word ->
                    GuessReviewCard(word, speech, onSave = { saveToGeneralReview(word) },
                        onRemove = {
                            scope.launch {
                                review.remove(word.word).onSuccess { reviewWords = review.list() }
                                    .onFailure { message = it.message ?: "تعذر الحذف." }
                            }
                        })
                }
            }
        }, confirmButton = { TextButton(onClick = { reviewOpen = false }) { Text("إغلاق") } })
    }

    creditPhoto?.let { photoCredit ->
        val uriHandler = LocalUriHandler.current
        AlertDialog(onDismissRequest = { creditPhoto = null }, title = { Text("مصدر الصورة") }, text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(photoCredit.title, fontWeight = FontWeight.Bold)
                photoCredit.creator?.let { Text("المساهم: $it") }
                Text(if (photoCredit.license == "cc0") "CC0 — Public Domain Dedication"
                    else "Public Domain Mark")
                TextButton(onClick = { runCatching { uriHandler.openUri(photoCredit.sourceUrl) } }) { Text("المصدر الأصلي") }
                TextButton(onClick = { runCatching { uriHandler.openUri(photoCredit.licenseUrl) } }) { Text("رخصة الصورة") }
                Text("عُثر على الصورة عبر Openverse. لا تعتمد Openverse تطبيق Student ولا تؤيده.",
                    style = MaterialTheme.typography.bodySmall)
            }
        }, confirmButton = { TextButton(onClick = { creditPhoto = null }) { Text("إغلاق") } })
    }

    if (showSources) {
        var license by remember { mutableStateOf("") }
        LaunchedEffect(Unit) {
            license = withContext(Dispatchers.IO) {
                runCatching { app.assets.open("wordnet_3_0_license.txt").bufferedReader().use { it.readText() } }.getOrDefault("")
            }
        }
        AlertDialog(onDismissRequest = { showSources = false }, title = { Text("مصادر التعلم") }, text = {
            Column(Modifier.heightIn(max = 420.dp).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("الكلمات ومعانيها العربية من قاموس Student المبني على قائمة Oxford. التعريفات والأمثلة من Princeton WordNet 3.0 وأمثلة Student التعليمية الحقيقية؛ ليست جميع الكلمات لها مثال إنجليزي.")
                Text("الصور عبر Openverse بترخيص CC0 أو علامة الملكية العامة، مع رابط المصدر والترخيص. لا تعتمد Openverse هذا التطبيق ولا تؤيده.")
                Text("Miller, George A. (1995). WordNet: A Lexical Database for English.")
                if (license.isNotBlank()) Text(license, style = MaterialTheme.typography.bodySmall)
            }
        }, confirmButton = { TextButton(onClick = { showSources = false }) { Text("إغلاق") } })
    }

    if (paidConfirm && paidStatus != null && rewardFlags) {
        val status = paidStatus!!
        AlertDialog(onDismissRequest = { paidConfirm = false }, title = { Text("تحدي مكافآت اختياري") }, text = {
            Text("هذا التحدي متاح حسب إعدادات الإدارة الحالية. سعر 50/50: ${status.fiftyFiftyCost}، سعر الترجمة: ${status.translationCost}. المكافآت والأرصدة من الخادم فقط. لن تُشترى مساعدة دون تأكيد منفصل. التدريب المجاني يبقى متاحًا.")
        }, confirmButton = {
            Button(onClick = { paidConfirm = false; paidOpen = true }) { Text("ابدأ التحدي الاختياري") }
        }, dismissButton = { TextButton(onClick = { paidConfirm = false }) { Text("البقاء في التدريب المجاني") } })
    }
}

@Composable
private fun GuessReviewCard(
    word: GameVocabularyWord,
    speech: StudentSpeechController,
    onSave: () -> Unit,
    onRemove: (() -> Unit)? = null
) {
    OutlinedCard(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
            Text(word.word, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            Text(word.meaningAr)
            word.definition?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
            word.example?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                if (speech.isVisible) IconButton(onClick = { speech.speak(word.word, "american", "normal") }) {
                    Icon(Icons.Rounded.VolumeUp, "نطق الكلمة")
                }
                TextButton(onClick = onSave) { Text("حفظ للمراجعة") }
                if (onRemove != null) TextButton(onClick = onRemove) { Text("حذف") }
            }
        }
    }
}

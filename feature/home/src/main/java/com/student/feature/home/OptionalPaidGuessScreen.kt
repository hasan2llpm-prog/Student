package com.student.feature.home

import android.os.SystemClock
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ArrowBack
import androidx.compose.material.icons.rounded.VolumeUp
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.student.core.data.*
import kotlinx.coroutines.*
import kotlin.math.ceil

/**
 * Opt-in, future-only mode. The parent must first verify all admin controls and
 * the read-only paid status endpoint, then the user must explicitly opt in.
 * Never derive rewards, hint charges, balances, correctness or next questions
 * locally. Every financial result comes from the authenticated game RPCs.
 */
@Composable
internal fun OptionalPaidGuessScreen(api: SupabaseApi, session: StudentSession, onClose: () -> Unit) {
    val context = LocalContext.current
    val manager = LocalStudentFeatureManager.current
    val scope = rememberCoroutineScope()
    val speech = rememberStudentSpeechController()
    val review = remember(session.userId) { GameReviewStore(context.applicationContext, session.userId) }
    var round by remember { mutableStateOf<OxfordGameRound?>(null) }
    var question by remember { mutableStateOf<OxfordGameQuestion?>(null) }
    var answer by remember { mutableStateOf<OxfordGameAnswer?>(null) }
    var selected by remember { mutableStateOf<Int?>(null) }
    var nextDeadline by remember { mutableLongStateOf(0L) }
    var deadline by remember { mutableLongStateOf(0L) }
    var remaining by remember { mutableLongStateOf(0L) }
    var balance by remember { mutableLongStateOf(0L) }
    var score by remember { mutableIntStateOf(0) }
    var busy by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(true) }
    var done by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    var pendingChoice by remember { mutableStateOf<Int?>(null) }
    var awaitingRetry by remember { mutableStateOf(false) }
    var hintConfirm by remember { mutableStateOf<String?>(null) }
    var reward by remember { mutableStateOf<OxfordGameReward?>(null) }

    fun flagsActive(): Boolean = manager != null &&
        manager.isActive(StudentFeature.GAME_HUB) && manager.isActive(StudentFeature.GUESS_GAME) &&
        manager.isActive(StudentFeature.DIAMONDS) && manager.isActive(StudentFeature.GUESS_GAME_DIAMONDS)
    val active = flagsActive()
    LaunchedEffect(active) { if (!active) onClose() }
    if (!active) return

    fun display(q: OxfordGameQuestion?, knownDeadline: Long? = null) {
        question = q
        answer = null
        selected = null
        awaitingRetry = false
        pendingChoice = null
        hintConfirm = null
        deadline = knownDeadline ?: (SystemClock.elapsedRealtime() +
            ((q?.deadlineMillis ?: 0L) - (q?.serverNowMillis ?: 0L)).coerceIn(0L, 15_000L))
        remaining = (deadline - SystemClock.elapsedRealtime()).coerceAtLeast(0L)
        if (q == null) done = true
    }

    LaunchedEffect(session.userId) {
        if (!flagsActive()) return@LaunchedEffect
        // Only mounted after explicit user confirmation of the optional mode.
        val response = withContext(Dispatchers.IO) { api.startOxfordGame(session) }
        response.onSuccess { server ->
            round = server
            score = server.score
            balance = server.balance
            display(server.question)
        }.onFailure { message = it.message ?: "التحدي الاختياري غير متاح من الخادم." }
        loading = false
    }

    fun submit(choice: Int?, retry: Boolean = false) {
        val serverRound = round ?: return
        val q = question ?: return
        if (busy || answer != null || done || !flagsActive()) return
        if (!retry && awaitingRetry) return
        if (choice != null && (choice !in q.choices.indices || choice in q.eliminatedIndexes)) return
        pendingChoice = choice
        scope.launch {
            busy = true
            awaitingRetry = false
            try {
                val result = withContext(Dispatchers.IO) {
                    api.answerOxfordGame(session, serverRound.roundId, q.questionId, choice)
                }
                result.onSuccess { confirmed ->
                    if (confirmed.questionId != q.questionId || confirmed.correctIndex !in q.choices.indices) {
                        message = "لم يُرجع الخادم نتيجة صالحة لهذا السؤال."
                        awaitingRetry = true
                        return@onSuccess
                    }
                    // Only fields actually returned by the server determine feedback.
                    selected = choice
                    answer = confirmed
                    score = confirmed.score
                    val next = confirmed.nextQuestion
                    nextDeadline = SystemClock.elapsedRealtime() +
                        ((next?.deadlineMillis ?: 0L) - (next?.serverNowMillis ?: 0L)).coerceIn(0L, 15_000L)
                    if (!confirmed.correct) {
                        val actual = q.choices[confirmed.correctIndex]
                        scope.launch {
                            val word = loadGameVocabulary(context).firstOrNull {
                                gameWordKey(it.word) == gameWordKey(actual)
                            }
                            if (word != null) review.add(word)
                        }
                    }
                }.onFailure {
                    message = it.message ?: "تعذر تسليم الإجابة. أعد المحاولة للتحقق من الخادم."
                    awaitingRetry = true
                }
            } finally { busy = false }
        }
    }

    LaunchedEffect(question?.questionId, deadline, answer, busy, awaitingRetry) {
        if (question == null || answer != null || done || awaitingRetry) return@LaunchedEffect
        while (isActive) {
            remaining = (deadline - SystemClock.elapsedRealtime()).coerceAtLeast(0L)
            if (remaining == 0L && !busy) {
                submit(null)
                return@LaunchedEffect
            }
            delay(70L)
        }
    }

    LaunchedEffect(answer?.questionId) {
        val confirmed = answer ?: return@LaunchedEffect
        // The next server deadline keeps running; feedback does not invent
        // extra time or pause the server's clock.
        delay(1000L)
        if (confirmed.completed || confirmed.nextQuestion == null) {
            done = true
            question = null
        } else display(confirmed.nextQuestion, nextDeadline)
    }

    fun useHint(kind: String) {
        val serverRound = round ?: return
        val q = question ?: return
        if (busy || done || answer != null || remaining <= 0 || !flagsActive()) return
        scope.launch {
            busy = true
            try {
                withContext(Dispatchers.IO) { api.useOxfordGameHint(session, serverRound.roundId, q.questionId, kind) }
                    .onSuccess { confirmed ->
                        balance = confirmed.balance
                        question = q.copy(
                            eliminatedIndexes = (q.eliminatedIndexes + confirmed.eliminatedIndexes).distinct(),
                            translation = confirmed.translation ?: q.translation
                        )
                        message = if (confirmed.chargedDiamonds > 0)
                            "المخصوم حسب الخادم: ${confirmed.chargedDiamonds}" else "تم استخدام المساعدة."
                    }.onFailure { message = it.message ?: "لم يؤكد الخادم المساعدة." }
            } finally { busy = false }
        }
    }

    fun claim() {
        val serverRound = round ?: return
        if (!done || busy || reward != null || !flagsActive()) return
        scope.launch {
            busy = true
            try {
                withContext(Dispatchers.IO) { api.finishOxfordGame(session, serverRound.roundId) }
                    .onSuccess { confirmed -> reward = confirmed; balance = confirmed.balance; score = confirmed.score }
                    .onFailure { message = it.message ?: "لم يؤكد الخادم المكافأة. حاول مجددًا." }
            } finally { busy = false }
        }
    }

    BackHandler { speech.stop(); onClose() }
    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Column(Modifier.fillMaxSize().padding(14.dp).verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { speech.stop(); onClose() }) { Icon(Icons.Rounded.ArrowBack, "رجوع") }
                Text("تحدي المكافآت الاختياري", style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold)
            }
            if (round != null) Text("الرصيد المؤكد من الخادم: $balance")
            message?.let { Text(it, color = MaterialTheme.colorScheme.primary) }

            if (loading) {
                CircularProgressIndicator(Modifier.align(Alignment.CenterHorizontally))
            } else if (round == null) {
                Text("التحدي الاختياري غير متاح الآن. التدريب المجاني متاح دائمًا حسب إعدادات اللعبة.")
                Button(onClick = onClose) { Text("عودة للتدريب") }
            } else if (done) {
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text("النتيجة المؤكدة: $score", style = MaterialTheme.typography.headlineMedium)
                        val actual = reward
                        if (actual != null) {
                            Text("المكافأة المؤكدة من الخادم: ${actual.awardedDiamonds}")
                            Text("الرصيد: ${actual.balance}")
                            if (actual.alreadyClaimed) Text("سبق تسجيل نتيجة المكافأة هذه.")
                        } else Button(onClick = ::claim, enabled = !busy) { Text("تحقق من المكافأة واستلمها") }
                        OutlinedButton(onClick = onClose) { Text("إنهاء") }
                    }
                }
            } else {
                val q = question
                if (q != null && q.choices.size == 4 && q.choices.distinct().size == 4) {
                    val feedback = answer
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text("السؤال ${q.roundNumber} / ${q.totalQuestions}")
                        Text("${ceil(remaining / 1000.0).toInt()} ث")
                        Text("الصحيح: $score")
                    }
                    LinearProgressIndicator(progress = { (remaining / 15_000f).coerceIn(0f, 1f) }, modifier = Modifier.fillMaxWidth())
                    Card(Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(7.dp)) {
                            Text(when (q.clueType) {
                                "example" -> "أكمل المثال"
                                "spelling" -> "خمّن الكلمة من الحروف"
                                else -> "خمّن الكلمة من التعريف"
                            })
                            Text(q.clue, style = MaterialTheme.typography.titleLarge)
                            q.clueSource?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.labelSmall) }
                            q.clueAttribution?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.labelSmall) }
                        }
                    }
                    q.choices.forEachIndexed { index, choice ->
                        val color = when {
                            feedback != null && index == feedback.correctIndex -> Color(0xFF285B43)
                            feedback != null && index == selected -> Color(0xFF793A42)
                            else -> MaterialTheme.colorScheme.surface
                        }
                        OutlinedButton(onClick = { submit(index) },
                            enabled = feedback == null && !busy && !awaitingRetry && remaining > 0 &&
                                index !in q.eliminatedIndexes,
                            modifier = Modifier.fillMaxWidth(),
                            colors = ButtonDefaults.outlinedButtonColors(
                                containerColor = color, disabledContainerColor = color,
                                disabledContentColor = MaterialTheme.colorScheme.onSurface
                            )) { Text(if (index in q.eliminatedIndexes) "—" else choice) }
                    }
                    if (feedback == null) {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedButton(onClick = { hintConfirm = "fifty_fifty" },
                                enabled = !busy && !awaitingRetry && q.eliminatedIndexes.isEmpty() && remaining > 0,
                                modifier = Modifier.weight(1f)) {
                                Text("50/50 (${q.fiftyFiftyCost})")
                            }
                            OutlinedButton(onClick = { hintConfirm = "translation" },
                                enabled = !busy && !awaitingRetry && q.translation == null && remaining > 0,
                                modifier = Modifier.weight(1f)) {
                                Text("ترجمة (${q.translationCost})")
                            }
                        }
                        q.translation?.let { Text(it) }
                    } else {
                        Text(if (feedback.correct) "إجابة صحيحة" else if (feedback.timedOut) "انتهى الوقت" else "إجابة خاطئة")
                        val correct = q.choices.getOrNull(feedback.correctIndex)
                        if (correct != null) {
                            Text(correct, style = MaterialTheme.typography.titleLarge)
                            if (speech.isVisible) TextButton(onClick = { speech.speak(correct, "american", "normal") }) {
                                Icon(Icons.Rounded.VolumeUp, null); Text(" نطق")
                            }
                        }
                    }
                    if (awaitingRetry) Button(onClick = { submit(pendingChoice, retry = true) }, enabled = !busy) {
                        Text("إعادة التحقق من الإجابة")
                    }
                } else {
                    Text("لم يُرجع الخادم سؤالًا صالحًا. لم تُحتسب نتيجة محلية.")
                    Button(onClick = onClose) { Text("عودة") }
                }
            }
            if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
        }
    }

    hintConfirm?.let { kind ->
        val q = question
        if (q != null) {
            val cost = if (kind == "fifty_fifty") q.fiftyFiftyCost else q.translationCost
            AlertDialog(
                onDismissRequest = { hintConfirm = null },
                title = { Text("تأكيد المساعدة") },
                text = { Text(if (cost == 0) "هذه المساعدة مجانية وفق إعدادات الخادم."
                    else "تكلفة المساعدة حسب إعدادات الخادم: $cost ماسة. هل تؤكد؟") },
                confirmButton = {
                    Button(onClick = { hintConfirm = null; useHint(kind) }) { Text("تأكيد") }
                },
                dismissButton = { TextButton(onClick = { hintConfirm = null }) { Text("إلغاء") } }
            )
        }
    }
}

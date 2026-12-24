package com.student.feature.home

import android.os.SystemClock
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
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
import java.util.UUID
import kotlin.random.Random

private const val DUEL_DURATION_MS = 60_000L
private enum class WordDuelMode { BOT, FRIEND }

@Composable
fun WordDuelScreen(api: SupabaseApi, session: StudentSession, initialDuelId: String? = null, onBack: () -> Unit) {
    val features = LocalStudentFeatureManager.current
    if (features != null) {
        val blocked = when {
            !features.isActive(StudentFeature.GAME_HUB) -> StudentFeature.GAME_HUB
            !features.isActive(StudentFeature.WORD_DUEL) -> StudentFeature.WORD_DUEL
            else -> null
        }
        if (blocked != null) { StudentFeatureUnavailableContent(features, blocked); return }
    }
    var mode by remember(initialDuelId) { mutableStateOf<WordDuelMode?>(if(initialDuelId!=null) WordDuelMode.FRIEND else null) }
    BackHandler(enabled = mode != null) { mode = null }
    Column(Modifier.fillMaxSize().padding(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            IconButton(onClick = { if (mode == null) onBack() else mode = null }) {
                Icon(Icons.Rounded.ArrowBack, "رجوع")
            }
            Column(Modifier.weight(1f)) {
                Text("مبارزة الكلمات", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                Text("60 ثانية • مجانية • نقاط تدريب فقط", style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        when (mode) {
            null -> DuelModePicker(onBot = { mode = WordDuelMode.BOT }, onFriend = { mode = WordDuelMode.FRIEND })
            WordDuelMode.BOT -> BotWordDuelScreen(session)
            WordDuelMode.FRIEND -> FriendWordDuelScreen(api, session, initialDuelId)
        }
    }
}

@Composable
private fun DuelModePicker(onBot: () -> Unit, onFriend: () -> Unit) {
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        DuelCard {
            Icon(Icons.Rounded.Timer, null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(34.dp))
            Text("اختبر سرعة مفرداتك", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
            Text("اختر المعنى العربي الصحيح للكلمة الإنجليزية. كل إجابة صحيحة = نقطة واحدة، من دون رسوم أو خصم ألماس.",
                color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Button(onClick = onBot, modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(14.dp)) {
            Icon(Icons.Rounded.SmartToy, null, Modifier.size(20.dp)); Spacer(Modifier.width(8.dp))
            Text("تحدي البوت التدريبي (بدون إنترنت)")
        }
        OutlinedButton(onClick = onFriend, modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(14.dp)) {
            Icon(Icons.Rounded.People, null, Modifier.size(20.dp)); Spacer(Modifier.width(8.dp))
            Text("تحدي صديق حقيقي (اتصال مباشر)")
        }
        Text("البوت خصم محلي مُحاكى وليس مستخدماً حقيقياً. لا توجد مراهنات أو مطابقة وهمية.",
            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun DuelCard(content: @Composable ColumnScope.() -> Unit) {
    Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp), color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant)) {
        Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp), content = content)
    }
}

@Composable
private fun DuelScoreboard(myName: String, myScore: Int, rivalName: String, rivalScore: Int, seconds: Int) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically) {
        DuelScoreTile(myName, myScore, Modifier.weight(1f))
        Surface(shape = RoundedCornerShape(14.dp), color = MaterialTheme.colorScheme.primaryContainer) {
            Column(Modifier.padding(horizontal = 12.dp, vertical = 10.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Icon(Icons.Rounded.Timer, null, tint = MaterialTheme.colorScheme.onPrimaryContainer, modifier = Modifier.size(20.dp))
                Text("%02d:%02d".format(java.util.Locale.US, seconds / 60, seconds % 60),
                    color = MaterialTheme.colorScheme.onPrimaryContainer, fontWeight = FontWeight.Bold)
            }
        }
        DuelScoreTile(rivalName, rivalScore, Modifier.weight(1f))
    }
}

@Composable
private fun DuelScoreTile(label: String, points: Int, modifier: Modifier) {
    Surface(modifier, shape = RoundedCornerShape(14.dp), color = MaterialTheme.colorScheme.surfaceVariant,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant)) {
        Column(Modifier.padding(10.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(label, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelSmall,
                textAlign = TextAlign.Center, maxLines = 2)
            Text(points.toString(), color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.headlineSmall,
                fontWeight = FontWeight.Bold)
        }
    }
}

@Composable
private fun DuelChoices(question: String, choices: List<String>, enabled: Boolean, onAnswer: (Int) -> Unit) {
    DuelCard {
        Text("ما معنى هذه الكلمة؟", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelLarge)
        Text(question, modifier = Modifier.fillMaxWidth(), style = MaterialTheme.typography.headlineMedium,
            fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
        choices.forEachIndexed { index, choice ->
            OutlinedButton(onClick = { onAnswer(index) }, enabled = enabled, modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(14.dp), contentPadding = PaddingValues(14.dp)) {
                Text(choice, textAlign = TextAlign.Center)
            }
        }
    }
}

@Composable
private fun DuelResult(my: Int, opponent: Int, opponentName: String, onAgain: () -> Unit) {
    DuelCard {
        Icon(Icons.Rounded.EmojiEvents, null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(40.dp))
        Text(when { my > opponent -> "فزت بالمبارزة!"; my == opponent -> "تعادل!"; else -> "حاول مجدداً" },
            style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        Text("أنت: $my  •  $opponentName: $opponent", style = MaterialTheme.typography.titleMedium)
        Text("هذه نقاط تدريب فقط، لا خصم ولا مراهنة.", color = MaterialTheme.colorScheme.onSurfaceVariant)
        Button(onClick = onAgain, modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(14.dp)) { Text("مبارزة جديدة") }
    }
}

// A deterministic state per local round. The bot's simulated attempts are
// scheduled at round creation; they are never presented as online activity.
private data class BotQuestion(val word: GameVocabularyWord, val prompt: String, val choices: List<String>, val correctIndex: Int)
private data class BotAttempt(val position: Int, val afterMillis: Long, val selectedIndex: Int)
private data class BotDuelRound(
    val id: String, val startedAt: Long, val questions: List<BotQuestion>, val botAttempts: List<BotAttempt>,
    val answered: Int = 0, val score: Int = 0, val feedback: String? = null
) {
    fun elapsed(now: Long) = (now - startedAt).coerceAtLeast(0)
    fun remaining(now: Long) = (DUEL_DURATION_MS - elapsed(now)).coerceAtLeast(0)
    fun botScore(now: Long) = botAttempts.count { attempt ->
        attempt.afterMillis <= elapsed(now).coerceAtMost(DUEL_DURATION_MS) &&
            questions[attempt.position].correctIndex == attempt.selectedIndex
    }
}

private fun botDeck(words: List<GameVocabularyWord>): List<BotQuestion> {
    val lookup = words.associateBy { it.word.trim().lowercase() }
    return gameQuestions(words, count = 60).mapNotNull { question ->
        // Shared engine's choices are genuine Oxford headwords. Use their real
        // meanings so offline and live duels both show English -> Arabic MCQ.
        val meanings = question.choices.mapIndexed { i, choice ->
            if (i == question.correctIndex) question.target.meaningAr.trim()
            else lookup[choice.trim().lowercase()]?.meaningAr?.trim().orEmpty()
        }
        if (meanings.size != 4 || question.correctIndex !in 0..3 || meanings.any(String::isBlank) || meanings.distinct().size != 4) null
        else BotQuestion(question.target, question.target.word, meanings, question.correctIndex)
    }.take(40)
}

private fun makeBotRound(questions: List<BotQuestion>, random: Random = Random.Default): BotDuelRound {
    val attempts = buildList {
        var next = 0L
        questions.forEachIndexed { position, question ->
            next += random.nextLong(2100L, 4300L)
            if (next <= DUEL_DURATION_MS) {
                // The local bot chooses an actual option for the same question;
                // the score is calculated by comparing that option with the key.
                val selected = if (random.nextDouble() < .70) question.correctIndex
                    else question.choices.indices.filter { it != question.correctIndex }.random(random)
                add(BotAttempt(position, next, selected))
            }
        }
    }
    return BotDuelRound(UUID.randomUUID().toString(), SystemClock.elapsedRealtime(), questions, attempts)
}

@Composable
private fun BotWordDuelScreen(session: StudentSession) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val review = remember(context, session.userId) { GameReviewStore(context, session.userId) }
    val practice = remember(context, session.userId) { GamePracticeStore(context, session.userId) }
    var words by remember { mutableStateOf<List<GameVocabularyWord>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var round by remember { mutableStateOf<BotDuelRound?>(null) }
    var tick by remember { mutableLongStateOf(SystemClock.elapsedRealtime()) }
    var loading by remember { mutableStateOf(true) }

    fun load() {
        scope.launch {
            loading = true; error = null
            runCatching { withContext(Dispatchers.IO) { loadGameVocabulary(context) } }
                .onSuccess { words = it }.onFailure { error = "تعذر فتح بنك مفردات Oxford المحلي." }
            loading = false
        }
    }
    LaunchedEffect(Unit) { load() }
    LaunchedEffect(round?.id) {
        val active = round ?: return@LaunchedEffect
        tick = SystemClock.elapsedRealtime()
        while (active.remaining(tick) > 0) {
            delay(minOf(200L, active.remaining(tick)))
            tick = SystemClock.elapsedRealtime()
        }
    }
    val active = round
    val finished = active != null && active.remaining(tick) == 0L
    LaunchedEffect(active?.id, finished) {
        if (active != null && finished && active.answered > 0) practice.recordCompleted("word_duel", active.id, active.score, active.answered)
    }
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (active == null) {
            DuelCard {
                Text("البوت التدريبي", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleLarge)
                Text("خصم محلي مُحاكى يجيب عن نفس الأسئلة بتوقيت ودقة تدريبية، ولا يتصل بأي مستخدم حقيقي.")
                if (loading) CircularProgressIndicator(Modifier.size(25.dp))
                error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                if (words.orEmpty().size < 4 && !loading) OutlinedButton(onClick = ::load) { Text("إعادة تحميل الكلمات") }
                Button(onClick = {
                    val bank = words.orEmpty()
                    if (!loading) scope.launch {
                        loading = true
                        error = null
                        try {
                            val deck = withContext(Dispatchers.Default) { botDeck(bank) }
                            if (deck.isEmpty()) error = "لا توجد أسئلة موثوقة كافية لهذه اللعبة."
                            else { tick = SystemClock.elapsedRealtime(); round = makeBotRound(deck) }
                        } catch (cancelled: kotlinx.coroutines.CancellationException) {
                            throw cancelled
                        } catch (_: Exception) {
                            error = "تعذر تجهيز الأسئلة."
                        } finally { loading = false }
                    }
                }, enabled = !loading && words.orEmpty().size >= 4, modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(14.dp)) {
                    Text("ابدأ التحدي لمدة دقيقة")
                }
            }
        } else {
            val left = ((active.remaining(tick) + 999) / 1000).toInt()
            DuelScoreboard("أنت", active.score, "بوت تدريبي", active.botScore(tick), left)
            if (finished) {
                DuelResult(active.score, active.botScore(tick), "البوت") { round = null }
            } else {
                active.feedback?.let { Text(it, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall) }
                val question = active.questions.getOrNull(active.answered)
                if (question == null) DuelCard { Text("انتهت الأسئلة المتاحة لك. انتظر نهاية الدقيقة.") }
                else DuelChoices(question.prompt, question.choices, true) { choice ->
                    val current = round ?: return@DuelChoices
                    if (current.id != active.id || current.answered != active.answered ||
                        current.remaining(SystemClock.elapsedRealtime()) <= 0L) return@DuelChoices
                    val correct = choice == question.correctIndex
                    round = current.copy(answered = current.answered + 1, score = current.score + if (correct) 1 else 0,
                        feedback = if (correct) "إجابة صحيحة" else "المعنى الصحيح: ${question.choices[question.correctIndex]}")
                    if (!correct) scope.launch { review.add(question.word) }
                }
            }
        }
    }
}

@Composable
private fun FriendWordDuelScreen(api: SupabaseApi, session: StudentSession, initialDuelId:String?) {
    var openedId by remember(initialDuelId) { mutableStateOf(initialDuelId) }
    BackHandler(enabled = openedId != null) { openedId = null }
    val id = openedId
    if (id == null) WordDuelLobby(api, session, onOpen = { openedId = it })
    else LiveWordDuelMatch(api, session, id, onBack = { openedId = null })
}

private fun duelStatusLabel(state: WordDuelState, uid: String): String = when (state.status) {
    "pending" -> if (state.inviterId == uid) "بانتظار رد الصديق" else "دعوة واردة"
    "active" -> "مبارزة جارية"
    "finished" -> "انتهت المبارزة"
    "declined" -> "تم رفض الدعوة"
    "expired" -> "انتهت صلاحية الدعوة"
    "cancelled" -> "تم إلغاء المبارزة"
    else -> "غير متاحة"
}

private fun duelError(message: String?): String = when {
    message?.contains("duel_invalid_friend", true) == true -> "تحقق من اسم المستخدم، وليس الاسم الشخصي."
    message?.contains("duel_not_participant", true) == true -> "هذه الدعوة ليست لحسابك."
    message?.contains("duel_feature_disabled", true) == true -> "المبارزة المباشرة مغلقة حالياً من الإدارة."
    message?.contains("duel_friend_unavailable", true) == true -> "لا توجد متابعة متبادلة مع هذا الحساب، أو الحساب غير متاح."
    message?.contains("duel_friend_busy", true) == true -> "هناك مبارزة أو دعوة معلقة بالفعل."
    message?.contains("duel_word_bank_unavailable", true) == true -> "بنك الكلمات على خادم Beta غير متاح حالياً."
    else -> "تعذر الاتصال بخادم المبارزة. حاول مجدداً."
}

@Composable
private fun WordDuelLobby(api: SupabaseApi, session: StudentSession, onOpen: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    val requests = remember { Channel<Unit>(Channel.CONFLATED) }
    var matches by remember { mutableStateOf<List<WordDuelState>>(emptyList()) }
    var username by remember { mutableStateOf("") }
    var ready by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(true) }
    var inviting by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var connectionError by remember { mutableStateOf<String?>(null) }
    var contacts by remember(session.userId) { mutableStateOf<List<MessageContact>>(emptyList()) }
    LaunchedEffect(session.userId) {
        withContext(Dispatchers.IO){api.messageFollowers(session,60)}.onSuccess{contacts=it.filter{c->c.id!=session.userId}}
    }

    LaunchedEffect(session.userId) {
        coroutineScope {
            launch {
                requests.trySend(Unit)
                for (ignored in requests) {
                    loading = true
                    withContext(Dispatchers.IO) { api.wordDuelLobby(session) }
                        .onSuccess { matches = it; ready = true; connectionError = null }
                        .onFailure { ready = false; connectionError = duelError(it.message) }
                    loading = false
                }
            }
            launch {
                while (isActive) { delay(if(ready) 5_000 else 3_000); requests.trySend(Unit) }
            }
        }
    }
    // One scoped subscription for real invitations; polling repairs missed events.
    LaunchedEffect(ready, session.userId) {
        if (!ready) return@LaunchedEffect
        while (isActive) {
            val disconnected = CompletableDeferred<Unit>()
            val connection = runCatching {
                api.observeWordDuelInvites(session, { requests.trySend(Unit) }, { disconnected.complete(Unit) })
            }.getOrNull()
            if (connection != null) {
                try { disconnected.await() } finally { connection.close() }
            }
            delay(5_000)
        }
    }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            DuelCard {
                Text("تحدي صديق حقيقي", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleLarge)
                Text("اختر زميلاً أو أدخل اسم المستخدم. يلزم وجود متابعة متبادلة ويبدأ التحدي بعد موافقته.")
                OutlinedTextField(value = username, onValueChange = { username = it.take(31) },
                    label = { Text("اسم المستخدم @") }, modifier = Modifier.fillMaxWidth(), singleLine = true,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done), shape = RoundedCornerShape(14.dp),
                    enabled = ready && !inviting)
                contacts.filter{ username.isBlank() || it.username.contains(username.trimStart('@'),true) || it.fullName.contains(username,true) }.take(8).forEach{contact ->
                    TextButton(onClick={username=contact.username;error=null},enabled=!inviting,modifier=Modifier.fillMaxWidth()){Text("${contact.fullName} • @${contact.username}")}
                }
                Button(onClick = {
                    scope.launch {
                        inviting = true; error = null
                        withContext(Dispatchers.IO) { api.inviteWordDuel(session, username.trim()) }
                            .onSuccess { onOpen(it.id) }.onFailure { error = duelError(it.message) }
                        inviting = false
                    }
                }, enabled = ready && !inviting && username.trim().trimStart('@').matches(Regex("[A-Za-z0-9_]{3,30}")),
                    modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(14.dp)) {
                    Text(if (inviting) "جارٍ إرسال الطلب…" else "أرسل دعوة مجانية")
                }
                if (loading) CircularProgressIndicator(Modifier.size(24.dp))
                connectionError?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                OutlinedButton(onClick = { requests.trySend(Unit) }, enabled = !loading,
                    modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(14.dp)) {
                    Icon(Icons.Rounded.Refresh, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); Text("تحديث الدعوات")
                }
            }
        }
        if (ready && matches.isEmpty() && !loading) item { Text("لا توجد دعوات أو مبارزات جارية حالياً.", color = MaterialTheme.colorScheme.onSurfaceVariant) }
        items(matches, key = { it.id }) { match ->
            DuelCard {
                Text(match.opponentName(session.userId), fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
                Text("@${match.opponentUsername(session.userId)} • ${duelStatusLabel(match, session.userId)}",
                    color = MaterialTheme.colorScheme.onSurfaceVariant)
                OutlinedButton(onClick = { onOpen(match.id) }, modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(14.dp)) {
                    Text("فتح المبارزة")
                }
            }
        }
    }
}

private data class DuelClock(val server: Instant, val receivedAt: Long) {
    fun now(elapsed: Long): Instant = server.plusMillis((elapsed - receivedAt).coerceAtLeast(0))
}

@Composable
private fun LiveWordDuelMatch(api: SupabaseApi, session: StudentSession, id: String, onBack: () -> Unit) {
    val context = LocalContext.current
    val practice = remember(context, session.userId) { GamePracticeStore(context, session.userId) }
    val scope = rememberCoroutineScope()
    val refreshes = remember(id) { Channel<Unit>(Channel.CONFLATED) }
    var match by remember(id) { mutableStateOf<WordDuelState?>(null) }
    var clock by remember(id) { mutableStateOf<DuelClock?>(null) }
    var tick by remember(id) { mutableLongStateOf(SystemClock.elapsedRealtime()) }
    var loading by remember(id) { mutableStateOf(true) }
    var busy by remember(id) { mutableStateOf(false) }
    var error by remember(id) { mutableStateOf<String?>(null) }
    var feedback by remember(id) { mutableStateOf<String?>(null) }

    fun apply(next: WordDuelState, started: Long) {
        // A delayed snapshot must not overwrite a newer server answer.
        if (match?.serverNow?.isAfter(next.serverNow) == true) return
        val received = SystemClock.elapsedRealtime()
        clock = DuelClock(next.serverNow, started + (received - started) / 2)
        match = next; tick = received
    }

    LaunchedEffect(id) {
        coroutineScope {
            launch {
                refreshes.trySend(Unit)
                for (unused in refreshes) {
                    val started = SystemClock.elapsedRealtime()
                    withContext(Dispatchers.IO) { api.wordDuelSnapshot(session, id) }
                        .onSuccess { apply(it, started); error = null }
                        .onFailure { error = "تعذر تحديث المبارزة. النتيجة لا تزال غير مؤكدة." }
                    loading = false
                }
            }
            launch {
                while (isActive) {
                    delay(2_500)
                    if (match == null || match?.status in listOf("pending", "active")) refreshes.trySend(Unit)
                }
            }
        }
    }
    val hasLiveMatch = match?.status in listOf("pending", "active")
    LaunchedEffect(id, hasLiveMatch) {
        if (!hasLiveMatch) return@LaunchedEffect
        while (isActive) {
            val disconnected = CompletableDeferred<Unit>()
            val connection = runCatching {
                api.observeWordDuel(session, id, { refreshes.trySend(Unit) }, { disconnected.complete(Unit) })
            }.getOrNull()
            if (connection != null) {
                try { disconnected.await() } finally { connection.close() }
            }
            delay(5_000)
        }
    }
    LaunchedEffect(id, match?.status) {
        if (match?.status in listOf("pending", "active")) {
            while (isActive) { tick = SystemClock.elapsedRealtime(); delay(200) }
        }
    }

    val current = match
    val now = clock?.now(tick) ?: Instant.now()
    val starts = current?.startsAt
    val ends = current?.endsAt
    val beforeStart = starts != null && now.isBefore(starts)
    val timedOut = ends != null && !now.isBefore(ends)
    val seconds = ends?.let { ((Duration.between(now, it).toMillis().coerceAtLeast(0) + 999)/1000).coerceAtMost(60).toInt() } ?: 60
    LaunchedEffect(id, beforeStart, timedOut, current?.status) {
        if (current?.status == "active" && (!beforeStart || timedOut)) refreshes.trySend(Unit)
    }
    LaunchedEffect(current?.status) {
        if (current != null && current.status == "finished" && current.myAnswered > 0) practice.recordCompleted("word_duel", current.id,
            current.myScore(session.userId), current.myAnswered)
    }
    fun respond(action: String) {
        if (busy) return
        scope.launch {
            busy = true
            val started = SystemClock.elapsedRealtime()
            withContext(Dispatchers.IO) { api.respondWordDuel(session, id, action) }
                .onSuccess { apply(it, started); error = null }
                .onFailure { error = duelError(it.message); refreshes.trySend(Unit) }
            busy = false
        }
    }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        TextButton(onClick = onBack) { Icon(Icons.Rounded.ArrowBack, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); Text("الدعوات") }
        if (loading) CircularProgressIndicator(Modifier.size(26.dp))
        error?.let {
            DuelCard {
                Text(it, color = MaterialTheme.colorScheme.error)
                OutlinedButton(onClick = { loading = true; refreshes.trySend(Unit) }, enabled = !busy, modifier = Modifier.fillMaxWidth()) { Text("إعادة الاتصال") }
            }
        }
        if (current == null) return@Column
        val opponent = current.opponentName(session.userId)
        when (current.status) {
            "pending" -> DuelCard {
                Text(duelStatusLabel(current, session.userId), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                Text("$opponent • @${current.opponentUsername(session.userId)}")
                if (current.inviteeId == session.userId) {
                    Button(onClick = { respond("accept") }, enabled = !busy, modifier = Modifier.fillMaxWidth()) { Text("قبول وبدء التحدي") }
                    OutlinedButton(onClick = { respond("decline") }, enabled = !busy, modifier = Modifier.fillMaxWidth()) { Text("رفض الدعوة") }
                } else {
                    Text("سيبدأ اللعب فقط عند قبول الصديق الحقيقي.")
                    OutlinedButton(onClick = { respond("cancel") }, enabled = !busy, modifier = Modifier.fillMaxWidth()) { Text("إلغاء الدعوة") }
                }
            }
            "active" -> {
                DuelScoreboard("أنت", current.myScore(session.userId), opponent, current.opponentScore(session.userId), seconds)
                feedback?.let { Text(it, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                if (beforeStart) {
                    val countdown = starts?.let { ((Duration.between(now,it).toMillis().coerceAtLeast(0)+999)/1000) } ?: 0
                    DuelCard { Text("تبدأ المبارزة بعد $countdown ثانية", fontWeight = FontWeight.Bold) }
                } else if (timedOut) {
                    DuelCard { Text("انتهى الوقت. بانتظار نتيجة الخادم المؤكدة.") }
                } else {
                    val question = current.question
                    if (question == null) DuelCard { Text("بانتظار السؤال التالي أو انتهاء التحدي.") }
                    else DuelChoices(question.prompt, question.choices, !busy) { choice ->
                        if (busy || match?.question?.position != question.position || timedOut) return@DuelChoices
                        scope.launch {
                            busy = true
                            val started = SystemClock.elapsedRealtime()
                            withContext(Dispatchers.IO) { api.answerWordDuel(session,id,question.position,choice) }
                                .onSuccess { next ->
                                    apply(next, started); error = null
                                    feedback = next.lastCorrect?.let { if(it) "إجابة صحيحة" else "إجابة خاطئة" }
                                }.onFailure {
                                    error = "تعذر إرسال الإجابة. جارٍ التأكد من الخادم."
                                    refreshes.trySend(Unit)
                                }
                            busy = false
                        }
                    }
                }
            }
            "finished" -> DuelResult(current.myScore(session.userId), current.opponentScore(session.userId), opponent, onBack)
            else -> DuelCard {
                Text(duelStatusLabel(current,session.userId), fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleLarge)
                OutlinedButton(onClick = onBack, modifier = Modifier.fillMaxWidth()) { Text("العودة للدعوات") }
            }
        }
    }
}

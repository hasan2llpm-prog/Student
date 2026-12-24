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
fun WordDuelScreen(api: SupabaseApi, session: StudentSession, onBack: () -> Unit) {
    val features = LocalStudentFeatureManager.current
    if (features != null) {
        val blocked = when {
            !features.isActive(StudentFeature.GAME_HUB) -> StudentFeature.GAME_HUB
            !features.isActive(StudentFeature.WORD_DUEL) -> StudentFeature.WORD_DUEL
            else -> null
        }
        if (blocked != null) { StudentFeatureUnavailableContent(features, blocked); return }
    }
    var mode by remember { mutableStateOf<WordDuelMode?>(null) }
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
            WordDuelMode.FRIEND -> FriendWordDuelScreen(api, session)
        }
    }
}

@Composable
private fun DuelModePicker(onBot: () -> Unit, onFriend: () -> Unit) {
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        DuelCard {
            Icon(Icons.Rounded.Timer, null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(34.dp))
            Text("اختبر سرعة مفرداتك", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
            Text("اختر المعنى الصحيح. لكل إجابة نقطة واحدة.",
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
        Text("البوت خصم محلي مُحاكى، دون مراهنات.",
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
    var preparedDeck by remember { mutableStateOf<List<BotQuestion>>(emptyList()) }
    var error by remember { mutableStateOf<String?>(null) }
    var round by remember { mutableStateOf<BotDuelRound?>(null) }
    var tick by remember { mutableLongStateOf(SystemClock.elapsedRealtime()) }
    var loading by remember { mutableStateOf(true) }
    var loadVersion by remember { mutableIntStateOf(0) }

    // Build the offline translation deck on the worker dispatcher while the
    // mode opens. The start button is immediate and the minute is never spent
    // preparing the dictionary. Leaving the screen cancels this effect.
    LaunchedEffect(loadVersion) {
        loading = true
        error = null
        preparedDeck = emptyList()
        try {
            val bank = withContext(Dispatchers.IO) { loadGameVocabulary(context) }
            val deck = withContext(Dispatchers.Default) { botDeck(bank) }
            if (deck.isEmpty()) error = "لا توجد كلمات كافية في القاموس المحلي."
            else preparedDeck = deck
        } catch (cancelled: kotlinx.coroutines.CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            error = "تعذر تجهيز الكلمات."
        } finally {
            loading = false
        }
    }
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
                Text("خصم محلي مُحاكى للتدريب.")
                if (loading) CircularProgressIndicator(Modifier.size(25.dp))
                error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                if (preparedDeck.isEmpty() && !loading) {
                    OutlinedButton(onClick = { loadVersion++ }) { Text("إعادة تحميل الكلمات") }
                }
                Button(onClick = {
                    if (!loading && round == null && preparedDeck.isNotEmpty()) {
                        val next = makeBotRound(preparedDeck)
                        tick = next.startedAt
                        round = next
                        preparedDeck = emptyList()
                    }
                }, enabled = !loading && preparedDeck.isNotEmpty(), modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(14.dp)) {
                    Text("ابدأ التحدي لمدة دقيقة")
                }
            }
        } else {
            val left = ((active.remaining(tick) + 999) / 1000).toInt()
            DuelScoreboard("أنت", active.score, "بوت تدريبي", active.botScore(tick), left)
            if (finished) {
                DuelResult(active.score, active.botScore(tick), "البوت") { round = null; loadVersion++ }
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
private fun FriendWordDuelScreen(api: SupabaseApi, session: StudentSession) {
    var openedId by remember { mutableStateOf<String?>(null) }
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
    message?.contains("duel_feature_disabled", true) == true -> "المبارزة المباشرة مغلقة حالياً من الإدارة."
    message?.contains("duel_friend_unavailable", true) == true -> "تحقق من اسم المستخدم والمتابعة المتبادلة. لا يمكن دعوة حساب محظور أو غير متاح."
    message?.contains("duel_friend_busy", true) == true -> "هناك مبارزة أو دعوة معلقة بالفعل."
    message?.contains("duel_word_bank_unavailable", true) == true -> "بنك كلمات التحدي غير متاح حالياً."
    message?.contains("duel_invalid_friend", true) == true -> "تحقق من اسم المستخدم."
    message?.contains("duel_not_participant", true) == true -> "هذه المبارزة ليست لحسابك."
    message?.contains("duel_not_started", true) == true -> "انتظر بدء التحدي."
    message?.contains("duel_wrong_question_position", true) == true ||
        message?.contains("duel_answer_already_recorded", true) == true -> "جارٍ مزامنة السؤال مع الخادم."
    else -> "تعذر الاتصال بالتحدي. أعد المحاولة."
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
    var inviteError by remember { mutableStateOf<String?>(null) }
    var friends by remember(session.userId) { mutableStateOf<List<WordDuelFriend>?>(null) }
    var friendsLoading by remember(session.userId) { mutableStateOf(true) }
    var friendsError by remember(session.userId) { mutableStateOf(false) }
    var friendListRevision by remember(session.userId) { mutableIntStateOf(0) }
    var friendPickerOpen by remember { mutableStateOf(false) }

    // One bounded, caller-scoped list request. No global profile search and
    // no per-follower eligibility requests; the server checks mutual follows.
    LaunchedEffect(session.userId, friendListRevision) {
        friendsLoading = true
        friendsError = false
        try {
            withContext(Dispatchers.IO) { api.wordDuelFriends(session) }
                .onSuccess { friends = it }
                .onFailure { friendsError = true }
        } finally { friendsLoading = false }
    }

    LaunchedEffect(session.userId) {
        coroutineScope {
            launch {
                requests.trySend(Unit)
                for (ignored in requests) {
                    loading = true
                    try {
                        withContext(Dispatchers.IO) { api.wordDuelLobby(session) }
                            .onSuccess { matches = it; ready = true; error = null }
                            .onFailure { error = "تعذر تحميل الدعوات. أعد المحاولة، أو العب مع البوت دون إنترنت." }
                    } finally { loading = false }
                }
            }
            launch {
                while (isActive) {
                    delay(if (ready) 5_000L else 15_000L)
                    // Recover automatically after an initial offline failure.
                    requests.trySend(Unit)
                }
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

    if (friendPickerOpen) {
        AlertDialog(
            onDismissRequest = { friendPickerOpen = false },
            title = { Text("اختر صديقاً") },
            text = {
                LazyColumn(Modifier.fillMaxWidth().heightIn(max = 320.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    items(friends.orEmpty(), key = { it.id }) { friend ->
                        TextButton(
                            onClick = {
                                username = friend.username
                                inviteError = null
                                friendPickerOpen = false
                            },
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(Modifier.fillMaxWidth()) {
                                Text(friend.fullName.ifBlank { friend.username }, fontWeight = FontWeight.Bold)
                                Text("@${friend.username}", style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { friendPickerOpen = false }) { Text("إغلاق") } }
        )
    }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            DuelCard {
                Text("تحدي صديق حقيقي", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleLarge)
                Text("اسم صديق بمتابعة متبادلة. تبدأ بعد موافقته.")
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    OutlinedButton(
                        onClick = { friendPickerOpen = true },
                        enabled = !inviting && friends.orEmpty().isNotEmpty(),
                        modifier = Modifier.weight(1f)
                    ) {
                        Icon(Icons.Rounded.People, null, Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("اختر صديقاً")
                    }
                    IconButton(onClick = { friendListRevision++ }, enabled = !friendsLoading) {
                        if (friendsLoading) CircularProgressIndicator(Modifier.size(19.dp), strokeWidth = 2.dp)
                        else Icon(Icons.Rounded.Refresh, "تحديث الأصدقاء")
                    }
                }
                if (friendsError) {
                    Text("تعذر جلب الأصدقاء. أدخل اسم المستخدم.", style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant)
                } else if (!friendsLoading && friends?.isEmpty() == true) {
                    Text("لا يوجد أصدقاء بمتابعة متبادلة.", style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                OutlinedTextField(value = username, onValueChange = { username = it.take(31); inviteError = null },
                    label = { Text("اسم المستخدم @") }, modifier = Modifier.fillMaxWidth(), singleLine = true,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done), shape = RoundedCornerShape(14.dp),
                    enabled = ready && !inviting)
                Button(onClick = {
                    if (!inviting) {
                        inviting = true
                        inviteError = null
                        scope.launch {
                            try {
                                withContext(Dispatchers.IO) { api.inviteWordDuel(session, username.trim()) }
                                    .onSuccess { onOpen(it.id) }
                                    .onFailure {
                                        inviteError = duelError(it.message)
                                        // If a request timed out after committing, the lobby
                                        // discovers the invitation without creating another.
                                        requests.trySend(Unit)
                                    }
                            } finally { inviting = false }
                        }
                    }
                }, enabled = ready && !inviting && username.trim().trimStart('@').matches(Regex("[A-Za-z0-9_]{3,30}")),
                    modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(14.dp)) {
                    Text(if (inviting) "جارٍ إرسال الطلب…" else "أرسل دعوة مجانية")
                }
                if (loading && !ready) CircularProgressIndicator(Modifier.size(24.dp))
                error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                inviteError?.let { Text(it, color = MaterialTheme.colorScheme.error) }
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
    var actionError by remember(id) { mutableStateOf<String?>(null) }
    var checkingAnswer by remember(id) { mutableStateOf(false) }
    var feedback by remember(id) { mutableStateOf<String?>(null) }

    fun apply(next: WordDuelState, started: Long): Boolean {
        // An older poll must never rewind score/questions or turn a finished
        // match back into an active one. State progress wins over an older
        // statement timestamp when accepting a challenge took server time.
        val previous = match
        if (previous != null) {
            val nonterminal = setOf("pending", "active")
            if ((previous.status !in nonterminal && next.status in nonterminal) ||
                (previous.status == "active" && next.status == "pending") ||
                next.myAnswered < previous.myAnswered ||
                next.inviterScore < previous.inviterScore ||
                next.inviteeScore < previous.inviteeScore) return false
            val unchanged = next.status == previous.status &&
                next.myAnswered == previous.myAnswered &&
                next.inviterScore == previous.inviterScore &&
                next.inviteeScore == previous.inviteeScore
            if (unchanged && previous.serverNow.isAfter(next.serverNow)) return false
        }
        val received = SystemClock.elapsedRealtime()
        clock = DuelClock(next.serverNow, received - ((received - started) / 2).coerceIn(0L, 250L))
        match = next; tick = received
        return true
    }

    LaunchedEffect(id) {
        coroutineScope {
            launch {
                refreshes.trySend(Unit)
                for (unused in refreshes) {
                    val started = SystemClock.elapsedRealtime()
                    try {
                        withContext(Dispatchers.IO) { api.wordDuelSnapshot(session, id) }
                            .onSuccess {
                                if (apply(it, started)) {
                                    error = null
                                    if (checkingAnswer && !busy) {
                                        checkingAnswer = false
                                        actionError = null
                                    }
                                }
                            }
                            .onFailure { error = "تعذر تحديث المبارزة. أعد الاتصال." }
                    } finally { loading = false }
                }
            }
            launch {
                while (isActive) {
                    delay(if (match == null) 15_000L else 2_500L)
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
        busy = true
        actionError = null
        scope.launch {
            try {
                val started = SystemClock.elapsedRealtime()
                withContext(Dispatchers.IO) { api.respondWordDuel(session, id, action) }
                    .onSuccess { apply(it, started); error = null }
                    .onFailure { actionError = duelError(it.message); refreshes.trySend(Unit) }
            } finally { busy = false }
        }
    }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        TextButton(onClick = onBack) { Icon(Icons.Rounded.ArrowBack, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); Text("الدعوات") }
        if (loading) CircularProgressIndicator(Modifier.size(26.dp))
        (error ?: actionError)?.let {
            DuelCard {
                Text(it, color = MaterialTheme.colorScheme.error)
                OutlinedButton(onClick = { loading = true; refreshes.trySend(Unit) }, enabled = !loading && !busy, modifier = Modifier.fillMaxWidth()) { Text("إعادة الاتصال") }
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
                    else DuelChoices(question.prompt, question.choices, !busy && !checkingAnswer) { choice ->
                        val liveNow = clock?.now(SystemClock.elapsedRealtime()) ?: Instant.now()
                        if (busy || checkingAnswer || match?.question?.position != question.position ||
                            ends?.let { !liveNow.isBefore(it) } != false) return@DuelChoices
                        busy = true
                        actionError = null
                        scope.launch {
                            try {
                                val started = SystemClock.elapsedRealtime()
                                withContext(Dispatchers.IO) { api.answerWordDuel(session,id,question.position,choice) }
                                    .onSuccess { next ->
                                        apply(next, started); error = null
                                        feedback = next.lastCorrect?.let { if(it) "إجابة صحيحة" else "إجابة خاطئة" }
                                    }.onFailure {
                                        checkingAnswer = true
                                        actionError = "تعذر تأكيد الإجابة. جارٍ المزامنة."
                                        // Do not accept another choice until a server snapshot
                                        // determines if this one committed despite a timeout.
                                    }
                            } finally {
                                busy = false
                                if (checkingAnswer) refreshes.trySend(Unit)
                            }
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

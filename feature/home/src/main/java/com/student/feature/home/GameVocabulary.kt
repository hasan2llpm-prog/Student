package com.student.feature.home

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlin.math.abs
import kotlin.random.Random

/**
 * The headwords and Arabic meanings are the existing Oxford list bundled with
 * Student. English clues are real Princeton WordNet 3.0 glosses/examples (see
 * wordnet_3_0_license.txt), plus actual seed examples already in Student.
 * Unmatched entries deliberately have null clues, not generated definitions.
 */
internal data class GameVocabularyWord(
    val word: String,
    val meaningAr: String,
    val level: String,
    val pos: String,
    val definition: String?,
    val example: String?,
    val imageQuery: String?,
    val synonyms: Set<String> = emptySet(),
    val canonicalLemma: String = word
)

internal data class GameVocabularyQuestion(
    val target: GameVocabularyWord,
    val choices: List<String>,
    val correctIndex: Int
)

private data class WordNetGameClue(
    val pos: String,
    val definition: String,
    val example: String?,
    val synonyms: Set<String>,
    val imageQuery: String?,
    val lemma: String
)

internal fun gameWordKey(value: String): String = value.trim().lowercase(Locale.ROOT)
    .replace('’', '\'').replace(Regex("\\s+"), " ")

private fun posLabel(value: String, fallback: String): String = when (value) {
    "n" -> "noun"
    "v" -> "verb"
    "a" -> "adjective"
    "r" -> "adverb"
    else -> fallback
}

private object GameVocabularyCache {
    private val mutex = Mutex()
    @Volatile private var cached: List<GameVocabularyWord>? = null

    suspend fun get(context: Context): List<GameVocabularyWord> = withContext(Dispatchers.IO) {
        mutex.withLock {
            cached?.let { return@withLock it }
            val app = context.applicationContext
            val clues = runCatching {
                val raw = app.assets.open("student_game_wordnet.json").bufferedReader(Charsets.UTF_8)
                    .use { it.readText() }
                val array = JSONArray(raw)
                buildMap {
                    for (i in 0 until array.length()) {
                        // Compact immutable asset: word,pos,definition,example,
                        // synonyms,synset (provenance),imageQuery,canonicalLemma.
                        val row = array.getJSONArray(i)
                        val synonyms = row.optJSONArray(4)
                        val related = buildSet {
                            if (synonyms != null) for (j in 0 until synonyms.length()) {
                                synonyms.optString(j).takeIf { it.isNotBlank() }?.let { add(gameWordKey(it)) }
                            }
                        }
                        val word = row.getString(0)
                        val definition = row.getString(2)
                        if (word.isNotBlank() && definition.isNotBlank()) put(gameWordKey(word), WordNetGameClue(
                            pos = row.optString(1),
                            definition = definition,
                            example = row.optString(3).takeIf { !row.isNull(3) && it.isNotBlank() },
                            synonyms = related,
                            imageQuery = row.optString(6).takeIf { !row.isNull(6) && it.isNotBlank() },
                            lemma = row.optString(7).ifBlank { word }
                        ))
                    }
                }
            }.getOrDefault(emptyMap())
            val seed = EnglishSeedContent.words.associateBy { gameWordKey(it.word) }
            val source = loadOxford5000Vocabulary(app)
            val actual = source.map { entry ->
                val key = gameWordKey(entry.word)
                val clue = clues[key]
                val seedExample = seed[key]?.example?.takeIf { it.isNotBlank() }
                GameVocabularyWord(
                    word = entry.word.trim(),
                    meaningAr = entry.meaningAr.trim(),
                    level = entry.level,
                    pos = posLabel(clue?.pos.orEmpty(), entry.primaryVocabularyCategory()),
                    definition = clue?.definition,
                    example = clue?.example ?: seedExample ?: entry.example.takeIf { it.isNotBlank() },
                    imageQuery = clue?.imageQuery,
                    synonyms = clue?.synonyms.orEmpty(),
                    canonicalLemma = clue?.lemma ?: entry.word
                )
            }.filter { it.word.isNotBlank() && it.meaningAr.isNotBlank() }
                .distinctBy { gameWordKey(it.word) }
            // Preserve actual source data only: never synthesize a fake replacement bank.
            if (actual.isNotEmpty()) cached = actual
            actual
        }
    }
}

internal suspend fun loadGameVocabulary(context: Context): List<GameVocabularyWord> =
    GameVocabularyCache.get(context)

private fun exactWordPattern(word: String): Regex =
    Regex("(?<![A-Za-z])" + Regex.escape(word.replace('’', '\'')) + "(?![A-Za-z])", RegexOption.IGNORE_CASE)

/** Mask exact target in authentic example; no guessing inflected answers for context. */
internal fun maskedGameExample(word: GameVocabularyWord): String? {
    val raw = word.example?.trim()?.replace('’', '\'')?.takeIf { it.isNotBlank() } ?: return null
    val target = word.word.trim().replace('’', '\'')
    if (target.isBlank()) return null
    val pattern = exactWordPattern(target)
    if (!pattern.containsMatchIn(raw)) return null
    val masked = pattern.replace(raw, "____")
    return masked.takeIf { it != raw && !pattern.containsMatchIn(it) && it.count(Char::isLetter) >= 5 }
}

/**
 * WordNet glosses can contain the answer or its canonical inflection. Hide those
 * tokens, but preserve every other genuine word in the definition.
 */
internal fun maskedGameDefinition(word: GameVocabularyWord): String? {
    var masked = word.definition?.trim()?.replace('’', '\'')?.takeIf { it.isNotBlank() } ?: return null
    val targets = listOf(word.word, word.canonicalLemma)
        .map { gameWordKey(it) }.filter { it.isNotBlank() }.distinct().sortedByDescending { it.length }
    targets.forEach { term ->
        masked = exactWordPattern(term).replace(masked, "____")
        if (term.length >= 4 && term.matches(Regex("[a-z]+"))) {
            // Avoid leaking plurals/derived tokens that literally contain the solution.
            val token = Regex("\\b[A-Za-z]*" + Regex.escape(term) + "[A-Za-z]*\\b", RegexOption.IGNORE_CASE)
            masked = token.replace(masked, "____")
        }
    }
    return masked.takeIf { it.count(Char::isLetter) >= 8 }
}

private fun eligibleHeadword(word: GameVocabularyWord): Boolean =
    word.word.matches(Regex("[A-Za-z][A-Za-z’' -]{0,39}")) && word.meaningAr.isNotBlank()

private fun levelRank(value: String): Int = listOf("A1", "A2", "B1", "B2", "C1", "C2")
    .indexOf(value.uppercase(Locale.ROOT)).takeIf { it >= 0 } ?: 2

private fun excludedDistractor(target: GameVocabularyWord, candidate: GameVocabularyWord, clue: String, clueWords: Set<String>): Boolean {
    val actual = gameWordKey(target.word)
    val option = gameWordKey(candidate.word)
    if (actual == option) return true
    if (option == gameWordKey(target.canonicalLemma) || actual == gameWordKey(candidate.canonicalLemma)) return true
    if (gameWordKey(target.canonicalLemma) == gameWordKey(candidate.canonicalLemma)) return true
    if (option in target.synonyms || actual in candidate.synonyms) return true
    if (candidate.meaningAr.trim() == target.meaningAr.trim()) return true
    // Never use a clue word itself as a distractor (especially context blanks).
    if (option in clueWords || (' ' in option && exactWordPattern(candidate.word).containsMatchIn(clue.replace('’', '\'')))) return true
    return false
}

private fun makeQuestion(
    target: GameVocabularyWord,
    choicesPool: List<GameVocabularyWord>,
    requireExample: Boolean,
    random: Random
): GameVocabularyQuestion? {
    val clue = if (requireExample) maskedGameExample(target) ?: return null
        else maskedGameDefinition(target) ?: maskedGameExample(target) ?: return null
    val clueWords = Regex("[A-Za-z][A-Za-z'’\\-]*").findAll(clue).map { gameWordKey(it.value) }.toSet()
    val allowed = choicesPool.filterNot { excludedDistractor(target, it, clue, clueWords) }
    val samePos = allowed.filter { it.pos == target.pos }
    val nearest = samePos.filter {
        abs(levelRank(it.level) - levelRank(target.level)) <= 1 &&
            it.word.count { ch -> ch == ' ' } == target.word.count { ch -> ch == ' ' }
    }
    val distractors = mutableListOf<GameVocabularyWord>()
    val selected = mutableSetOf<String>()
    fun fill(pool: List<GameVocabularyWord>) {
        if (distractors.size >= 3) return
        for (candidate in pool.shuffled(random)) {
            if (selected.add(gameWordKey(candidate.word))) distractors += candidate
            if (distractors.size == 3) break
        }
    }
    fill(nearest)
    fill(samePos)
    fill(allowed)
    if (distractors.size != 3) return null
    val options = (distractors.map { it.word } + target.word).shuffled(random)
    val correctIndex = options.indexOf(target.word)
    return GameVocabularyQuestion(target, options, correctIndex)
}

/** Shared by all modes. Actual English headwords, four unique choices, unique targets. */
internal fun gameQuestions(
    words: List<GameVocabularyWord>,
    count: Int = 10,
    requireExample: Boolean = false,
    random: Random = Random.Default
): List<GameVocabularyQuestion> {
    val options = words.filter(::eligibleHeadword).distinctBy { gameWordKey(it.word) }
    val genuineClues = options.filter {
        if (requireExample) !it.example.isNullOrBlank()
        else !it.definition.isNullOrBlank() || !it.example.isNullOrBlank()
    }
    // Definition/Context modes never pretend a missing English clue exists.
    return genuineClues.shuffled(random).asSequence()
        .mapNotNull { makeQuestion(it, options, requireExample, random) }
        .take(count.coerceIn(1, 100)).toList()
}

/** Visual game deliberately mixes concrete nouns and genuine definition clues. */
internal fun visualGuessQuestions(
    words: List<GameVocabularyWord>,
    count: Int = 10,
    visualEnabled: Boolean = true,
    random: Random = Random.Default
): List<GameVocabularyQuestion> {
    val options = words.filter(::eligibleHeadword).distinctBy { gameWordKey(it.word) }
    val eligible = options.filter { !it.definition.isNullOrBlank() || !it.example.isNullOrBlank() }
    val size = count.coerceIn(1, 10)
    val preferred = if (visualEnabled) eligible.filter(::hasVerifiedGameVisual)
        .shuffled(random).take((size + 1) / 2) else emptyList()
    val preferredKeys = preferred.map { gameWordKey(it.word) }.toSet()
    val rest = eligible.filterNot { gameWordKey(it.word) in preferredKeys }.shuffled(random)
    val questions = (preferred + rest).asSequence()
        .mapNotNull { makeQuestion(it, options, false, random) }.take(size).toList()
    // Start with a verified concrete noun so the visual mode is immediately
    // distinguishable from definition practice. All questions remain unique.
    val firstVisual = if (visualEnabled) questions.firstOrNull { hasVerifiedGameVisual(it.target) } else null
    return if (firstVisual == null) questions.shuffled(random)
        else listOf(firstVisual) + questions.filterNot { it === firstVisual }.shuffled(random)
}

private fun gameAccountKey(userId: String): String =
    MessageDigest.getInstance("SHA-256").digest(userId.toByteArray(Charsets.UTF_8))
        .joinToString("") { "%02x".format(it) }

/** Private per-account mistake list; no automatic cloud data or diamond transactions. */
internal class GameReviewStore(context: Context, userId: String) {
    private val prefs = context.applicationContext.getSharedPreferences(
        "student_game_review_${gameAccountKey(userId)}", Context.MODE_PRIVATE
    )

    suspend fun list(): List<GameVocabularyWord> = withContext(Dispatchers.IO) {
        runCatching { read() }.getOrDefault(emptyList())
    }

    suspend fun add(word: GameVocabularyWord): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            synchronized(prefs) {
                val rows = read().filterNot { gameWordKey(it.word) == gameWordKey(word.word) }
                require(rows.size < 300) { "قائمة المراجعة تضم 300 كلمة. احذف كلمة قبل إضافة أخرى." }
                write(listOf(word) + rows)
            }
        }
    }

    suspend fun remove(word: String): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            synchronized(prefs) {
                write(read().filterNot { gameWordKey(it.word) == gameWordKey(word) })
            }
        }
    }

    private fun read(): List<GameVocabularyWord> {
        val rows = JSONArray(prefs.getString("words", "[]") ?: "[]")
        return buildList {
            for (i in 0 until minOf(rows.length(), 300)) {
                val row = rows.getJSONObject(i)
                val word = row.optString("word")
                val meaning = row.optString("meaning")
                if (word.isNotBlank() && meaning.isNotBlank()) add(GameVocabularyWord(
                    word, meaning, row.optString("level"), row.optString("pos"),
                    row.optString("definition").takeIf { it.isNotBlank() },
                    row.optString("example").takeIf { it.isNotBlank() },
                    null, emptySet(), row.optString("lemma").ifBlank { word }
                ))
            }
        }
    }

    private fun write(rows: List<GameVocabularyWord>) {
        val array = JSONArray()
        rows.forEach { word ->
            array.put(JSONObject().put("word", word.word).put("meaning", word.meaningAr)
                .put("level", word.level).put("pos", word.pos)
                .put("definition", word.definition.orEmpty()).put("example", word.example.orEmpty())
                .put("lemma", word.canonicalLemma))
        }
        check(prefs.edit().putString("words", array.toString()).commit()) { "تعذر حفظ قائمة المراجعة." }
    }
}

internal data class GamePracticeSummary(
    val completed: Int,
    val correct: Int,
    val answered: Int,
    val byMode: Map<String, Int>
)

/** Tiny local practice statistics, reset by Baghdad calendar day, never rewards. */
internal class GamePracticeStore(context: Context, userId: String) {
    private val prefs = context.applicationContext.getSharedPreferences(
        "student_game_practice_${gameAccountKey(userId)}", Context.MODE_PRIVATE
    )
    private fun todayKey() = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply {
        timeZone = TimeZone.getTimeZone("Asia/Baghdad")
    }.format(Date())

    private fun current(date: String): JSONObject {
        val raw = JSONObject(prefs.getString("today", "{}") ?: "{}")
        return if (raw.optString("date") == date) raw
        else JSONObject().put("date", date).put("ids", JSONArray()).put("modes", JSONObject())
            .put("completed", 0).put("correct", 0).put("answered", 0)
    }

    suspend fun today(): GamePracticeSummary = withContext(Dispatchers.IO) {
        runCatching {
            val state = current(todayKey())
            val modes = state.optJSONObject("modes") ?: JSONObject()
            GamePracticeSummary(state.optInt("completed"), state.optInt("correct"), state.optInt("answered"),
                buildMap { modes.keys().forEach { key -> put(key, modes.optInt(key)) } })
        }.getOrDefault(GamePracticeSummary(0, 0, 0, emptyMap()))
    }

    suspend fun recordCompleted(mode: String, gameId: String, correct: Int, total: Int): Result<Unit> =
        withContext(Dispatchers.IO) {
            runCatching {
                require(mode in setOf("guess_game", "word_duel", "context_run", "listen_spell", "odd_one_out", "word_wheel", "speed_true_false"))
                require(gameId.isNotBlank() && gameId.length <= 80 && total in 1..100 && correct in 0..total)
                synchronized(prefs) {
                    val state = current(todayKey())
                    val ids = state.optJSONArray("ids") ?: JSONArray()
                    if ((0 until ids.length()).any { ids.optString(it) == gameId }) return@synchronized
                    require(ids.length() < 256) { "بلغت حد جولات التدريب المحلية لهذا اليوم." }
                    ids.put(gameId)
                    val modes = state.optJSONObject("modes") ?: JSONObject()
                    modes.put(mode, modes.optInt(mode) + 1)
                    state.put("ids", ids).put("modes", modes)
                        .put("completed", state.optInt("completed") + 1)
                        .put("correct", state.optInt("correct") + correct)
                        .put("answered", state.optInt("answered") + total)
                    check(prefs.edit().putString("today", state.toString()).commit())
                }
            }
        }
}

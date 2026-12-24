package com.student.feature.home

import android.os.SystemClock
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.util.Locale
import java.util.UUID
import kotlin.random.Random

internal const val LANGUAGE_GAME_ROUND_MS = 15_000L

/** Monotonic countdown: taps cannot beat an expired deadline and backgrounding
 * pauses local practice instead of silently playing unseen questions. */
@Stable
internal class LanguageRoundClock(autoStart: Boolean) {
    var started by mutableStateOf(autoStart)
        private set
    var remainingMillis by mutableLongStateOf(LANGUAGE_GAME_ROUND_MS)
        private set
    private var deadlineMillis: Long? = null

    fun start() {
        if (!started) started = true
        resume()
    }

    fun resume() {
        if (started && remainingMillis > 0L && deadlineMillis == null) {
            deadlineMillis = SystemClock.elapsedRealtime() + remainingMillis
        }
    }

    fun leftNow(): Long = deadlineMillis?.let {
        (it - SystemClock.elapsedRealtime()).coerceIn(0L, LANGUAGE_GAME_ROUND_MS)
    } ?: remainingMillis

    fun tick(): Long {
        remainingMillis = leftNow()
        return remainingMillis
    }

    fun pause() {
        remainingMillis = leftNow()
        deadlineMillis = null
    }

    fun expired(): Boolean = started && leftNow() == 0L
}

internal data class LanguageRoundAnswer(
    val correct: Boolean,
    val timedOut: Boolean = false,
    val selectedOption: Int? = null
)

/** One result per round and one id per completed game. This is local practice,
 * never a wallet or server reward. */
@Stable
internal class LanguageRunProgress {
    val gameId: String = UUID.randomUUID().toString()
    var index by mutableIntStateOf(0)
        private set
    var correct by mutableIntStateOf(0)
        private set
    var feedback by mutableStateOf<LanguageRoundAnswer?>(null)
        private set
    var reviewSaved by mutableIntStateOf(0)
        private set

    fun finish(answer: LanguageRoundAnswer): Boolean {
        if (feedback != null) return false
        feedback = answer
        if (answer.correct) correct++
        return true
    }

    fun markReviewSaved() { reviewSaved++ }

    fun advance() {
        if (feedback == null) return
        index++
        feedback = null
    }
}

/** Only questions with a genuine example containing the exact Oxford headword are
 * selected. Inflected-only samples are excluded so all four displayed choices
 * are grammatically usable for the exact missing token. */
internal fun contextRunRounds(words: List<GameVocabularyWord>, count: Int = 10): List<GameVocabularyQuestion> {
    val eligible = words.filter { word ->
        val example = word.example ?: return@filter false
        val exact = Regex("(?i)(?<![A-Za-z])" + Regex.escape(word.word) + "(?![A-Za-z])")
        exact.containsMatchIn(example) && maskedGameExample(word) != null
    }
    return gameQuestions(eligible, count = count, requireExample = true)
        .filter { question ->
            question.choices.size == 4 && question.correctIndex in question.choices.indices &&
                question.choices[question.correctIndex].equals(question.target.word, ignoreCase = true) &&
                maskedGameExample(question.target) != null
        }
}

internal data class LanguageSpellingRound(
    val target: GameVocabularyWord,
    val shuffledLetters: List<Char>
)

/** Tiles are indexed, not just characters, so repeated letters remain separate.
 * All letters are taken directly from genuine single-word Oxford vocabulary. */
internal fun listenSpellingRounds(
    words: List<GameVocabularyWord>, count: Int = 10, random: Random = Random.Default
): List<LanguageSpellingRound> = words.asSequence()
    .filter { it.word.matches(Regex("[A-Za-z]{3,12}")) && it.word.lowercase(Locale.ROOT).toSet().size > 1 }
    .distinctBy { it.word.lowercase(Locale.ROOT) }
    .toList()
    .shuffled(random)
    .take(count)
    .map { word ->
        val actual = word.word.lowercase(Locale.ROOT).toList()
        val scrambled = actual.shuffled(random).toMutableList()
        if (scrambled == actual) {
            val other = scrambled.indexOfFirst { it != scrambled.first() }
            if (other > 0) {
                val initial = scrambled[0]
                scrambled[0] = scrambled[other]
                scrambled[other] = initial
            }
        }
        LanguageSpellingRound(word, scrambled)
    }

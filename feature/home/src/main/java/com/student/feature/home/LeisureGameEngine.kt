package com.student.feature.home

import com.student.core.data.StudentFeature
import java.util.Locale
import java.util.UUID
import kotlin.random.Random

/** All modes practice real bundled words; no awards, payment or cloud-score calls. */
internal enum class LeisureMode(
    val feature: StudentFeature,
    val fallbackTitle: String,
    val fallbackDescription: String,
    val questionLimit: Int,
    val timeLimitMs: Long?,
    val feedbackMs: Long
) {
    ODD(StudentFeature.ODD_ONE_OUT, "الكلمة المختلفة", "اختر الكلمة التي لا تنتمي للمجموعة", 10, 10_000L, 1000L),
    WHEEL(StudentFeature.WORD_WHEEL, "عجلة الكلمات", "رتّب الحروف لتطابق المعنى", 10, null, 1000L),
    RUSH(StudentFeature.SPEED_TRUE_FALSE, "صح أم خطأ", "يمين صح • يسار خطأ", 15, 4_000L, 650L)
}

/** Categories are hand-vetted semantic groups, not guessed from POS or CEFR.
 * Only entries actually present in Oxford with their bundled meanings are used.
 * Domains prevent ambiguous distractors from related food/object/people groups.
 */
private data class VettedWordGroup(val title: String, val domain: String, val terms: Set<String>)
private val vettedWordGroups = listOf(
    VettedWordGroup("الفواكه", "food", setOf("apple", "banana", "lemon")),
    VettedWordGroup("الخضراوات", "food", setOf("carrot", "potato", "onion", "pepper")),
    VettedWordGroup("الأثاث", "objects", setOf("chair", "table", "bed", "cupboard", "desk")),
    VettedWordGroup("الملابس", "objects", setOf("shirt", "trousers", "jeans", "jacket", "coat", "skirt", "dress", "hat", "sweater")),
    VettedWordGroup("وسائل النقل", "transport", setOf("bicycle", "bus", "train", "plane", "car", "truck", "boat", "ship", "taxi", "motorcycle")),
    VettedWordGroup("الآلات الموسيقية", "instruments", setOf("guitar", "piano", "drum")),
    VettedWordGroup("أجزاء الجسم", "body", setOf("leg", "hand", "foot", "eye", "ear", "nose", "mouth", "knee", "elbow", "shoulder", "neck", "finger", "toe")),
    VettedWordGroup("الألوان", "properties", setOf("blue", "red", "green", "yellow", "purple", "black", "white", "grey", "brown", "pink")),
    VettedWordGroup("الرياضات", "sports", setOf("football", "tennis", "basketball", "rugby", "golf", "swimming")),
    VettedWordGroup("المهن", "people", setOf("teacher", "doctor", "nurse", "engineer", "lawyer", "farmer", "pilot", "driver", "dentist", "journalist", "actor")),
    VettedWordGroup("أفراد الأسرة", "people", setOf("mother", "father", "sister", "brother", "aunt", "uncle", "cousin", "grandfather", "grandmother", "daughter", "son")),
    VettedWordGroup("الطقس", "nature", setOf("rain", "snow", "storm")),
    VettedWordGroup("أدوات الكتابة", "objects", setOf("pen", "pencil", "notebook")),
    VettedWordGroup("المواد الدراسية", "study", setOf("mathematics", "history", "geography", "biology", "chemistry", "physics")),
    VettedWordGroup("الثدييات", "nature", setOf("cat", "dog", "cow", "horse", "sheep", "pig", "mouse", "lion", "elephant", "monkey")),
    VettedWordGroup("المشروبات", "food", setOf("water", "tea", "coffee", "juice")),
    VettedWordGroup("أدوات المائدة", "objects", setOf("spoon", "fork", "knife", "plate", "cup", "bowl")),
    VettedWordGroup("المعالم الطبيعية", "nature", setOf("mountain", "hill", "river", "lake", "sea", "ocean", "beach", "island", "desert", "forest", "valley")),
    VettedWordGroup("المواد الصلبة", "properties", setOf("wood", "metal", "plastic", "steel")),
    VettedWordGroup("وحدات الزمن", "time", setOf("second", "hour", "day", "week", "month", "year")),
    VettedWordGroup("منتجات الألبان", "food", setOf("milk", "cheese", "butter")),
    VettedWordGroup("الأماكن العامة", "places", setOf("hospital", "school", "university", "airport", "hotel", "station", "library", "museum", "cinema", "restaurant"))
)
private data class ActualWordGroup(val title: String, val domain: String, val words: List<GameVocabularyWord>)
private data class CategorizedWord(val word: GameVocabularyWord, val domain: String)

internal sealed interface LeisureAnswer {
    data class Option(val index: Int) : LeisureAnswer
    data class Letters(val text: String) : LeisureAnswer
    data class Truth(val value: Boolean) : LeisureAnswer
}

internal sealed interface LeisureQuestion {
    fun isCorrect(answer: LeisureAnswer?): Boolean
    data class Odd(val options: List<GameVocabularyWord>, val oddIndex: Int, val category: String) : LeisureQuestion {
        override fun isCorrect(answer: LeisureAnswer?) = (answer as? LeisureAnswer.Option)?.index == oddIndex
    }
    data class Wheel(val target: GameVocabularyWord, val letters: List<Char>) : LeisureQuestion {
        override fun isCorrect(answer: LeisureAnswer?) =
            (answer as? LeisureAnswer.Letters)?.text?.lowercase(Locale.ROOT) == gameWordKey(target.word)
    }
    data class Rush(val target: GameVocabularyWord, val shownMeaning: String, val matching: Boolean) : LeisureQuestion {
        override fun isCorrect(answer: LeisureAnswer?) = (answer as? LeisureAnswer.Truth)?.value == matching
    }
}

private fun actualGroups(words: List<GameVocabularyWord>): List<ActualWordGroup> {
    val source = words.asSequence()
        .filter { it.meaningAr.isNotBlank() }
        .associateBy { gameWordKey(it.word) }
    return vettedWordGroups.mapNotNull { group ->
        val entries = group.terms.mapNotNull(source::get)
        ActualWordGroup(group.title, group.domain, entries).takeIf { entries.size >= 3 }
    }
}

private fun oddQuestions(words: List<GameVocabularyWord>, count: Int, random: Random): List<LeisureQuestion> {
    val groups = actualGroups(words).shuffled(random)
    if (groups.size < 2) return emptyList()
    // Distinct groups and unique targets in a round. Reserve other groups
    // for outsiders; require a disjoint broader domain as well.
    val roundGroups = groups.take(minOf(count, groups.size - 1))
    val reserved = groups.drop(roundGroups.size).flatMap { group -> group.words.map { CategorizedWord(it, group.domain) } }
    val usedOutsiders = mutableSetOf<String>()
    return roundGroups.mapNotNull { group ->
        val outsiders = reserved.filter { it.domain != group.domain && gameWordKey(it.word.word) !in usedOutsiders }
        val odd = outsiders.randomOrNull(random) ?: return@mapNotNull null
        usedOutsiders += gameWordKey(odd.word.word)
        val related = group.words.shuffled(random).take(3)
        val options = (related + odd.word).shuffled(random)
        LeisureQuestion.Odd(options, options.indexOf(odd.word), group.title)
    }
}

private fun wheelQuestions(words: List<GameVocabularyWord>, count: Int, random: Random): List<LeisureQuestion> {
    val eligible = words.asSequence().filter {
        gameWordKey(it.word).matches(Regex("[a-z]{5,6}")) &&
            it.meaningAr.isNotBlank() && gameWordKey(it.word).toSet().size >= 3
    }.distinctBy { gameWordKey(it.word) }.toList()
    // Reject letter multisets with more than one real headword in the source:
    // the given clue then has a single Oxford solution, even for anagrams.
    val signatureCounts = eligible.groupingBy { gameWordKey(it.word).toCharArray().sorted().joinToString("") }.eachCount()
    return eligible.filter { signatureCounts[gameWordKey(it.word).toCharArray().sorted().joinToString("")] == 1 }
        .shuffled(random).take(count).map { target ->
            val original = gameWordKey(target.word).toList()
            var scrambled = original.shuffled(random)
            if (scrambled == original) {
                // Bounded deterministic fallback, never show the word in order.
                val swap = original.indexOfFirst { it != original.first() }
                scrambled = original.toMutableList().apply {
                    val value = this[0]; this[0] = this[swap]; this[swap] = value
                }
            }
            LeisureQuestion.Wheel(target, scrambled)
        }
}

private fun normalizedMeaning(value: String): String =
    value.trim().replace(Regex("[\\u064B-\\u065F\\u0670]"), "").replace(Regex("\\s+"), " ")

private fun rushQuestions(words: List<GameVocabularyWord>, count: Int, random: Random): List<LeisureQuestion> {
    val pool = actualGroups(words).flatMap { group -> group.words.map { CategorizedWord(it, group.domain) } }
        .distinctBy { gameWordKey(it.word.word) }
    if (pool.size < 4) return emptyList()
    val targets = pool.shuffled(random).take(count)
    // Random balanced states; neither a fake Arabic phrase nor a guessed
    // meaning is manufactured. False pairs are across vetted semantic domains.
    val truths = (List((targets.size + 1) / 2) { true } + List(targets.size / 2) { false }).shuffled(random)
    return targets.mapIndexedNotNull { index, target ->
        if (truths[index]) LeisureQuestion.Rush(target.word, target.word.meaningAr, true)
        else {
            val alternate = pool.filter {
                it.domain != target.domain &&
                    normalizedMeaning(it.word.meaningAr) != normalizedMeaning(target.word.meaningAr) &&
                    gameWordKey(it.word.word) !in target.word.synonyms &&
                    gameWordKey(target.word.word) !in it.word.synonyms
            }.randomOrNull(random) ?: return@mapIndexedNotNull null
            LeisureQuestion.Rush(target.word, alternate.word.meaningAr, false)
        }
    }
}

internal fun buildLeisureQuestions(mode: LeisureMode, words: List<GameVocabularyWord>, random: Random = Random.Default): List<LeisureQuestion> =
    when (mode) {
        LeisureMode.ODD -> oddQuestions(words, mode.questionLimit, random)
        LeisureMode.WHEEL -> wheelQuestions(words, mode.questionLimit, random)
        LeisureMode.RUSH -> rushQuestions(words, mode.questionLimit, random)
    }

internal data class LeisureFeedback(val answer: LeisureAnswer?, val correct: Boolean, val comboBonus: Boolean)

/** Immutable, single-answer, local-only round state shared by all three modes.
 * Combo bonus is only in-memory practice points, never a diamond balance.
 */
internal data class LeisureProgress(
    val id: String = UUID.randomUUID().toString(),
    val mode: LeisureMode,
    val questions: List<LeisureQuestion>,
    val index: Int = 0,
    val correct: Int = 0,
    val answered: Int = 0,
    val streak: Int = 0,
    val bestStreak: Int = 0,
    val practicePoints: Int = 0,
    val feedback: LeisureFeedback? = null,
    val complete: Boolean = false
) {
    val current: LeisureQuestion? get() = questions.getOrNull(index).takeUnless { complete }

    fun answer(expectedIndex: Int, selection: LeisureAnswer?): LeisureProgress {
        val question = current ?: return this
        if (index != expectedIndex || feedback != null) return this
        val success = question.isCorrect(selection)
        val nextStreak = if (success) streak + 1 else 0
        val combo = mode == LeisureMode.RUSH && success && nextStreak % 5 == 0
        return copy(
            correct = correct + if (success) 1 else 0,
            answered = answered + 1,
            streak = nextStreak,
            bestStreak = maxOf(bestStreak, nextStreak),
            practicePoints = practicePoints + (if (success) 1 else 0) + (if (combo) 2 else 0),
            feedback = LeisureFeedback(selection, success, combo)
        )
    }

    fun advance(expectedIndex: Int): LeisureProgress {
        if (complete || feedback == null || index != expectedIndex) return this
        return if (index + 1 >= questions.size) copy(complete = true)
        else copy(index = index + 1, feedback = null)
    }
}

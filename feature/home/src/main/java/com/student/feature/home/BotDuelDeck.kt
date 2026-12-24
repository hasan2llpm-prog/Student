package com.student.feature.home

import kotlin.random.Random

/** A local translation question; no example/definition, network or wallet needed. */
internal data class BotQuestion(
    val word: GameVocabularyWord,
    val prompt: String,
    val choices: List<String>,
    val correctIndex: Int
)

private data class BotVocabularyEntry(
    val source: GameVocabularyWord,
    val headword: String,
    val lemma: String,
    val meaning: String,
    val meaningKey: String,
    val posLevel: Pair<String, String>
)

/**
 * Build up to 40 English-to-Arabic questions using real Oxford meanings.
 * Normalize and shuffle the vocabulary once, then fill from nearby grammatical
 * groups. Unlike the definition-mode generator, this does not traverse the
 * entire dictionary with regex for every target and accepts words without a
 * WordNet clue. Answers/headwords are unique and no translations are invented.
 */
internal fun botDeck(
    words: List<GameVocabularyWord>,
    count: Int = 40,
    random: Random = Random.Default
): List<BotQuestion> {
    val headwordPattern = Regex("[A-Za-z][A-Za-z’' -]{0,39}")
    val spaces = Regex("\\s+")
    val bank = words.mapNotNull { word ->
        val text = word.word.trim()
        val meaning = word.meaningAr.trim()
        if (!headwordPattern.matches(text) || meaning.isBlank()) return@mapNotNull null
        BotVocabularyEntry(
            source = word, headword = gameWordKey(text), lemma = gameWordKey(word.canonicalLemma).ifBlank { gameWordKey(text) },
            meaning = meaning, meaningKey = meaning.replace(spaces, " "),
            posLevel = word.pos to word.level
        )
    }.distinctBy { it.headword }.shuffled(random)
    if (bank.size < 4) return emptyList()

    val sameLevel = bank.groupBy { it.posLevel }
    val samePos = bank.groupBy { it.posLevel.first }
    val result = ArrayList<BotQuestion>(count.coerceIn(1, 40))
    for (target in bank) {
        val selected = linkedSetOf(target.meaningKey)
        val distractors = ArrayList<String>(3)
        fun fill(pool: List<BotVocabularyEntry>) {
            if (distractors.size >= 3 || pool.isEmpty()) return
            // Rotate within an already shuffled list to avoid repeatedly using
            // the same distractors, without allocating a new 5,000-item list.
            val start = random.nextInt(pool.size)
            for (offset in 0 until pool.size) {
                val candidate = pool[(start + offset) % pool.size]
                if (candidate.headword == target.headword ||
                    candidate.lemma == target.lemma ||
                    candidate.headword in target.source.synonyms ||
                    target.headword in candidate.source.synonyms) continue
                if (!selected.add(candidate.meaningKey)) continue
                distractors += candidate.meaning
                if (distractors.size == 3) return
            }
        }
        fill(sameLevel[target.posLevel].orEmpty())
        fill(samePos[target.posLevel.first].orEmpty())
        fill(bank)
        if (distractors.size != 3) continue
        val options = (distractors + target.meaning).shuffled(random)
        val answer = options.indexOf(target.meaning)
        if (answer !in options.indices) continue
        result += BotQuestion(target.source, target.source.word, options, answer)
        if (result.size >= count.coerceIn(1, 40)) break
    }
    return result
}

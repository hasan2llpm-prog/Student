package com.student.feature.home

import org.junit.Assert.*
import org.junit.Test
import kotlin.random.Random

class BotDuelDeckTest {
    private fun word(head: String, meaning: String, synonyms: Set<String> = emptySet()) =
        GameVocabularyWord(head, meaning, "A1", "noun", null, null, null, synonyms)

    @Test fun buildsFortyUniqueOfflineTranslationQuestionsWithoutDefinitions() {
        val bank = (0 until 80).map { i ->
            word("word" + ('a' + i / 26) + ('a' + i % 26), "معنى $i")
        }
        val rounds = botDeck(bank, random = Random(42))
        assertEquals(40, rounds.size)
        assertEquals(40, rounds.map { it.prompt }.toSet().size)
        for (question in rounds) {
            assertEquals(4, question.choices.size)
            assertEquals(4, question.choices.toSet().size)
            assertEquals(question.word.meaningAr, question.choices[question.correctIndex])
            assertTrue(question.choices.all { meaning -> bank.any { it.meaningAr == meaning } })
            assertNull(question.word.definition)
        }
    }

    @Test fun excludesSynonymsAndDuplicateMeaningsFromChoices() {
        val bank = listOf(
            word("cat", "قط", setOf("feline")),
            word("feline", "سنوري", setOf("cat")),
            word("kitty", "قط"),
            word("dog", "كلب"),
            word("horse", "حصان"),
            word("bird", "طائر"),
            word("bread", "خبز")
        )
        val rounds = botDeck(bank, random = Random(7))
        val cat = rounds.first { it.prompt == "cat" }
        assertFalse("سنوري" in cat.choices)
        assertEquals(1, cat.choices.count { it == "قط" })
    }

    @Test fun insufficientUniqueMeaningsReturnsEmptyInsteadOfIncorrectQuiz() {
        val bank = listOf(word("cat", "قط"), word("kitty", "قط"), word("dog", "كلب"), word("horse", "حصان"))
        assertTrue(botDeck(bank, random = Random(1)).isEmpty())
    }
}

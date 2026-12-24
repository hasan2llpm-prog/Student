package com.student.feature.home

import android.content.Context
import com.student.core.data.StudentSession
import com.student.core.data.SupabaseApi
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import java.util.Locale

internal val readerWordPattern = Regex("[\\p{L}\\p{M}]+(?:['’\\-][\\p{L}\\p{M}]+)*")
internal fun readerWordKey(value: String) = value.trim().replace('’', '\'').lowercase(Locale.ROOT)
internal fun readerAlreadyArabic(value: String) = Regex("[\\u0621-\\u064A]").containsMatchIn(value)

internal data class ReaderWordMeaning(val word: String, val translation: String, val pos: String?, val source: String)
internal data class ReaderReviewWord(val meaning: ReaderWordMeaning, val addedAt: Long)

/** Exact dictionary lookup (including explicitly listed spelling variants only). */
internal class ReaderWordLookup(private val context: Context) {
    private val onlineLock = Mutex()
    private val offlineData by lazy(LazyThreadSafetyMode.SYNCHRONIZED) {
        val actualVocabulary = loadOxford5000Vocabulary(context.applicationContext)
        val entries = mutableMapOf<String, MutableList<EnglishWord>>()
        actualVocabulary.forEach { entry ->
            val variants = listOf(entry.word) + entry.word.split(" / ").takeIf { it.size > 1 }.orEmpty()
            variants.distinct().forEach { name ->
                val key = readerWordKey(name)
                if (key.isNotBlank()) entries.getOrPut(key) { mutableListOf() }.add(entry)
            }
        }
        entries
    }

    suspend fun local(word: String): ReaderWordMeaning? = withContext(Dispatchers.IO) {
        val key = readerWordKey(word)
        val dictionary = offlineData[key].orEmpty()
        // The seed list contains real generic Student learning words; it is not Oxford.
        val entries = dictionary.ifEmpty { EnglishSeedContent.words.filter { readerWordKey(it.word) == key } }
        val meaning = entries.map { it.meaningAr.trim() }.filter { it.isNotBlank() }.distinct().joinToString("؛ ")
        if (meaning.isBlank()) null else ReaderWordMeaning(
            word = word,
            translation = meaning.take(1200),
            pos = entries.map { it.partOfSpeech.trim() }.filter { it.isNotBlank() }
                .distinct().joinToString(" / ").takeIf { it.isNotBlank() },
            source = if (dictionary.isNotEmpty()) "قاموس الكلمات على الجهاز" else "قائمة Student التعليمية"
        )
    }

    /**
     * Uses the existing authenticated translation endpoint. Only the selected token
     * is sent, never the document or surrounding paragraphs. The mutex prevents a
     * burst of concurrent AI calls on rapid taps; canceled queued calls are skipped.
     */
    suspend fun online(
        api: SupabaseApi,
        session: StudentSession,
        word: String,
        pos: String?
    ): ReaderWordMeaning? {
        if (word.length !in 1..100 || readerAlreadyArabic(word)) return null
        if (!runCatching { hasValidatedNetwork(context) }.getOrDefault(false)) return null
        return onlineLock.withLock {
            if (!runCatching { hasValidatedNetwork(context) }.getOrDefault(false)) return@withLock null
            val answer = withTimeoutOrNull(15_000L) {
                runInterruptible(Dispatchers.IO) {
                    api.callStudentAi(session, "translate", word).getOrNull()?.trim()
                }
            }
            val actual = answer?.takeIf { it.isNotBlank() && readerAlreadyArabic(it) } ?: return@withLock null
            ReaderWordMeaning(word, actual.take(1200), pos, "ترجمة Student عبر الإنترنت")
        }
    }
}

/**
 * Explicitly saved words live in a per-account private device review list. This
 * doesn't expose selected words on a public feed or upload the document.
 */
internal class ReaderReviewStore(context: Context, userId: String) {
    private val identity = MessageDigest.getInstance("SHA-256").digest(userId.toByteArray())
        .joinToString("") { "%02x".format(it) }
    private val prefs = context.applicationContext.getSharedPreferences(
        "student_reader_review_$identity", Context.MODE_PRIVATE
    )

    suspend fun list(): List<ReaderReviewWord> = withContext(Dispatchers.IO) { runCatching { read() }.getOrDefault(emptyList()) }

    suspend fun save(value: ReaderWordMeaning): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            synchronized(prefs) {
                val key = readerWordKey(value.word)
                require(key.isNotBlank() && value.translation.isNotBlank()) { "لا توجد ترجمة لحفظها." }
                val all = read().filterNot { readerWordKey(it.meaning.word) == key }
                require(all.size < 500) { "وصلت القائمة إلى 500 كلمة. احذف كلمة قديمة قبل حفظ المزيد." }
                write(listOf(ReaderReviewWord(value, System.currentTimeMillis())) + all)
            }
        }
    }

    suspend fun remove(word: String): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            synchronized(prefs) {
                val key = readerWordKey(word)
                write(read().filterNot { readerWordKey(it.meaning.word) == key })
            }
        }
    }

    private fun read(): List<ReaderReviewWord> {
        val values = JSONArray(prefs.getString("words", "[]") ?: "[]")
        return buildList {
            for (i in 0 until minOf(values.length(), 500)) {
                val value = values.getJSONObject(i)
                val token = value.optString("word")
                val translation = value.optString("translation")
                if (token.isNotBlank() && translation.isNotBlank()) {
                    add(ReaderReviewWord(
                        meaning = ReaderWordMeaning(token, translation,
                            value.optString("pos").takeIf { it.isNotBlank() },
                            value.optString("source")),
                        addedAt = value.optLong("addedAt")
                    ))
                }
            }
        }
    }

    private fun write(values: List<ReaderReviewWord>) {
        val array = JSONArray()
        values.forEach { saved ->
            val card = saved.meaning
            array.put(JSONObject()
                .put("word", card.word.take(100))
                .put("translation", card.translation.take(1200))
                .put("pos", card.pos.orEmpty().take(160))
                .put("source", card.source.take(100))
                .put("addedAt", saved.addedAt))
        }
        check(prefs.edit().putString("words", array.toString()).commit()) { "تعذر حفظ قائمة المراجعة على الجهاز." }
    }
}

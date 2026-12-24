package com.student.feature.home

import android.content.Context
import android.graphics.Bitmap
import android.graphics.drawable.BitmapDrawable
import android.net.Uri
import coil.imageLoader
import coil.request.ImageRequest
import coil.request.SuccessResult
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.util.Locale

internal data class GameVisualPhoto(
    val bitmap: Bitmap,
    val title: String,
    val creator: String?,
    val license: String,
    val licenseUrl: String,
    val sourceUrl: String
)

private data class OpenverseCandidate(
    val thumbnail: String,
    val title: String,
    val creator: String?,
    val license: String,
    val licenseUrl: String,
    val sourceUrl: String
)

/**
 * Optional photo cues for pre-curated concrete noun senses only. Anonymous
 * Openverse API; no account credentials, only CC0/Public Domain Mark images,
 * strict mature/sensitivity/relevance checks and a very small traffic budget.
 *
 * A photo becomes a clue ONLY after a real bitmap has decoded. The UI always
 * has an authentic definition/example ready and limits its wait to < 1 second.
 */
internal class GameVisualCues(context: Context) {
    private val app = context.applicationContext
    private val mutex = Mutex()
    private val attempted = mutableSetOf<String>()
    private val cache = LinkedHashMap<String, GameVisualPhoto>(4, .75f, true)
    private var requests = 0

    suspend fun get(word: GameVocabularyWord): GameVisualPhoto? {
        val query = word.imageQuery?.takeIf { word.pos == "noun" &&
            it.matches(Regex("[A-Za-z0-9 -]{3,100}")) } ?: return null
        val key = gameWordKey(word.word)
        return mutex.withLock {
            cache[key]?.let { return@withLock it }
            if (requests >= 5 || key in attempted || !runCatching { hasValidatedNetwork(app) }.getOrDefault(false)) {
                return@withLock null
            }
            attempted += key
            requests++
            val metadata = runInterruptible(Dispatchers.IO) { requestCandidates(word, query) }.firstOrNull()
                ?: return@withLock null

            val result = app.imageLoader.execute(
                ImageRequest.Builder(app)
                    .data(metadata.thumbnail)
                    .size(540, 540)
                    .allowHardware(false)
                    .crossfade(false)
                    .build()
            ) as? SuccessResult ?: return@withLock null
            val bitmap = (result.drawable as? BitmapDrawable)?.bitmap ?: return@withLock null
            if (bitmap.isRecycled || bitmap.width <= 0 || bitmap.height <= 0) return@withLock null
            val photo = GameVisualPhoto(
                bitmap, metadata.title, metadata.creator, metadata.license,
                metadata.licenseUrl, metadata.sourceUrl
            )
            cache[key] = photo
            // Coil retains its own bounded caches. Never recycle a bitmap that
            // a composable or Coil might still be displaying.
            while (cache.size > 2) cache.remove(cache.keys.first())
            photo
        }
    }

    private fun requestCandidates(word: GameVocabularyWord, query: String): List<OpenverseCandidate> {
        return runCatching {
            val endpoint = Uri.parse("https://api.openverse.org/v1/images/").buildUpon()
                .appendQueryParameter("q", query)
                .appendQueryParameter("mature", "false")
                .appendQueryParameter("license", "cc0,pdm")
                .appendQueryParameter("category", "photograph")
                .appendQueryParameter("page_size", "3")
                .build().toString()
            val connection = URL(endpoint).openConnection() as HttpURLConnection
            val root = try {
                connection.instanceFollowRedirects = false
                connection.connectTimeout = 650
                connection.readTimeout = 650
                connection.requestMethod = "GET"
                connection.setRequestProperty("Accept", "application/json")
                connection.setRequestProperty("User-Agent", "Student-Beta educational vocabulary")
                if (connection.responseCode != 200) return emptyList()
                val bytes = ByteArrayOutputStream()
                connection.inputStream.use { input ->
                    val buffer = ByteArray(8192)
                    var total = 0
                    while (true) {
                        val n = input.read(buffer)
                        if (n < 0) break
                        total += n
                        require(total <= 256 * 1024) { "Oversized image metadata" }
                        bytes.write(buffer, 0, n)
                    }
                }
                JSONObject(bytes.toString(Charsets.UTF_8.name()))
            } finally {
                connection.disconnect()
            }
            val results = root.optJSONArray("results") ?: return emptyList()
            buildList {
                for (i in 0 until minOf(3, results.length())) {
                    val row = results.optJSONObject(i) ?: continue
                    // Unknown moderation metadata is treated as unsuitable.
                    if (!row.has("mature") || row.optBoolean("mature", true)) continue
                    val sensitivity = row.optJSONArray("unstable__sensitivity") ?: continue
                    if (sensitivity.length() != 0) continue
                    val license = row.optString("license").lowercase(Locale.ROOT)
                    if (license !in setOf("cc0", "pdm")) continue
                    val title = row.optString("title").trim()
                    if (title.isBlank()) continue
                    val tags = row.optJSONArray("tags")
                    val searchable = buildString {
                        append(title)
                        if (tags != null) for (j in 0 until minOf(tags.length(), 100)) {
                            append(' ')
                            append(tags.optJSONObject(j)?.optString("name").orEmpty())
                        }
                    }
                    if (!relevant(word, searchable)) continue
                    // Openverse's verified thumbnail endpoint, not arbitrary URLs
                    // supplied by an image title or unrelated search result.
                    val thumbnail = safeHttps(row.optString("thumbnail")) ?: continue
                    val uri = URI(thumbnail)
                    if (!uri.host.equals("api.openverse.org", true) ||
                        !uri.path.orEmpty().startsWith("/v1/images/") ||
                        !uri.path.orEmpty().endsWith("/thumb/")) continue
                    val source = safeHttps(row.optString("foreign_landing_url")) ?: continue
                    val licenseUrl = safeHttps(row.optString("license_url")) ?: continue
                    if (!URI(licenseUrl).host.equals("creativecommons.org", true)) continue
                    add(OpenverseCandidate(
                        thumbnail = thumbnail,
                        title = title.take(200),
                        creator = row.optString("creator").takeIf { !row.isNull("creator") && it.isNotBlank() }?.take(120),
                        license = license,
                        licenseUrl = licenseUrl,
                        sourceUrl = source
                    ))
                }
            }
        }.getOrDefault(emptyList())
    }

    private fun relevant(word: GameVocabularyWord, metadata: String): Boolean {
        val text = metadata.lowercase(Locale.ROOT)
        val aliases = (listOf(gameWordKey(word.word)) + word.synonyms)
            .filter { it.matches(Regex("[a-z][a-z -]{1,30}")) }.distinct().take(12)
        return aliases.any { alias ->
            Regex("(?<![A-Za-z])" + Regex.escape(alias) + "(?:s|es)?(?![A-Za-z])",
                RegexOption.IGNORE_CASE).containsMatchIn(text)
        }
    }

    private fun safeHttps(value: String): String? = runCatching {
        val raw = value.trim()
        val uri = URI(raw)
        raw.takeIf { uri.scheme.equals("https", true) && !uri.host.isNullOrBlank() &&
            uri.rawUserInfo == null && (uri.port == -1 || uri.port == 443) }
    }.getOrNull()
}

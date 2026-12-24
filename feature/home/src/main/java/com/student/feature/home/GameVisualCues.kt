package com.student.feature.home

import android.content.Context
import android.graphics.Bitmap
import android.graphics.drawable.BitmapDrawable
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import coil.imageLoader
import coil.request.CachePolicy
import coil.request.ImageRequest
import coil.request.SuccessResult
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull

internal data class GameVisualPhoto(
    val bitmap: Bitmap,
    val title: String,
    val creator: String?,
    val license: String,
    val licenseUrl: String,
    val sourceUrl: String
)

/**
 * Only photo metadata is bundled. These exact public CC0 StockSnap photographs
 * were returned by Openverse and each full thumbnail downloaded and visually
 * checked against its Oxford noun sense. The network still supplies the image.
 * This avoids guessing from misleading keywords (e.g. Apple computers or
 * incorrectly tagged produce) and repeated rate-limited anonymous searches.
 */
private data class VerifiedVisualCue(
    val title: String,
    val creator: String,
    val slug: String,
    val stockId: String,
    val openverseId: String
) {
    val sourceUrl get() = "https://stocksnap.io/photo/$slug-$stockId"
    val directUrl get() = "https://cdn.stocksnap.io/img-thumbs/960w/$stockId.jpg"
    val thumbnailUrl get() = "https://api.openverse.org/v1/images/$openverseId/thumb/"
}

private val verifiedVisualCues = mapOf(
    "apple" to VerifiedVisualCue("Apples Fruits", "Agnieszka Bladzik", "apples-fruits", "91E0HB20F8", "a4384586-e3ab-44b4-9197-59bec456236c"),
    "cat" to VerifiedVisualCue("House Cat", "Ian Livesey", "house-cat", "7C71QVWOH7", "5c82a377-0f55-4023-92f1-59ae0b5d732e"),
    "dog" to VerifiedVisualCue("Dog Face", "Joe deSousa", "dog-face", "WOSSKLZCNA", "2bced376-615c-42e2-b36c-122737f98815"),
    "elephant" to VerifiedVisualCue("Elephant Animals", "Jay Mantri", "elephant-animals", "YN674EJH83", "ca4c2f4d-83f3-4832-83e3-3c464c0d6fa9"),
    "horse" to VerifiedVisualCue("Horses Animals", "Jay Mantri", "horses-animals", "F7CBF23338", "fadadff5-e612-48ea-a50e-6bcb880b2f7d"),
    "guitar" to VerifiedVisualCue("Acoustic Guitar", "Negative Space", "acoustic-guitar", "HP2GGWWPIN", "a00d7b22-f5eb-4fcb-9da4-8333753c7852"),
    "carrot" to VerifiedVisualCue("Carrots Vegetables", "Irina Blok", "carrots-vegetables", "RKHZEX3629", "b8767cf9-80a8-4f36-9e67-dc1ace168779"),
    "bread" to VerifiedVisualCue("Wholewheat Bread", "Markus Spiske", "wholewheat-bread", "Z6JH460IEP", "95ed036f-e3e8-463d-b24f-65d7f9bedd1c")
)

internal fun hasVerifiedGameVisual(word: GameVocabularyWord): Boolean =
    word.pos == "noun" && !word.imageQuery.isNullOrBlank() &&
        gameWordKey(word.word) in verifiedVisualCues

/**
 * Load one verified remote photograph, then its exact Openverse thumbnail as
 * alternate. No random search result becomes a clue. No bitmap is bundled and
 * Coil's bounded caches retain successful downloads for future rounds.
 */
internal class GameVisualCues(context: Context) {
    private val app = context.applicationContext
    private val mutex = Mutex()
    private val cache = LinkedHashMap<String, GameVisualPhoto>(4, .75f, true)

    suspend fun get(word: GameVocabularyWord): GameVisualPhoto? {
        if (!hasVerifiedGameVisual(word)) return null
        val key = gameWordKey(word.word)
        val cue = verifiedVisualCues[key] ?: return null
        return mutex.withLock {
            cache[key]?.let { return@withLock it }
            // Try cache even offline. Do not require Android's VALIDATED
            // capability: some working mobile networks omit it.
            val connected = canReachNetwork()
            var bitmap = load(cue.directUrl, connected, 4_500L)
            if (bitmap == null) {
                bitmap = load(cue.thumbnailUrl, connected, 2_500L)
            }
            if (bitmap == null) {
                // A cancelled or failed prefetch never blocks the next question.
                return@withLock null
            }
            val photo = GameVisualPhoto(
                bitmap = bitmap,
                title = cue.title,
                creator = cue.creator,
                license = "cc0",
                licenseUrl = "https://creativecommons.org/publicdomain/zero/1.0/",
                sourceUrl = cue.sourceUrl
            )
            cache[key] = photo
            // Never recycle bitmaps that Coil or Compose may display.
            while (cache.size > 2) cache.remove(cache.keys.first())
            photo
        }
    }

    private suspend fun load(url: String, connected: Boolean, timeout: Long): Bitmap? = try {
        withTimeoutOrNull(timeout) {
            val result = app.imageLoader.execute(
                ImageRequest.Builder(app)
                    .data(url)
                    .size(540, 540)
                    .allowHardware(false)
                    .crossfade(false)
                    .networkCachePolicy(if (connected) CachePolicy.ENABLED else CachePolicy.DISABLED)
                    .build()
            ) as? SuccessResult ?: return@withTimeoutOrNull null
            (result.drawable as? BitmapDrawable)?.bitmap?.takeIf {
                !it.isRecycled && it.width > 0 && it.height > 0
            }
        }
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        null
    }

    private fun canReachNetwork(): Boolean = runCatching {
        val manager = app.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            ?: return@runCatching true
        val network = manager.activeNetwork ?: return@runCatching false
        val capabilities = manager.getNetworkCapabilities(network) ?: return@runCatching false
        capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }.getOrDefault(true)
}

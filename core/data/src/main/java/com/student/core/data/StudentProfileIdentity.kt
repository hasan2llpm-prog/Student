package com.student.core.data

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Canvas
import android.graphics.ImageDecoder
import android.net.Uri
import android.os.Build
import java.io.File
import java.text.SimpleDateFormat
import java.util.Locale

/** Shared identity validation and bounded avatar processing for onboarding and profile editing. */
object StudentProfileIdentity {
    // 19 governorates, including Halabja (Iraqi Official Gazette 4825, 2025).
    val governorates = listOf(
        "بغداد", "نينوى", "البصرة", "صلاح الدين", "دهوك", "أربيل", "السليمانية", "ديالى",
        "واسط", "ميسان", "ذي قار", "المثنى", "بابل", "كربلاء", "النجف", "الأنبار",
        "الديوانية", "كركوك", "حلبجة"
    )
    fun validUsername(value: String): Boolean = value.matches(Regex("[a-z0-9_]{3,30}")) && value != "student"

    /** PostgREST uses ISO timestamps, often with up to six fractional digits. API 24 compatible. */
    fun remainingMillis(until: String?, nowMillis: Long): Long {
        if (until == null) return 0L
        val normalized = until.trim().replace(' ', 'T')
            .replace(Regex("""(\.\d{3})\d+"""), "$1")
            .replace(Regex("""([+-]\d\d)$"""), "$1:00")
        val date = listOf("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", "yyyy-MM-dd'T'HH:mm:ssXXX")
            .firstNotNullOfOrNull { pattern ->
                runCatching {
                    SimpleDateFormat(pattern, Locale.US).apply { isLenient = false }.parse(normalized)
                }.getOrNull()
            }
        // Unparseable non-null timestamps fail closed locally. Server clock remains authoritative.
        return date?.let { (it.time - nowMillis).coerceAtLeast(0L) } ?: 30L * 24 * 60 * 60 * 1000
    }

    /**
     * Decode directly at a bounded resolution. API 28+ applies EXIF orientation automatically.
     * Older devices use sampled BitmapFactory decoding; output is never an original gallery file.
     * Caller owns returned JPEG temp file and must delete it.
     */
    fun compressAvatar(context: Context, uri: Uri): File {
        val resolver = context.contentResolver
        val maxDimension = 768
        val decoded = if (Build.VERSION.SDK_INT >= 28) {
            ImageDecoder.decodeBitmap(ImageDecoder.createSource(resolver, uri)) { decoder, info, _ ->
                decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                val w = info.size.width
                val h = info.size.height
                require(w > 0 && h > 0) { "تعذر قراءة الصورة." }
                val factor = maxOf(w, h).toFloat() / maxDimension
                if (factor > 1f) decoder.setTargetSize((w / factor).toInt().coerceAtLeast(1), (h / factor).toInt().coerceAtLeast(1))
            }
        } else {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
            require(bounds.outWidth > 0 && bounds.outHeight > 0) { "تعذر قراءة الصورة." }
            var sample = 1
            while (maxOf(bounds.outWidth, bounds.outHeight) / sample > maxDimension * 2) sample *= 2
            resolver.openInputStream(uri)?.use {
                BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample })
            } ?: error("تعذر قراءة الصورة.")
        }
        val factor = maxOf(decoded.width, decoded.height).toFloat() / maxDimension
        val scaled = if (factor > 1f) Bitmap.createScaledBitmap(decoded,
            (decoded.width / factor).toInt().coerceAtLeast(1), (decoded.height / factor).toInt().coerceAtLeast(1), true) else decoded
        val opaque = Bitmap.createBitmap(scaled.width, scaled.height, Bitmap.Config.ARGB_8888)
        val file = File.createTempFile("student_avatar_", ".jpg", context.cacheDir)
        try {
            Canvas(opaque).apply { drawColor(Color.WHITE); drawBitmap(scaled, 0f, 0f, null) }
            file.outputStream().use { check(opaque.compress(Bitmap.CompressFormat.JPEG, 82, it)) }
            require(file.length() in 1L..(2L * 1024 * 1024)) { "تعذر ضغط الصورة." }
            return file
        } catch (t: Throwable) {
            file.delete()
            throw t
        } finally {
            opaque.recycle()
            if (scaled !== decoded) scaled.recycle()
            decoded.recycle()
        }
    }
}

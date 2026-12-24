package com.student.feature.home

import android.content.Context
import android.graphics.BitmapFactory
import android.net.Uri
import java.io.File
import java.util.UUID

internal const val RECHARGE_PROOF_LIMIT = 5L * 1024 * 1024
internal data class RechargeProofFile(val file: File, val mime: String)

/** Copy only a selected local image to an app-private temporary file. No full
 * bitmap decode, original filename, URI persistence or external transfer. */
internal fun readRechargeProof(context: Context, uri: Uri): RechargeProofFile {
    val declared = context.contentResolver.getType(uri)?.lowercase()
    require(declared in setOf("image/jpeg", "image/png", "image/webp")) { "اختر صورة JPEG أو PNG أو WebP." }
    val file = File.createTempFile("student-receipt-", ".tmp", context.cacheDir)
    try {
        val source = context.contentResolver.openInputStream(uri) ?: error("تعذر قراءة الصورة.")
        source.use { input ->
            file.outputStream().use { out ->
                val buffer = ByteArray(16_384)
                var size = 0L
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    size += count
                    require(size <= RECHARGE_PROOF_LIMIT) { "حجم الإيصال يجب ألا يتجاوز 5 ميغابايت." }
                    out.write(buffer, 0, count)
                }
                require(size > 0L)
            }
        }
        val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.absolutePath, options)
        require(options.outWidth in 1..12_000 && options.outHeight in 1..12_000 && options.outMimeType == declared) {
            "الصورة غير صالحة."
        }
        return RechargeProofFile(file, declared!!)
    } catch (failure: Throwable) {
        file.delete()
        throw failure
    }
}

/** Persist only an opaque request key before the first submit. Reuse it after
 * timeouts or a restart, then discard when the server confirms the ID. */
internal class RechargeRequestKeys(context: Context, private val userId: String) {
    private val prefs = context.getSharedPreferences("student_recharge_request_keys", Context.MODE_PRIVATE)
    private fun slot(packageId: String): String = "$userId:${UUID.fromString(packageId)}"
    fun getOrCreate(packageId: String): String {
        val slot = slot(packageId)
        val old = prefs.getString(slot, null)?.let { runCatching { UUID.fromString(it).toString() }.getOrNull() }
        if (old != null) return old
        val key = UUID.randomUUID().toString()
        check(prefs.edit().putString(slot, key).commit()) { "تعذر حفظ مفتاح الطلب." }
        return key
    }
    fun confirmed(packageId: String, key: String) {
        val slot = slot(packageId)
        if (prefs.getString(slot, null) == key) prefs.edit().remove(slot).apply()
    }
}

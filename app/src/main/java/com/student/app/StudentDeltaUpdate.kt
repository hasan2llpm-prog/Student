package com.student.app

import android.content.Context
import android.os.Build
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.DataInputStream
import java.io.File
import java.io.RandomAccessFile
import java.net.URI
import java.security.MessageDigest
import javax.net.ssl.HttpsURLConnection

/** An SDP1 patch is just bounded copy/literal operations, never executable code. */
internal object StudentDeltaUpdate {
    private const val MAX_APK = 512L * 1024 * 1024
    private const val MAX_METADATA = 4096
    private const val BUFFER = 256 * 1024
    private const val MAGIC = 0x53445031 // SDP1
    private val hashPattern = Regex("[0-9a-f]{64}")

    internal data class Plan(
        val url: String,
        val metadata: String,
        val baseHash: String,
        val targetHash: String,
        val patchHash: String,
        val baseSize: Long,
        val targetSize: Long,
        val patchSize: Long
    )

    @Suppress("DEPRECATION")
    private fun installedVersion(context: Context): Int {
        val info = context.packageManager.getPackageInfo(context.packageName, 0)
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode.toInt() else info.versionCode
    }

    private fun baseFile(context: Context): File? {
        // This updater supports the universal APK releases only. Split installs fall back.
        if (!context.applicationInfo.splitSourceDirs.isNullOrEmpty()) return null
        return File(context.applicationInfo.sourceDir).takeIf { it.isFile }
    }

    private fun assetStem(context: Context, info: ForcedUpdateInfo): String? {
        val uri = URI(info.apkUrl)
        val path = uri.path.orEmpty()
        val allowed = Regex("/hasan2llpm-prog/Student/releases/download/v[0-9]+\\.[0-9]+\\.[0-9]+/Student-v[0-9]+\\.[0-9]+\\.[0-9]+\\.apk")
        if (uri.scheme != "https" || uri.host != "github.com" || uri.port != -1 ||
            uri.userInfo != null || uri.query != null || uri.fragment != null || !allowed.matches(path)) return null
        val baseCode = installedVersion(context)
        if (baseCode <= 0 || baseCode >= info.latestVersionCode) return null
        return info.apkUrl.removeSuffix(".apk") + "-from-" + baseCode
    }

    fun parse(context: Context, info: ForcedUpdateInfo, raw: String): Plan? {
        return runCatching {
        if (raw.toByteArray(Charsets.UTF_8).size > MAX_METADATA) return null
        val stem = assetStem(context, info) ?: return null
        val o = JSONObject(raw)
        if (o.getInt("format") != 1 || o.getInt("base_version") != installedVersion(context) ||
            o.getInt("target_version") != info.latestVersionCode) return null
        val baseHash = o.getString("base_sha256")
        val targetHash = o.getString("target_sha256")
        val patchHash = o.getString("patch_sha256")
        if (listOf(baseHash, targetHash, patchHash).any { !hashPattern.matches(it) }) return null
        val baseSize = o.getLong("base_size")
        val targetSize = o.getLong("target_size")
        val patchSize = o.getLong("patch_size")
        if (baseSize !in 1L..MAX_APK || targetSize !in 1L..MAX_APK ||
            patchSize !in 1L..MAX_APK || patchSize * 5 > targetSize * 4) return null
        Plan(stem + ".sdp", raw, baseHash, targetHash, patchHash, baseSize, targetSize, patchSize)
        }.getOrNull()
    }

    /** No patch or unusable patch metadata is normal: the caller downloads the full APK. */
    fun discover(context: Context, info: ForcedUpdateInfo, directory: File?): Plan? {
        return runCatching {
        val stem = assetStem(context, info) ?: return null
        val base = baseFile(context) ?: return null
        val url = URI(stem + ".json").toURL()
        // Follow only HTTPS redirects (GitHub assets are hosted on a separate HTTPS domain).
        var connection: HttpsURLConnection? = null
        try {
            var current = url
            var raw: String? = null
            for (hop in 0..4) {
                val c = current.openConnection() as HttpsURLConnection
                connection = c
                c.instanceFollowRedirects = false
                c.connectTimeout = 4000
                c.readTimeout = 4000
                c.setRequestProperty("Accept", "application/json")
                val code = c.responseCode
                if (code in 300..399) {
                    val location = c.getHeaderField("Location") ?: return null
                    val next = current.toURI().resolve(location)
                    if (next.scheme != "https" || next.userInfo != null) return null
                    c.disconnect()
                    connection = null
                    current = next.toURL()
                    continue
                }
                if (code != 200 || c.contentLengthLong > MAX_METADATA) return null
                raw = c.inputStream.use { stream ->
                    val bytes = ByteArray(MAX_METADATA + 1)
                    var count = 0
                    while (count < bytes.size) {
                        val n = stream.read(bytes, count, bytes.size - count)
                        if (n < 0) break
                        if (n == 0) continue
                        count += n
                    }
                    if (count > MAX_METADATA) return null
                    String(bytes, 0, count, Charsets.UTF_8)
                }
                break
            }
            val plan = parse(context, info, raw ?: return null) ?: return null
            if (directory == null || directory.usableSpace < plan.targetSize + plan.patchSize + 8L * 1024 * 1024) return null
            if (base.length() != plan.baseSize || sha256(base) != plan.baseHash) return null
            plan
        } finally {
            connection?.disconnect()
        }
        }.getOrNull()
    }

    fun reconstruct(context: Context, plan: Plan, patch: File, output: File): Boolean {
        val temporary = File(output.parentFile, output.name + ".rebuilding")
        return try {
            val base = baseFile(context) ?: return false
            if (base.length() != plan.baseSize || sha256(base) != plan.baseHash ||
                patch.length() != plan.patchSize || sha256(patch) != plan.patchHash) return false
            if ((output.parentFile?.usableSpace ?: 0L) < plan.targetSize + 4L * 1024 * 1024) return false
            DataInputStream(BufferedInputStream(patch.inputStream(), BUFFER)).use { input ->
                RandomAccessFile(base, "r").use { old ->
                    if (input.readInt() != MAGIC) return false
                    val baseHash = ByteArray(32).also { input.readFully(it) }.hex()
                    val targetHash = ByteArray(32).also { input.readFully(it) }.hex()
                    val size = input.readLong()
                    if (baseHash != plan.baseHash || targetHash != plan.targetHash || size != plan.targetSize) return false
                    BufferedOutputStream(temporary.outputStream(), BUFFER).use { out ->
                        val buffer = ByteArray(BUFFER)
                        var remaining = size
                        var operations = 0
                        while (remaining > 0L) {
                            if (++operations > 100_000) return false
                            val kind = input.readUnsignedByte()
                            val offset = if (kind == 1) input.readLong() else 0L
                            if (kind != 1 && kind != 2) return false
                            val length = input.readLong()
                            if (length <= 0L || length > remaining) return false
                            if (kind == 1) {
                                if (offset < 0L || offset > plan.baseSize || length > plan.baseSize - offset) return false
                                old.seek(offset)
                            }
                            var left = length
                            while (left > 0L) {
                                val count = minOf(buffer.size.toLong(), left).toInt()
                                if (kind == 1) old.readFully(buffer, 0, count) else input.readFully(buffer, 0, count)
                                out.write(buffer, 0, count)
                                left -= count
                            }
                            remaining -= length
                        }
                        if (input.read() != -1) return false
                    }
                }
            }
            if (temporary.length() != plan.targetSize || sha256(temporary) != plan.targetHash) return false
            // The caller must still verify package, version, and signing certificate.
            if (output.exists() && !output.delete()) return false
            temporary.renameTo(output)
        } catch (_: Exception) {
            false
        } finally {
            temporary.delete()
        }
    }

    private fun sha256(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().buffered(BUFFER).use { input ->
            val bytes = ByteArray(BUFFER)
            while (true) {
                val n = input.read(bytes)
                if (n < 0) break
                if (n > 0) digest.update(bytes, 0, n)
            }
        }
        return digest.digest().hex()
    }

    private fun ByteArray.hex() = joinToString("") { "%02x".format(it.toInt() and 0xff) }
}

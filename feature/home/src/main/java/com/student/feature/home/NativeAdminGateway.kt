package com.student.feature.home

import com.student.core.data.StudentConfig
import com.student.core.data.StudentSession
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.util.UUID

internal class NativeAdminHttpError(val status: Int, val serverCode: String) :
    IllegalStateException(adminErrorMessage(status, serverCode))

/** Only these verified RPCs are exposed to this screen; no service-role key or arbitrary table writes. */
internal class NativeAdminGateway(private val session: StudentSession) {
    private val base = StudentConfig.SUPABASE_URL.trimEnd('/')
    private val rpcNames = setOf(
        "student_is_dashboard_admin_v1", "student_admin_dashboard_v1", "student_beta_feature_snapshot_v1",
        "student_admin_feature_save_v2", "student_admin_user_action_v1",
        "student_admin_catalog_save_v1", "student_admin_catalog_archive_v1",
        "student_admin_review_recharge_v1", "student_admin_moderate_v1",
        "student_admin_send_notice_v1", "student_admin_cleanup_retired_v1"
    )

    suspend fun authorized(): Boolean =
        request("student_is_dashboard_admin_v1", JSONObject(), false).trim() == "true"

    suspend fun rows(
        section: String, query: String, offset: Int, role: String?, governorate: String?, limit: Int = 50
    ): List<JSONObject> {
        require(section in setOf("users", "products", "packages", "tasks", "recharge", "reports", "errors", "audit"))
        val args = JSONObject().put("p_section", section).put("p_query", query.take(100))
            .put("p_limit", limit.coerceIn(1, 100)).put("p_offset", offset.coerceAtLeast(0))
            .put("p_role", role ?: JSONObject.NULL).put("p_governorate", governorate ?: JSONObject.NULL)
        return JSONArray(request("student_admin_dashboard_v1", args, false)).nativeAdminObjects()
    }

    suspend fun features(): JSONObject = JSONObject(request("student_beta_feature_snapshot_v1", JSONObject(), false))

    suspend fun mutate(name: String, args: JSONObject): JSONObject {
        require(name.startsWith("student_admin_") && name != "student_admin_dashboard_v1")
        return JSONObject(request(name, args, true))
    }

    private suspend fun request(name: String, args: JSONObject, write: Boolean): String {
        require(name in rpcNames)
        return withContext(Dispatchers.IO) {
            val conn = open("/rest/v1/rpc/" + name, if (write) 20_000 else 10_000)
            try {
                writeJson(conn, args)
                readResponse(conn)
            } finally { conn.disconnect() }
        }
    }

    /** Receipt URLs are never put into a cache/log, persisted or shown as links. Only this exact private path can be signed. */
    suspend fun signReceipt(path: String): String = withContext(Dispatchers.IO) {
        val pattern = Regex("^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}[.](jpg|jpeg|png|webp)$")
        require(pattern.matches(path) && path.substringBeforeLast('.').split('/').all {
            runCatching { UUID.fromString(it).toString() == it }.getOrDefault(false)
        }) { "مسار الإيصال غير صالح." }
        val prefix = "/storage/v1/object/sign/student-recharge-proof-v1/"
        val conn = open(prefix + path, 10_000)
        try {
            writeJson(conn, JSONObject().put("expiresIn", 60))
            val json = JSONObject(readResponse(conn))
            val signed = json.optString("signedURL").ifBlank { json.optString("signedUrl") }
            val absolute = when {
                signed.startsWith("/object/sign/") -> base + "/storage/v1" + signed
                signed.startsWith("/storage/v1/object/sign/") -> base + signed
                else -> signed
            }
            val uri = URI(absolute)
            require(uri.scheme == "https" && uri.host == URI(base).host &&
                (uri.port == -1 || uri.port == 443) && uri.rawUserInfo == null &&
                uri.rawFragment == null && uri.rawPath == prefix + path &&
                uri.rawQuery.orEmpty().startsWith("token=")) { "رابط الإيصال غير صالح." }
            absolute
        } finally { conn.disconnect() }
    }

    /** Upload only an explicitly selected catalog image on confirmation. Operation UUID makes retry path stable. */
    suspend fun uploadCatalogImage(file: File, mime: String, operation: String): String = withContext(Dispatchers.IO) {
        val ext = when (mime) {
            "image/jpeg" -> "jpg"
            "image/png" -> "png"
            "image/webp" -> "webp"
            else -> error("نوع الصورة غير مدعوم.")
        }
        require(file.exists() && file.length() in 1L..5L * 1024 * 1024) { "الحد الأقصى للصورة 5 MB." }
        val path = "admin-catalog/" + UUID.fromString(session.userId) + "/" + UUID.fromString(operation) + "." + ext
        val route = "/storage/v1/object/store-media/" + path
        val conn = open(route, 20_000)
        try {
            conn.setRequestProperty("Content-Type", mime)
            // Only this operation-specific, admin-owned path can be retried; never replace someone else's object.
            conn.setRequestProperty("x-upsert", "true")
            conn.setFixedLengthStreamingMode(file.length())
            conn.outputStream.use { out -> file.inputStream().use { it.copyTo(out) } }
            readResponse(conn)
            base + "/storage/v1/object/public/store-media/" + path
        } finally { conn.disconnect() }
    }

    private fun open(path: String, timeoutMs: Int): HttpURLConnection {
        require(base.startsWith("https://"))
        return (URL(base + path).openConnection() as HttpURLConnection).apply {
            instanceFollowRedirects = false
            connectTimeout = 8_000
            readTimeout = timeoutMs
            requestMethod = "POST"
            doOutput = true
            useCaches = false
            setRequestProperty("apikey", StudentConfig.SUPABASE_KEY)
            setRequestProperty("Authorization", "Bearer " + session.accessToken)
            setRequestProperty("Accept", "application/json")
        }
    }

    private fun writeJson(conn: HttpURLConnection, args: JSONObject) {
        conn.setRequestProperty("Content-Type", "application/json")
        val bytes = args.toString().toByteArray(Charsets.UTF_8)
        conn.setFixedLengthStreamingMode(bytes.size)
        conn.outputStream.use { it.write(bytes) }
    }

    private fun readResponse(conn: HttpURLConnection): String {
        val status = conn.responseCode
        val stream = if (status in 200..299) conn.inputStream else conn.errorStream
        val raw = if (stream == null) "" else stream.use { readBounded(it) }
        if (status !in 200..299) {
            val error = runCatching { JSONObject(raw).optString("message").take(120) }.getOrDefault("")
            throw NativeAdminHttpError(status, error)
        }
        return raw
    }

    private fun readBounded(input: InputStream): String {
        val output = ByteArrayOutputStream()
        val buf = ByteArray(8192)
        var total = 0
        while (true) {
            val n = input.read(buf)
            if (n < 0) break
            total += n
            require(total <= 2 * 1024 * 1024) { "الاستجابة أكبر من الحد المسموح." }
            output.write(buf, 0, n)
        }
        return output.toString("UTF-8")
    }
}

internal fun JSONArray.nativeAdminObjects(): List<JSONObject> = (0 until length()).map { getJSONObject(it) }

internal fun JSONObject.nativeAdminStr(key: String): String =
    if (has(key) && !isNull(key)) optString(key).takeUnless { it == "null" }.orEmpty() else ""

internal fun nativeAdminArgs(vararg pairs: Pair<String, Any?>): JSONObject =
    JSONObject().apply { pairs.forEach { (key, value) -> put(key, value ?: JSONObject.NULL) } }

private fun adminErrorMessage(status: Int, code: String): String = when {
    status == 401 || status == 403 -> "انتهت الجلسة أو لا تملك صلاحية تنفيذ هذا الإجراء."
    status == 404 -> "واجهة الخادم الجديدة غير متاحة حالياً. أعد المحاولة بعد نشرها."
    code.contains("wallet", true) && code.contains("mismatch", true) -> "الرصيد القديم والجديد غير متطابقين. تجب مراجعتهما قبل أي تعديل."
    code.contains("insufficient", true) -> "الرصيد غير كافٍ."
    code.contains("conflict", true) || code.contains("stale", true) -> "تغيرت البيانات منذ فتحها. حدّث الصفحة قبل المتابعة."
    code.contains("already", true) || code.contains("reviewed", true) -> "تمت مراجعة هذا الطلب من قبل. حدّث الصفحة."
    status == 409 -> "تعارض في البيانات. حدّث الصفحة ثم أعد المحاولة."
    status == 400 -> "رفض الخادم البيانات المدخلة. تحقق من الحقول أو حدّث البيانات."
    else -> "تعذر تنفيذ الطلب (HTTP " + status + ")."
}

/** Existing catalog media may include legacy URLs; only trusted project-hosted images are previewed. */
internal fun isAdminCatalogImage(value: String): Boolean = runCatching {
    val uri = URI(value)
    val project = URI(StudentConfig.SUPABASE_URL)
    uri.scheme == "https" && uri.host == project.host && (uri.port == -1 || uri.port == 443) &&
        uri.rawPath.startsWith("/storage/v1/object/public/store-media/") &&
        uri.rawUserInfo == null && uri.rawFragment == null && uri.rawQuery == null
}.getOrDefault(false)

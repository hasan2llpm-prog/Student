package com.student.core.data

import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MediaType
import okhttp3.OkHttpClient
import okhttp3.RequestBody
import okhttp3.Request
import okhttp3.Response
import okhttp3.Call
import okhttp3.Callback
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.async
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.RequestBody.Companion.asRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.Closeable
import java.io.File
import java.io.RandomAccessFile
import android.util.Base64
import okio.BufferedSink
import java.util.concurrent.TimeUnit

data class ChatReactionSummary(val mine: String?, val count: Int)
data class ChatBlockStatus(val socialBlocked: Boolean, val chatBlocked: Boolean) {
    val anyBlocked: Boolean get()=socialBlocked||chatBlocked
}

/** UI quote check only. The server authorizes every creation and confirms the exact fee. */
fun canCreateSocialChat(price: Int?, verified: Boolean, admin: Boolean, diamondsAvailable: Boolean): Boolean =
    price!=null && price>=0 && (price==0 || ((verified||admin)&&diamondsAvailable))

class SupabaseApi {
    private val client = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(90, TimeUnit.SECONDS)
        .writeTimeout(120, TimeUnit.SECONDS)
        .callTimeout(180, TimeUnit.SECONDS)
        .pingInterval(20, TimeUnit.SECONDS)
        .retryOnConnectionFailure(true)
        .build()
    private val jsonType = "application/json; charset=utf-8".toMediaType()

    fun nativeRemoteConfig(): Result<NativeRemoteConfig> = runCatching {
        var lastError: Throwable? = null

        // Supabase is the authoritative runtime-config source. This allows UI,
        // labels, colors, ordering and behavior knobs to change without shipping
        // a new APK. Public web config remains only as an emergency fallback.
        try {
            val request = Request.Builder()
                .url("${StudentConfig.SUPABASE_URL}/rest/v1/student_native_runtime_config?id=eq.1&select=config&limit=1")
                .header("apikey", StudentConfig.SUPABASE_KEY)
                .header("Authorization", "Bearer ${StudentConfig.SUPABASE_KEY}")
                .header("Cache-Control", "no-cache")
                .header("Pragma", "no-cache")
                .get()
                .build()
            client.newCall(request).execute().use { response ->
                val raw = response.body?.string().orEmpty()
                if (response.isSuccessful && raw.isNotBlank()) {
                    val rows = JSONArray(raw)
                    if (rows.length() > 0) {
                        val config = rows.optJSONObject(0)?.optJSONObject("config")
                        if (config != null) {
                            val wrapped = JSONObject().put("native_ui", config)
                            return@runCatching NativeRemoteConfig.fromAppConfig(wrapped.toString())
                        }
                    }
                }
                lastError = IllegalStateException("تعذر تحميل إعدادات Student من Supabase (${response.code}).")
            }
        } catch (t: Throwable) {
            lastError = t
        }

        val urls = listOf(StudentConfig.NATIVE_REMOTE_CONFIG_URL, StudentConfig.NATIVE_REMOTE_CONFIG_FALLBACK_URL)
        for (url in urls) {
            try {
                val request = Request.Builder()
                    .url(url)
                    .header("Cache-Control", "no-cache")
                    .header("Pragma", "no-cache")
                    .get()
                    .build()
                client.newCall(request).execute().use { response ->
                    val raw = response.body?.string().orEmpty()
                    if (response.isSuccessful && raw.isNotBlank()) return@runCatching NativeRemoteConfig.fromAppConfig(raw)
                    lastError = IllegalStateException("تعذر تحميل إعدادات Student الاحتياطية (${response.code}).")
                }
            } catch (t: Throwable) {
                lastError = t
            }
        }
        throw (lastError ?: IllegalStateException("تعذر تحميل إعدادات Student."))
    }


    fun runtimeUpdateConfig(): Result<RuntimeUpdateConfig> = runCatching {
        val request = Request.Builder()
            .url("${StudentConfig.SUPABASE_URL}/rest/v1/student_runtime_settings?id=eq.1&select=force_update,minimum_version_code,latest_version_code,apk_url,update_message&limit=1")
            .header("apikey", StudentConfig.SUPABASE_KEY)
            .header("Authorization", "Bearer ${StudentConfig.SUPABASE_KEY}")
            .get()
            .build()
        client.newCall(request).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            if (!response.isSuccessful) throw IllegalStateException(errorMessage(raw, response.code))
            val a = if (raw.isBlank()) JSONArray() else JSONArray(raw)
            if (a.length() == 0) return@runCatching RuntimeUpdateConfig()
            val o = a.getJSONObject(0)
            RuntimeUpdateConfig(
                forceUpdate = o.optBoolean("force_update", false),
                minimumVersionCode = o.optInt("minimum_version_code", 0),
                latestVersionCode = o.optInt("latest_version_code", 0),
                apkUrl = o.optString("apk_url", ""),
                message = o.optString("update_message", "")
            )
        }
    }

    fun markActive(session: StudentSession): Result<Unit> = runCatching {
        rpcRaw(session, "student_mark_active_v20", JSONObject())
        Unit
    }

    fun adminSetRuntimeUpdate(
        session: StudentSession,
        forceUpdate: Boolean,
        minimumVersionCode: Int,
        latestVersionCode: Int,
        apkUrl: String,
        message: String
    ): Result<Unit> = runCatching {
        rpcRaw(
            session,
            "student_admin_set_runtime_update_v19",
            JSONObject()
                .put("p_force_update", forceUpdate)
                .put("p_minimum_version_code", minimumVersionCode)
                .put("p_latest_version_code", latestVersionCode)
                .put("p_apk_url", apkUrl.trim())
                .put("p_update_message", message.trim())
        )
        Unit
    }

    fun sendPasswordRecovery(emailAddress: String): Result<Unit> = runCatching {
        val email = emailAddress.trim()
        require(email.contains("@") && email.contains(".")) { "البريد الإلكتروني غير صالح." }
        val body = JSONObject().put("email", email).toString()
        val redirect = java.net.URLEncoder.encode(StudentConfig.PASSWORD_RECOVERY_REDIRECT, "UTF-8")
        val request = Request.Builder()
            .url("${StudentConfig.SUPABASE_URL}/auth/v1/recover?redirect_to=$redirect")
            .header("apikey", StudentConfig.SUPABASE_KEY)
            .post(body.toRequestBody(jsonType))
            .build()
        client.newCall(request).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            if (!response.isSuccessful) throw IllegalStateException(errorMessage(raw, response.code))
        }
        Unit
    }

    fun updateRecoveredPassword(accessToken: String, newPassword: String): Result<Unit> = runCatching {
        require(accessToken.isNotBlank()) { "رابط الاستعادة غير صالح أو منتهي الصلاحية." }
        require(newPassword.length >= 8) { "كلمة المرور يجب أن تكون 8 أحرف على الأقل." }
        val body = JSONObject().put("password", newPassword).toString()
        val request = Request.Builder()
            .url("${StudentConfig.SUPABASE_URL}/auth/v1/user")
            .header("apikey", StudentConfig.SUPABASE_KEY)
            .header("Authorization", "Bearer $accessToken")
            .put(body.toRequestBody(jsonType))
            .build()
        client.newCall(request).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            if (!response.isSuccessful) throw IllegalStateException(errorMessage(raw, response.code))
        }
        Unit
    }

    fun login(email: String, password: String): Result<StudentSession> = runCatching {
        val body = JSONObject().put("email", email).put("password", password).toString()
        val request = Request.Builder()
            .url("${StudentConfig.SUPABASE_URL}/auth/v1/token?grant_type=password")
            .header("apikey", StudentConfig.SUPABASE_KEY)
            .post(body.toRequestBody(jsonType))
            .build()
        executeAuth(request)
    }

    fun googleOAuthUrl(): String {
        val redirect = java.net.URLEncoder.encode(StudentConfig.GOOGLE_AUTH_REDIRECT, "UTF-8")
        return "${StudentConfig.SUPABASE_URL}/auth/v1/authorize?provider=google&redirect_to=$redirect"
    }

    fun sessionFromOAuthTokens(accessToken: String, refreshToken: String): Result<StudentSession> = runCatching {
        require(accessToken.isNotBlank() && refreshToken.isNotBlank()) { "جلسة Google غير مكتملة." }
        val request = Request.Builder()
            .url("${StudentConfig.SUPABASE_URL}/auth/v1/user")
            .header("apikey", StudentConfig.SUPABASE_KEY)
            .header("Authorization", "Bearer $accessToken")
            .get()
            .build()
        client.newCall(request).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            if (!response.isSuccessful) throw IllegalStateException(errorMessage(raw, response.code))
            val user = JSONObject(raw)
            StudentSession(
                accessToken = accessToken,
                refreshToken = refreshToken,
                userId = user.getString("id"),
                email = user.optString("email", "")
            )
        }
    }

    fun register(fullName: String, email: String, password: String, requestedRole: String = "student"): Result<StudentSession?> = runCatching {
        val body = JSONObject()
            .put("email", email)
            .put("password", password)
            .put("data", JSONObject().put("full_name", fullName).put("requested_role", requestedRole))
            .toString()
        val request = Request.Builder()
            .url("${StudentConfig.SUPABASE_URL}/auth/v1/signup")
            .header("apikey", StudentConfig.SUPABASE_KEY)
            .post(body.toRequestBody(jsonType))
            .build()
        client.newCall(request).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            if (!response.isSuccessful) throw IllegalStateException(errorMessage(raw, response.code))
            val root = JSONObject(raw)
            if (!root.has("access_token")) null else sessionFrom(root).also { created ->
                runCatching {
                    requestJson(created, "profiles?id=eq.${created.userId}", "PATCH", JSONObject().put("requested_role", requestedRole), "return=minimal")
                }
            }
        }
    }

    fun refresh(refreshToken: String): Result<StudentSession> = runCatching {
        val body = JSONObject().put("refresh_token", refreshToken).toString()
        val request = Request.Builder()
            .url("${StudentConfig.SUPABASE_URL}/auth/v1/token?grant_type=refresh_token")
            .header("apikey", StudentConfig.SUPABASE_KEY)
            .post(body.toRequestBody(jsonType))
            .build()
        executeAuth(request)
    }

    fun profile(session: StudentSession): Result<StudentProfile> = runCatching {
        val arr = getArray(session, "profiles?id=eq.${session.userId}&select=*&limit=1")
        if (arr.length() == 0) throw IllegalStateException("تعذر العثور على ملف الحساب.")
        val base = parseProfile(arr.getJSONObject(0), session.email)
        val identity = runCatching { parseObjectFromRpc(rpcRaw(session, "student_own_profile_identity_beta", JSONObject())) }
        identity.fold(onSuccess = { own ->
            check(own.has("requires_identity_v2") && own.has("identity_locked_until") && own.has("gender")) { "تعذر التحقق من بيانات تثبيت الحساب." }
            base.copy(gender = first(own, "gender"), identityLockedUntil = nullable(own, "identity_locked_until"),
                requiresIdentityV2 = own.optBoolean("requires_identity_v2", false))
        }, onFailure = { error ->
            val raw = error.message.orEmpty()
            if (raw.contains("student_own_profile_identity_beta", ignoreCase = true) &&
                raw.contains("could not find the function", ignoreCase = true)) base else throw error
        })
    }

    fun profileById(session: StudentSession, userId: String): Result<StudentProfile> = runCatching {
        val arr = getArray(session, "profiles?id=eq.$userId&select=*&limit=1")
        if (arr.length() == 0) throw IllegalStateException("تعذر العثور على ملف الحساب.")
        parseProfile(arr.getJSONObject(0), "")
    }

    fun updateProfile(
        session: StudentSession,
        fullName: String,
        username: String,
        bio: String,
        accountStatus: String,
        governorate: String = "",
        schoolName: String = "",
        universityName: String = "",
        gender: String? = null,
        requestedRole: String? = null,
        avatarUrl: String? = null
    ): Result<Unit> = runCatching {
        if (gender != null || requestedRole != null || avatarUrl != null) {
            rpcRaw(session, "student_update_profile_identity_v2", JSONObject()
                .put("p_name", fullName).put("p_username", username).put("p_bio", bio)
                .put("p_account_status", accountStatus).put("p_governorate", governorate)
                .put("p_school", schoolName).put("p_university", universityName)
                .put("p_gender", gender ?: JSONObject.NULL).put("p_requested_role", requestedRole ?: JSONObject.NULL)
                .put("p_avatar_url", avatarUrl ?: JSONObject.NULL))
            return@runCatching Unit
        }
        // A non-identity edit must not send fallback/display values (e.g. a legacy null username
        // displayed as "student") back to the database, nor touch locked basic fields.
        val body = JSONObject()
            .put("bio", bio)
            .put("account_status", accountStatus)
            .put("school_name", schoolName.trim().ifBlank { JSONObject.NULL })
            .put("university_name", universityName.trim().ifBlank { JSONObject.NULL })
        requestJson(session, "profiles?id=eq.${session.userId}", "PATCH", body, "return=minimal")
        Unit
    }

    /** Debounced by the caller; authoritative unique constraint still protects concurrent claims. */
    fun usernameAvailable(session: StudentSession, username: String): Result<Boolean> = runCatching {
        val candidate = username.trim().lowercase()
        require(StudentProfileIdentity.validUsername(candidate)) { "اسم مستخدم غير صالح." }
        when (rpcRaw(session, "student_username_available_beta", JSONObject().put("p_username", candidate)).trim()) {
            "true" -> true
            "false" -> false
            else -> error("تعذر التحقق من اسم المستخدم.")
        }
    }

    fun completeRequiredProfile(session: StudentSession, name: String, username: String, governorate: String, requestedRole: String, avatar: String, gender: String): Result<StudentProfile> = runCatching {
        rpcRaw(session, "student_complete_profile_identity_v2", JSONObject()
            .put("p_name", name.trim()).put("p_username", username.trim().lowercase())
            .put("p_governorate", governorate.trim()).put("p_requested_role", requestedRole)
            .put("p_avatar_url", avatar).put("p_gender", gender))
        profile(session).getOrThrow().also {
            check(it.hasRequiredIdentity && it.gender == gender && it.identityLockedUntil != null) { "لم تكتمل البيانات المطلوبة." }
        }
    }

    fun updateAvatar(session: StudentSession, avatarUrl: String): Result<Unit> = runCatching {
        val body = JSONObject().put("avatar_url", avatarUrl)
        requestJson(session, "profiles?id=eq.${session.userId}", "PATCH", body, "return=minimal")
        Unit
    }

    fun postById(session: StudentSession, postId: String): Result<PostItem> = runCatching {
        java.util.UUID.fromString(postId)
        val rows=getArray(session,"posts?select=*&id=eq.$postId&deleted_at=is.null&limit=1")
        check(rows.length()>0) { "المنشور غير متاح أو تم حذفه." }
        val o=rows.getJSONObject(0); val uid=o.getString("user_id"); val p=profileMap(session,listOf(uid))[uid]
        PostItem(id=o.getString("id"),userId=uid,postType=o.optString("post_type","text"),content=o.optString("content"),
            mediaUrl=nullable(o,"media_url"),mediaLowUrl=nullableFirst(o,"media_low_url","video_low_url"),mediaMime=nullable(o,"media_mime"),
            createdAt=first(o,"created_at"),authorName=p?.fullName?:"مستخدم",authorUsername=p?.username?:"student",
            authorAvatarUrl=p?.avatarUrl,authorFrameUrl=p?.profileFrameUrl,authorVerified=p?.isVerified?:false,authorVerificationColor=p?.verificationColor)
    }

    fun feed(session: StudentSession, limit: Int = 40, offset: Int = 0): Result<List<PostItem>> = runCatching {
        val safeLimit = limit.coerceIn(1, 80)
        val safeOffset = offset.coerceAtLeast(0)
        val arr = runCatching { getArray(session, "posts?select=*&post_type=in.(text,image,video)&deleted_at=is.null&order=created_at.desc&limit=$safeLimit&offset=$safeOffset") }
            .getOrElse { getArray(session, "posts?select=*&post_type=in.(text,image,video)&order=created_at.desc&limit=$safeLimit&offset=$safeOffset") }
        val ids = mutableSetOf<String>()
        for (i in 0 until arr.length()) ids += arr.getJSONObject(i).optString("user_id")
        val profiles = profileMap(session, ids.filter { it.isNotBlank() })
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                val uid = o.optString("user_id")
                val p = profiles[uid]
                add(
                    PostItem(
                        id = o.optString("id"),
                        userId = uid,
                        postType = o.optString("post_type", "text"),
                        content = o.optString("content", ""),
                        mediaUrl = nullable(o, "media_url"),
                        mediaLowUrl = nullableFirst(o, "media_low_url", "video_low_url"),
                        mediaMime = nullable(o, "media_mime"),
                        createdAt = first(o, "created_at"),
                        authorName = p?.fullName ?: "مستخدم",
                        authorUsername = p?.username ?: "student",
                        authorAvatarUrl = p?.avatarUrl,
                        authorFrameUrl = p?.profileFrameUrl,
                        authorVerified = p?.isVerified ?: false,
                        authorVerificationColor = p?.verificationColor
                    )
                )
            }
        }
    }

    fun stories(session: StudentSession, limit: Int = 40): Result<List<StoryItem>> = runCatching {
        val safeLimit = limit.coerceIn(1, 60)
        val arr = getArray(session, "student_stories_v281?select=*&expires_at=gt.now()&moderation_status=eq.approved&order=created_at.asc&limit=$safeLimit")
        val ids = buildSet { for (i in 0 until arr.length()) add(arr.getJSONObject(i).optString("user_id")) }
        val profiles = profileMap(session, ids.filter { it.isNotBlank() })
        val viewed = getArray(session, "student_story_views_v281?select=story_id&user_id=eq.${session.userId}&limit=200")
            .let { a -> buildSet { for (i in 0 until a.length()) add(a.getJSONObject(i).optString("story_id")) } }
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                val uid = o.optString("user_id")
                val p = profiles[uid]
                add(StoryItem(o.optString("id"), uid, nullable(o,"media_url"), o.optString("media_type","text"), o.optString("caption",""), o.optString("background_color","#6D28D9"), o.optInt("duration_seconds",5), first(o,"created_at"), first(o,"expires_at"), p?.fullName ?: "مستخدم", p?.avatarUrl, p?.profileFrameUrl, p?.isVerified ?: false, p?.verificationColor, viewed.contains(o.optString("id"))))
            }
        }
    }

    fun storyById(session: StudentSession,id:String):Result<StoryItem> = runCatching {
        java.util.UUID.fromString(id)
        val arr=getArray(session,"student_stories_v281?select=*&id=eq.$id&expires_at=gt.now()&moderation_status=eq.approved&limit=1")
        check(arr.length()>0){"القصة غير متاحة أو انتهت مدتها."}
        val o=arr.getJSONObject(0);val uid=o.getString("user_id");val p=profileMap(session,listOf(uid))[uid]
        StoryItem(id,uid,nullable(o,"media_url"),o.optString("media_type","text"),o.optString("caption"),o.optString("background_color","#6D28D9"),
            o.optInt("duration_seconds",5),first(o,"created_at"),first(o,"expires_at"),p?.fullName?:"مستخدم",p?.avatarUrl,p?.profileFrameUrl,p?.isVerified?:false,p?.verificationColor)
    }

    fun createStory(session: StudentSession, mediaUrl: String?, mediaType: String, caption: String, backgroundColor: String = "#6D28D9", durationSeconds: Int = 5): Result<Unit> = runCatching {
        val safeType = mediaType.lowercase().takeIf { it in setOf("text","image","video") } ?: "text"
        requestJson(session, "student_stories_v281", "POST", JSONObject().put("user_id",session.userId).put("media_url",mediaUrl ?: JSONObject.NULL).put("media_type",safeType).put("caption",caption.take(1000)).put("background_color",backgroundColor).put("duration_seconds",durationSeconds.coerceIn(3,15)), "return=minimal")
        Unit
    }

    fun markStoryViewed(session: StudentSession, storyId: String): Result<Unit> = runCatching {
        requestJson(session, "student_story_views_v281", "POST", JSONObject().put("story_id",storyId).put("user_id",session.userId), "resolution=merge-duplicates,return=minimal")
        Unit
    }

    fun storyViewers(session: StudentSession, storyId: String): Result<List<StoryViewer>> = runCatching {
        val story = getArray(session, "student_stories_v281?select=user_id&id=eq.$storyId&limit=1")
        require(story.length() > 0 && story.getJSONObject(0).optString("user_id") == session.userId) { "لا تملك صلاحية عرض المشاهدين." }
        val rows = getArray(session, "student_story_views_v281?select=user_id&story_id=eq.$storyId&order=viewed_at.desc&limit=200")
        val ids = buildSet { for (i in 0 until rows.length()) add(rows.getJSONObject(i).optString("user_id")) }.filter { it.isNotBlank() }
        val profiles = profileMap(session, ids)
        ids.mapNotNull { id -> profiles[id]?.let { p -> StoryViewer(id, p.fullName, p.username, p.avatarUrl, p.profileFrameUrl) } }
    }

    fun myStoryReaction(session: StudentSession, storyId: String): Result<String?> = runCatching {
        val id = java.util.UUID.fromString(storyId).toString()
        val user = java.util.UUID.fromString(session.userId).toString()
        val rows = getArray(session, "student_story_reactions_v282?select=reaction&story_id=eq.$id&user_id=eq.$user&limit=1")
        if (rows.length() == 0) null else nullable(rows.getJSONObject(0), "reaction")
    }

    fun setStoryReaction(session: StudentSession, storyId: String, reaction: String?): Result<Unit> = runCatching {
        if (reaction.isNullOrBlank()) {
            requestJson(session, "student_story_reactions_v282?story_id=eq.$storyId&user_id=eq.${session.userId}", "DELETE", null, "return=minimal")
        } else {
            requestJson(session, "student_story_reactions_v282", "POST", JSONObject().put("story_id", storyId).put("user_id", session.userId).put("reaction", reaction), "resolution=merge-duplicates,return=minimal")
        }
        Unit
    }

    fun storyLikers(session: StudentSession, storyId: String): Result<List<StoryViewer>> = runCatching {
        val story = getArray(session, "student_stories_v281?select=user_id&id=eq.$storyId&limit=1")
        require(story.length() > 0 && story.getJSONObject(0).optString("user_id") == session.userId) { "لا تملك صلاحية عرض المعجبين." }
        val rows = getArray(session, "student_story_reactions_v282?select=user_id&story_id=eq.$storyId&order=created_at.desc&limit=200")
        val ids = buildSet { for (i in 0 until rows.length()) add(rows.getJSONObject(i).optString("user_id")) }.filter { it.isNotBlank() }
        val profiles = profileMap(session, ids)
        ids.mapNotNull { id -> profiles[id]?.let { p -> StoryViewer(id, p.fullName, p.username, p.avatarUrl, p.profileFrameUrl) } }
    }

    fun replyToStory(session: StudentSession, storyId: String, body: String): Result<Unit> = runCatching {
        val clean = body.trim().take(1000)
        require(clean.isNotBlank()) { "اكتب ردًا قبل الإرسال." }
        requestJson(session, "student_story_replies_v282", "POST", JSONObject().put("story_id", storyId).put("user_id", session.userId).put("body", clean), "return=minimal")
        Unit
    }

    fun deleteStory(session: StudentSession, storyId: String): Result<Unit> = runCatching {
        requestJson(session, "student_stories_v281?id=eq.$storyId&user_id=eq.${session.userId}", "DELETE", null, "return=minimal")
        Unit
    }

    fun createPost(
        session: StudentSession,
        content: String,
        mediaUrl: String? = null,
        mediaType: String = if (mediaUrl.isNullOrBlank()) "text" else "image",
        mediaLowUrl: String? = null,
        mediaMime: String? = null
    ): Result<Unit> = runCatching {
        val safeType = mediaType.lowercase().takeIf { it in setOf("text", "image", "video") } ?: "text"
        val body = JSONObject()
            .put("user_id", session.userId)
            .put("post_type", safeType)
            .put("content", content.take(12000))
            .put("media_url", mediaUrl ?: JSONObject.NULL)
            .put("media_low_url", mediaLowUrl ?: JSONObject.NULL)
            .put("media_mime", mediaMime ?: JSONObject.NULL)
        requestJson(session, "posts", "POST", body, "return=minimal")
        Unit
    }

    fun deletePost(session: StudentSession, postId: String): Result<Unit> = runCatching {
        val stamp = java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", java.util.Locale.US).apply { timeZone = java.util.TimeZone.getTimeZone("UTC") }.format(java.util.Date())
        runCatching { requestJson(session, "posts?id=eq.$postId&user_id=eq.${session.userId}", "PATCH", JSONObject().put("deleted_at", stamp), "return=minimal") }
            .getOrElse { requestJson(session, "posts?id=eq.$postId&user_id=eq.${session.userId}", "DELETE", null, "return=minimal") }
        Unit
    }

    fun isPostLiked(session: StudentSession, postId: String): Result<Boolean> = runCatching {
        getArray(session, "post_likes?select=user_id&post_id=eq.$postId&user_id=eq.${session.userId}&limit=1").length() > 0
    }

    fun setPostLiked(session: StudentSession, postId: String, liked: Boolean): Result<Unit> = runCatching {
        if (liked) {
            requestJson(session, "post_likes", "POST", JSONObject().put("post_id", postId).put("user_id", session.userId), "return=minimal")
        } else {
            requestJson(session, "post_likes?post_id=eq.$postId&user_id=eq.${session.userId}", "DELETE", null, "return=minimal")
        }
        Unit
    }

    fun comments(session: StudentSession, postId: String): Result<List<CommentItem>> = runCatching {
        val arr = runCatching { getArray(session, "comments?select=*&post_id=eq.$postId&deleted_at=is.null&order=created_at.asc&limit=200") }
            .getOrElse { getArray(session, "comments?select=*&post_id=eq.$postId&order=created_at.asc&limit=200") }
        val ids = mutableSetOf<String>()
        for (i in 0 until arr.length()) ids += arr.getJSONObject(i).optString("user_id")
        val profiles = profileMap(session, ids.filter { it.isNotBlank() })
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                val uid = o.optString("user_id")
                add(CommentItem(o.optString("id"), postId, uid, first(o,"content","body","text"), o.optString("created_at"), profiles[uid]?.fullName ?: "مستخدم", nullableFirst(o,"parent_id","reply_to"), nullable(o,"edited_at")))
            }
        }
    }

    fun addComment(session: StudentSession, postId: String, content: String, parentId: String? = null): Result<Unit> = runCatching {
        val body = JSONObject().put("post_id", postId).put("user_id", session.userId).put("content", content)
        if (!parentId.isNullOrBlank()) body.put("parent_id", parentId)
        requestJson(session, "comments", "POST", body, "return=minimal")
        Unit
    }

    fun postLikeCount(session: StudentSession, postId: String): Result<Int> = runCatching {
        getArray(session, "post_likes?select=user_id&post_id=eq.$postId&limit=5000").length()
    }

    /**
     * Reads actual RLS-visible participants in server timestamp order, using a stable
     * timestamp/user cursor. No profile-ID ordering, random samples, or broad fallback.
     * Until the corresponding reviewed SQL is deployed the caller receives an error.
     */
    fun socialEngagementPeople(
        session:StudentSession,
        target:SocialEngagementTarget,
        contentId:String,
        limit:Int=30,
        before:String?=null,
        beforeUserId:String?=null
    ):Result<List<SocialEngagementPerson>> = runCatching {
        require((before==null)==(beforeUserId==null)){"Invalid engagement cursor"}
        val id:Any=if(target.numericId)contentId.toLong().also{require(it>0L)}
            else java.util.UUID.fromString(contentId).toString()
        val args=JSONObject().put(target.idArgument,id).put("p_limit",limit.coerceIn(1,50))
            .put("p_before",before?:JSONObject.NULL)
            .put("p_before_user",beforeUserId?.let{java.util.UUID.fromString(it).toString()}?:JSONObject.NULL)
        val raw=requestJson(session,"rpc/${target.rpcName}","POST",args,null,timeoutSeconds=10L)
        val rows=JSONArray(raw)
        buildList {
            for(i in 0 until rows.length()){
                val row=rows.getJSONObject(i)
                val userId=java.util.UUID.fromString(row.getString("user_id")).toString()
                val date=row.getString(target.dateField)
                require(date.isNotBlank()&&date!="null"){"Invalid engagement timestamp"}
                add(SocialEngagementPerson(userId,nullable(row,"username"),nullable(row,"full_name"),
                    nullable(row,"avatar_url"),nullable(row,"emoji"),date))
            }
        }
    }

    fun isMutualFollow(session: StudentSession, otherUserId: String): Result<Boolean> = runCatching {
        if (otherUserId == session.userId) return@runCatching true
        val mine = getArray(session, "follows?select=following_id&follower_id=eq.${session.userId}&following_id=eq.$otherUserId&limit=1").length() > 0
        if (!mine) return@runCatching false
        getArray(session, "follows?select=following_id&follower_id=eq.$otherUserId&following_id=eq.${session.userId}&limit=1").length() > 0
    }

    fun editComment(session: StudentSession, commentId: String, content: String): Result<Unit> = runCatching {
        val stamp = java.time.Instant.now().toString()
        requestJson(session, "comments?id=eq.$commentId&user_id=eq.${session.userId}", "PATCH", JSONObject().put("content", content.trim()).put("edited_at", stamp), "return=minimal")
        Unit
    }

    fun deleteComment(session: StudentSession, commentId: String): Result<Unit> = runCatching {
        val stamp = java.time.Instant.now().toString()
        requestJson(session, "comments?id=eq.$commentId&user_id=eq.${session.userId}", "PATCH", JSONObject().put("deleted_at", stamp), "return=minimal")
        Unit
    }

    fun commentReactionCount(session: StudentSession, commentId: String): Result<Int> = runCatching {
        getArray(session, "student_comment_reactions?select=user_id&comment_id=eq.$commentId&limit=5000").length()
    }

    fun myCommentReaction(session: StudentSession, commentId: String): Result<String?> = runCatching {
        val a=getArray(session, "student_comment_reactions?select=emoji&comment_id=eq.$commentId&user_id=eq.${session.userId}&limit=1")
        if(a.length()==0) null else a.getJSONObject(0).optString("emoji").takeIf{it.isNotBlank()}
    }

    fun setCommentReaction(session: StudentSession, commentId: String, emoji: String?): Result<Unit> = runCatching {
        requestJson(session, "student_comment_reactions?comment_id=eq.$commentId&user_id=eq.${session.userId}", "DELETE", null, "return=minimal")
        if(!emoji.isNullOrBlank()) requestJson(session, "student_comment_reactions", "POST", JSONObject().put("comment_id",commentId).put("user_id",session.userId).put("emoji",emoji), "return=minimal")
        Unit
    }

    fun userPosts(session: StudentSession, userId: String, limit: Int = 60, offset: Int = 0): Result<List<PostItem>> = runCatching {
        java.util.UUID.fromString(userId)
        val safeLimit = limit.coerceIn(1, 100)
        val safeOffset = offset.coerceAtLeast(0)
        val arr = runCatching {
            getArray(session, "posts?select=*&user_id=eq.$userId&post_type=in.(text,image,video)&deleted_at=is.null&order=created_at.desc,id.desc&limit=$safeLimit&offset=$safeOffset")
        }.getOrElse {
            getArray(session, "posts?select=*&user_id=eq.$userId&post_type=in.(text,image,video)&order=created_at.desc,id.desc&limit=$safeLimit&offset=$safeOffset")
        }
        val profile = profileMap(session, listOf(userId))[userId]
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(PostItem(
                    id = o.optString("id"),
                    userId = userId,
                    postType = o.optString("post_type", "text"),
                    content = o.optString("content", ""),
                    mediaUrl = nullable(o, "media_url"),
                    mediaLowUrl = nullableFirst(o, "media_low_url", "video_low_url"),
                    mediaMime = nullable(o, "media_mime"),
                    createdAt = first(o, "created_at"),
                    authorName = profile?.fullName ?: "مستخدم",
                    authorUsername = profile?.username ?: "student",
                    authorAvatarUrl = profile?.avatarUrl,
                    authorFrameUrl = profile?.profileFrameUrl,
                    authorVerified = profile?.isVerified ?: false,
                    authorVerificationColor = profile?.verificationColor
                ))
            }
        }
    }

    fun reportUser(session: StudentSession, userId: String, reason: String): Result<Unit> = runCatching {
        rpcRaw(session, "student_report_user_v16", JSONObject().put("p_user", userId).put("p_reason", reason.trim()))
        Unit
    }


    fun reels(session: StudentSession, limit: Int = 30, offset: Int = 0, userId: String? = null): Result<List<ReelItem>> = runCatching {
        val safeLimit = limit.coerceIn(1, 60)
        val safeOffset = offset.coerceAtLeast(0)
        val userFilter = userId?.let { java.util.UUID.fromString(it); "&user_id=eq.$it" }.orEmpty()
        val arr = runCatching {
            getArray(session, "reels?select=id,user_id,video_url,hls_url,video_low_url,thumbnail_url,caption,created_at&order=created_at.desc,id.desc&limit=$safeLimit&offset=$safeOffset$userFilter")
        }.getOrElse {
            getArray(session, "reels?select=id,user_id,video_url,thumbnail_url,caption,created_at&order=created_at.desc,id.desc&limit=$safeLimit&offset=$safeOffset$userFilter")
        }
        val ids = mutableSetOf<String>()
        val reelIds = mutableListOf<String>()
        for (i in 0 until arr.length()) {
            val o = arr.getJSONObject(i)
            o.optString("user_id").takeIf { it.isNotBlank() }?.let(ids::add)
            o.optString("id").takeIf { it.isNotBlank() }?.let(reelIds::add)
        }
        val profiles = profileMap(session, ids.toList())
        val filter = reelIds.joinToString(",")
        val likes = mutableMapOf<String, Int>()
        val comments = mutableMapOf<String, Int>()
        val views = mutableMapOf<String, Int>()
        val likedByMe = mutableSetOf<String>()
        val savedByMe = mutableSetOf<String>()
        if (filter.isNotBlank()) {
            runCatching { getArray(session, "reel_likes?select=reel_id,user_id&reel_id=in.($filter)&limit=5000") }.getOrNull()?.let { rows ->
                for (i in 0 until rows.length()) {
                    val r = rows.getJSONObject(i); val id = r.optString("reel_id")
                    likes[id] = (likes[id] ?: 0) + 1
                    if (r.optString("user_id") == session.userId) likedByMe += id
                }
            }
            runCatching { getArray(session, "reel_comments?select=reel_id&reel_id=in.($filter)&deleted_at=is.null&limit=5000") }
                .recoverCatching { getArray(session, "reel_comments?select=reel_id&reel_id=in.($filter)&limit=5000") }.getOrNull()?.let { rows ->
                    for (i in 0 until rows.length()) {
                        val id = rows.getJSONObject(i).optString("reel_id"); comments[id] = (comments[id] ?: 0) + 1
                    }
                }
            runCatching { getArray(session, "reel_views?select=reel_id&reel_id=in.($filter)&limit=5000") }.getOrNull()?.let { rows ->
                for (i in 0 until rows.length()) {
                    val id = rows.getJSONObject(i).optString("reel_id"); views[id] = (views[id] ?: 0) + 1
                }
            }
            runCatching { getArray(session, "reel_saves?select=reel_id&user_id=eq.${session.userId}&reel_id=in.($filter)&limit=1000") }.getOrNull()?.let { rows ->
                for (i in 0 until rows.length()) savedByMe += rows.getJSONObject(i).optString("reel_id")
            }
        }
        val following = runCatching {
            getArray(session, "follows?select=following_id&follower_id=eq.${session.userId}&limit=5000")
        }.getOrNull()?.let { rows ->
            buildSet { for (i in 0 until rows.length()) add(rows.getJSONObject(i).optString("following_id")) }
        } ?: emptySet()

        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                val uid = o.optString("user_id")
                val p = profiles[uid]
                val id = o.optString("id")
                add(
                    ReelItem(
                        id = id,
                        userId = uid,
                        videoUrl = first(o, "video_url"),
                        hlsUrl = nullable(o, "hls_url"),
                        lowQualityUrl = nullable(o, "video_low_url"),
                        thumbnailUrl = nullable(o, "thumbnail_url"),
                        caption = first(o, "caption"),
                        createdAt = first(o, "created_at"),
                        authorName = p?.fullName ?: "مستخدم",
                        authorUsername = p?.username ?: "student",
                        authorAvatarUrl = p?.avatarUrl,
                        authorFrameUrl = p?.profileFrameUrl,
                        authorVerified = p?.isVerified ?: false,
                        authorVerificationColor = p?.verificationColor,
                        likeCount = likes[id] ?: 0,
                        commentCount = comments[id] ?: 0,
                        viewCount = views[id] ?: 0,
                        liked = id in likedByMe,
                        saved = id in savedByMe,
                        following = uid in following
                    )
                )
            }
        }
    }

    fun createReel(
        session: StudentSession,
        videoUrl: String,
        caption: String,
        thumbnailUrl: String? = null,
        lowQualityUrl: String? = null,
        hlsUrl: String? = null
    ): Result<Unit> = runCatching {
        val body = JSONObject()
            .put("user_id", session.userId)
            .put("video_url", videoUrl)
            .put("caption", caption.trim().take(2200))
            .put("thumbnail_url", thumbnailUrl ?: JSONObject.NULL)
        if (!lowQualityUrl.isNullOrBlank()) body.put("video_low_url", lowQualityUrl)
        if (!hlsUrl.isNullOrBlank()) body.put("hls_url", hlsUrl)
        requestJson(session, "reels", "POST", body, "return=minimal")
        Unit
    }

    fun deleteReel(session: StudentSession, reelId: String): Result<Unit> = runCatching {
        requestJson(session, "reels?id=eq.$reelId&user_id=eq.${session.userId}", "DELETE", null, "return=minimal")
        Unit
    }

    fun setReelLiked(session: StudentSession, reelId: String, liked: Boolean): Result<Unit> = runCatching {
        requestJson(session, "reel_likes?reel_id=eq.$reelId&user_id=eq.${session.userId}", "DELETE", null, "return=minimal")
        if (liked) requestJson(session, "reel_likes", "POST", JSONObject().put("reel_id", reelId).put("user_id", session.userId), "return=minimal")
        Unit
    }

    fun setReelSaved(session: StudentSession, reelId: String, saved: Boolean): Result<Unit> = runCatching {
        requestJson(session, "reel_saves?reel_id=eq.$reelId&user_id=eq.${session.userId}", "DELETE", null, "return=minimal")
        if (saved) requestJson(session, "reel_saves", "POST", JSONObject().put("reel_id", reelId).put("user_id", session.userId), "return=minimal")
        Unit
    }

    fun recordReelView(session: StudentSession, reelId: String): Result<Unit> = runCatching {
        runCatching {
            requestJson(session, "reel_views", "POST", JSONObject().put("reel_id", reelId).put("user_id", session.userId), "return=minimal")
        }
        Unit
    }

    fun reelComments(session: StudentSession, reelId: String): Result<List<ReelCommentItem>> = runCatching {
        val arr = runCatching {
            getArray(session, "reel_comments?select=*&reel_id=eq.$reelId&deleted_at=is.null&order=created_at.asc&limit=500")
        }.getOrElse {
            getArray(session, "reel_comments?select=*&reel_id=eq.$reelId&order=created_at.asc&limit=500")
        }
        val ids = mutableSetOf<String>()
        val commentIds = mutableListOf<String>()
        for (i in 0 until arr.length()) {
            val o=arr.getJSONObject(i); ids += o.optString("user_id"); commentIds += o.optString("id")
        }
        val profiles=profileMap(session, ids.filter { it.isNotBlank() })
        val counts=mutableMapOf<String,Int>(); val mine=mutableMapOf<String,String>()
        val filter=commentIds.joinToString(",")
        if(filter.isNotBlank()) runCatching {
            getArray(session,"reel_comment_reactions?select=comment_id,user_id,emoji&comment_id=in.($filter)&limit=5000")
        }.getOrNull()?.let { rows ->
            for(i in 0 until rows.length()){
                val r=rows.getJSONObject(i); val id=r.optString("comment_id")
                counts[id]=(counts[id]?:0)+1
                if(r.optString("user_id")==session.userId) mine[id]=r.optString("emoji")
            }
        }
        buildList {
            for(i in 0 until arr.length()){
                val o=arr.getJSONObject(i); val uid=o.optString("user_id"); val p=profiles[uid]; val id=o.optString("id")
                add(ReelCommentItem(
                    id=id,reelId=reelId,userId=uid,parentId=nullable(o,"parent_id"),
                    content=first(o,"content","body","text"),createdAt=first(o,"created_at"),updatedAt=nullable(o,"updated_at"),
                    authorName=p?.fullName?:"مستخدم",authorUsername=p?.username?:"student",authorAvatarUrl=p?.avatarUrl,
                    authorFrameUrl=p?.profileFrameUrl,authorVerified=p?.isVerified?:false,authorVerificationColor=p?.verificationColor,
                    reactionCount=counts[id]?:0,myReaction=mine[id]
                ))
            }
        }
    }

    fun addReelComment(session: StudentSession, reelId: String, content: String, parentId: String? = null): Result<Unit> = runCatching {
        val body=JSONObject().put("reel_id",reelId).put("user_id",session.userId).put("content",content.trim())
        if(!parentId.isNullOrBlank()) body.put("parent_id",parentId)
        requestJson(session,"reel_comments","POST",body,"return=minimal"); Unit
    }

    fun editReelComment(session: StudentSession, commentId: String, content: String): Result<Unit> = runCatching {
        requestJson(session,"reel_comments?id=eq.$commentId&user_id=eq.${session.userId}","PATCH",
            JSONObject().put("content",content.trim()).put("updated_at",java.time.Instant.now().toString()),"return=minimal"); Unit
    }

    fun deleteReelComment(session: StudentSession, commentId: String): Result<Unit> = runCatching {
        val stamp=java.time.Instant.now().toString()
        runCatching {
            requestJson(session,"reel_comments?id=eq.$commentId&user_id=eq.${session.userId}","PATCH",JSONObject().put("deleted_at",stamp),"return=minimal")
        }.getOrElse {
            requestJson(session,"reel_comments?id=eq.$commentId&user_id=eq.${session.userId}","DELETE",null,"return=minimal")
        }
        Unit
    }

    fun setReelCommentReaction(session: StudentSession, commentId: String, emoji: String?): Result<Unit> = runCatching {
        requestJson(session,"reel_comment_reactions?comment_id=eq.$commentId&user_id=eq.${session.userId}","DELETE",null,"return=minimal")
        if(!emoji.isNullOrBlank()) requestJson(session,"reel_comment_reactions","POST",
            JSONObject().put("comment_id",commentId).put("user_id",session.userId).put("emoji",emoji),"return=minimal")
        Unit
    }

    fun sendReelMessage(session: StudentSession, conversationId: String, reel: ReelItem): Result<Unit> = runCatching {
        val args = JSONObject()
            .put("p_conversation", conversationId)
            .put("p_body", reel.caption.take(500))
            .put("p_reply_to", JSONObject.NULL)
            .put("p_message_type", "reel")
            .put("p_media_url", reel.thumbnailUrl ?: reel.videoUrl)
            .put("p_file_name", "reel:${reel.id}")
            .put("p_file_size", JSONObject.NULL)

        // Prefer the native reel message type. Some older databases only accept the
        // legacy text message types, so keep a backward-compatible clickable fallback.
        val rich = runCatching { rpcRaw(session, "student_send_message", args) }
        if (rich.isFailure) {
            val fallback = JSONObject()
                .put("p_conversation", conversationId)
                .put("p_body", "🎬 Reel\nstudent://reel/${reel.id}\n${reel.caption.take(420)}".trim())
                .put("p_reply_to", JSONObject.NULL)
                .put("p_message_type", "text")
                .put("p_media_url", reel.thumbnailUrl ?: reel.videoUrl)
                .put("p_file_name", "reel:${reel.id}")
                .put("p_file_size", JSONObject.NULL)
            val legacy = runCatching { rpcRaw(session, "student_send_message", fallback) }
            if (legacy.isFailure) {
                // Last-resort compatibility for very old message schemas: plain text only.
                val plain = JSONObject()
                    .put("p_conversation", conversationId)
                    .put("p_body", "🎬 Reel\nstudent://reel/${reel.id}\n${reel.caption.take(420)}".trim())
                    .put("p_reply_to", JSONObject.NULL)
                    .put("p_message_type", "text")
                    .put("p_media_url", JSONObject.NULL)
                    .put("p_file_name", JSONObject.NULL)
                    .put("p_file_size", JSONObject.NULL)
                rpcRaw(session, "student_send_message", plain)
            }
        }
        Unit
    }

    fun notifications(session: StudentSession, limit: Int = 60): Result<List<StudentNotification>> = runCatching {
        val pageSize = limit.coerceIn(1, 200)
        val arr = JSONArray()
        var offset = 0
        val seen = mutableSetOf<String>()
        // Skip retired campaigns without allowing them to consume all visible slots.
        repeat(4) {
            if (arr.length() < pageSize && offset != Int.MAX_VALUE) {
                val page = legacyNotificationRows(session, "*", "order=created_at.desc,id.desc&limit=$pageSize&offset=$offset")
                for (i in 0 until page.length()) {
                    val row = page.getJSONObject(i)
                    if (arr.length() < pageSize && legacyNotificationVisible(session, row) && seen.add(row.optString("id"))) arr.put(row)
                }
                offset += page.length()
                if (page.length() < pageSize) offset = Int.MAX_VALUE
            }
        }
        val actors = buildList { for(i in 0 until arr.length()) nullable(arr.getJSONObject(i),"actor_id")?.let(::add) }.distinct()
        val actorProfiles = actors.chunked(50).flatMap { profileMap(session,it).entries }.associate { it.key to it.value }
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                val actorId = nullable(o, "actor_id")
                if (!legacyNotificationVisible(session, o)) continue
                add(
                    run {
                        val metadata = o.optJSONObject("metadata")
                        val kind=first(o,"kind","type").ifBlank{"general"}
                        val actor=actorId?.let{actorProfiles[it]}?.fullName?.takeIf{it.isNotBlank()}
                            ?: metadata?.optString("actor_name")?.takeIf{it.isNotBlank()}
                        val namedTitle=actor?.let { n -> when(kind.lowercase()){
                            "post_like" -> "أعجب $n بمنشورك"
                            "reel_like" -> "أعجب $n بفيديوك"
                            "story_like","story_reaction" -> "تفاعل $n مع قصتك"
                            "story_reply" -> "رد $n على قصتك"
                            "follow_request" -> "أرسل إليك $n طلب متابعة"
                            "friend_request" -> "أرسل إليك $n طلب صداقة"
                            "follow" -> "بدأ $n بمتابعتك"
                            "comment" -> "علّق $n على منشورك"
                            "comment_reply" -> "رد $n على تعليقك"
                            "message","new_message","chat_message" -> "أرسل إليك $n رسالة"
                            else -> null
                        } }
                        StudentNotification(
                            id = o.optString("id"),
                            title = first(o,"title").takeIf{actor!=null && it.contains(actor)} ?: namedTitle ?: first(o,"title").ifBlank{"Student"},
                            body = if(namedTitle!=null && kind !in setOf("message","new_message","chat_message")) "" else first(o, "body"),
                            kind = kind,
                            createdAt = first(o, "created_at"),
                            isRead = legacyNotificationIsRead(session, o),
                            link = nullable(o, "link"),
                            actorId = nullable(o, "actor_id"),
                            targetType = metadata?.optString("target_type")?.takeIf { it.isNotBlank() }
                                ?: when {
                                    metadata?.has("post_id") == true -> "post"
                                    metadata?.has("reel_id") == true -> "reel"
                                    metadata?.has("story_id") == true -> "story"
                                    metadata?.has("conversation_id") == true -> "message"
                                    metadata?.has("comment_id") == true -> "comment"
                                    metadata?.has("subject_id") == true -> "subject"
                                    metadata?.has("lesson_id") == true -> "lesson"
                                    metadata?.has("user_id") == true -> "profile"
                                    else -> null
                                },
                            targetId = metadata?.optString("target_id")?.takeIf { it.isNotBlank() }
                                ?: metadata?.optString("post_id")?.takeIf { it.isNotBlank() }
                                ?: metadata?.optString("reel_id")?.takeIf { it.isNotBlank() }
                                ?: metadata?.optString("story_id")?.takeIf { it.isNotBlank() }
                                ?: metadata?.optString("conversation_id")?.takeIf { it.isNotBlank() }
                                ?: metadata?.optString("comment_id")?.takeIf { it.isNotBlank() }
                                ?: metadata?.optString("subject_id")?.takeIf { it.isNotBlank() }
                                ?: metadata?.optString("lesson_id")?.takeIf { it.isNotBlank() }
                                ?: metadata?.optString("user_id")?.takeIf { it.isNotBlank() }
                        )
                    }
                )
            }
        }
    }

    // Legacy fallback uses the deployed per-user receipt table, never PATCH notifications.
    private fun legacyNotificationRows(session: StudentSession, columns: String, query: String): JSONArray {
        val uid = java.util.UUID.fromString(session.userId).toString()
        val scope = "or=(user_id.eq.$uid,and(user_id.is.null,is_broadcast.eq.true,or(audience.is.null,audience.eq.all,audience.eq.admin)))"
        return getArray(session, "notifications?select=$columns,notification_reads(user_id)&$scope&notification_reads.user_id=eq.$uid&$query")
    }

    private fun legacyNotificationVisible(session: StudentSession, row: JSONObject): Boolean {
        val actor = nullable(row, "actor_id")
        val kind = first(row, "kind", "type")
        return actor != session.userId && !kind.equals("app_update_push", true) &&
            !StudentLegacyNotifications.fromMetadata(kind, row.optJSONObject("metadata"),
                first(row, "title"), first(row, "body"), nullable(row, "link"), actor)
    }

    private fun legacyNotificationIsRead(session: StudentSession, row: JSONObject): Boolean {
        if (nullable(row, "user_id") == session.userId && row.optBoolean("is_read", false)) return true
        val receipts = row.optJSONArray("notification_reads") ?: return false
        return (0 until receipts.length()).any {
            receipts.optJSONObject(it)?.optString("user_id") == session.userId
        }
    }

    private fun writeLegacyNotificationReceipts(session: StudentSession, ids: List<String>) {
        if (ids.isEmpty()) return
        val uid = java.util.UUID.fromString(session.userId).toString()
        // Existing composite PK and own-user RLS make submissions idempotent and private.
        ids.distinct().chunked(200).forEach { page ->
            val body = JSONArray().apply {
                page.forEach { id ->
                    put(JSONObject().put("notification_id", java.util.UUID.fromString(id).toString()).put("user_id", uid))
                }
            }
            val request = Request.Builder()
                .url("${StudentConfig.SUPABASE_URL}/rest/v1/notification_reads?on_conflict=notification_id,user_id")
                .header("apikey", StudentConfig.SUPABASE_KEY)
                .header("Authorization", "Bearer ${session.accessToken}")
                .header("Prefer", "resolution=ignore-duplicates,return=minimal,missing=default")
                .post(body.toString().toRequestBody(jsonType))
                .build()
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) throw IllegalStateException(errorMessage(response.body?.string().orEmpty(), response.code))
            }
        }
    }

    private fun forEachLegacyNotificationPage(session: StudentSession, before: String? = null, visit: (JSONArray) -> Unit) {
        val pageSize = 200
        var after: String? = null
        while (true) {
            val query = "order=id.asc&limit=$pageSize" +
                (after?.let { "&id=gt.$it" } ?: "") +
                (before?.let { "&created_at=lte.$it" } ?: "")
            val page = legacyNotificationRows(session, "id,user_id,is_read,actor_id,kind,type,title,body,link,metadata", query)
            if (page.length() == 0) return
            visit(page)
            val last = page.getJSONObject(page.length() - 1).getString("id")
            if (page.length() < pageSize || last == after) return
            after = last
        }
    }

    fun markNotificationRead(session: StudentSession, notificationId: String): Result<Unit> = runCatching {
        val id = java.util.UUID.fromString(notificationId).toString()
        // Explicit feed scope prevents admins from marking other recipients' rows.
        val page = legacyNotificationRows(session, "id,user_id,is_read,actor_id,kind,type,title,body,link,metadata", "id=eq.$id&limit=1")
        val row = page.optJSONObject(0)
        require(row != null && legacyNotificationVisible(session, row)) { "الإشعار غير متاح." }
        if (!legacyNotificationIsRead(session, row)) writeLegacyNotificationReceipts(session, listOf(id))
    }

    fun markAllNotificationsRead(session: StudentSession, cutoff: String? = null): Result<Unit> = runCatching {
        val before = cutoff?.let { runCatching { java.time.OffsetDateTime.parse(it).toInstant().toString() }.getOrNull() }
            ?: java.time.Instant.now().toString()
        forEachLegacyNotificationPage(session, before) { page ->
            val ids = buildList {
                for (i in 0 until page.length()) {
                    val row = page.getJSONObject(i)
                    if (legacyNotificationVisible(session, row) && !legacyNotificationIsRead(session, row)) add(row.getString("id"))
                }
            }
            writeLegacyNotificationReceipts(session, ids)
        }
    }

    fun updateAccountEmail(session: StudentSession, newEmail: String): Result<Unit> = runCatching {
        val email = newEmail.trim()
        require(email.contains("@") && email.contains(".")) { "البريد الإلكتروني غير صالح." }
        val body = JSONObject().put("email", email).toString()
        val request = Request.Builder()
            .url("${StudentConfig.SUPABASE_URL}/auth/v1/user")
            .header("apikey", StudentConfig.SUPABASE_KEY)
            .header("Authorization", "Bearer ${session.accessToken}")
            .put(body.toRequestBody(jsonType))
            .build()
        client.newCall(request).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            if (!response.isSuccessful) throw IllegalStateException(errorMessage(raw, response.code))
        }
        Unit
    }

    fun dailyLearningReminderEnabled(session: StudentSession): Result<Boolean> = runCatching {
        val arr = getArray(session, "student_notification_preferences?select=daily_learning_reminder&user_id=eq.${session.userId}&limit=1")
        if (arr.length() == 0) true else arr.getJSONObject(0).optBoolean("daily_learning_reminder", true)
    }

    fun setDailyLearningReminderEnabled(session: StudentSession, enabled: Boolean): Result<Unit> = runCatching {
        requestJson(
            session,
            "student_notification_preferences?on_conflict=user_id",
            "POST",
            JSONObject().put("user_id", session.userId).put("daily_learning_reminder", enabled),
            "resolution=merge-duplicates,return=minimal"
        )
        Unit
    }

    fun updateAccountPassword(session: StudentSession, newPassword: String): Result<Unit> = runCatching {
        require(newPassword.length >= 8) { "كلمة المرور يجب أن تكون 8 أحرف على الأقل." }
        val body = JSONObject().put("password", newPassword).toString()
        val request = Request.Builder()
            .url("${StudentConfig.SUPABASE_URL}/auth/v1/user")
            .header("apikey", StudentConfig.SUPABASE_KEY)
            .header("Authorization", "Bearer ${session.accessToken}")
            .put(body.toRequestBody(jsonType))
            .build()
        client.newCall(request).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            if (!response.isSuccessful) throw IllegalStateException(errorMessage(raw, response.code))
        }
        Unit
    }

    fun searchProfiles(session: StudentSession, query: String): Result<List<ProfileSearchItem>> = runCatching {
        val clean = query.trim().replace("%", "").replace(",", "").replace("(", "").replace(")", "")
        if (clean.isBlank()) return@runCatching emptyList()
        val path = "profiles?select=*&or=(full_name.ilike.*$clean*,username.ilike.*$clean*)&limit=30"
        val arr = getArray(session, path)
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(
                    ProfileSearchItem(
                        id = o.optString("id"),
                        fullName = first(o, "full_name", "display_name").ifBlank { "مستخدم" },
                        username = first(o, "username").ifBlank { "student" },
                        role = first(o, "role").ifBlank { "student" },
                        avatarUrl = nullable(o, "avatar_url"),
                        isVerified = o.optBoolean("is_verified", false),
                        verificationColor = nullable(o, "verification_color"),
                        profileFrameUrl = nullable(o, "profile_frame_url")
                    )
                )
            }
        }
    }

    fun profileSuggestions(session: StudentSession, limit: Int = 30): Result<List<FollowSuggestion>> = runCatching {
        val arr = runCatching { rpcArray(session, "student_get_profile_suggestions_v14", JSONObject().put("p_limit", limit)) }
            .getOrElse { rpcArray(session, "student_get_profile_suggestions", JSONObject().put("p_limit", limit)) }
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                val reasons = o.optJSONArray("common_reasons")
                val list = buildList { if (reasons != null) for (j in 0 until reasons.length()) add(reasons.optString(j)) }
                add(
                    FollowSuggestion(
                        id = first(o, "id", "user_id"),
                        fullName = first(o, "full_name", "display_name").ifBlank { "طالب" },
                        username = first(o, "username").ifBlank { "student" },
                        avatarUrl = nullable(o, "avatar_url"),
                        isVerified = o.optBoolean("is_verified", false),
                        verificationColor = nullable(o, "verification_color"),
                        profileFrameUrl = nullable(o, "profile_frame_url"),
                        role = first(o, "role").ifBlank { "student" },
                        isFollowing = o.optBoolean("is_following", false),
                        commonReasons = list
                    )
                )
            }
        }
    }

    fun profileStats(session: StudentSession, userId: String): Result<ProfileStats> = runCatching {
        val raw = rpcRaw(session, "get_profile_stats", JSONObject().put("p_user_id", userId))
        val o = parseObjectFromRpc(raw)
        val postsArr = getArray(session, "posts?select=id&user_id=eq.$userId&limit=1000")
        ProfileStats(
            followers = intFirst(o, "followers_count", "followers"),
            following = intFirst(o, "following_count", "following"),
            posts = postsArr.length()
        )
    }

    fun isFollowing(session: StudentSession, otherUserId: String): Result<Boolean> = runCatching {
        val arr = getArray(session, "follows?select=follower_id&follower_id=eq.${session.userId}&following_id=eq.$otherUserId&limit=1")
        arr.length() > 0
    }

    fun pendingFollowRequest(session: StudentSession, userId: String): Result<Boolean> = runCatching {
        getArray(session,"follow_requests?select=id&sender_id=eq.${session.userId}&receiver_id=eq.$userId&status=eq.pending&limit=1").length()>0
    }

    fun incomingFollowRequests(session: StudentSession): Result<List<FollowRequestItem>> = runCatching {
        val arr=getArray(session,"follow_requests?select=id,sender_id&receiver_id=eq.${session.userId}&status=eq.pending&order=created_at.desc&limit=100")
        val ids=(0 until arr.length()).map{arr.getJSONObject(it).getString("sender_id")}.distinct()
        val profiles=ids.chunked(50).flatMap{profileMap(session,it).entries}.associate{it.key to it.value}
        (0 until arr.length()).mapNotNull { index -> val row=arr.getJSONObject(index);profiles[row.getString("sender_id")]?.let{p->
            FollowRequestItem(row.getString("id"),ProfileSearchItem(p.id,p.fullName,p.username,p.role,p.avatarUrl,p.isVerified,p.verificationColor,p.profileFrameUrl))
        }}
    }

    fun decideFollowRequest(session: StudentSession, requestId:String, accept:Boolean): Result<Unit> = runCatching {
        val raw=rpcRaw(session,if(accept)"accept_follow_request" else "reject_follow_request",JSONObject().put("p_request_id",requestId)).trim().trim('"')
        check(raw==(if(accept)"accepted" else "rejected")){"تعذر تحديث طلب المتابعة: $raw"}
    }

    fun setFollowing(session: StudentSession, otherUserId: String, follow: Boolean): Result<Unit> = runCatching {
        if(follow){
            check(!isBlockedWith(session,otherUserId).getOrThrow()){"لا يمكن متابعة حساب محظور أو قام بحظرك."}
            val status=rpcRaw(session,"follow_user",JSONObject().put("p_user_id",otherUserId)).trim().trim('"')
            check(status in setOf("followed","already_following","request_sent","request_pending")){"تعذر إرسال الطلب: $status"}
        } else {
            requestJson(session,"follow_requests?sender_id=eq.${session.userId}&receiver_id=eq.$otherUserId&status=eq.pending","DELETE",null,"return=minimal")
            rpcRaw(session,"unfollow_user",JSONObject().put("p_user_id",otherUserId))
        }
        Unit
    }

    /** Only the authenticated caller's outgoing block entries, retaining independent scopes. */
    fun blockedUserStates(session: StudentSession): Result<Map<String,ChatBlockStatus>> = runCatching {
        val rows=chatRpcArray(session,"student_my_blocked_users_v1",JSONObject())
        buildMap {
            for(i in 0 until rows.length()){
                val row=rows.getJSONObject(i)
                val id=row.optString("blocked_id")
                if(id.isNotBlank())put(id,ChatBlockStatus(row.optBoolean("social_blocked"),row.optBoolean("chat_blocked")))
            }
        }
    }

    fun blockedUserIds(session: StudentSession): Result<Set<String>> =
        blockedUserStates(session).map{rows->rows.filterValues{it.anyBlocked}.keys}

    fun isBlockedWith(session: StudentSession, otherUserId: String): Result<Boolean> = runCatching {
        val raw=chatRpcRaw(session,"student_is_blocked_with",JSONObject().put("p_other_user",otherUserId)).trim()
        raw=="true" || raw=="1" || parseObjectFromRpc(raw).optBoolean("student_is_blocked_with",false)
    }

    // These UI actions manage account/social blocks. Historical independent chat blocks
    // are not removed by an account unblock.
    fun blockUser(session: StudentSession, otherUserId: String): Result<Unit> = runCatching {
        chatRpcRaw(session,"student_block_user",JSONObject().put("p_user",otherUserId));Unit
    }

    fun unblockUser(session: StudentSession, otherUserId: String): Result<Unit> = runCatching {
        chatRpcRaw(session,"student_unblock_user",JSONObject().put("p_user",otherUserId));Unit
    }

    fun conversations(session: StudentSession): Result<List<ConversationItem>> = runCatching {
        val arr = runCatching { chatRpcArray(session, "student_get_conversations_beta_v2", JSONObject()) }.getOrElse {
            if (!missingChatBetaRpc(it)) throw it
            chatRpcArray(session, "student_get_conversations", JSONObject())
        }
        val peerIds = buildList {
            for (i in 0 until arr.length()) {
                nullableFirst(arr.getJSONObject(i), "other_user_id", "other_id", "peer_id")?.let { add(it) }
            }
        }
        val profiles = chatProfileMap(session, peerIds.distinct())
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                val peerId = nullableFirst(o, "other_user_id", "other_id", "peer_id")
                val peer = peerId?.let { profiles[it] }
                add(
                    ConversationItem(
                        id = first(o, "id", "conversation_id"),
                        title = peer?.fullName ?: first(o, "title", "other_name", "name").ifBlank { "المحادثة" },
                        kind = first(o, "kind", "conversation_type").ifBlank { "direct" },
                        otherUserId = peerId,
                        lastMessage = first(o, "last_message", "last_message_body", "body"),
                        lastMessageAt = first(o, "last_message_at", "updated_at", "created_at"),
                        unreadCount = intFirst(o, "unread_count", "unread"),
                        avatarUrl = peer?.avatarUrl ?: nullableFirst(o, "avatar_url", "other_avatar_url"),
                        profileFrameUrl = peer?.profileFrameUrl,
                        isVerified = peer?.isVerified ?: false,
                        verificationColor = peer?.verificationColor,
                        otherRole = peer?.role ?: "student",
                        lastActiveAt = peer?.lastActiveAt ?: nullableFirst(o, "last_active_at", "other_last_active_at"),
                        lastSenderId = nullable(o, "last_sender_id"),
                        lastReadCount = o.optInt("last_read_count"),
                        pinnedMessageId = nullable(o, "pinned_message_id"),
                        myRole = o.optString("my_role", "member")
                    )
                )
            }
        }
    }


    fun messageFollowers(session: StudentSession, limit: Int = 60): Result<List<MessageContact>> = runCatching {
        val arr = chatRpcArray(session, "student_message_followers_v21", JSONObject().put("p_limit", limit))
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(MessageContact(
                    id = first(o, "id", "user_id"),
                    fullName = first(o, "full_name", "display_name").ifBlank { "مستخدم" },
                    username = first(o, "username").ifBlank { "student" },
                    avatarUrl = nullable(o, "avatar_url"),
                    profileFrameUrl = nullable(o, "profile_frame_url"),
                    isVerified = o.optBoolean("is_verified", false),
                    verificationColor = nullable(o, "verification_color"),
                    lastActiveAt = nullable(o, "last_active_at")
                ))
            }
        }
    }

    fun hideConversationForMe(session: StudentSession, conversationId: String): Result<Unit> = runCatching {
        requestJson(
            session,
            "student_hidden_conversations?on_conflict=user_id,conversation_id",
            "POST",
            JSONObject().put("user_id", session.userId).put("conversation_id", conversationId),
            "resolution=merge-duplicates,return=minimal",
            timeoutSeconds=15L,allowRetryOnConnectionFailure=false
        )
        Unit
    }

    fun hiddenConversationIds(session: StudentSession): Result<Set<String>> = runCatching {
        val arr = chatGetArray(session, "student_hidden_conversations?select=conversation_id&user_id=eq.${session.userId}&limit=2000")
        buildSet { for (i in 0 until arr.length()) arr.getJSONObject(i).optString("conversation_id").takeIf { it.isNotBlank() }?.let(::add) }
    }

    fun startDirectChat(session: StudentSession, otherUserId: String): Result<String> = runCatching {
        // Live RPC atomically checks both block tables, account eligibility and existing
        // membership before reusing or creating a chat; do not duplicate its network read.
        val raw=try{chatRpcRaw(session,"student_start_direct_chat",JSONObject().put("p_other_user",otherUserId))}
        catch(failure:Exception){
            val message=failure.message.orEmpty()
            if(message.contains("blocked",true))throw IllegalStateException("لا يمكن بدء محادثة بين حسابين يوجد بينهما حظر.",failure)
            if(message.contains("denied",true)||message.contains("forbidden",true))throw IllegalStateException("لا يمكن بدء هذه المحادثة.",failure)
            throw failure
        }
        parseIdFromRpc(raw)
    }

    private fun missingChatBetaRpc(error: Throwable): Boolean = error.message.orEmpty().contains("Could not find the function", true)

    fun messages(session: StudentSession, conversationId: String, limit: Int = 60, before: String? = null, beforeId: String? = null): Result<List<MessageItem>> = runCatching {
        val args = JSONObject().put("p_conversation", conversationId).put("p_before", before ?: JSONObject.NULL).put("p_limit", limit)
        val arr = runCatching { chatRpcArray(session, "student_get_messages_beta_v2", JSONObject(args.toString()).put("p_before_id",beforeId ?: JSONObject.NULL)) }.getOrElse {
            if (!missingChatBetaRpc(it)) throw it
            chatRpcArray(session, "student_get_messages", args)
        }
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(
                    MessageItem(
                        id = o.optString("id"),
                        conversationId = first(o, "conversation_id", "conversation").ifBlank { conversationId },
                        senderId = first(o, "sender_id", "user_id"),
                        body = first(o, "body"),
                        messageType = first(o, "message_type").ifBlank { "text" },
                        mediaUrl = nullable(o, "media_url"),
                        fileName = nullable(o, "file_name"),
                        createdAt = first(o, "created_at"),
                        editedAt = nullable(o, "edited_at"),
                        deletedAt = nullable(o, "deleted_at"),
                        readCount = intFirst(o, "read_count", "reads"),
                        replyTo = nullableFirst(o, "reply_to", "reply_to_id"),
                        fileSize = o.optLong("file_size", -1L).takeIf { it > 0L },
                        replyBody = nullable(o, "reply_body")
                    )
                )
            }
        }
    }

    fun observeOwnProfile(session: StudentSession, onChange: () -> Unit): Closeable {
        val wsBase = StudentConfig.SUPABASE_URL
            .replaceFirst("https://", "wss://")
            .replaceFirst("http://", "ws://")
        val request = Request.Builder()
            .url("$wsBase/realtime/v1/websocket?apikey=${StudentConfig.SUPABASE_KEY}&vsn=1.0.0")
            .build()
        val topic = "realtime:student-profile-${session.userId}"
        val socket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                val payload = JSONObject()
                    .put("config", JSONObject()
                        .put("broadcast", JSONObject().put("ack", false).put("self", false))
                        .put("presence", JSONObject().put("key", ""))
                        .put("postgres_changes", JSONArray().put(
                            JSONObject()
                                .put("event", "*")
                                .put("schema", "public")
                                .put("table", "profiles")
                                .put("filter", "id=eq.${session.userId}")
                        )))
                    .put("access_token", session.accessToken)
                webSocket.send(JSONObject().put("topic", topic).put("event", "phx_join").put("payload", payload).put("ref", "1").toString())
            }
            override fun onMessage(webSocket: WebSocket, text: String) {
                runCatching {
                    val root = JSONObject(text)
                    if (root.optString("event") == "postgres_changes") onChange()
                }
            }
        })
        return Closeable { socket.close(1000, "profile_closed") }
    }

    fun observeConversationMessages(session: StudentSession, conversationId: String, onChange: () -> Unit): Closeable =
        observeMessageChanges(session, "chat_messages", "conversation_id", conversationId, onChange)

    fun observeSocialRoomMessages(session: StudentSession, roomId: String, onChange: () -> Unit): Closeable =
        observeMessageChanges(session, "student_social_room_messages", "room_id", roomId, onChange)

    private fun observeMessageChanges(session: StudentSession, table: String, idColumn: String, conversationId: String,
        onChange: () -> Unit, onDisconnect: (() -> Unit)? = null, keepAlive: Boolean = false): Closeable {
        val wsBase = StudentConfig.SUPABASE_URL.replaceFirst("https://", "wss://").replaceFirst("http://", "ws://")
        val request = Request.Builder().url("$wsBase/realtime/v1/websocket?apikey=${StudentConfig.SUPABASE_KEY}&vsn=1.0.0").build()
        val topic = "realtime:student-native-$table-$conversationId"
        val closed = java.util.concurrent.atomic.AtomicBoolean(false)
        val disconnectSignaled = java.util.concurrent.atomic.AtomicBoolean(false)
        val ref = java.util.concurrent.atomic.AtomicLong(2)
        val heartbeat = if (keepAlive) java.util.concurrent.Executors.newSingleThreadScheduledExecutor { runnable ->
            Thread(runnable, "student-feature-realtime").apply { isDaemon = true }
        } else null
        fun disconnected() {
            heartbeat?.shutdownNow()
            if (!closed.get() && disconnectSignaled.compareAndSet(false, true)) onDisconnect?.invoke()
        }
        val socket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                if (closed.get()) { webSocket.close(1000, "screen_closed"); return }
                val payload = JSONObject()
                    .put("config", JSONObject()
                        .put("broadcast", JSONObject().put("ack", false).put("self", false))
                        .put("presence", JSONObject().put("key", ""))
                        .put("postgres_changes", JSONArray().put(JSONObject().put("event", "*")
                            .put("schema", "public").put("table", table).put("filter", "$idColumn=eq.$conversationId"))))
                    .put("access_token", session.accessToken)
                if (!webSocket.send(JSONObject().put("topic", topic).put("event", "phx_join").put("payload", payload).put("ref", "1").toString())) {
                    disconnected(); return
                }
                // Supabase Phoenix heartbeat, enabled for the shared long-lived channel.
                if (keepAlive && !closed.get()) runCatching {
                    heartbeat?.scheduleAtFixedRate({
                        if (!closed.get() && !webSocket.send(JSONObject().put("topic", "phoenix").put("event", "heartbeat")
                                .put("payload", JSONObject()).put("ref", ref.getAndIncrement().toString()).toString())) disconnected()
                    }, 20, 20, TimeUnit.SECONDS)
                }
            }
            override fun onMessage(webSocket: WebSocket, text: String) {
                runCatching {
                    val root = JSONObject(text)
                    val event = root.optString("event")
                    if (event == "postgres_changes") onChange()
                    else if (keepAlive && event == "phx_reply" && root.optString("ref") == "1") {
                        if (root.optJSONObject("payload")?.optString("status") == "ok") onChange() else disconnected()
                    } else if (keepAlive && (event == "phx_error" || event == "phx_close")) disconnected()
                }
            }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { disconnected() }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { disconnected() }
        })
        return Closeable { closed.set(true); heartbeat?.shutdownNow(); socket.close(1000, "screen_closed") }
    }

    fun sendMessage(session: StudentSession, conversationId: String, bodyText: String): Result<Unit> = runCatching {
        // Direct text shares the same blocked-account/member guard as replies.
        chatRpcRaw(session, "student_send_text_chat_beta_v1", JSONObject()
            .put("p_conversation", conversationId).put("p_body", bodyText).put("p_reply_to", JSONObject.NULL))
        Unit
    }

    fun sendMediaMessage(
        session: StudentSession,
        conversationId: String,
        mediaUrl: String,
        messageType: String,
        fileName: String?,
        fileSize: Long,
        replyTo: String? = null
    ): Result<Unit> = runCatching {
        val args = JSONObject()
            .put("p_conversation", conversationId)
            .put("p_body", "")
            .put("p_reply_to", replyTo ?: JSONObject.NULL)
            .put("p_message_type", messageType)
            .put("p_media_url", mediaUrl)
            .put("p_file_name", fileName ?: JSONObject.NULL)
            .put("p_file_size", fileSize.takeIf{it>0L} ?: JSONObject.NULL)
        rpcRaw(session, "student_send_message", args)
        Unit
    }

    // Beta attachments deliberately use a separate private bucket; never fall back to public chat-media.
    private val betaChatBucket = "student-beta-chat-private-v1"
    private val betaChatPrefix = "beta-chat-private://"
    val betaChatAttachmentMaxBytes:Long get() = 20L*1024L*1024L
    // Legacy callers must stay fail-closed. Actual availability is per authenticated thread.
    val privateChatUploadsEnabled: Boolean get() = false

    /** Register only from this client, which can validate and resolve the private reference format. */
    fun registerPrivateChatMedia(session: StudentSession): Result<Unit> = runCatching {
        chatRpcRaw(session,"student_register_private_chat_media_beta_v1",JSONObject())
        Unit
    }

    fun privateChatMediaReady(session: StudentSession, kind: String, threadId: String): Result<Boolean> = runCatching {
        require(kind in setOf("direct","room"))
        val target=java.util.UUID.fromString(threadId).toString()
        val raw=chatRpcRaw(session,"student_private_chat_media_ready_beta_v1",JSONObject().put("p_kind",kind).put("p_thread",target)).trim()
        raw=="true" || raw=="1" || parseObjectFromRpc(raw).optBoolean("student_private_chat_media_ready_beta_v1",false)
    }
    private val betaChatPathPattern = Regex("^(direct|room)/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.][a-z0-9]{1,8}$")
    fun isPrivateBetaChatMedia(reference:String):Boolean=reference.startsWith(betaChatPrefix)
    fun isLegacyChatMedia(reference:String):Boolean = isTrustedChatPublicMedia(reference,setOf("chat-media"))
    fun isTrustedChatPreviewMedia(reference:String):Boolean = isTrustedChatPublicMedia(reference,setOf("chat-media","reels","community","post-media"))
    private fun isTrustedChatPublicMedia(reference:String,allowedBuckets:Set<String>):Boolean=runCatching {
        val base=java.net.URI(StudentConfig.SUPABASE_URL)
        val uri=java.net.URI(reference)
        val path=uri.rawPath.orEmpty()
        val prefix="/storage/v1/object/public/"
        val bucket=path.removePrefix(prefix).substringBefore('/')
        uri.scheme=="https" && uri.host==base.host && (uri.port==-1||uri.port==443) && uri.rawUserInfo==null &&
          uri.rawFragment==null && uri.rawQuery==null && path.startsWith("$prefix$bucket/") && bucket in allowedBuckets && path.length>prefix.length+bucket.length+1 &&
          !path.lowercase().contains("%2e") && !path.lowercase().contains("%2f") && !path.lowercase().contains("%5c") &&
          path.split('/').none{it==".."||it=="."||it.contains('\\')}
    }.getOrDefault(false)
    fun chatMediaReferenceAllowed(reference:String,kind:String?,threadId:String?):Boolean {
        if(isLegacyChatMedia(reference))return true
        if(kind !in setOf("direct","room") || threadId.isNullOrBlank() || !isPrivateBetaChatMedia(reference))return false
        val path=reference.removePrefix(betaChatPrefix)
        return path.matches(betaChatPathPattern) && path.startsWith("$kind/$threadId/")
    }

    /** Mint short-lived URLs only for known project storage and the exact displayed thread. */
    fun resolveChatMedia(session:StudentSession,reference:String,kind:String?,threadId:String?):Result<String> = runCatching {
        require(chatMediaReferenceAllowed(reference,kind,threadId)) { "رابط المرفق غير موثوق أو لا يخص المحادثة." }
        if(isLegacyChatMedia(reference))return@runCatching reference
        val path=reference.removePrefix(betaChatPrefix)
        val base=StudentConfig.SUPABASE_URL.trimEnd('/')
        val request=Request.Builder().url("$base/storage/v1/object/sign/$betaChatBucket/$path")
          .header("apikey",StudentConfig.SUPABASE_KEY).header("Authorization","Bearer ${session.accessToken}")
          .post(JSONObject().put("expiresIn",120).toString().toRequestBody(jsonType)).build()
        val signed=client.newCall(request).apply{timeout().timeout(10L,TimeUnit.SECONDS)}.execute().use{response->
            if(!response.isSuccessful)error("تعذر فتح المرفق الخاص أو لم تعد تملك صلاحية الوصول.")
            val payload=JSONObject(response.body?.string().orEmpty())
            payload.optString("signedURL").ifBlank{payload.optString("signedUrl")}
        }
        val absolute=when{
            signed.startsWith("/object/sign/") -> "$base/storage/v1$signed"
            signed.startsWith("/storage/v1/object/sign/") -> "$base$signed"
            else -> signed
        }
        val uri=java.net.URI(absolute);val project=java.net.URI(base)
        require(uri.scheme=="https" && uri.host==project.host && (uri.port==-1||uri.port==443) && uri.rawUserInfo==null && uri.rawFragment==null &&
          uri.rawPath=="/storage/v1/object/sign/$betaChatBucket/$path" && uri.rawQuery.orEmpty().startsWith("token=")){"رابط المرفق الخاص غير صالح."}
        absolute
    }

    private fun betaChatUploadMime(type:String,declared:String,filename:String):Pair<String,String> {
        val byExtension=mapOf(
          "jpg" to "image/jpeg","jpeg" to "image/jpeg","png" to "image/png","webp" to "image/webp","gif" to "image/gif",
          "mp4" to if(type=="audio")"audio/mp4" else "video/mp4","m4a" to "audio/mp4","webm" to if(type=="audio")"audio/webm" else "video/webm",
          "mp3" to "audio/mpeg","ogg" to "audio/ogg","pdf" to "application/pdf","txt" to "text/plain",
          "doc" to "application/msword","ppt" to "application/vnd.ms-powerpoint",
          "docx" to "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          "pptx" to "application/vnd.openxmlformats-officedocument.presentationml.presentation")
        val ext=filename.substringAfterLast('.', "").lowercase()
        val given=declared.substringBefore(';').lowercase().trim()
        val mime=given.takeIf{it in byExtension.values && (type=="file"&&!it.startsWith("image/")&&!it.startsWith("video/")&&!it.startsWith("audio/") || it.startsWith("$type/"))}
            ?:byExtension[ext]?.takeIf{type=="file"&&!it.startsWith("image/")&&!it.startsWith("video/")&&!it.startsWith("audio/") || it.startsWith("$type/")}
            ?:error("نوع الملف غير مدعوم في المراسلة الخاصة.")
        val chosen=ext.takeIf{byExtension[it]==mime} ?: byExtension.entries.first{it.value==mime}.key
        return mime to chosen
    }

    /** Stream the file, then commit server-verified object metadata. The reference is stable, never a public URL. */
    fun sendBetaPrivateChatFile(session:StudentSession,kind:String,threadId:String,file:File,displayName:String,type:String,mimeType:String,replyTo:String?=null):Result<Unit> = runCatching {
        require(kind in setOf("direct","room") && type in setOf("image","video","audio","file"))
        val target=java.util.UUID.fromString(threadId).toString()
        require(privateChatMediaReady(session,kind,target).getOrThrow()) { "لا يمكن إرسال المرفقات الخاصة حتى يستخدم جميع المشاركين نسخة تدعمها." }
        val sender=java.util.UUID.fromString(session.userId).toString()
        require(file.exists() && file.length() in 1L..betaChatAttachmentMaxBytes){"الحد الأقصى للملف الخاص 20 MB."}
        val title=displayName.trim().take(255).ifBlank{"مرفق"}
        val (mime,extension)=betaChatUploadMime(type,mimeType,title)
        val path="$kind/$target/$sender/${java.util.UUID.randomUUID()}.$extension"
        var committed=false
        try {
            // Stream using the existing standard Storage upload. It does NOT produce a public URL in this path.
            try { uploadObjectFileStandard(session,betaChatBucket,path,file,mime) }
            catch(failure:Throwable){throw IllegalStateException("تعذر الرفع الخاص. تأكد من تفعيل تخزين Beta الخاص وصلاحياتك؛ لم يُرسل الملف إلى التخزين العام.",failure)}
            val raw=chatRpcRaw(session,"student_send_private_chat_media_beta_v1",JSONObject().put("p_kind",kind).put("p_thread",target)
                .put("p_object",path).put("p_type",type).put("p_file_name",title).put("p_file_size",file.length()).put("p_reply_to",replyTo?:JSONObject.NULL))
            require(runCatching{java.util.UUID.fromString(raw.trim().trim('"'))}.isSuccess){"تعذر تأكيد إرسال المرفق الخاص."}
            committed=true
        } finally {
            // RLS refuses to delete a referenced file even if the final HTTP response was lost.
            if(!committed)deleteObject(session,betaChatBucket,path)
        }
        Unit
    }

    /** Forwarding private media requires a fresh owned object in the new thread, not sharing its old signed URL. */
    fun forwardBetaChatAttachment(session:StudentSession,sourceKind:String,sourceThread:String,targetKind:String,targetThread:String,
        reference:String,type:String,displayName:String?,expectedSize:Long?,cacheDirectory:File):Result<Unit> = runCatching {
        require(privateChatMediaReady(session,targetKind,targetThread).getOrThrow()) { "المحادثة المستلمة لا تدعم المرفقات الخاصة بعد." }
        val resolved=resolveChatMedia(session,reference,sourceKind,sourceThread).getOrThrow()
        val temp=File.createTempFile("student_chat_forward_",".tmp",cacheDirectory)
        try {
            val noRedirects=client.newBuilder().followRedirects(false).followSslRedirects(false).build()
            val request=Request.Builder().url(resolved).get().build()
            val declared=noRedirects.newCall(request).execute().use{response->
                require(response.isSuccessful){"تعذر تحميل المرفق لإعادة توجيهه."}
                val body=response.body?:error("الملف فارغ.")
                require(body.contentLength()<=betaChatAttachmentMaxBytes){"الحد الأقصى 20 MB."}
                body.byteStream().use{input->temp.outputStream().use{output->
                    val buffer=ByteArray(32768);var count=0L
                    while(true){val n=input.read(buffer);if(n<0)break;count+=n;require(count<=betaChatAttachmentMaxBytes);output.write(buffer,0,n)}
                    require(count>0L && (expectedSize==null||expectedSize<=0L||count==expectedSize)){"لم يكتمل تنزيل المرفق."}
                }}
                body.contentType()?.toString().orEmpty()
            }
            val filename=displayName?.takeIf{it.isNotBlank()} ?: reference.substringAfterLast('/').substringBefore('?')
            sendBetaPrivateChatFile(session,targetKind,targetThread,temp,filename,type,declared).getOrThrow()
        } finally { temp.delete() }
    }

    fun markConversationRead(session: StudentSession, conversationId: String): Result<Unit> = runCatching {
        chatRpcRaw(session, "student_mark_conversation_read", JSONObject().put("p_conversation", conversationId))
        Unit
    }


    fun editMessage(session: StudentSession, messageId: String, bodyText: String): Result<Unit> = runCatching {
        require(messageId.isNotBlank()) { "معرّف الرسالة غير صالح." }
        require(bodyText.trim().isNotBlank()) { "نص الرسالة فارغ." }
        chatRpcRaw(session, "student_edit_message", JSONObject().put("p_message", messageId).put("p_body", bodyText.trim()))
        Unit
    }

    fun deleteMessage(session: StudentSession, messageId: String): Result<Unit> = runCatching {
        require(messageId.isNotBlank()) { "معرّف الرسالة غير صالح." }
        chatRpcRaw(session, "student_delete_message", JSONObject().put("p_message", messageId))
        Unit
    }


    fun sendMessageReply(session: StudentSession, conversationId: String, bodyText: String, replyTo: String): Result<Unit> = runCatching {
        try { chatRpcRaw(session,"student_send_text_chat_beta_v1",JSONObject().put("p_conversation",conversationId).put("p_body",bodyText).put("p_reply_to",replyTo)) }
        catch(failure:Throwable){if(missingChatBetaRpc(failure))error("الردود الآمنة بانتظار تفعيل تحديث الخادم.")else throw failure}
        Unit
    }

    /** One privacy-scoped RPC per page, not two HTTP requests for every visible row. */
    fun chatReactionSummaries(session: StudentSession, kind: String, threadId: String, messageIds: List<String>): Result<Map<String,ChatReactionSummary>> = runCatching {
        require(kind in setOf("direct","room"))
        val thread=java.util.UUID.fromString(threadId).toString()
        val ids=messageIds.distinct().mapNotNull { runCatching { java.util.UUID.fromString(it).toString() }.getOrNull() }
        require(ids.size<=40) { "Too many chat reaction IDs" }
        if(ids.isEmpty()) return@runCatching emptyMap()
        val args=JSONObject().put("p_kind",kind).put("p_thread",thread).put("p_messages",JSONArray(ids))
        val rows=chatRpcArray(session,"student_get_chat_reactions_beta_v1",args)
        buildMap {
            for(i in 0 until rows.length()){
                val row=rows.getJSONObject(i)
                val id=row.optString("message_id")
                if(id in ids)put(id,ChatReactionSummary(nullable(row,"my_reaction"),row.optInt("reaction_count",0).coerceAtLeast(0)))
            }
        }
    }

    fun messageReactionCount(session: StudentSession, messageId: String): Result<Int> = runCatching {
        chatGetArray(session, "student_message_reactions?select=user_id&message_id=eq.$messageId&limit=5000").length()
    }

    fun myMessageReaction(session: StudentSession, messageId: String): Result<String?> = runCatching {
        val a=chatGetArray(session, "student_message_reactions?select=emoji&message_id=eq.$messageId&user_id=eq.${session.userId}&limit=1")
        if(a.length()==0) null else a.getJSONObject(0).optString("emoji").takeIf{it.isNotBlank()}
    }

    fun setMessageReaction(session: StudentSession, messageId: String, emoji: String?): Result<Unit> = runCatching {
        chatRpcRaw(session, "student_set_message_reaction_v181", JSONObject().put("p_message", messageId).put("p_emoji", emoji ?: JSONObject.NULL))
        Unit
    }

    fun forwardMessage(session: StudentSession, targetConversationId: String, message: MessageItem): Result<Unit> = runCatching {
        val args = JSONObject()
            .put("p_conversation", targetConversationId)
            .put("p_body", message.body)
            .put("p_reply_to", JSONObject.NULL)
            .put("p_message_type", if (message.messageType.isBlank()) "text" else message.messageType)
            .put("p_media_url", message.mediaUrl ?: JSONObject.NULL)
            .put("p_file_name", message.fileName ?: JSONObject.NULL)
            .put("p_file_size", JSONObject.NULL)
        chatRpcRaw(session, "student_send_message", args)
        Unit
    }

    fun verificationRequestStatus(session: StudentSession): Result<VerificationRequestItem?> = runCatching {
        val arr = getArray(session, "student_verification_requests?select=*&user_id=eq.${session.userId}&order=created_at.desc&limit=1")
        if (arr.length() == 0) null else parseVerificationRequest(arr.getJSONObject(0))
    }

    fun submitVerificationRequest(session: StudentSession, fullName: String, governorate: String, schoolName: String, universityName: String, reason: String): Result<String> = runCatching {
        val raw = rpcRaw(session, "student_submit_verification_request", JSONObject()
            .put("p_full_name", fullName)
            .put("p_governorate", governorate.ifBlank { JSONObject.NULL })
            .put("p_school", schoolName.ifBlank { JSONObject.NULL })
            .put("p_university", universityName.ifBlank { JSONObject.NULL })
            .put("p_reason", reason))
        raw.trim().trim('"')
    }

    fun adminVerificationRequests(session: StudentSession): Result<List<VerificationRequestItem>> = runCatching {
        val arr = getArray(session, "student_verification_requests?select=*&status=eq.pending&order=created_at.asc&limit=200")
        buildList { for (i in 0 until arr.length()) add(parseVerificationRequest(arr.getJSONObject(i))) }
    }

    fun adminReviewVerificationRequest(session: StudentSession, id: String, approve: Boolean, note: String): Result<Unit> = runCatching {
        rpcRaw(session, "student_review_verification_request", JSONObject().put("p_id", id).put("p_approve", approve).put("p_note", note)); Unit
    }


    fun mySupportTickets(session: StudentSession): Result<List<SupportTicketItem>> = runCatching {
        val arr=getArray(session,"student_support_tickets?select=*&user_id=eq.${session.userId}&order=created_at.desc&limit=100")
        buildList { for(i in 0 until arr.length()){ val o=arr.getJSONObject(i); add(parseSupportTicket(o)) } }
    }

    fun submitSupportTicket(session: StudentSession, subject: String, message: String): Result<String> = runCatching {
        val raw=rpcRaw(session,"student_submit_support_ticket",JSONObject().put("p_subject",subject).put("p_message",message)); raw.trim().trim('"')
    }

    fun adminSupportTickets(session: StudentSession): Result<List<SupportTicketItem>> = runCatching {
        val arr=getArray(session,"student_support_tickets?select=*&status=in.(open,answered)&order=created_at.asc&limit=200")
        buildList { for(i in 0 until arr.length()){ add(parseSupportTicket(arr.getJSONObject(i))) } }
    }

    fun adminAnswerSupportTicket(session: StudentSession, id:String, reply:String, close:Boolean=false): Result<Unit> = runCatching {
        rpcRaw(session,"student_admin_answer_support_ticket",JSONObject().put("p_id",id).put("p_reply",reply).put("p_close",close)); Unit
    }

    // Optional server-verified game rewards, dormant until the owner enables the feature and rules.
    private fun gameInts(o: JSONObject, key: String): List<Int> = o.optJSONArray(key)?.let { a -> List(a.length()){a.getInt(it)} } ?: emptyList()
    private fun parseOxfordGameQuestion(o: JSONObject): OxfordGameQuestion {
        val a=o.getJSONArray("choices"); val choices=List(a.length()){a.getString(it)}
        check(choices.size==4 && choices.distinct().size==4)
        return OxfordGameQuestion(o.getString("question_id"),choices,o.getString("clue"),o.getString("clue_type"),o.getInt("round_number"),o.getInt("total_questions"),o.getLong("server_now_ms"),o.getLong("deadline_ms"),gameInts(o,"eliminated_indexes"),nullable(o,"translation"),o.optInt("fifty_fifty_cost"),o.optInt("translation_cost"),nullable(o,"clue_source"),nullable(o,"clue_attribution"))
    }
    fun startOxfordGame(session:StudentSession):Result<OxfordGameRound> = runCatching {
        val o=parseObjectFromRpc(rpcRaw(session,"student_oxford_game_start_beta",JSONObject()))
        OxfordGameRound(o.getString("round_id"),o.optJSONObject("question")?.let(::parseOxfordGameQuestion),o.getInt("score"),o.getLong("balance"),o.getString("status"))
    }
    fun answerOxfordGame(session:StudentSession,roundId:String,questionId:String,choiceIndex:Int?):Result<OxfordGameAnswer> = runCatching {
        val o=parseObjectFromRpc(rpcRaw(session,"student_oxford_game_answer_beta",JSONObject().put("p_round_id",roundId).put("p_question_id",questionId).put("p_choice_index",choiceIndex ?: JSONObject.NULL)))
        OxfordGameAnswer(o.getString("round_id"),o.getString("question_id"),o.getInt("correct_index"),o.getBoolean("correct"),o.getBoolean("timed_out"),o.getInt("score"),o.optJSONObject("next_question")?.let(::parseOxfordGameQuestion),o.getBoolean("completed"))
    }
    fun useOxfordGameHint(session:StudentSession,roundId:String,questionId:String,hint:String):Result<OxfordGameHint> = runCatching {
        require(hint in setOf("fifty_fifty","translation"))
        val o=parseObjectFromRpc(rpcRaw(session,"student_oxford_game_hint_beta",JSONObject().put("p_round_id",roundId).put("p_question_id",questionId).put("p_hint",hint)))
        OxfordGameHint(o.getString("hint_type"),gameInts(o,"eliminated_indexes"),nullable(o,"translation"),o.getInt("charged_diamonds"),o.getLong("balance"))
    }
    fun finishOxfordGame(session:StudentSession,roundId:String):Result<OxfordGameReward> = runCatching {
        val o=parseObjectFromRpc(rpcRaw(session,"student_oxford_game_finish_beta",JSONObject().put("p_round_id",roundId)))
        OxfordGameReward(o.getString("round_id"),o.getInt("score"),o.getInt("awarded_diamonds"),o.getLong("balance"),o.getBoolean("already_claimed"))
    }
    fun oxfordGamePaidStatus(session:StudentSession):Result<OxfordGamePaidStatus> = runCatching {
        val o=parseObjectFromRpc(rpcRaw(session,"student_oxford_game_paid_status_beta",JSONObject()))
        OxfordGamePaidStatus(o.optBoolean("available",false),nullable(o,"reason"),nullable(o,"round_status"),o.optInt("reward_threshold",8),o.optInt("standard_reward"),o.optInt("perfect_reward"),o.optInt("fifty_fifty_cost"),o.optInt("translation_cost"))
    }
    private fun parseGameRewardRule(o:JSONObject):GameRewardRule = GameRewardRule(o.getString("mode_key"),o.getBoolean("server_capable"),o.getBoolean("enabled"),o.getInt("reward_threshold"),o.getInt("standard_reward"),o.getInt("perfect_reward"),o.getInt("fifty_fifty_cost"),o.getInt("translation_cost"),o.getString("updated_at"))
    fun adminGameRewardRules(session:StudentSession):Result<List<GameRewardRule>> = runCatching {
        val a=rpcArray(session,"student_admin_game_reward_rules_beta",JSONObject());List(a.length()){parseGameRewardRule(a.getJSONObject(it))}
    }
    fun adminSaveGameRewardRule(session:StudentSession,rule:GameRewardRule):Result<GameRewardRule> = runCatching {
        val raw=rpcRaw(session,"student_admin_save_game_reward_rule_beta",JSONObject().put("p_mode_key",rule.modeKey).put("p_enabled",rule.enabled).put("p_reward_threshold",rule.rewardThreshold).put("p_standard_reward",rule.standardReward).put("p_perfect_reward",rule.perfectReward).put("p_fifty_fifty_cost",rule.fiftyFiftyCost).put("p_translation_cost",rule.translationCost).put("p_expected_updated_at",rule.updatedAt))
        parseGameRewardRule(parseObjectFromRpc(raw))
    }

    // Free authenticated friend duels use server-validated answers and private match state.
    // Friend duel deadlines are short: never use the general 180-second HTTP call timeout,
    // and never transport-retry an invitation, response, or answer automatically.
    private fun duelRpcRaw(session:StudentSession,name:String,args:JSONObject,timeoutSeconds:Long):String =
        requestJson(session,"rpc/$name","POST",args,null,timeoutSeconds=timeoutSeconds,allowRetryOnConnectionFailure=false)

    fun wordDuelFriends(session:StudentSession,limit:Int=50):Result<List<WordDuelFriend>> = runCatching {
        val raw=duelRpcRaw(session,"student_duel_friends_beta_v1",JSONObject().put("p_limit",limit.coerceIn(1,50)),8L)
        val rows=JSONArray(raw)
        buildList {
            for(i in 0 until rows.length()){
                val row=rows.getJSONObject(i)
                val id=row.optString("id")
                val username=row.optString("username").trim()
                if(id!=session.userId&&runCatching{java.util.UUID.fromString(id)}.isSuccess&&username.isNotBlank()){
                    add(WordDuelFriend(id,username,row.optString("full_name").ifBlank{username}))
                }
            }
        }.distinctBy{it.id}
    }

    fun wordDuelLobby(session: StudentSession): Result<List<WordDuelState>> = runCatching {
        WordDuelState.decodeLobby(duelRpcRaw(session,"student_duel_lobby_beta_v1",JSONObject(),8L))
    }
    fun inviteWordDuel(session: StudentSession, username: String): Result<WordDuelState> = runCatching {
        WordDuelState.decode(duelRpcRaw(session,"student_duel_invite_beta_v1",JSONObject().put("p_username",username),12L))
    }
    fun wordDuelSnapshot(session: StudentSession, id: String): Result<WordDuelState> = runCatching {
        WordDuelState.decode(duelRpcRaw(session,"student_duel_snapshot_beta_v1",JSONObject().put("p_duel",id),8L))
    }
    fun respondWordDuel(session: StudentSession,id:String,action:String):Result<WordDuelState> = runCatching {
        WordDuelState.decode(duelRpcRaw(session,"student_duel_respond_beta_v1",JSONObject().put("p_duel",id).put("p_action",action),12L))
    }
    fun answerWordDuel(session: StudentSession,id:String,position:Int,option:Int):Result<WordDuelState> = runCatching {
        WordDuelState.decode(duelRpcRaw(session,"student_duel_answer_beta_v1",JSONObject().put("p_duel",id).put("p_position",position).put("p_option_index",option),12L))
    }
    fun observeWordDuel(session:StudentSession,id:String,onChange:()->Unit,onDisconnect:()->Unit):Closeable =
        observeMessageChanges(session,"student_word_duels_beta_v1","id",id,onChange,onDisconnect,true)
    fun observeWordDuelInvites(session:StudentSession,onChange:()->Unit,onDisconnect:()->Unit):Closeable =
        observeMessageChanges(session,"student_word_duels_beta_v1","invitee_id",session.userId,onChange,onDisconnect,true)

    fun betaFeatureSnapshot(session: StudentSession): Result<BetaFeatureSnapshot> = runCatching {
        BetaFeatureSnapshot.decode(requestJson(session, "rpc/student_beta_feature_snapshot_v1", "POST", JSONObject(), null, 8L))
    }

    fun adminSaveBetaFeatureControl(session: StudentSession, feature: StudentFeature, availability: FeatureAvailability,
        message: String, launchAt: java.time.Instant?, expectedUpdatedAt: String): Result<Pair<java.time.Instant, StudentFeatureControl>> = runCatching {
        val obj = JSONObject(rpcRaw(session, "student_beta_feature_save_v1", JSONObject()
            .put("p_feature_key", feature.key).put("p_availability", availability.name)
            .put("p_custom_message", message).put("p_launch_at", launchAt?.toString() ?: JSONObject.NULL)
            .put("p_expected_updated_at", expectedUpdatedAt)))
        val now = featureInstant(obj.getString("server_now")) ?: error("Invalid server time")
        val saved = StudentFeatureControl.decode(obj.getJSONObject("control")) ?: error("Invalid feature record")
        require(saved.feature == feature)
        now to saved
    }

    fun observeBetaFeatureControls(session: StudentSession, onChange: () -> Unit, onDisconnect: () -> Unit): Closeable =
        observeMessageChanges(session, "student_beta_feature_controls_v1", "scope", "beta", onChange, onDisconnect, true)

    // Admin-only revision stream belongs to the replacement control panel.
    // Verified weekly ranking is independent of the optional private ticker.
    fun leisureLeaderboard(session: StudentSession): Result<LeisureWeeklyLeaderboard> = runCatching {
        LeisureWeeklyLeaderboard.decode(requestJson(session, "rpc/student_leisure_leaderboard_v1", "POST", JSONObject(), null, 8L))
    }

    fun leisureActivityReady(session: StudentSession): Result<Boolean> = runCatching {
        requestJson(session, "rpc/student_leisure_activity_ready_v1", "POST", JSONObject(), null, 5L).trim() == "true"
    }

    fun announceLeisureRoundStarted(session: StudentSession, mode: String): Result<Boolean> = runCatching {
        require(mode in setOf("odd_one_out", "word_wheel", "speed_true_false"))
        val raw = requestJson(session, "rpc/student_leisure_activity_start_v1", "POST",
            JSONObject().put("p_mode", mode), null, 5L, false)
        JSONObject(raw).optBoolean("accepted", false)
    }

    fun observeLeisureActivity(session: StudentSession, onActivity: (LeisureLiveActivity) -> Unit,
        onConnected: () -> Unit, onDisconnect: () -> Unit): Closeable =
        observeLeisureActivity(client, session, onActivity, onConnected, onDisconnect)

    fun observeAdminRevision(session: StudentSession, onChange: () -> Unit, onDisconnect: () -> Unit): Closeable =
        observeMessageChanges(session, "student_admin_client_events_v1", "scope", "admin", onChange, onDisconnect, true)

    // One RLS-filtered stream for the signed-in app: catalog, tasks and own
    // account status. This does not subscribe to rooms or other private tables.
    fun observeAdminClientChanges(session: StudentSession, onChange: (Set<AdminClientScope>) -> Unit, onDisconnect: () -> Unit): Closeable =
        observeAdminClientEvents(client, session, onChange, onDisconnect)

    fun adminClientAccountStatus(session: StudentSession): Result<AdminClientAccountStatus> = runCatching {
        val raw = try {
            requestJson(session, "rpc/student_admin_account_status_v1", "POST", JSONObject(), null, 8L)
        } catch (failure: Throwable) {
            // Rolling deployment compatibility: fall back only for an absent
            // RPC, never interpret a network/authorization error as unbanned.
            val detail = failure.message.orEmpty()
            if (!detail.contains("Could not find the function", true) && !detail.contains("PGRST202", true)) throw failure
            val legacy = requestJson(session, "rpc/student_account_allowed_beta", "POST", JSONObject(), null, 8L).trim()
            check(legacy == "true" || legacy == "false")
            return@runCatching AdminClientAccountStatus(banned = legacy == "false", identityLockKnown = false)
        }
        AdminClientAccountStatus.decode(raw)
    }

    /** Privacy-minimized diagnostics: exact allowlisted identifiers only. */
    fun reportClientError(session: StudentSession, code: String, component: String, appVersion: String): Result<Unit> = runCatching {
        requestJson(session, "rpc/student_report_client_error_v1", "POST", JSONObject()
            .put("p_code", code).put("p_component", component).put("p_app_version", appVersion), null, 5L, false)
        Unit
    }

    fun reportContentV1(session: StudentSession, kind: String, targetId: String, reason: String): Result<String> = runCatching {
        require(kind in setOf("post", "reel", "direct_message", "group_message"))
        val raw = requestJson(session, "rpc/student_report_content_v1", "POST", JSONObject()
            .put("p_kind", kind).put("p_target_id", targetId).put("p_reason", reason.trim().take(500)), null, 12L, false)
        parseIdFromRpc(raw)
    }

    fun v14FeatureControls(session: StudentSession): Result<Map<String,Boolean>> = runCatching {
        val arr = getArray(session, "student_feature_controls?select=feature_key,enabled&order=feature_key.asc")
        buildMap { for (i in 0 until arr.length()) { val o=arr.getJSONObject(i); put(o.optString("feature_key"),o.optBoolean("enabled",true)) } }
    }

    fun adminSetV14Feature(session: StudentSession, key: String, enabled: Boolean): Result<Unit> = runCatching {
        rpcRaw(session, "student_admin_set_feature", JSONObject().put("p_key", key).put("p_enabled", enabled)); Unit
    }

    fun socialRoomSettings(session: StudentSession): Result<SocialRoomSettings> = runCatching {
        val arr=getArray(session,"student_social_room_settings?select=*&id=eq.1&limit=1")
        if(arr.length()==0) SocialRoomSettings() else arr.getJSONObject(0).let { SocialRoomSettings(it.optInt("group_price_diamonds",50),it.optInt("channel_price_diamonds",100),it.optInt("max_members",500)) }
    }

    fun socialRooms(session: StudentSession): Result<List<SocialRoomItem>> = runCatching {
        val fresh = runCatching{chatRpcArray(session,"student_social_rooms_beta_v2",JSONObject())}
        val roles=mutableMapOf<String,String>()
        val arr=fresh.getOrElse { unavailable ->
            if(!missingChatBetaRpc(unavailable)) throw unavailable
            val memberships=chatGetArray(session,"student_social_room_members?select=room_id,member_role&user_id=eq.${session.userId}&limit=500")
            val ids=mutableListOf<String>()
            for(i in 0 until memberships.length()){val o=memberships.getJSONObject(i);val id=o.optString("room_id");if(id.isNotBlank()){ids+=id;roles[id]=o.optString("member_role")}}
            if(ids.isEmpty())return@runCatching emptyList()
            chatGetArray(session,"student_social_rooms?select=*&id=in.(${ids.joinToString(",")})&order=updated_at.desc&limit=500")
        }
        buildList { for(i in 0 until arr.length()) {
            val o=arr.getJSONObject(i); val kind=o.optString("kind","group")
            add(SocialRoomItem(
                id=o.optString("id"),ownerId=o.optString("owner_id"),kind=kind,name=o.optString("name","مجموعة"),
                description=o.optString("description",""),avatarUrl=nullable(o,"avatar_url"),username=nullable(o,"username"),
                isPublic=o.optBoolean("is_public",true),memberRole=o.optString("member_role").ifBlank{roles[o.optString("id")]?:"member"},
                createdAt=o.optString("created_at"),membersCanText=o.optBoolean("members_can_text",kind=="group"),
                membersCanMedia=o.optBoolean("members_can_media",kind=="group"),membersCanFiles=o.optBoolean("members_can_files",kind=="group"),
                lastMessage=o.optString("last_message",""),lastMessageAt=nullable(o,"last_message_at"),unreadCount=o.optInt("unread_count"),
                lastSenderId=nullable(o,"last_sender_id"),lastReadCount=o.optInt("last_read_count"),pinnedMessageId=nullable(o,"pinned_message_id"),
                pinnedBody=nullable(o,"pinned_body"),pinnedMediaUrl=nullable(o,"pinned_media_url"),
                pinnedMessageType=nullable(o,"pinned_message_type"),pinnedFileName=nullable(o,"pinned_file_name")
            ))
        } }
    }

    fun createSocialRoom(session: StudentSession, kind: String, name: String, description: String, isPublic: Boolean=true): Result<String> = runCatching {
        val raw=chatRpcRaw(session,"student_create_social_room",JSONObject().put("p_kind",kind).put("p_name",name).put("p_description",description).put("p_public",isPublic)); raw.trim().trim('"')
    }

    /** Reads only current account eligibility and actual server settings. Cancels HTTP on dialog dismissal. */
    // A separate dispatcher keeps creation requests from waiting behind media and chat polling.
    private val roomCreationClient by lazy {
        client.newBuilder()
            .dispatcher(okhttp3.Dispatcher())
            .connectTimeout(5, TimeUnit.SECONDS)
            .readTimeout(12, TimeUnit.SECONDS)
            .writeTimeout(12, TimeUnit.SECONDS)
            .retryOnConnectionFailure(false)
            .build()
    }

    suspend fun socialRoomCreationQuote(session: StudentSession): Result<Pair<StudentProfile, SocialRoomSettings>> {
        return try {
            withTimeout(9000L) {
                val row = roomCreationRequest(session, "student_social_room_creation_quote_v1", JSONObject(), 7L)
                check(row.optString("id") == session.userId) { "تعذر التحقق من صلاحية الحساب." }
                val group = row.getInt("group_price_diamonds")
                val channel = row.getInt("channel_price_diamonds")
                val max = row.getInt("max_members")
                check(group >= 0 && channel >= 0 && max > 0) { "تكلفة الإنشاء غير صالحة." }
                Result.success(parseProfile(row, session.email) to SocialRoomSettings(group, channel, max))
            }
        } catch (timeout: kotlinx.coroutines.TimeoutCancellationException) {
            Result.failure(IllegalStateException("انتهت مهلة تحميل السعر. أعد المحاولة."))
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (error: Exception) {
            Result.failure(error)
        }
    }

    /** Returns the real server-created row, not an optimistic room or an unconfirmed ID. */
    suspend fun createSocialRoomConfirmed(session: StudentSession, kind: String, name: String, description: String, expectedPrice: Int): Result<SocialRoomItem> {
        return try {
            require(kind in setOf("group", "channel") && name.trim().length in 2..100) { "room_name_required" }
            require(expectedPrice >= 0) { "room_price_changed" }
            val args = JSONObject().put("p_kind", kind).put("p_name", name.trim())
                .put("p_description", description.trim()).put("p_public", true).put("p_expected_price", expectedPrice)
            val row = withTimeout(17000L) {
                roomCreationRequest(session, "student_create_social_room_v4", args, 15L)
            }
            val room = try {
                val id = row.getString("id")
                java.util.UUID.fromString(id)
                check(row.getString("owner_id") == session.userId && row.getString("member_role") == "owner" && row.getString("kind") == kind)
                SocialRoomItem(id = id, ownerId = session.userId, kind = kind,
                    name = row.getString("name"), description = row.optString("description"),
                    avatarUrl = nullable(row, "avatar_url"), username = nullable(row, "username"),
                    isPublic = row.getBoolean("is_public"), memberRole = "owner", createdAt = row.getString("created_at"),
                    membersCanText = row.getBoolean("members_can_text"), membersCanMedia = row.getBoolean("members_can_media"),
                    membersCanFiles = row.getBoolean("members_can_files"))
            } catch (error: Exception) {
                throw java.io.IOException("room_creation_unconfirmed", error)
            }
            Result.success(room)
        } catch (timeout: kotlinx.coroutines.TimeoutCancellationException) {
            Result.failure(java.io.IOException("room_creation_unconfirmed", timeout))
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (error: Exception) {
            Result.failure(error)
        }
    }

    private suspend fun roomCreationRequest(session: StudentSession, rpc: String, args: JSONObject, timeoutSeconds: Long): JSONObject =
        kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            suspendCancellableCoroutine { continuation ->
                val request = Request.Builder().url("${StudentConfig.SUPABASE_URL}/rest/v1/rpc/$rpc")
                    .header("apikey", StudentConfig.SUPABASE_KEY).header("Authorization", "Bearer ${session.accessToken}")
                    .header("Cache-Control", "no-cache").post(args.toString().toRequestBody(jsonType)).build()
                val call = roomCreationClient.newCall(request)
                call.timeout().timeout(timeoutSeconds, TimeUnit.SECONDS)
                continuation.invokeOnCancellation { call.cancel() }
                call.enqueue(object : Callback {
                    override fun onFailure(call: Call, e: java.io.IOException) {
                        if (continuation.isActive) continuation.resumeWithException(e)
                    }
                    override fun onResponse(call: Call, response: Response) {
                        val parsed = runCatching { response.use {
                            val raw = it.body?.string().orEmpty()
                            if (it.code >= 500) throw java.io.IOException("room_creation_unconfirmed")
                            check(it.isSuccessful) { errorMessage(raw, it.code) }
                            try { JSONObject(raw) } catch (e: Exception) {
                                throw java.io.IOException("room_creation_unconfirmed", e)
                            }
                        }}
                        if (continuation.isActive) parsed.fold({ continuation.resume(it) }, { continuation.resumeWithException(it) })
                    }
                })
            }
        }

    // Server must reject an outdated quote before any debit. Never fall back to an unquoted endpoint.
    fun createSocialRoomBeta(session: StudentSession, kind: String, name: String, description: String, expectedPrice: Int, isPublic: Boolean=true): Result<String> = runCatching {
        require(kind in setOf("group", "channel") && name.trim().length in 2..100) { "room_name_required" }
        require(expectedPrice>=0) { "room_price_changed" }
        val args=JSONObject().put("p_kind",kind).put("p_name",name.trim()).put("p_description",description.trim()).put("p_public",isPublic).put("p_expected_price",expectedPrice)
        // A dropped POST response might mean the transaction committed; callers must reconcile
        // instead of automatically retrying a paid creation.
        val raw=requestJson(session,"rpc/student_create_social_room_beta_v3","POST",args,null,timeoutSeconds=15L,allowRetryOnConnectionFailure=false)
        raw.trim().trim('"').also { require(runCatching { java.util.UUID.fromString(it) }.isSuccess) { "تعذر تأكيد إنشاء المجموعة." } }
    }

    fun pinChatMessage(session: StudentSession, conversationId: String, messageId: String?,kind:String="direct"): Result<Unit> = runCatching {
        chatRpcRaw(session,"student_pin_chat_beta",JSONObject().put("p_kind",kind).put("p_thread",conversationId).put("p_message", messageId ?: JSONObject.NULL)); Unit
    }

    fun markRoomReadBeta(session:StudentSession,roomId:String,messageId:String):Result<Unit> = runCatching {
        chatRpcRaw(session,"student_mark_room_read_beta",JSONObject().put("p_room",roomId).put("p_message",messageId));Unit
    }

    fun setChatTypingBeta(session:StudentSession,kind:String,threadId:String,typing:Boolean):Result<Unit> = runCatching {
        chatRpcRaw(session,"student_set_chat_typing_beta",JSONObject().put("p_kind",kind).put("p_thread",threadId).put("p_typing",typing));Unit
    }
    fun chatTypingBeta(session:StudentSession,kind:String,threadId:String):Result<List<ChatTypingUser>> = runCatching {
        val rows=chatRpcArray(session,"student_get_chat_typing_beta",JSONObject().put("p_kind",kind).put("p_thread",threadId))
        buildList { for(i in 0 until rows.length()){val o=rows.getJSONObject(i);add(ChatTypingUser(o.optString("user_id"),o.optString("full_name"),o.optString("expires_at")))} }
    }
    fun observeChatTypingBeta(session:StudentSession,threadId:String,onChange:()->Unit):Closeable =
        observeMessageChanges(session,"student_chat_typing_beta","thread_id",threadId,onChange=onChange)

    fun addSocialRoomMember(session: StudentSession, roomId: String, username: String): Result<Unit> = runCatching {
        chatRpcRaw(session,"student_add_social_room_member",JSONObject().put("p_room",roomId).put("p_username",username)); Unit
    }

    fun socialRoomMembers(session: StudentSession, roomId: String): Result<List<SocialRoomMember>> = runCatching {
        val arr = chatGetArray(session, "student_social_room_members?select=user_id,member_role&room_id=eq.$roomId&order=joined_at.asc&limit=1000")
        val ids = buildList { for (i in 0 until arr.length()) add(arr.getJSONObject(i).optString("user_id")) }.filter { it.isNotBlank() }
        val profiles = chatProfileMap(session, ids)
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i); val uid = o.optString("user_id"); val p = profiles[uid]
                add(SocialRoomMember(uid,p?.fullName?:"مستخدم",p?.username?:"student",p?.role?:"student",p?.avatarUrl,p?.profileFrameUrl,p?.isVerified?:false,p?.verificationColor,o.optString("member_role","member")))
            }
        }
    }

    fun updateSocialRoom(session: StudentSession, roomId: String, name: String, username: String, description: String, avatarUrl: String?, isPublic: Boolean): Result<Unit> = runCatching {
        chatRpcRaw(session,"student_update_social_room",JSONObject().put("p_room",roomId).put("p_name",name).put("p_username",username).put("p_description",description).put("p_avatar_url",avatarUrl?:JSONObject.NULL).put("p_public",isPublic)); Unit
    }

    fun setSocialRoomPermissions(session: StudentSession, roomId: String, text: Boolean, media: Boolean, files: Boolean): Result<Unit> = runCatching {
        chatRpcRaw(session,"student_set_social_room_permissions_beta",JSONObject().put("p_room",roomId).put("p_text",text).put("p_media",media).put("p_files",files)); Unit
    }

    fun setSocialRoomMemberRole(session: StudentSession, roomId: String, username: String, role: String): Result<Unit> = runCatching {
        chatRpcRaw(session,"student_set_social_room_member_role",JSONObject().put("p_room",roomId).put("p_username",username).put("p_role",role)); Unit
    }

    fun removeSocialRoomMember(session: StudentSession, roomId: String, username: String): Result<Unit> = runCatching {
        chatRpcRaw(session,"student_remove_social_room_member",JSONObject().put("p_room",roomId).put("p_username",username)); Unit
    }

    fun transferSocialRoomOwnership(session: StudentSession, roomId: String, username: String): Result<Unit> = runCatching {
        chatRpcRaw(session,"student_transfer_social_room_ownership",JSONObject().put("p_room",roomId).put("p_username",username)); Unit
    }

    fun socialRoomMessages(session: StudentSession, roomId: String, limit: Int = 200, before: String? = null, beforeId: String? = null): Result<List<SocialRoomMessage>> = runCatching {
        val args=JSONObject().put("p_room",roomId).put("p_before",before ?: JSONObject.NULL).put("p_before_id",beforeId ?: JSONObject.NULL).put("p_limit",limit)
        val arr=runCatching{chatRpcArray(session,"student_get_room_messages_beta_v2",args)}.getOrElse{
            if(!missingChatBetaRpc(it))throw it
            val cursor=if(before!=null&&beforeId!=null){
                val time=java.net.URLEncoder.encode(before,"UTF-8");val id=java.net.URLEncoder.encode(beforeId,"UTF-8")
                "&or=(created_at.lt.$time,and(created_at.eq.$time,id.lt.$id))"
            }else ""
            chatGetArray(session,"student_social_room_messages?select=*&room_id=eq.$roomId&order=created_at.desc,id.desc&limit=${limit.coerceIn(1,200)}$cursor")
        }
        val senders=mutableSetOf<String>();for(i in 0 until arr.length())senders+=arr.getJSONObject(i).optString("sender_id")
        val profiles=chatProfileMap(session,senders.filter{it.isNotBlank()})
        buildList { for(i in 0 until arr.length()){ val o=arr.getJSONObject(i);val sid=o.optString("sender_id");val p=profiles[sid]
            add(SocialRoomMessage(o.optString("id"),roomId,sid,p?.fullName?:"مستخدم",p?.role?:"student",p?.avatarUrl,p?.profileFrameUrl,p?.isVerified?:false,p?.verificationColor,
                o.optString("body"),o.optString("message_type","text"),nullable(o,"media_url"),nullable(o,"file_name"),nullable(o,"reply_to"),o.optString("created_at"),
                o.optLong("file_size",-1L).takeIf{it>=0L},o.optInt("read_count",-1).takeIf{it>=0},nullable(o,"reply_body")))
        } }
    }

    fun sendSocialRoomMessage(session: StudentSession, roomId: String, body: String, type: String="text", mediaUrl: String?=null, fileName: String?=null, replyTo: String?=null,fileSize:Long?=null): Result<String> = runCatching {
        val args=JSONObject().put("p_room",roomId).put("p_body",body).put("p_type",type).put("p_media_url",mediaUrl?:JSONObject.NULL).put("p_file_name",fileName?:JSONObject.NULL).put("p_reply_to",replyTo?:JSONObject.NULL)
        val raw=runCatching{chatRpcRaw(session,"student_send_room_message_beta_v2",JSONObject(args.toString()).put("p_file_size",fileSize?:JSONObject.NULL))}.getOrElse{
            if(!missingChatBetaRpc(it) || replyTo!=null || mediaUrl!=null)throw it
            chatRpcRaw(session,"student_send_social_room_message",args)
        }
        raw.trim().trim('"')
    }

    fun editSocialRoomMessage(session: StudentSession, messageId: String, body: String): Result<Unit> = runCatching {
        chatRpcRaw(session,"student_edit_social_room_message_v17",JSONObject().put("p_message",messageId).put("p_body",body.trim())); Unit
    }

    fun deleteSocialRoomMessage(session: StudentSession, messageId: String): Result<Unit> = runCatching {
        chatRpcRaw(session,"student_delete_social_room_message_v17",JSONObject().put("p_message",messageId)); Unit
    }

    fun forwardSocialRoomMessage(session: StudentSession, roomId: String, message: SocialRoomMessage): Result<Unit> = runCatching {
        sendSocialRoomMessage(session,roomId,message.body,message.messageType,message.mediaUrl,message.fileName,null,message.fileSize).getOrThrow(); Unit
    }

    fun roomMessageReactionCount(session: StudentSession, messageId: String): Result<Int> = runCatching {
        chatGetArray(session, "student_room_message_reactions?select=user_id&message_id=eq.$messageId&limit=5000").length()
    }

    fun myRoomMessageReaction(session: StudentSession, messageId: String): Result<String?> = runCatching {
        val a=chatGetArray(session, "student_room_message_reactions?select=emoji&message_id=eq.$messageId&user_id=eq.${session.userId}&limit=1")
        if(a.length()==0) null else a.getJSONObject(0).optString("emoji").takeIf{it.isNotBlank()}
    }

    fun setRoomMessageReaction(session: StudentSession, messageId: String, emoji: String?): Result<Unit> = runCatching {
        chatRpcRaw(session, "student_set_room_message_reaction_v181", JSONObject().put("p_message", messageId).put("p_emoji", emoji ?: JSONObject.NULL))
        Unit
    }

    fun adminSetSocialRoomPrices(session: StudentSession, groupPrice: Int, channelPrice: Int, maxMembers: Int): Result<Unit> = runCatching {
        rpcRaw(session,"student_admin_set_social_room_prices",JSONObject().put("p_group",groupPrice).put("p_channel",channelPrice).put("p_max_members",maxMembers)); Unit
    }

    fun educationStages(session: StudentSession): Result<List<EducationStage>> = runCatching {
        val arr = getArray(session, "education_stages?select=*&order=sort_order.asc")
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(EducationStage(o.optString("id"), first(o, "name").ifBlank { "مرحلة" }, o.optString("slug", ""), first(o, "description"), o.optInt("sort_order", i)))
            }
        }
    }

    fun educationLevels(session: StudentSession, stageId: String): Result<List<EducationLevel>> = runCatching {
        val arr = getArray(session, "education_levels?select=*&stage_id=eq.$stageId&order=sort_order.asc")
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(EducationLevel(o.optString("id"), o.optString("stage_id", stageId), first(o, "name").ifBlank { "صف" }, o.optString("slug", ""), o.optInt("sort_order", i)))
            }
        }
    }

    fun educationSubjects(session: StudentSession, levelId: String): Result<List<EducationSubject>> = runCatching {
        val links = getArray(session, "education_level_subjects?select=*&level_id=eq.$levelId&order=sort_order.asc")
        val ids = buildList {
            for (i in 0 until links.length()) {
                val id = links.getJSONObject(i).optString("subject_id")
                if (id.isNotBlank()) add(id)
            }
        }
        if (ids.isEmpty()) return@runCatching emptyList()
        val joined = ids.joinToString(",")
        val arr = getArray(session, "education_subjects?select=*&id=in.($joined)&order=sort_order.asc")
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(EducationSubject(o.optString("id"), first(o, "name").ifBlank { "مادة" }, o.optString("slug", ""), first(o, "description")))
            }
        }.sortedBy { ids.indexOf(it.id) }
    }

    fun searchEducationMaterials(session: StudentSession, query: String, limit: Int = 40): Result<List<EducationMaterial>> = runCatching {
        val clean = query.trim().replace("%", "").replace(",", "").replace("(", "").replace(")", "").replace(" ", "%20")
        if (clean.isBlank()) return@runCatching emptyList()
        val arr = getArray(session, "education_materials?select=*&status=eq.published&or=(title.ilike.*$clean*,description.ilike.*$clean*)&order=created_at.desc&limit=$limit")
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(EducationMaterial(o.optString("id"), first(o,"title").ifBlank{"محتوى تعليمي"}, first(o,"description"), first(o,"material_type").ifBlank{"text"}, nullable(o,"file_url"), nullable(o,"external_url"), first(o,"created_at")))
            }
        }
    }

    fun educationMaterials(session: StudentSession, subjectId: String): Result<List<EducationMaterial>> = runCatching {
        val arr = getArray(session, "education_materials?select=*&subject_id=eq.$subjectId&status=eq.published&order=created_at.desc&limit=100")
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(
                    EducationMaterial(
                        id = o.optString("id"),
                        title = first(o, "title").ifBlank { "محتوى تعليمي" },
                        description = first(o, "description"),
                        materialType = first(o, "material_type").ifBlank { "text" },
                        fileUrl = nullable(o, "file_url"),
                        externalUrl = nullable(o, "external_url"),
                        createdAt = first(o, "created_at")
                    )
                )
            }
        }
    }

    fun universities(session: StudentSession): Result<List<UniversityNode>> =
        universityNodes(session, "universities", null, null)

    fun universityColleges(session: StudentSession, universityId: String): Result<List<UniversityNode>> =
        universityNodes(session, "university_colleges", "university_id", universityId)

    fun universityDepartments(session: StudentSession, collegeId: String): Result<List<UniversityNode>> =
        universityNodes(session, "university_departments", "college_id", collegeId)

    fun universityLevels(session: StudentSession, departmentId: String): Result<List<UniversityNode>> =
        universityNodes(session, "university_levels", "department_id", departmentId)

    fun universitySubjects(session: StudentSession, universityLevelId: String): Result<List<EducationSubject>> = runCatching {
        val links = getArray(session, "university_level_subjects?select=*&university_level_id=eq.$universityLevelId&order=sort_order.asc")
        val ids = buildList {
            for (i in 0 until links.length()) {
                val id = links.getJSONObject(i).optString("subject_id")
                if (id.isNotBlank()) add(id)
            }
        }
        if (ids.isEmpty()) return@runCatching emptyList()
        val arr = getArray(session, "university_subjects?select=*&id=in.(${ids.joinToString(",")})&order=sort_order.asc")
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(EducationSubject(o.optString("id"), first(o, "name").ifBlank { "مادة" }, o.optString("slug", ""), first(o, "description")))
            }
        }.sortedBy { ids.indexOf(it.id) }
    }

    fun universityMaterials(session: StudentSession, universityLevelId: String, subjectId: String): Result<List<EducationMaterial>> = runCatching {
        val arr = getArray(session, "education_materials?select=*&education_type=eq.university&subject_id=eq.$subjectId&university_level_id=eq.$universityLevelId&status=eq.published&order=created_at.desc&limit=100")
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(EducationMaterial(o.optString("id"), first(o, "title").ifBlank { "محتوى تعليمي" }, first(o, "description"), first(o, "material_type").ifBlank { "text" }, nullable(o,"file_url"), nullable(o,"external_url"), first(o, "created_at")))
            }
        }
    }

    private fun universityNodes(session: StudentSession, table: String, parentKey: String?, parentId: String?): Result<List<UniversityNode>> = runCatching {
        val filter = if (!parentKey.isNullOrBlank() && !parentId.isNullOrBlank()) "&$parentKey=eq.$parentId" else ""
        val arr = getArray(session, "$table?select=*&order=sort_order.asc$filter")
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(UniversityNode(o.optString("id"), o.optString("name", "عنصر"), o.optString("slug", ""), first(o, "description"), parentId))
            }
        }
    }

    fun storeProducts(session: StudentSession): Result<List<StoreProduct>> = runCatching {
        val arr = getArray(session, "store_products?select=*&is_active=eq.true&order=sort_order.asc")
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(
                    StoreProduct(
                        id = o.optString("id"),
                        name = o.optString("name", "منتج"),
                        description = first(o, "description"),
                        productType = o.optString("product_type", "product"),
                        priceMoney = o.optDouble("price_money", 0.0),
                        currency = o.optString("currency", "IQD"),
                        priceDiamonds = o.optInt("price_diamonds", 0),
                        allowMoney = o.optBoolean("allow_money", true),
                        allowDiamonds = o.optBoolean("allow_diamonds", false),
                        imageUrl = nullable(o, "image_url"),
                        frameKey = nullable(o, "frame_key"),
                        frameDurationDays = if (o.has("frame_duration_days") && !o.isNull("frame_duration_days")) o.optInt("frame_duration_days") else null
                    )
                )
            }
        }
    }

    fun walletSummary(session: StudentSession): Result<WalletSummary> = runCatching {
        val raw = rpcRaw(session, "store_get_wallet_summary", JSONObject())
        val o = parseObjectFromRpc(raw)
        WalletSummary(
            availableBalance = doubleFirst(o, "available_balance", "balance"),
            heldBalance = doubleFirst(o, "held_balance"),
            totalSpent = doubleFirst(o, "total_spent"),
            diamonds = intFirst(o, "diamonds", "diamond_balance", "balance_diamonds")
        )
    }

    fun storeOrders(session: StudentSession): Result<List<StoreOrder>> = runCatching {
        val arr = getArray(session, "store_orders?select=*&user_id=eq.${session.userId}&order=created_at.desc&limit=100")
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(
                    StoreOrder(
                        id = o.optString("id"),
                        productName = o.optString("product_name", "طلب"),
                        paymentMethod = o.optString("payment_method", ""),
                        moneyAmount = o.optDouble("money_amount", 0.0),
                        diamondAmount = o.optInt("diamond_amount", 0),
                        status = o.optString("status", "pending"),
                        createdAt = first(o, "created_at")
                    )
                )
            }
        }
    }

    fun createStoreOrder(session: StudentSession, productId: String, paymentMethod: String): Result<String> = runCatching {
        val raw = rpcRaw(session, "create_store_order", JSONObject().put("p_product_id", productId).put("p_payment_method", paymentMethod))
        parseIdFromRpc(raw)
    }

    fun confirmStoreMoneyPayment(session: StudentSession, orderId: String, senderName: String, cardLast4: String): Result<Unit> = runCatching {
        rpcRaw(session, "student_confirm_store_money_payment_v181", JSONObject()
            .put("p_order", orderId)
            .put("p_sender_name", senderName.trim())
            .put("p_card_last4", cardLast4.trim()))
        Unit
    }

    fun activateDiamondStoreEntitlement(session: StudentSession, orderId: String, productId: String): Result<Unit> = runCatching {
        rpcRaw(session, "student_activate_diamond_entitlement_v181", JSONObject().put("p_order", orderId).put("p_product", productId))
        Unit
    }

    fun purchaseShortUsername(session: StudentSession, username: String): Result<String> = runCatching {
        val raw = rpcRaw(
            session,
            "student_purchase_username3",
            JSONObject().put("p_username", username.trim().removePrefix("@").lowercase())
        )
        val obj = parseObjectFromRpc(raw)
        obj.optString("username").ifBlank { username.trim().removePrefix("@").lowercase() }
    }

    fun shortUsernameEntitled(session: StudentSession): Result<Boolean> = runCatching {
        val raw = rpcRaw(session, "student_can_use_short_username_v181", JSONObject()).trim()
        raw == "true" || raw == "1"
    }

    fun isAdmin(session: StudentSession): Result<Boolean> = runCatching {
        val raw = rpcRaw(session, "current_user_is_admin", JSONObject()).trim()
        raw == "true" || raw == "1" || runCatching { parseObjectFromRpc(raw).optBoolean("current_user_is_admin", false) }.getOrDefault(false)
    }

    fun adminRecentUsers(session: StudentSession, offset: Int = 0, query: String = ""): Result<List<AdminRecentUser>> = runCatching {
        val arr = rpcArray(session, "student_admin_users_page_beta", JSONObject().put("p_limit", 100).put("p_offset", offset).put("p_query", query))
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(
                    AdminRecentUser(
                        id = o.optString("id"),
                        fullName = first(o, "full_name", "display_name").ifBlank { "مستخدم" },
                        username = first(o, "username").ifBlank { "student" },
                        email = o.optString("email", ""),
                        role = first(o, "role").ifBlank { "student" },
                        createdAt = first(o, "created_at"),
                        isVerified = o.optBoolean("is_verified", false),
                        banned = o.optBoolean("banned",false)
                    )
                )
            }
        }
    }

    fun accountAllowed(session:StudentSession):Result<Boolean> = runCatching {
        val raw=rpcRaw(session,"student_account_allowed_beta",JSONObject()).trim()
        check(raw in setOf("true","false")){"تعذر التحقق من الحساب."}
        raw=="true"
    }

    fun adminSetAccountBan(session: StudentSession, userId: String, banned: Boolean): Result<Unit> = runCatching {
        val request = Request.Builder().url("${StudentConfig.SUPABASE_URL}/functions/v1/student-admin-account-beta")
            .header("apikey",StudentConfig.SUPABASE_KEY).header("Authorization","Bearer ${session.accessToken}")
            .post(JSONObject().put("userId",userId).put("banned",banned).toString().toRequestBody(jsonType)).build()
        client.newCall(request).execute().use { response ->
            check(response.isSuccessful) { "تعذر تغيير حالة الحساب (${response.code})." }
        }
    }

    fun grantVerification(session: StudentSession, userId: String, color: String): Result<Unit> = runCatching {
        runCatching {
            rpcRaw(session, "student_admin_grant_verification_v27", JSONObject().put("p_user", userId).put("p_color", color))
        }.getOrElse {
            rpcRaw(
                session,
                "student_admin_gift_profile_cosmetic",
                JSONObject()
                    .put("p_user", userId)
                    .put("p_kind", "verification")
                    .put("p_value", color)
                    .put("p_label", "هدية من إدارة Student")
                    .put("p_color", color)
            )
        }
        Unit
    }

    fun myProfileFrames(session: StudentSession): Result<List<OwnedProfileFrame>> = runCatching {
        var arr = try { rpcArray(session, "student_get_my_profile_frames", JSONObject()) } catch (_: Exception) { JSONArray() }
        if (arr.length() == 0) {
            arr = getArray(session, "student_profile_frames?select=*&user_id=eq.${session.userId}&order=created_at.desc")
        }
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                val id = first(o, "id", "owned_frame_id", "profile_frame_id")
                val key = first(o, "frame_key", "key", "frame")
                if (id.isBlank() || key.isBlank()) continue
                add(
                    OwnedProfileFrame(
                        id = id,
                        frameKey = key,
                        productId = nullableFirst(o, "product_id", "store_product_id"),
                        source = first(o, "source").ifBlank { "store" },
                        expiresAt = nullableFirst(o, "expires_at", "expiry_at"),
                        isActive = when {
                            o.has("is_active") -> o.optBoolean("is_active", false)
                            o.has("active") -> o.optBoolean("active", false)
                            else -> false
                        },
                        createdAt = first(o, "created_at")
                    )
                )
            }
        }
    }

    fun equipProfileFrame(session: StudentSession, ownedFrameId: String): Result<Unit> = runCatching {
        rpcRaw(session, "student_equip_profile_frame", JSONObject().put("p_owned_frame_id", ownedFrameId))
        Unit
    }

    fun clearProfileFrame(session: StudentSession): Result<Unit> = runCatching {
        rpcRaw(session, "student_clear_profile_frame", JSONObject())
        Unit
    }

    fun deleteProfileFrame(session: StudentSession, ownedFrameId: String): Result<Unit> = runCatching {
        rpcRaw(session, "student_delete_profile_frame", JSONObject().put("p_owned_frame_id", ownedFrameId))
        Unit
    }

    fun grantProfileFrame(session: StudentSession, userId: String, frameKey: String, days: Int?): Result<Unit> = runCatching {
        rpcRaw(
            session,
            "student_admin_grant_profile_frame",
            JSONObject().put("p_user", userId).put("p_frame_key", frameKey).put("p_days", days ?: JSONObject.NULL)
        )
        Unit
    }

    fun grantCustomBadge(session: StudentSession, userId: String, label: String, color: String): Result<Unit> = runCatching {
        rpcRaw(
            session,
            "student_admin_gift_profile_cosmetic",
            JSONObject()
                .put("p_user", userId)
                .put("p_kind", "custom_badge")
                .put("p_value", "custom_badge")
                .put("p_label", label.ifBlank { "علامة مميزة" })
                .put("p_color", color.ifBlank { "#7c3aed" })
        )
        Unit
    }

    fun englishVocabulary(session: StudentSession, level: String? = null, limit: Int = 100): Result<List<EnglishVocabularyItem>> = runCatching {
        val levelFilter = level?.takeIf { it.isNotBlank() }?.let { "&level=eq.$it" }.orEmpty()
        val safeLimit = limit.coerceIn(20, 200)
        val arr = getArray(session, "english_vocabulary?select=*&is_active=eq.true$levelFilter&order=source_rank.asc.nullslast,word.asc&limit=$safeLimit")
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(
                    EnglishVocabularyItem(
                        id = o.optString("id"),
                        word = o.optString("word"),
                        meaningAr = o.optString("meaning_ar"),
                        level = o.optString("level", "A1"),
                        exampleEn = o.optString("example_en"),
                        exampleAr = o.optString("example_ar"),
                        source = o.optString("source", "core"),
                        sourceRank = o.optInt("source_rank", 999999),
                        partOfSpeech = o.optString("part_of_speech"),
                        category = o.optString("category")
                    )
                )
            }
        }
    }

    fun vocabularyBatch(session: StudentSession, sequenceIndex: Int): Result<List<EnglishVocabularyItem>> = runCatching {
        val raw = rpcRaw(
            session,
            "student_vocabulary_batch_v210",
            JSONObject().put("p_expected_sequence", sequenceIndex.coerceAtLeast(0))
        )
        val arr = when {
            raw.trim().startsWith("[") -> JSONArray(raw)
            raw.trim().startsWith("{") -> JSONObject(raw).optJSONArray("items") ?: JSONArray()
            else -> JSONArray()
        }
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                add(
                    EnglishVocabularyItem(
                        id = o.optString("id"),
                        word = o.optString("word"),
                        meaningAr = o.optString("meaning_ar"),
                        level = o.optString("level", "A1"),
                        exampleEn = o.optString("example_en"),
                        exampleAr = o.optString("example_ar"),
                        source = o.optString("source", "core"),
                        sourceRank = o.optInt("source_rank", 999999),
                        partOfSpeech = o.optString("part_of_speech"),
                        category = o.optString("category")
                    )
                )
            }
        }
    }

    fun rememberEnglishWord(session: StudentSession, wordKey: String): Result<Unit> = runCatching {
        val normalized = wordKey.trim().lowercase()
        rpcRaw(session, "student_english_remember_word", JSONObject().put("p_word_key", normalized))
        saveItem(
            session = session,
            contentType = "vocabulary",
            contentId = normalized,
            title = wordKey.trim(),
            subtitle = "مفردات للمراجعة",
            source = "english_vocabulary",
            target = "english/vocabulary",
            metadata = JSONObject().put("reminder", true)
        ).getOrThrow()
        Unit
    }

    fun recordEnglishQuiz(session: StudentSession, quizType: String, score: Int, total: Int): Result<Unit> = runCatching {
        requestJson(
            session,
            "english_quiz_attempts",
            "POST",
            JSONObject().put("user_id", session.userId).put("quiz_type", quizType).put("score", score).put("total", total),
            "return=minimal"
        )
        Unit
    }

    fun featureFlags(session: StudentSession): Result<List<FeatureFlag>> = runCatching {
        val arr = getArray(session, "feature_flags?select=*")
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                val key = first(o, "feature_key", "key", "name")
                if (key.isNotBlank()) add(FeatureFlag(o.optString("id"), o.optString("name", key), key, boolFirst(o, "enabled", "is_enabled", default = true)))
            }
        }
    }


    fun remoteModules(session: StudentSession): Result<List<RemoteModuleItem>> = runCatching {
        val arr = getArray(session, "student_remote_modules?select=id,module_key,title,subtitle,icon_key,target,enabled,sort_order&enabled=eq.true&order=sort_order.asc,title.asc")
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                val target = o.optString("target").trim()
                val key = o.optString("module_key").trim()
                val title = o.optString("title").trim()
                if (target.isNotBlank() && key.isNotBlank() && title.isNotBlank()) {
                    add(
                        RemoteModuleItem(
                            id = o.optString("id"),
                            moduleKey = key,
                            title = title,
                            subtitle = o.optString("subtitle").takeIf { it.isNotBlank() },
                            iconKey = o.optString("icon_key", "apps").trim().lowercase(),
                            target = target,
                            enabled = o.optBoolean("enabled", true),
                            sortOrder = o.optInt("sort_order", 100)
                        )
                    )
                }
            }
        }
    }

    fun remoteRule(session: StudentSession, ruleKey: String): Result<String> = runCatching {
        val safe = ruleKey.trim().lowercase().replace(Regex("[^a-z0-9_.:-]"), "")
        if (safe.isBlank()) error("remote_rule_invalid")
        val arr = getArray(session, "student_remote_rules?select=value&rule_key=eq.$safe&enabled=eq.true&limit=1")
        if (arr.length() == 0) error("remote_rule_not_found")
        arr.getJSONObject(0).opt("value")?.toString() ?: "{}"
    }

    fun remoteAssets(session: StudentSession, type: String? = null): Result<List<RemoteAssetItem>> = runCatching {
        val safeType = type.orEmpty().trim().lowercase().replace(Regex("[^a-z0-9_]"), "")
        val filter = if (safeType.isBlank()) "" else "&asset_type=eq.$safeType"
        val arr = getArray(session, "student_remote_assets?select=id,asset_key,asset_type,title,uri,data,sort_order&enabled=eq.true$filter&order=sort_order.asc,title.asc")
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(RemoteAssetItem(
                    id = o.optString("id"),
                    assetKey = o.optString("asset_key"),
                    assetType = o.optString("asset_type"),
                    title = o.optString("title"),
                    uri = o.optString("uri").takeIf { it.isNotBlank() },
                    dataJson = o.optJSONObject("data")?.toString() ?: "{}",
                    sortOrder = o.optInt("sort_order", 100),
                ))
            }
        }
    }

    fun remoteScreen(session: StudentSession, screenKey: String): Result<RemoteScreenDefinition> = runCatching {
        val safeKey = screenKey.trim().lowercase().replace(Regex("[^a-z0-9_:-]"), "")
        if (safeKey.isBlank()) error("remote_screen_invalid")
        val screens = getArray(session, "student_remote_screens?select=screen_key,title,description,layout,refresh_seconds&screen_key=eq.$safeKey&enabled=eq.true&limit=1")
        if (screens.length() == 0) error("remote_screen_not_found")
        val root = screens.getJSONObject(0)
        val componentsArray = getArray(session, "student_remote_components?select=id,component_key,component_type,title,body,icon_key,target,action_key,visible,sort_order,style&screen_key=eq.$safeKey&visible=eq.true&order=sort_order.asc")
        val components = buildList {
            for (i in 0 until componentsArray.length()) {
                val c = componentsArray.getJSONObject(i)
                val styleObject = c.optJSONObject("style")
                val style = buildMap<String, String> {
                    if (styleObject != null) {
                        val keys = styleObject.keys()
                        while (keys.hasNext()) {
                            val key = keys.next()
                            put(key, styleObject.opt(key)?.toString().orEmpty())
                        }
                    }
                }
                add(
                    RemoteScreenComponent(
                        id = c.optString("id"),
                        componentKey = c.optString("component_key"),
                        type = c.optString("component_type", "text").lowercase(),
                        title = c.optString("title").takeIf { it.isNotBlank() },
                        body = c.optString("body").takeIf { it.isNotBlank() },
                        iconKey = c.optString("icon_key").takeIf { it.isNotBlank() },
                        target = c.optString("target").takeIf { it.isNotBlank() },
                        actionKey = c.optString("action_key").takeIf { it.isNotBlank() },
                        visible = c.optBoolean("visible", true),
                        sortOrder = c.optInt("sort_order", 100),
                        style = style,
                    )
                )
            }
        }
        RemoteScreenDefinition(
            screenKey = root.optString("screen_key", safeKey),
            title = root.optString("title", safeKey),
            description = root.optString("description").takeIf { it.isNotBlank() },
            layout = root.optString("layout", "column"),
            refreshSeconds = root.optInt("refresh_seconds", 30).coerceIn(5, 3600),
            components = components,
        )
    }

    fun remoteAction(session: StudentSession, actionKey: String): Result<RemoteActionDefinition> = runCatching {
        val safeKey = actionKey.trim().lowercase().replace(Regex("[^a-z0-9_:-]"), "")
        if (safeKey.isBlank()) error("remote_action_invalid")
        val actions = getArray(session, "student_remote_actions?select=action_key,title,description,rpc_name,confirm_required,confirm_text,success_message&action_key=eq.$safeKey&enabled=eq.true&limit=1")
        if (actions.length() == 0) error("remote_action_not_found")
        val a = actions.getJSONObject(0)
        val fieldsArray = getArray(session, "student_remote_action_fields?select=field_key,label,field_type,required,placeholder,default_value,options,max_length,sort_order&action_key=eq.$safeKey&enabled=eq.true&order=sort_order.asc")
        val fields = buildList {
            for (i in 0 until fieldsArray.length()) {
                val f = fieldsArray.getJSONObject(i)
                val opts = f.optJSONArray("options")
                add(RemoteActionField(
                    key = f.optString("field_key"),
                    label = f.optString("label"),
                    type = f.optString("field_type", "text").lowercase(),
                    required = f.optBoolean("required", false),
                    placeholder = f.optString("placeholder").takeIf { it.isNotBlank() },
                    defaultValue = f.optString("default_value").takeIf { it.isNotBlank() },
                    options = buildList { if (opts != null) for (j in 0 until opts.length()) add(opts.optString(j)) },
                    maxLength = f.optInt("max_length", 500).coerceIn(1, 10000),
                    sortOrder = f.optInt("sort_order", 100)
                ))
            }
        }
        RemoteActionDefinition(
            actionKey = a.optString("action_key"),
            title = a.optString("title", safeKey),
            description = a.optString("description").takeIf { it.isNotBlank() },
            rpcName = a.optString("rpc_name"),
            confirmRequired = a.optBoolean("confirm_required", true),
            confirmText = a.optString("confirm_text").takeIf { it.isNotBlank() },
            successMessage = a.optString("success_message").takeIf { it.isNotBlank() },
            fields = fields
        ).also { if (it.rpcName.isBlank()) error("remote_action_rpc_missing") }
    }

    fun executeRemoteAction(session: StudentSession, definition: RemoteActionDefinition, values: Map<String, Any?>): Result<String> = runCatching {
        val args = JSONObject()
        definition.fields.forEach { field ->
            val value = values[field.key]
            when (field.type) {
                "number", "integer" -> args.put(field.key, value?.toString()?.toLongOrNull() ?: JSONObject.NULL)
                "slider" -> args.put(field.key, value?.toString()?.toDoubleOrNull() ?: JSONObject.NULL)
                "boolean", "toggle" -> args.put(field.key, value as? Boolean ?: value?.toString()?.toBooleanStrictOrNull() ?: false)
                else -> args.put(field.key, value?.toString() ?: JSONObject.NULL)
            }
        }
        rpcRaw(session, definition.rpcName, args)
    }

    fun uploadObject(
        session: StudentSession,
        bucket: String,
        path: String,
        bytes: ByteArray,
        mimeType: String
    ): Result<String> = runCatching {
        val bodyType = mimeType.toMediaType()
        val request = Request.Builder()
            .url("${StudentConfig.SUPABASE_URL}/storage/v1/object/$bucket/$path")
            .header("apikey", StudentConfig.SUPABASE_KEY)
            .header("Authorization", "Bearer ${session.accessToken}")
            .header("x-upsert", "false")
            .post(bytes.toRequestBody(bodyType))
            .build()
        client.newCall(request).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            if (!response.isSuccessful) throw IllegalStateException(errorMessage(raw, response.code))
        }
        "${StudentConfig.SUPABASE_URL}/storage/v1/object/public/$bucket/$path"
    }

    fun uploadObjectFile(
        session: StudentSession,
        bucket: String,
        path: String,
        file: File,
        mimeType: String
    ): Result<String> = runCatching {
        require(file.exists() && file.length() > 0L) { "تعذر قراءة الملف." }
        // Supabase recommends resumable TUS uploads above 6 MB or whenever
        // network stability is a concern. Community videos commonly cross that
        // threshold, so switch automatically without buffering the file in RAM.
        if (file.length() > TUS_CHUNK_BYTES) {
            uploadObjectFileResumable(session, bucket, path, file, mimeType)
        } else {
            uploadObjectFileStandard(session, bucket, path, file, mimeType)
        }
        "${StudentConfig.SUPABASE_URL}/storage/v1/object/public/$bucket/$path"
    }

    private fun uploadObjectFileStandard(
        session: StudentSession,
        bucket: String,
        path: String,
        file: File,
        mimeType: String
    ) {
        var lastError: Throwable? = null
        repeat(3) { attempt ->
            try {
                val request = Request.Builder()
                    .url("${StudentConfig.SUPABASE_URL}/storage/v1/object/$bucket/$path")
                    .header("apikey", StudentConfig.SUPABASE_KEY)
                    .header("Authorization", "Bearer ${session.accessToken}")
                    .header("x-upsert", "false")
                    .post(file.asRequestBody(mimeType.toMediaType()))
                    .build()
                client.newCall(request).execute().use { response ->
                    val raw = response.body?.string().orEmpty()
                    if (response.isSuccessful) return
                    val error = IllegalStateException(errorMessage(raw, response.code))
                    val transient = response.code == 408 || response.code == 425 || response.code == 429 || response.code in 500..599
                    if (!transient) throw NonRetryableUploadException(error.message ?: "تعذر رفع الملف.")
                    lastError = error
                }
            } catch (t: NonRetryableUploadException) {
                throw t
            } catch (t: Throwable) {
                lastError = t
                if (attempt == 2) throw t
            }
            Thread.sleep((1000L shl attempt).coerceAtMost(4000L))
        }
        throw (lastError ?: IllegalStateException("تعذر رفع الملف."))
    }

    /**
     * TUS resumable upload using Supabase's required 6 MiB chunks. On a dropped
     * connection we ask the upload URL for the committed offset and continue
     * from there instead of restarting a large video from byte zero.
     */
    private fun uploadObjectFileResumable(
        session: StudentSession,
        bucket: String,
        path: String,
        file: File,
        mimeType: String
    ) {
        val endpoint = "${directStorageBaseUrl()}/storage/v1/upload/resumable"
        val metadata = listOf(
            "bucketName ${tusBase64(bucket)}",
            "objectName ${tusBase64(path)}",
            "contentType ${tusBase64(mimeType)}",
            "cacheControl ${tusBase64("3600")}"
        ).joinToString(",")

        val create = Request.Builder()
            .url(endpoint)
            .header("apikey", StudentConfig.SUPABASE_KEY)
            .header("Authorization", "Bearer ${session.accessToken}")
            .header("Tus-Resumable", "1.0.0")
            .header("Upload-Length", file.length().toString())
            .header("Upload-Metadata", metadata)
            .header("x-upsert", "false")
            .post(ByteArray(0).toRequestBody(null))
            .build()

        val uploadUrl = client.newCall(create).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            if (response.code !in 200..299) throw IllegalStateException(errorMessage(raw, response.code))
            val location = response.header("Location") ?: throw IllegalStateException("لم يُرجع خادم التخزين رابط استكمال الرفع.")
            response.request.url.resolve(location)?.toString() ?: location
        }

        var offset = tusRemoteOffset(session, uploadUrl).coerceIn(0L, file.length())
        var failures = 0
        while (offset < file.length()) {
            val chunk = minOf(TUS_CHUNK_BYTES, file.length() - offset)
            try {
                val request = Request.Builder()
                    .url(uploadUrl)
                    .header("apikey", StudentConfig.SUPABASE_KEY)
                    .header("Authorization", "Bearer ${session.accessToken}")
                    .header("Tus-Resumable", "1.0.0")
                    .header("Upload-Offset", offset.toString())
                    .patch(FileRangeRequestBody(file, offset, chunk, "application/offset+octet-stream".toMediaType()))
                    .build()
                client.newCall(request).execute().use { response ->
                    if (response.code !in 200..299) {
                        val raw = response.body?.string().orEmpty()
                        val transient = response.code == 408 || response.code == 409 || response.code == 423 || response.code == 425 || response.code == 429 || response.code in 500..599
                        if (!transient) throw NonRetryableUploadException(errorMessage(raw, response.code))
                        throw IllegalStateException(errorMessage(raw, response.code))
                    }
                    offset = response.header("Upload-Offset")?.toLongOrNull() ?: (offset + chunk)
                    failures = 0
                }
            } catch (t: NonRetryableUploadException) {
                throw t
            } catch (t: Throwable) {
                failures += 1
                if (failures > 5) throw t
                Thread.sleep(listOf(1000L, 2000L, 4000L, 8000L, 12000L)[failures - 1])
                // HEAD is authoritative after an interrupted PATCH: a server may
                // have persisted all or part of the previous request.
                offset = tusRemoteOffset(session, uploadUrl).coerceIn(0L, file.length())
            }
        }
    }

    private fun tusRemoteOffset(session: StudentSession, uploadUrl: String): Long {
        val request = Request.Builder()
            .url(uploadUrl)
            .header("apikey", StudentConfig.SUPABASE_KEY)
            .header("Authorization", "Bearer ${session.accessToken}")
            .header("Tus-Resumable", "1.0.0")
            .head()
            .build()
        client.newCall(request).execute().use { response ->
            if (response.code !in 200..299) {
                val raw = response.body?.string().orEmpty()
                throw IllegalStateException(errorMessage(raw, response.code))
            }
            return response.header("Upload-Offset")?.toLongOrNull() ?: 0L
        }
    }

    private fun directStorageBaseUrl(): String {
        val base = StudentConfig.SUPABASE_URL.trimEnd('/')
        val suffix = ".supabase.co"
        return if (base.startsWith("https://") && base.endsWith(suffix) && !base.contains(".storage.supabase.co")) {
            base.removeSuffix(suffix) + ".storage.supabase.co"
        } else base
    }

    private fun tusBase64(value: String): String =
        Base64.encodeToString(value.toByteArray(Charsets.UTF_8), Base64.NO_WRAP)

    private class FileRangeRequestBody(
        private val file: File,
        private val offset: Long,
        private val byteCount: Long,
        private val mediaType: MediaType
    ) : RequestBody() {
        override fun contentType(): MediaType = mediaType
        override fun contentLength(): Long = byteCount

        override fun writeTo(sink: BufferedSink) {
            RandomAccessFile(file, "r").use { raf ->
                raf.seek(offset)
                val buffer = ByteArray(64 * 1024)
                var remaining = byteCount
                while (remaining > 0L) {
                    val read = raf.read(buffer, 0, minOf(buffer.size.toLong(), remaining).toInt())
                    if (read < 0) throw IllegalStateException("انتهى الملف قبل اكتمال الرفع.")
                    sink.write(buffer, 0, read)
                    remaining -= read.toLong()
                }
            }
        }
    }

    private class NonRetryableUploadException(message: String) : IllegalStateException(message)

    private companion object {
        const val TUS_CHUNK_BYTES: Long = 6L * 1024L * 1024L
    }

    fun deleteObject(
        session: StudentSession,
        bucket: String,
        path: String
    ): Result<Unit> = runCatching {
        require(bucket.isNotBlank() && path.isNotBlank()) { "مسار الملف غير صالح." }
        val request = Request.Builder()
            .url("${StudentConfig.SUPABASE_URL}/storage/v1/object/$bucket/$path")
            .header("apikey", StudentConfig.SUPABASE_KEY)
            .header("Authorization", "Bearer ${session.accessToken}")
            .delete()
            .build()
        client.newCall(request).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            if (!response.isSuccessful && response.code != 404) {
                throw IllegalStateException(errorMessage(raw, response.code))
            }
        }
        Unit
    }

    fun savedItems(session: StudentSession): Result<List<SavedItem>> = runCatching {
        val arr = getArray(session, "student_saved_items?select=*&user_id=eq.${session.userId}&order=created_at.desc&limit=500")
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(
                    SavedItem(
                        id = o.optString("id"),
                        contentType = o.optString("content_type"),
                        contentId = o.optString("content_id"),
                        createdAt = o.optString("created_at"),
                        title = o.optString("title"),
                        subtitle = o.optString("subtitle"),
                        source = o.optString("source"),
                        target = o.optString("target"),
                        metadataJson = o.optJSONObject("metadata")?.toString() ?: "{}"
                    )
                )
            }
        }
    }

    fun saveItem(
        session: StudentSession,
        contentType: String,
        contentId: String,
        title: String = "",
        subtitle: String = "",
        source: String = "",
        target: String = "",
        metadata: JSONObject = JSONObject()
    ): Result<Unit> = runCatching {
        rpcRaw(
            session,
            "student_saved_upsert_v292",
            JSONObject()
                .put("p_content_type", contentType.trim().lowercase())
                .put("p_content_id", contentId.trim())
                .put("p_title", title.trim())
                .put("p_subtitle", subtitle.trim())
                .put("p_source", source.trim())
                .put("p_target", target.trim())
                .put("p_metadata", metadata)
        )
        Unit
    }

    fun deleteSavedItem(session: StudentSession, savedId: String): Result<Unit> = runCatching {
        requestJson(session, "student_saved_items?id=eq.$savedId&user_id=eq.${session.userId}", "DELETE", null, "return=minimal")
        Unit
    }

    fun removeSavedItem(
        session: StudentSession,
        contentType: String,
        contentId: String
    ): Result<Unit> = runCatching {
        rpcRaw(
            session,
            "student_saved_remove_v292",
            JSONObject()
                .put("p_content_type", contentType.trim().lowercase())
                .put("p_content_id", contentId.trim())
        )
        Unit
    }

    fun clearSavedItems(session: StudentSession, contentType: String? = null): Result<Unit> = runCatching {
        val suffix = contentType?.takeIf { it.isNotBlank() }?.let { "&content_type=eq.${it.trim().lowercase()}" }.orEmpty()
        requestJson(session, "student_saved_items?user_id=eq.${session.userId}$suffix", "DELETE", null, "return=minimal")
        Unit
    }

    fun updateFeatureFlag(session: StudentSession, id: String, enabled: Boolean): Result<Unit> = runCatching {
        val body = JSONObject().put("enabled", enabled)
        requestJson(session, "feature_flags?id=eq.$id", "PATCH", body, "return=minimal")
        Unit
    }

    fun adminBroadcast(session: StudentSession, title: String, bodyText: String, link: String? = null): Result<Unit> = runCatching {
        rpcRaw(
            session,
            "student_admin_broadcast_v2",
            JSONObject().put("p_title", title).put("p_body", bodyText).put("p_link", link ?: JSONObject.NULL)
        )
        Unit
    }

    fun registerPushToken(session: StudentSession, token: String): Result<Unit> = runCatching {
        if (token.isBlank()) return@runCatching Unit

        // Keep only the latest native registration active for this signed-in user.
        // Web/FID registrations are left untouched for the web version.
        runCatching {
            requestJson(
                session,
                "device_push_tokens?user_id=eq.${session.userId}&platform=eq.android-fcm&fcm_token=neq.$token",
                "PATCH",
                JSONObject().put("is_active", false),
                "return=minimal"
            )
        }

        val body = JSONObject()
            .put("user_id", session.userId)
            .put("fcm_token", token)
            .put("platform", "android-fcm")
            .put("is_active", true)
        requestJson(session, "device_push_tokens?on_conflict=fcm_token", "POST", body, "resolution=merge-duplicates,return=minimal")
        Unit
    }


    // Server groups before applying the 15-row keyset limit.
    fun smartNotificationPage(session: StudentSession, cursor: SmartNotification? = null): Result<List<SmartNotification>> = runCatching {
        SmartNotification.decodePage(rpcRaw(session, "student_smart_notification_page_beta",
            JSONObject().put("p_limit",15).put("p_before",cursor?.createdAt ?: JSONObject.NULL)
                .put("p_before_id",cursor?.id ?: JSONObject.NULL)))
    }

    fun smartNotificationMark(session: StudentSession, key: String?, cutoff: String, all: Boolean): Result<Unit> = runCatching {
        rpcRaw(session,"student_smart_notification_mark_beta",JSONObject()
            .put("p_group_key",key ?: JSONObject.NULL).put("p_before",cutoff).put("p_all",all))
        Unit
    }

    fun smartNotificationUnread(session: StudentSession): Result<Int> = runCatching {
        rpcRaw(session,"student_smart_notification_unread_beta",JSONObject()).trim().toInt()
    }

    fun unreadNotificationCount(session: StudentSession): Result<Int> = smartNotificationUnread(session).recoverCatching {
        var count = 0
        forEachLegacyNotificationPage(session) { page ->
            for (i in 0 until page.length()) {
                val row = page.getJSONObject(i)
                if (legacyNotificationVisible(session, row) && !legacyNotificationIsRead(session, row)) count++
            }
        }
        count
    }

    fun generateAcademicReport(
        session: StudentSession,
        department: String,
        topic: String,
        language: String,
        pages: Int,
        citationStyle: String,
        mode: String
    ): Result<AcademicReportResult> = runCatching {
        require(topic.trim().length >= 3) { "اكتب موضوع التقرير." }
        val payload = JSONObject()
            .put("department", department.trim())
            .put("topic", topic.trim())
            .put("language", language)
            .put("pages", pages.coerceIn(1, 20))
            .put("citation_style", citationStyle)
            .put("mode", mode)
            .toString()
        val request = Request.Builder()
            .url("${StudentConfig.SUPABASE_URL}/functions/v1/academic-report")
            .header("apikey", StudentConfig.SUPABASE_KEY)
            .header("Authorization", "Bearer ${session.accessToken}")
            .post(payload.toRequestBody(jsonType))
            .build()
        // Academic report generation can legitimately take longer than normal API calls,
        // especially when a free routed AI model is busy. Keep normal app requests fast,
        // but allow report generation enough time to complete.
        val reportClient = client.newBuilder()
            .connectTimeout(30, TimeUnit.SECONDS)
            .readTimeout(180, TimeUnit.SECONDS)
            .writeTimeout(30, TimeUnit.SECONDS)
            .callTimeout(200, TimeUnit.SECONDS)
            .build()
        reportClient.newCall(request).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            if (!response.isSuccessful) throw IllegalStateException(errorMessage(raw, response.code))
            val root = JSONObject(raw)
            AcademicReportResult(
                title = root.optString("title").ifBlank { topic.trim() },
                content = root.optString("content").ifBlank { throw IllegalStateException("لم يتم إنشاء التقرير.") },
                mode = root.optString("mode", mode),
                remainingFree = root.optInt("remaining_free", -1).takeIf { it >= 0 },
                remainingCredits = root.optInt("remaining_credits", -1).takeIf { it >= 0 }
            )
        }
    }

    fun callStudentAi(session: StudentSession, mode: String, text: String): Result<String> = runCatching {
        val payload = JSONObject().put("mode", mode).put("prompt", text).put("text", text).toString()
        val request = Request.Builder()
            .url("${StudentConfig.SUPABASE_URL}/functions/v1/student-ai")
            .header("apikey", StudentConfig.SUPABASE_KEY)
            .header("Authorization", "Bearer ${session.accessToken}")
            .post(payload.toRequestBody(jsonType))
            .build()
        val aiClient = client.newBuilder()
            .connectTimeout(30, TimeUnit.SECONDS)
            .readTimeout(120, TimeUnit.SECONDS)
            .writeTimeout(30, TimeUnit.SECONDS)
            .callTimeout(150, TimeUnit.SECONDS)
            .build()
        aiClient.newCall(request).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            if (!response.isSuccessful) throw IllegalStateException(errorMessage(raw, response.code))
            val root = JSONObject(raw)
            root.optString("answer").ifBlank { throw IllegalStateException("لم تُرجع خدمة Student AI إجابة.") }
        }
    }

    fun aiHistory(session: StudentSession, limit: Int = 80): Result<List<AiChatItem>> = runCatching {
        val arr = getArray(session, "student_ai_messages?select=*&user_id=eq.${session.userId}&order=created_at.asc&limit=$limit")
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(AiChatItem(o.optString("id"), o.optString("role", "user"), o.optString("content"), o.optString("mode", "ask"), o.optString("created_at")))
            }
        }
    }

    fun saveAiMessage(session: StudentSession, role: String, content: String, mode: String): Result<Unit> = runCatching {
        requestJson(
            session,
            "student_ai_messages",
            "POST",
            JSONObject().put("user_id", session.userId).put("role", role).put("content", content).put("mode", mode),
            "return=minimal"
        )
        Unit
    }

    fun dailyGrammar(session: StudentSession, day: String): Result<DailyGrammarItem?> = runCatching {
        val arr = rpcArray(session, "student_english_get_daily_grammar", JSONObject().put("p_day", day))
        if (arr.length() == 0) null else arr.getJSONObject(0).let { o ->
            DailyGrammarItem(
                id = first(o, "id").ifBlank { "grammar-$day" },
                title = first(o, "title").ifBlank { "قاعدة اليوم" },
                explanationAr = first(o, "explanation", "explanation_ar"),
                exampleEn = first(o, "example_sentence", "example_en"),
                exampleAr = first(o, "example_ar"),
                level = first(o, "level").ifBlank { "A1" }
            )
        }
    }

    fun verbsBatch(session: StudentSession, sequenceIndex: Int, limit: Int = 10): Result<List<DailyVerbItem>> = runCatching {
        val raw = rpcRaw(
            session,
            "student_english_verbs_batch_v210",
            JSONObject().put("p_expected_sequence", sequenceIndex.coerceAtLeast(0)).put("p_limit", limit.coerceIn(1,20))
        )
        val arr = if (raw.trim().startsWith("[")) JSONArray(raw) else JSONArray()
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(DailyVerbItem(
                    id = o.optString("id"),
                    baseForm = o.optString("base_form"),
                    pastForm = o.optString("past_form"),
                    participle = o.optString("participle"),
                    meaningAr = o.optString("meaning_ar"),
                    exampleEn = o.optString("example_en"),
                    exampleAr = o.optString("example_ar"),
                    irregular = o.optBoolean("irregular", false),
                    level = o.optString("level", "A1")
                ))
            }
        }
    }

    fun dailyVerbs(session: StudentSession, day: String, limit: Int = 10): Result<List<DailyVerbItem>> = runCatching {
        val arr = rpcArray(
            session,
            "student_english_get_daily_verbs",
            JSONObject().put("p_day", day).put("p_limit", limit.coerceIn(1, 20))
        )
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(
                    DailyVerbItem(
                        id = first(o, "id").ifBlank { "verb-$day-$i" },
                        baseForm = first(o, "base_form", "verb"),
                        pastForm = first(o, "past_form", "past"),
                        participle = first(o, "participle", "past_participle"),
                        meaningAr = first(o, "meaning_ar", "meaning"),
                        exampleEn = first(o, "example_en", "example_sentence"),
                        exampleAr = first(o, "example_ar"),
                        irregular = boolFirst(o, "irregular", "is_irregular", default = false),
                        level = first(o, "level").ifBlank { "A1" }
                    )
                )
            }
        }.filter { it.baseForm.isNotBlank() }
    }

    fun learnEnglishContent(session: StudentSession): Result<List<LearnEnglishItem>> = runCatching {
        val today = java.time.ZonedDateTime.now(java.time.ZoneId.of("Asia/Baghdad")).minusHours(8).toLocalDate().toString()
        val daily = mutableListOf<LearnEnglishItem>()
        runCatching {
            val vocab = rpcArray(session, "student_english_get_daily_vocabulary", JSONObject().put("p_day", today))
            for (i in 0 until vocab.length()) {
                val o = vocab.getJSONObject(i)
                val word = first(o, "word", "english_text")
                if (word.isBlank()) continue
                val example = first(o, "example_sentence")
                daily += LearnEnglishItem(
                    id = first(o, "id").ifBlank { "vocab-$i-$today" },
                    title = word,
                    englishText = listOf(word, example).filter { it.isNotBlank() }.joinToString("\n"),
                    arabicText = first(o, "meaning_ar", "arabic_text"),
                    category = "مفردات اليوم",
                    level = first(o, "level").ifBlank { "daily" },
                    sortOrder = i
                )
            }
            val grammar = rpcArray(session, "student_english_get_daily_grammar", JSONObject().put("p_day", today))
            for (i in 0 until grammar.length()) {
                val o = grammar.getJSONObject(i)
                val title = first(o, "title").ifBlank { "قاعدة اليوم" }
                val example = first(o, "example_sentence")
                daily += LearnEnglishItem(
                    id = first(o, "id").ifBlank { "grammar-$i-$today" },
                    title = title,
                    englishText = example.ifBlank { title },
                    arabicText = first(o, "explanation"),
                    category = "قاعدة اليوم",
                    level = first(o, "level").ifBlank { "daily" },
                    sortOrder = 1000 + i
                )
            }
        }
        if (daily.isNotEmpty()) return@runCatching daily

        val arr = getArray(session, "learn_english_content?select=*&is_active=eq.true&order=sort_order.asc,created_at.desc&limit=300")
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(
                    LearnEnglishItem(
                        id = o.optString("id"),
                        title = o.optString("title", "English"),
                        englishText = first(o, "english_text", "content_en", "english"),
                        arabicText = first(o, "arabic_text", "content_ar", "arabic"),
                        category = o.optString("category", "عام"),
                        level = o.optString("level", "all"),
                        sortOrder = o.optInt("sort_order", 0)
                    )
                )
            }
        }
    }

    fun adminAddLearnEnglish(
        session: StudentSession,
        title: String,
        englishText: String,
        arabicText: String,
        category: String,
        level: String
    ): Result<Unit> = runCatching {
        requestJson(
            session,
            "learn_english_content",
            "POST",
            JSONObject()
                .put("title", title)
                .put("english_text", englishText)
                .put("arabic_text", arabicText)
                .put("category", category)
                .put("level", level)
                .put("created_by", session.userId)
                .put("is_active", true),
            "return=minimal"
        )
        Unit
    }

    fun myTeacherRequest(session: StudentSession): Result<TeacherRequest?> = runCatching {
        val arr = getArray(session, "teacher_verification_requests?select=*&user_id=eq.${session.userId}&order=created_at.desc&limit=1")
        if (arr.length() == 0) null else parseTeacherRequest(arr.getJSONObject(0))
    }

    fun submitTeacherRequest(
        session: StudentSession,
        fullName: String,
        subject: String,
        educationStage: String,
        experience: String,
        note: String
    ): Result<Unit> = runCatching {
        rpcRaw(
            session,
            "student_submit_teacher_request",
            JSONObject()
                .put("p_full_name", fullName)
                .put("p_subject", subject)
                .put("p_education_stage", educationStage)
                .put("p_experience", experience)
                .put("p_note", note)
        )
        Unit
    }

    fun adminTeacherRequests(session: StudentSession): Result<List<TeacherRequest>> = runCatching {
        val arr = getArray(session, "teacher_verification_requests?select=*&order=created_at.desc&limit=100")
        val base = buildList { for (i in 0 until arr.length()) add(parseTeacherRequest(arr.getJSONObject(i))) }
        val profiles = profileMap(session, base.map { it.userId }.filter { it.isNotBlank() }.distinct())
        base.map { request ->
            val p = profiles[request.userId]
            request.copy(
                fullName = request.fullName.ifBlank { p?.fullName ?: "مستخدم" },
                email = p?.email.orEmpty(),
                username = p?.username.orEmpty()
            )
        }
    }

    fun adminReviewTeacherRequest(session: StudentSession, requestId: String, approve: Boolean, note: String): Result<Unit> = runCatching {
        try {
            rpcRaw(
                session,
                "student_admin_review_teacher_request",
                JSONObject().put("p_request_id", requestId).put("p_approve", approve).put("p_note", note)
            )
        } catch (rpcError: Throwable) {
            // Fallback for older Student deployments where the RPC has not yet been installed.
            val rows = getArray(session, "teacher_verification_requests?select=*&id=eq.$requestId&limit=1")
            require(rows.length() > 0) { "طلب المدرس غير موجود." }
            val row = rows.getJSONObject(0)
            val userId = first(row, "user_id", "teacher_id", "requester_id")
            val now = java.time.Instant.now().toString()
            requestJson(
                session,
                "teacher_verification_requests?id=eq.$requestId",
                "PATCH",
                JSONObject()
                    .put("status", if (approve) "approved" else "rejected")
                    .put("admin_note", note.ifBlank { JSONObject.NULL })
                    .put("reviewed_by", session.userId)
                    .put("reviewed_at", now),
                "return=minimal"
            )
            if (approve && userId.isNotBlank()) {
                requestJson(
                    session,
                    "profiles?id=eq.$userId",
                    "PATCH",
                    JSONObject().put("role", "teacher").put("is_verified", true).put("verification_color", "red"),
                    "return=minimal"
                )
            }
        }
        Unit
    }

    fun homeAds(session: StudentSession): Result<List<HomeAd>> = runCatching {
        val arr = getArray(session, "home_ads?select=*&is_active=eq.true&order=sort_order.asc,created_at.desc&limit=30")
        buildList { for (i in 0 until arr.length()) add(parseHomeAd(arr.getJSONObject(i))) }
    }

    fun adminHomeAds(session: StudentSession): Result<List<HomeAd>> = runCatching {
        val arr = getArray(session, "home_ads?select=*&order=sort_order.asc,created_at.desc&limit=100")
        buildList { for (i in 0 until arr.length()) add(parseHomeAd(arr.getJSONObject(i))) }
    }

    fun adminCreateHomeAd(session: StudentSession, title: String, bodyText: String, imageUrl: String?, actionUrl: String?): Result<Unit> = runCatching {
        requestJson(
            session,
            "home_ads",
            "POST",
            JSONObject().put("title", title).put("body", bodyText)
                .put("image_url", imageUrl ?: JSONObject.NULL)
                .put("action_url", actionUrl ?: JSONObject.NULL)
                .put("is_active", true).put("created_by", session.userId),
            "return=minimal"
        )
        Unit
    }

    fun adminToggleHomeAd(session: StudentSession, adId: String, active: Boolean): Result<Unit> = runCatching {
        requestJson(session, "home_ads?id=eq.$adId", "PATCH", JSONObject().put("is_active", active), "return=minimal")
        Unit
    }

    fun adminDeleteHomeAd(session: StudentSession, adId: String): Result<Unit> = runCatching {
        requestJson(session, "home_ads?id=eq.$adId", "DELETE", null, "return=minimal")
        Unit
    }

    fun submitSuggestion(session: StudentSession, category: String, title: String, bodyText: String): Result<Unit> = runCatching {
        requestJson(
            session,
            "student_feedback",
            "POST",
            JSONObject().put("user_id", session.userId).put("category", category).put("title", title).put("body", bodyText),
            "return=minimal"
        )
        Unit
    }

    fun mySuggestions(session: StudentSession): Result<List<StudentSuggestion>> = runCatching {
        val arr = getArray(session, "student_feedback?select=*&user_id=eq.${session.userId}&order=created_at.desc&limit=100")
        buildList { for (i in 0 until arr.length()) add(parseSuggestion(arr.getJSONObject(i))) }
    }

    fun adminSuggestions(session: StudentSession): Result<List<StudentSuggestion>> = runCatching {
        val arr = getArray(session, "student_feedback?select=*&order=created_at.desc&limit=200")
        buildList { for (i in 0 until arr.length()) add(parseSuggestion(arr.getJSONObject(i))) }
    }

    fun adminReviewSuggestion(session: StudentSession, id: String, status: String, note: String): Result<Unit> = runCatching {
        requestJson(
            session,
            "student_feedback?id=eq.$id",
            "PATCH",
            JSONObject().put("status", status).put("admin_note", note).put("reviewed_by", session.userId),
            "return=minimal"
        )
        Unit
    }

    fun storeTasks(session: StudentSession): Result<List<StoreTask>> = runCatching {
        val arr = getArray(session, "store_tasks?select=*&is_active=eq.true&order=sort_order.asc,created_at.desc&limit=100")
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(StoreTask(o.optString("id"), o.optString("title"), o.optString("description"), o.optInt("reward_diamonds"), o.optString("repeat_kind", "once"), o.optString("verification_type", "manual"), o.optBoolean("is_active", true)))
            }
        }
    }

    fun claimStoreTask(session: StudentSession, taskId: String): Result<Int> = runCatching {
        val raw = rpcRaw(session, "claim_store_task", JSONObject().put("p_task_id", taskId))
        val o = parseObjectFromRpc(raw)
        intFirst(o, "new_balance", "balance")
    }

    fun diamondPackages(session: StudentSession): Result<List<DiamondPackage>> = runCatching {
        val arr = getArray(session, "store_diamond_packages?select=*&is_active=eq.true&order=sort_order.asc&limit=100")
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(DiamondPackage(o.optString("id"), o.optString("title"), o.optInt("diamonds"), o.optInt("user_price_iqd"), o.optInt("agent_price_iqd"), o.optBoolean("is_active", true)))
            }
        }
    }

    fun requestDiamondPurchase(session: StudentSession, pack: DiamondPackage, paymentReference: String): Result<Unit> = runCatching {
        requestJson(
            session,
            "store_diamond_purchase_requests",
            "POST",
            JSONObject().put("user_id", session.userId).put("package_id", pack.id).put("diamonds", pack.diamonds).put("amount_iqd", pack.userPriceIqd).put("payment_reference", paymentReference),
            "return=minimal"
        )
        Unit
    }

    /** New idempotent request: the displayed price and quantity are checked
     * atomically by the backend. No fallback to the old non-idempotent RPC. */
    fun submitRechargeRequestV1(session: StudentSession, pack: DiamondPackage, senderName: String, cardLast4: String, requestKey: String): Result<String> = runCatching {
        require(senderName.trim().length in 2..80 && Regex("^[0-9]{4}$").matches(cardLast4.trim()))
        val raw = requestJson(session, "rpc/student_submit_recharge_request_v1", "POST", JSONObject()
            .put("p_package_id", java.util.UUID.fromString(pack.id).toString())
            .put("p_sender_name", senderName.trim()).put("p_card_last4", cardLast4.trim())
            .put("p_request_key", java.util.UUID.fromString(requestKey).toString())
            .put("p_expected_amount", pack.userPriceIqd).put("p_expected_diamonds", pack.diamonds), null, 12L, false)
        java.util.UUID.fromString(parseIdFromRpc(raw)).toString()
    }

    fun myPendingRechargeProofs(session: StudentSession): Result<List<PendingRechargeProof>> = runCatching {
        val uid = java.util.UUID.fromString(session.userId).toString()
        val raw = requestJson(session,
            "store_diamond_purchase_requests?select=id,diamonds,amount_iqd,status,proof_path,created_at&user_id=eq.$uid&status=eq.pending&order=created_at.desc&limit=100",
            "GET", null, null, 8L)
        val rows = JSONArray(raw)
        buildList {
            for (i in 0 until rows.length()) {
                val row = rows.getJSONObject(i)
                add(PendingRechargeProof(
                    java.util.UUID.fromString(row.getString("id")).toString(),
                    row.getInt("diamonds"), row.getInt("amount_iqd"),
                    !row.isNull("proof_path") && row.optString("proof_path").isNotBlank()
                ))
            }
        }
    }

    /** Upload only to the approved private bucket, then bind server-validated
     * ownership and MIME metadata to the caller's existing pending request. */
    fun uploadRechargeProofV1(session: StudentSession, requestId: String, file: File, mime: String): Result<Unit> = runCatching {
        require(file.isFile && file.length() in 1L..(5L * 1024 * 1024))
        val extension = when (mime) {
            "image/jpeg" -> "jpg"
            "image/png" -> "png"
            "image/webp" -> "webp"
            else -> error("Unsupported receipt image")
        }
        val uid = java.util.UUID.fromString(session.userId).toString()
        val id = java.util.UUID.fromString(requestId).toString()
        val path = "$uid/$id/${java.util.UUID.randomUUID()}.$extension"
        val bucket = "student-recharge-proof-v1"
        val objectUrl = "${StudentConfig.SUPABASE_URL}/storage/v1/object/$bucket/$path"
        val noRetry = client.newBuilder().retryOnConnectionFailure(false).build()
        val uploaded = runCatching {
            val request = Request.Builder().url(objectUrl)
                .header("apikey", StudentConfig.SUPABASE_KEY).header("Authorization", "Bearer ${session.accessToken}")
                .header("x-upsert", "false").post(file.asRequestBody(mime.toMediaType())).build()
            val call = noRetry.newCall(request)
            call.timeout().timeout(25L, TimeUnit.SECONDS)
            call.execute().use { response -> check(response.isSuccessful) { "تعذر رفع الإيصال." } }
        }
        // The upload could have committed despite a lost response. Attach is
        // idempotent for this exact randomized path and is the real authority.
        val attached = runCatching {
            requestJson(session, "rpc/student_attach_recharge_proof_v1", "POST",
                JSONObject().put("p_request_id", id).put("p_object_path", path), null, 12L, false)
        }
        if (attached.isFailure) {
            // Restrictive server policy denies deletion once the proof is
            // attached. Never delete a different or existing request object.
            runCatching {
                val cleanup = Request.Builder().url(objectUrl)
                    .header("apikey", StudentConfig.SUPABASE_KEY).header("Authorization", "Bearer ${session.accessToken}")
                    .delete().build()
                val call = noRetry.newCall(cleanup)
                call.timeout().timeout(5L, TimeUnit.SECONDS)
                call.execute().use { }
            }
            throw IllegalStateException("تعذر تأكيد إرفاق الإيصال. راجع الطلبات المعلقة وأعد المحاولة.", attached.exceptionOrNull() ?: uploaded.exceptionOrNull())
        }
        Unit
    }

    fun submitDiamondPayment(session: StudentSession, pack: DiamondPackage, senderName: String, cardLast4: String): Result<String> = runCatching {
        require(senderName.trim().length in 2..80) { "اكتب اسم صاحب البطاقة بشكل صحيح." }
        require(Regex("^[0-9]{4}$").matches(cardLast4.trim())) { "اكتب آخر 4 أرقام من البطاقة فقط." }
        val raw = rpcRaw(
            session,
            "store_submit_diamond_payment",
            JSONObject().put("p_package_id", pack.id).put("p_sender_name", senderName.trim()).put("p_card_last4", cardLast4.trim())
        ).trim()
        raw.trim('"').ifBlank { "pending" }
    }

    fun myAgencyApplication(session: StudentSession): Result<AgencyApplication?> = runCatching {
        val arr = getArray(session, "store_agency_applications?select=*&user_id=eq.${session.userId}&order=created_at.desc&limit=1")
        if (arr.length() == 0) null else parseAgency(arr.getJSONObject(0))
    }

    fun submitAgencyApplication(
        session: StudentSession,
        fullName: String,
        province: String,
        phone: String,
        whatsapp: String,
        telegram: String,
        experience: String
    ): Result<Unit> = runCatching {
        requestJson(
            session,
            "store_agency_applications",
            "POST",
            JSONObject().put("user_id", session.userId).put("full_name", fullName).put("province", province).put("phone", phone)
                .put("whatsapp", whatsapp.ifBlank { JSONObject.NULL }).put("telegram", telegram.ifBlank { JSONObject.NULL }).put("experience", experience),
            "return=minimal"
        )
        Unit
    }

    fun walletTransactions(session: StudentSession): Result<List<WalletTransaction>> = runCatching {
        val arr = getArray(session, "store_wallet_transactions?select=*&user_id=eq.${session.userId}&order=created_at.desc&limit=200")
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(WalletTransaction(o.optString("id"), o.optDouble("amount"), o.optDouble("balance_after"), o.optString("transaction_type"), o.optString("description"), o.optString("created_at")))
            }
        }
    }

    private fun parseTeacherRequest(o: JSONObject) = TeacherRequest(
        id = o.optString("id"), userId = first(o, "user_id", "teacher_id", "requester_id"),
        fullName = first(o, "full_name", "display_name").ifBlank { "مستخدم" }, subject = first(o, "subject", "teaching_subject"),
        educationStage = first(o, "education_stage", "stage"), experience = o.optString("experience"), note = o.optString("note"),
        status = o.optString("status", "pending"), createdAt = o.optString("created_at"), adminNote = nullable(o, "admin_note")
    )

    private fun parseHomeAd(o: JSONObject) = HomeAd(
        id = o.optString("id"), title = first(o, "title").ifBlank { "Student" }, body = first(o, "body", "description"),
        imageUrl = nullable(o, "image_url"), actionUrl = nullableFirst(o, "action_url", "link"), isActive = o.optBoolean("is_active", true),
        sortOrder = o.optInt("sort_order", 0), createdAt = o.optString("created_at")
    )

    private fun parseSuggestion(o: JSONObject) = StudentSuggestion(
        id = o.optString("id"), userId = o.optString("user_id"), category = o.optString("category", "general"),
        title = o.optString("title"), body = o.optString("body"), status = o.optString("status", "pending"),
        adminNote = nullable(o, "admin_note"), createdAt = o.optString("created_at")
    )

    private fun parseAgency(o: JSONObject) = AgencyApplication(
        id = o.optString("id"),
        fullName = o.optString("full_name"),
        userId = o.optString("user_id"),
        province = o.optString("province"),
        phone = o.optString("phone"),
        whatsapp = nullable(o, "whatsapp"),
        telegram = nullable(o, "telegram"),
        experience = o.optString("experience"),
        status = o.optString("status", "pending"),
        adminNote = nullable(o, "admin_note"),
        createdAt = o.optString("created_at")
    )

    fun adminManagedProducts(session: StudentSession): Result<List<AdminManagedProduct>> = runCatching {
        val arr = getArray(session, "store_products?select=id,name,description,product_type,price_money,price_diamonds,allow_money,allow_diamonds,is_active&order=created_at.desc&limit=300")
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(AdminManagedProduct(
                    id = o.optString("id"), name = o.optString("name"), description = o.optString("description"),
                    productType = o.optString("product_type", "physical"), priceMoney = o.optDouble("price_money", 0.0),
                    priceDiamonds = o.optInt("price_diamonds", 0), allowMoney = o.optBoolean("allow_money", true),
                    allowDiamonds = o.optBoolean("allow_diamonds", false), isActive = o.optBoolean("is_active", true)
                ))
            }
        }
    }

    fun adminAllStoreTasks(session: StudentSession): Result<List<StoreTask>> = runCatching {
        val arr = getArray(session, "store_tasks?select=*&order=sort_order.asc,created_at.desc&limit=300")
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(StoreTask(o.optString("id"), o.optString("title"), o.optString("description"), o.optInt("reward_diamonds"), o.optString("repeat_kind", "once"), o.optString("verification_type", "manual"), o.optBoolean("is_active", true)))
            }
        }
    }

    fun adminAllDiamondPackages(session: StudentSession): Result<List<DiamondPackage>> = runCatching {
        val arr = getArray(session, "store_diamond_packages?select=*&order=sort_order.asc,created_at.desc&limit=300")
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(DiamondPackage(o.optString("id"), o.optString("title"), o.optInt("diamonds"), o.optInt("user_price_iqd"), o.optInt("agent_price_iqd"), o.optBoolean("is_active", true)))
            }
        }
    }

    fun adminSaveProduct(session: StudentSession, id: String?, name: String, description: String, productType: String, priceMoney: Double, priceDiamonds: Int, allowMoney: Boolean, allowDiamonds: Boolean, active: Boolean): Result<String> = runCatching {
        val raw = rpcRaw(session, "student_admin_store_product_upsert", JSONObject()
            .put("p_id", id?.takeIf { it.isNotBlank() } ?: JSONObject.NULL)
            .put("p_name", name.trim()).put("p_description", description.trim()).put("p_product_type", productType)
            .put("p_price_money", priceMoney).put("p_price_diamonds", priceDiamonds)
            .put("p_allow_money", allowMoney).put("p_allow_diamonds", allowDiamonds).put("p_is_active", active))
        raw.trim().trim('"')
    }

    fun adminDeleteProduct(session: StudentSession, id: String): Result<Unit> = runCatching {
        rpcRaw(session, "student_admin_store_product_delete", JSONObject().put("p_id", id)); Unit
    }

    fun adminSaveStoreTask(session: StudentSession, id: String?, title: String, description: String, reward: Int, repeatKind: String, verificationType: String, active: Boolean): Result<String> = runCatching {
        val raw = rpcRaw(session, "student_admin_store_task_upsert", JSONObject()
            .put("p_id", id?.takeIf { it.isNotBlank() } ?: JSONObject.NULL).put("p_title", title.trim())
            .put("p_description", description.trim()).put("p_reward_diamonds", reward).put("p_repeat_kind", repeatKind)
            .put("p_verification_type", verificationType).put("p_is_active", active))
        raw.trim().trim('"')
    }

    fun adminDeleteStoreTask(session: StudentSession, id: String): Result<Unit> = runCatching {
        rpcRaw(session, "student_admin_store_task_delete", JSONObject().put("p_id", id)); Unit
    }

    fun adminSaveDiamondPackage(session: StudentSession, id: String?, title: String, diamonds: Int, userPriceIqd: Int, agentPriceIqd: Int, active: Boolean): Result<String> = runCatching {
        val raw = rpcRaw(session, "student_admin_diamond_package_upsert", JSONObject()
            .put("p_id", id?.takeIf { it.isNotBlank() } ?: JSONObject.NULL).put("p_title", title.trim())
            .put("p_diamonds", diamonds).put("p_user_price_iqd", userPriceIqd).put("p_agent_price_iqd", agentPriceIqd).put("p_is_active", active))
        raw.trim().trim('"')
    }

    fun adminDeleteDiamondPackage(session: StudentSession, id: String): Result<Unit> = runCatching {
        rpcRaw(session, "student_admin_diamond_package_delete", JSONObject().put("p_id", id)); Unit
    }

    fun adminGiftDiamondsToAll(session:StudentSession,id:String,amount:Int):Result<Int> = runCatching {
        require(amount in 1..10000)
        rpcRaw(session,"student_admin_gift_diamonds_all_beta",JSONObject().put("p_id",id).put("p_amount",amount)).trim().trim('"').toInt()
    }

    fun adminAdjustDiamonds(session: StudentSession, username: String, delta: Int, note: String): Result<Int> = runCatching {
        val raw = rpcRaw(session, "student_admin_adjust_diamonds", JSONObject().put("p_username", username.trim().removePrefix("@")).put("p_delta", delta).put("p_note", note.trim()))
        val o = JSONObject(raw)
        o.optInt("balance")
    }

    fun adminStoreOrders(session: StudentSession): Result<List<AdminStoreOrder>> = runCatching {
        val arr = getArray(session, "store_orders?select=*&order=created_at.desc&limit=200")
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(
                    AdminStoreOrder(
                        id = o.optString("id"),
                        userId = o.optString("user_id"),
                        productName = o.optString("product_name", "طلب متجر"),
                        paymentMethod = o.optString("payment_method"),
                        moneyAmount = o.optDouble("money_amount", 0.0),
                        diamondAmount = o.optInt("diamond_amount", 0),
                        status = o.optString("status", "pending"),
                        createdAt = o.optString("created_at")
                    )
                )
            }
        }
    }

    fun adminDiamondPurchaseRequests(session: StudentSession): Result<List<DiamondPurchaseRequest>> = runCatching {
        val arr = getArray(session, "store_diamond_purchase_requests?select=*&order=created_at.desc&limit=200")
        val userIds = buildList { for (i in 0 until arr.length()) arr.getJSONObject(i).optString("user_id").takeIf { it.isNotBlank() }?.let(::add) }.distinct()
        val profiles = profileMap(session, userIds)
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                val uid=o.optString("user_id")
                val p=profiles[uid]
                add(
                    DiamondPurchaseRequest(
                        id = o.optString("id"),
                        userId = uid,
                        diamonds = o.optInt("diamonds"),
                        amountIqd = o.optInt("amount_iqd"),
                        paymentReference = nullable(o, "payment_reference"),
                        status = o.optString("status", "pending"),
                        createdAt = o.optString("created_at"),
                        fullName = p?.fullName.orEmpty(),
                        username = p?.username.orEmpty(),
                        email = p?.email.orEmpty()
                    )
                )
            }
        }
    }

    fun adminAgencyApplications(session: StudentSession): Result<List<AgencyApplication>> = runCatching {
        val arr = getArray(session, "store_agency_applications?select=*&order=created_at.desc&limit=200")
        buildList { for (i in 0 until arr.length()) add(parseAgency(arr.getJSONObject(i))) }
    }

    fun adminWallets(session: StudentSession): Result<List<AdminWalletRow>> = runCatching {
        val arr = getArray(session, "store_wallets?select=*&order=updated_at.desc&limit=200")
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(
                    AdminWalletRow(
                        userId = o.optString("user_id"),
                        availableBalance = o.optDouble("available_balance", 0.0),
                        heldBalance = o.optDouble("held_balance", 0.0),
                        totalPurchased = o.optDouble("total_purchased", 0.0),
                        totalSpent = o.optDouble("total_spent", 0.0),
                        updatedAt = o.optString("updated_at")
                    )
                )
            }
        }
    }

    fun adminUpdateStoreOrder(session: StudentSession, orderId: String, status: String): Result<Unit> = runCatching {
        require(status in setOf("pending", "confirmed", "preparing", "shipping", "completed", "cancelled", "refunded")) { "حالة الطلب غير صالحة." }
        rpcRaw(session, "admin_update_store_order", JSONObject().put("p_order_id", orderId).put("p_status", status))
        Unit
    }

    fun adminReviewDiamondRequest(session: StudentSession, requestId: String, approve: Boolean): Result<Unit> = runCatching {
        rpcRaw(session, "admin_review_diamond_request", JSONObject().put("p_request_id", requestId).put("p_approve", approve))
        Unit
    }

    fun adminReviewAgencyApplication(session: StudentSession, applicationId: String, approve: Boolean, note: String): Result<Unit> = runCatching {
        rpcRaw(
            session,
            "admin_review_agency_application",
            JSONObject().put("p_application_id", applicationId).put("p_approve", approve).put("p_note", note.ifBlank { JSONObject.NULL })
        )
        Unit
    }

    fun adminCreateSchoolSubject(
        session: StudentSession,
        levelId: String,
        name: String,
        slug: String,
        description: String
    ): Result<String> = runCatching {
        runCatching {
            rpcRaw(session, "student_admin_create_school_subject", JSONObject()
                .put("p_level_id", levelId)
                .put("p_name", name.trim())
                .put("p_slug", slug.trim())
                .put("p_description", description.trim()))
                .trim().trim('"')
        }.getOrElse {
            val raw = requestJson(
                session,
                "education_subjects",
                "POST",
                JSONObject().put("name", name.trim()).put("slug", slug.trim()).put("description", description.trim()).put("is_active", true).put("is_visible", true),
                "return=representation"
            )
            val arr = JSONArray(raw)
            val id = arr.optJSONObject(0)?.optString("id").orEmpty()
            require(id.isNotBlank()) { "تعذر إنشاء المادة." }
            requestJson(session, "education_level_subjects", "POST", JSONObject().put("level_id", levelId).put("subject_id", id).put("sort_order", 0).put("is_active", true).put("is_visible", true), "return=minimal")
            id
        }
    }

    fun adminCreateUniversitySubject(
        session: StudentSession,
        universityLevelId: String,
        name: String,
        slug: String,
        description: String
    ): Result<String> = runCatching {
        runCatching {
            rpcRaw(session, "student_admin_create_university_subject", JSONObject()
                .put("p_university_level_id", universityLevelId)
                .put("p_name", name.trim())
                .put("p_slug", slug.trim())
                .put("p_description", description.trim()))
                .trim().trim('"')
        }.getOrElse {
            val raw = requestJson(
                session,
                "university_subjects",
                "POST",
                JSONObject().put("name", name.trim()).put("slug", slug.trim()).put("description", description.trim()).put("is_active", true).put("is_visible", true),
                "return=representation"
            )
            val arr = JSONArray(raw)
            val id = arr.optJSONObject(0)?.optString("id").orEmpty()
            require(id.isNotBlank()) { "تعذر إنشاء مادة الجامعة." }
            requestJson(session, "university_level_subjects", "POST", JSONObject().put("university_level_id", universityLevelId).put("subject_id", id).put("sort_order", 0).put("is_active", true).put("is_visible", true), "return=minimal")
            id
        }
    }

    fun publishEducationMaterial(
        session: StudentSession,
        subjectId: String,
        title: String,
        description: String,
        materialType: String,
        externalUrl: String?,
        universityLevelId: String? = null,
        fileUrl: String? = null,
        fileName: String? = null,
        mimeType: String? = null,
        fileSize: Long? = null,
        educationType: String = if (universityLevelId.isNullOrBlank()) "school" else "university",
        levelId: String? = null,
        trackId: String? = null
    ): Result<Unit> = runCatching {
        require(subjectId.isNotBlank() && title.isNotBlank()) { "المادة والعنوان مطلوبان." }
        val role = profile(session).getOrNull()?.role?.lowercase().orEmpty()
        val modernRpc = if (role == "admin") "student_admin_add_education_material" else "student_add_education_material"
        val body = JSONObject()
            .put("p_education_type", educationType)
            .put("p_subject_id", subjectId)
            .put("p_level_id", levelId ?: JSONObject.NULL)
            .put("p_track_id", trackId ?: JSONObject.NULL)
            .put("p_university_level_id", universityLevelId ?: JSONObject.NULL)
            .put("p_title", title.trim())
            .put("p_description", description.trim())
            .put("p_material_type", materialType)
            .put("p_file_url", fileUrl ?: JSONObject.NULL)
            .put("p_external_url", externalUrl ?: JSONObject.NULL)
            .put("p_file_name", fileName ?: JSONObject.NULL)
            .put("p_mime_type", mimeType ?: JSONObject.NULL)
            .put("p_file_size", fileSize ?: JSONObject.NULL)
        try {
            rpcRaw(session, "student_publish_education_material_v191", body)
        } catch (_: Throwable) {
            try {
                rpcRaw(session, modernRpc, body)
            } catch (_: Throwable) {
                // Compatibility fallback for the first Native RPC used by FIX6.
                rpcRaw(
                    session,
                    "student_publish_education_material",
                    JSONObject()
                        .put("p_subject_id", subjectId)
                        .put("p_title", title.trim())
                        .put("p_description", description.trim())
                        .put("p_material_type", materialType)
                        .put("p_external_url", externalUrl ?: fileUrl ?: JSONObject.NULL)
                        .put("p_university_level_id", universityLevelId ?: JSONObject.NULL)
                )
            }
        }
        Unit
    }

    fun adminAddEducationMaterial(
        session: StudentSession,
        subjectId: String,
        title: String,
        description: String,
        materialType: String,
        externalUrl: String?,
        universityLevelId: String? = null
    ): Result<Unit> = publishEducationMaterial(session, subjectId, title, description, materialType, externalUrl, universityLevelId)

    private fun profileMap(session: StudentSession, ids: List<String>): Map<String, StudentProfile> {
        if (ids.isEmpty()) return emptyMap()
        return runCatching {
            val arr = getArray(session, "profiles?select=*&id=in.(${ids.joinToString(",")})")
            buildMap {
                for (i in 0 until arr.length()) {
                    val p = parseProfile(arr.getJSONObject(i), "")
                    put(p.id, p)
                }
            }
        }.getOrDefault(emptyMap())
    }

    private fun parseSupportTicket(o: JSONObject): SupportTicketItem = SupportTicketItem(
        id=o.optString("id"),userId=o.optString("user_id"),subject=o.optString("subject"),message=o.optString("message"),status=o.optString("status","open"),adminReply=nullable(o,"admin_reply"),createdAt=o.optString("created_at")
    )

    private fun parseVerificationRequest(o: JSONObject): VerificationRequestItem = VerificationRequestItem(
        id=o.optString("id"), userId=o.optString("user_id"), fullName=o.optString("full_name"),
        governorate=o.optString("governorate",""), schoolName=o.optString("school_name",""), universityName=o.optString("university_name",""),
        reason=o.optString("reason",""), status=o.optString("status","pending"), adminNote=nullable(o,"admin_note"), createdAt=o.optString("created_at")
    )

    private fun parseProfile(o: JSONObject, fallbackEmail: String): StudentProfile = StudentProfile(
        id = o.optString("id"),
        fullName = first(o, "full_name", "display_name").ifBlank { "مستخدم" },
        username = first(o, "username").ifBlank { "student" },
        email = o.optString("email", fallbackEmail),
        bio = o.optString("bio", ""),
        avatarUrl = nullable(o, "avatar_url"),
        role = first(o, "role").ifBlank { "student" },
        accountStatus = o.optString("account_status", "public"),
        profileFrameUrl = nullable(o, "profile_frame_url"),
        isVerified = o.optBoolean("is_verified", false),
        verificationColor = nullable(o, "verification_color"),
        customBadgeLabel = nullable(o, "custom_badge_label"),
        customBadgeColor = nullable(o, "custom_badge_color"),
        createdAt = nullable(o, "created_at"),
        lastActiveAt = nullable(o, "last_active_at"),
        requestedRole = nullable(o, "requested_role")?.takeIf { it in setOf("student", "teacher") }
            ?: if (o.optBoolean("account_type_selected", false) && nullable(o, "role_selected_at") != null) {
                when (first(o, "role").lowercase()) {
                    "teacher", "instructor", "professor" -> "teacher"
                    "student" -> "student"
                    else -> null
                }
            } else null,
        governorate = first(o, "governorate"),
        schoolName = first(o, "school_name"),
        universityName = first(o, "university_name"),
        requiresIdentityV2 = o.optBoolean("requires_identity_v2", false)
    )


    fun learningProgress(session: StudentSession, sectionKey: String): Result<LearningProgressState> = runCatching {
        val raw = rpcRaw(session, "student_learning_progress_get_v210", JSONObject().put("p_section_key", sectionKey))
        val obj = when {
            raw.trim().startsWith("[") -> JSONArray(raw).optJSONObject(0) ?: JSONObject()
            raw.trim().startsWith("{") -> JSONObject(raw)
            else -> JSONObject()
        }
        LearningProgressState(
            sectionKey = sectionKey,
            sequenceIndex = obj.optInt("sequence_index", 0).coerceAtLeast(0),
            completedForCurrentSlot = obj.optBoolean("completed_for_current_slot", false),
            availableAfter = obj.optString("available_after").takeIf { it.isNotBlank() && it != "null" },
            completedUnits = obj.optInt("completed_units", 0).coerceAtLeast(0),
            totalUnits = obj.optInt("total_units", 0).coerceAtLeast(0),
            completedItems = obj.optInt("completed_items", 0).coerceAtLeast(0),
            totalItems = obj.optInt("total_items", 0).coerceAtLeast(0),
            progressPercent = obj.optDouble("progress_percent", 0.0).coerceIn(0.0, 100.0)
        )
    }

    fun completeLearningSlot(session: StudentSession, sectionKey: String, expectedSequence: Int): Result<LearningProgressState> = runCatching {
        val raw = rpcRaw(session, "student_learning_progress_complete_v210", JSONObject()
            .put("p_section_key", sectionKey)
            .put("p_expected_sequence", expectedSequence))
        val obj = when {
            raw.trim().startsWith("[") -> JSONArray(raw).optJSONObject(0) ?: JSONObject()
            raw.trim().startsWith("{") -> JSONObject(raw)
            else -> JSONObject()
        }
        LearningProgressState(
            sectionKey = sectionKey,
            sequenceIndex = obj.optInt("sequence_index", expectedSequence + 1).coerceAtLeast(0),
            completedForCurrentSlot = obj.optBoolean("completed_for_current_slot", false),
            availableAfter = null,
            completedUnits = obj.optInt("completed_units", expectedSequence + 1).coerceAtLeast(0),
            totalUnits = obj.optInt("total_units", 0).coerceAtLeast(0),
            completedItems = obj.optInt("completed_items", 0).coerceAtLeast(0),
            totalItems = obj.optInt("total_items", 0).coerceAtLeast(0),
            progressPercent = obj.optDouble("progress_percent", 0.0).coerceIn(0.0, 100.0)
        )
    }

    fun voiceRooms(session: StudentSession, query: String = ""): Result<List<VoiceRoomItem>> = runCatching {
        val raw = rpcRaw(session, "student_study_rooms_list_beta", JSONObject().put("p_query", query.trim()).put("p_limit", 80))
        val arr = if (raw.isBlank()) JSONArray() else JSONArray(raw)
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(VoiceRoomItem(
                    id=o.optString("id"), title=o.optString("title"), description=o.optString("description"),
                    ownerId=o.optString("owner_id"), ownerName=o.optString("owner_name", "مستخدم"), ownerAvatarUrl=o.optString("owner_avatar_url").takeIf{it.isNotBlank()&&it!="null"},
                    memberCount=o.optInt("member_count",0), capacity=o.optInt("capacity",50), isLocked=o.optBoolean("is_locked",false), isActive=o.optBoolean("is_active",true), createdAt=o.optString("created_at"),
                    unlockedMics=o.optInt("unlocked_mics",5), backgroundUrl=o.optString("background_url").takeIf{it.isNotBlank()&&it!="null"}, isSaved=o.optBoolean("is_saved",false),
                    isStudyRoom=o.optBoolean("study_room_beta",false), expiresAt=nullable(o,"expires_at")
                ))
            }
        }
    }

    fun createVoiceRoom(session: StudentSession, title: String, description: String): Result<String> = runCatching {
        val raw = rpcRaw(session, "student_voice_room_create_v24", JSONObject().put("p_title", title.trim()).put("p_description", description.trim()))
        raw.trim().trim('"')
    }

    fun voiceRoomMembers(session: StudentSession, roomId: String): Result<List<VoiceRoomMember>> = runCatching {
        val raw = rpcRaw(session, "student_voice_room_members_v25", JSONObject().put("p_room_id", roomId))
        val arr = if(raw.isBlank()) JSONArray() else JSONArray(raw)
        buildList {
            for(i in 0 until arr.length()){
                val o=arr.getJSONObject(i)
                add(VoiceRoomMember(o.optString("user_id"),o.optString("full_name","مستخدم"),o.optString("username"),o.optString("avatar_url").takeIf{it.isNotBlank()&&it!="null"},o.optString("role","student"),o.optString("room_role","listener"),o.optString("mic_state","listener"),o.optString("joined_at"),o.optInt("mic_slot",0).takeIf{it>0},o.optBoolean("is_following",false)))
            }
        }
    }


    /** Study room lifecycle. No fallback to legacy joins after a password failure. */
    fun createStudyRoom(session: StudentSession, title: String, topic: String, password: String?, expectedPrice: Int): Result<String> = runCatching {
        val raw = rpcRaw(session, "student_study_room_create_beta", JSONObject().put("p_title",title.trim())
            .put("p_topic",topic.trim()).put("p_password",password ?: JSONObject.NULL).put("p_expected_price",expectedPrice))
        raw.trim().trim('"').also { java.util.UUID.fromString(it) }
    }

    fun joinStudyRoom(session: StudentSession, roomId: String, password: String?): Result<Unit> = runCatching {
        val raw = rpcRaw(session, "student_study_room_join_beta", JSONObject().put("p_room_id",roomId)
            .put("p_password",password ?: JSONObject.NULL)).trim().trim('"')
        check(raw == "ok") { raw }
    }

    fun studyRoomStatus(session: StudentSession, roomId: String): Result<StudyRoomStatus> = runCatching {
        val o = parseObjectFromRpc(rpcRaw(session,"student_study_room_status_beta",JSONObject().put("p_room_id",roomId)))
        StudyRoomStatus(o.optBoolean("active",false),o.optString("owner_id"),o.optString("room_role"),o.optString("mic_state"),
            o.optInt("member_count"),nullable(o,"expires_at"),nullable(o,"reason"),o.optInt("unlocked_mics",0))
    }

    fun leaveStudyRoom(session: StudentSession, roomId: String): Result<Unit> = runCatching {
        rpcRaw(session,"student_study_room_leave_beta",JSONObject().put("p_room_id",roomId)); Unit
    }

    /** Edge function performs authorized database closure and attempts LiveKit disconnection. */
    fun endStudyRoom(session: StudentSession, roomId: String): Result<Boolean> = runCatching {
        val body=JSONObject().put("action","end_study_room").put("room_id",roomId).toString()
        val request=Request.Builder()
            .url("${StudentConfig.SUPABASE_URL}/functions/v1/livekit-room-token")
            .header("apikey",StudentConfig.SUPABASE_KEY).header("Authorization","Bearer ${session.accessToken}")
            .post(body.toRequestBody(jsonType)).build()
        client.newCall(request).execute().use { response ->
            val raw=response.body?.string().orEmpty()
            if(!response.isSuccessful) throw IllegalStateException(errorMessage(raw,response.code))
            val o=JSONObject(raw); check(o.optBoolean("closed",false)); o.optBoolean("audio_closed",false)
        }
    }

    fun observeStudyRooms(session: StudentSession,onChange:()->Unit): Closeable =
        observeMessageChanges(session,"student_voice_rooms","study_room_beta","true",onChange)

    fun observeStudyRoom(session: StudentSession,roomId:String,onChange:()->Unit): Closeable {
        val subscriptions=listOf(
            observeMessageChanges(session,"student_voice_rooms","id",roomId,onChange),
            observeMessageChanges(session,"student_voice_room_feed","room_id",roomId,onChange),
            observeMessageChanges(session,"student_study_room_files_beta","room_id",roomId,onChange)
        )
        return Closeable { subscriptions.forEach { runCatching { it.close() } } }
    }

    fun studyRoomFiles(session: StudentSession,roomId:String): Result<List<StudyRoomFile>> = runCatching {
        java.util.UUID.fromString(roomId)
        val rows=getArray(session,"student_study_room_files_beta?room_id=eq.$roomId&select=*&order=created_at.desc&limit=100")
        buildList { for(i in 0 until rows.length()){
            val o=rows.getJSONObject(i)
            add(StudyRoomFile(o.getString("id"),roomId,o.getString("uploader_id"),o.getString("object_path"),
                o.getString("file_name"),o.getString("mime_type"),o.getLong("file_size"),o.getString("created_at")))
        } }
    }

    /** Uploaded files remain private, and only joined active members may read them. */
    fun shareStudyRoomFile(session:StudentSession,roomId:String,file:File,name:String,mime:String):Result<Unit> = runCatching {
        java.util.UUID.fromString(roomId)
        java.util.UUID.fromString(session.userId)
        val extension=when(mime){"application/pdf"->"pdf";"application/vnd.openxmlformats-officedocument.wordprocessingml.document"->"docx";"text/plain"->"txt";else->error("نوع الملف غير مدعوم.")}
        val maxBytes=when(extension){"pdf"->50L;"docx"->20L;else->8L}*1024L*1024L
        require(file.isFile && file.length() in 1L..maxBytes && name.endsWith(".$extension",true)) { "الملف غير صالح أو أكبر من الحد المسموح." }
        val key="$roomId/${session.userId}/${java.util.UUID.randomUUID()}.$extension"
        val bucket="student-study-files-beta"
        if(file.length()>TUS_CHUNK_BYTES) uploadObjectFileResumable(session,bucket,key,file,mime)
        else uploadObjectFileStandard(session,bucket,key,file,mime)
        // Do not delete after an ambiguous RPC response; it may have registered the object.
        rpcRaw(session,"student_study_room_publish_file_beta",JSONObject().put("p_room_id",roomId).put("p_path",key)
            .put("p_name",name.take(160)).put("p_mime",mime).put("p_size",file.length())); Unit
    }

    fun downloadStudyRoomFile(session:StudentSession,attachment:StudyRoomFile,destination:File):Result<Unit> = runCatching {
        val path=attachment.objectPath
        require(path.matches(Regex("[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}[.](pdf|docx|txt)")) && path.startsWith(attachment.roomId+"/"))
        val limit=when(attachment.mimeType){"application/pdf"->50L;"application/vnd.openxmlformats-officedocument.wordprocessingml.document"->20L;"text/plain"->8L;else->error("نوع الملف غير مدعوم.")}*1024L*1024L
        require(attachment.fileSize in 1L..limit)
        val request=Request.Builder().url("${StudentConfig.SUPABASE_URL}/storage/v1/object/authenticated/student-study-files-beta/$path")
            .header("apikey",StudentConfig.SUPABASE_KEY).header("Authorization","Bearer ${session.accessToken}").get().build()
        try {
            client.newCall(request).execute().use { response ->
                if(!response.isSuccessful) error("تعذر تحميل الملف أو لم تعد عضوًا في الغرفة.")
                val body=response.body ?: error("الملف فارغ.")
                body.byteStream().use { input -> destination.outputStream().use { output ->
                    val buffer=ByteArray(32*1024);var bytes=0L
                    while(true){val count=input.read(buffer);if(count<0)break;bytes+=count;require(bytes<=attachment.fileSize && bytes<=limit);output.write(buffer,0,count)}
                    check(bytes==attachment.fileSize){"لم يكتمل تحميل الملف."}
                } }
            }
        } catch(t:Throwable){ destination.delete();throw t }
    }

    fun voiceRoomSettings(session: StudentSession): Result<VoiceRoomSettings> = runCatching {
        val arr=getArray(session,"student_voice_room_settings?id=eq.1&select=creation_price_diamonds,max_speakers,rooms_enabled,gifts_enabled,extra_mic_price_diamonds&limit=1")
        if(arr.length()==0) VoiceRoomSettings() else arr.getJSONObject(0).let { o -> VoiceRoomSettings(o.optInt("creation_price_diamonds",100),o.optInt("max_speakers",10),o.optBoolean("rooms_enabled",true),o.optBoolean("gifts_enabled",true),o.optInt("extra_mic_price_diamonds",50)) }
    }

    fun adminSetVoiceRoomSettings(session: StudentSession, settings: VoiceRoomSettings): Result<Unit> = runCatching {
        rpcRaw(session,"student_voice_room_admin_settings_v24",JSONObject().put("p_creation_price",settings.creationPriceDiamonds).put("p_max_speakers",settings.maxSpeakers).put("p_rooms_enabled",settings.roomsEnabled).put("p_gifts_enabled",settings.giftsEnabled)); Unit
    }


    fun adminSetVoiceRoomSettingsV25(session: StudentSession, settings: VoiceRoomSettings): Result<Unit> = runCatching {
        rpcRaw(session,"student_voice_room_admin_settings_v25",JSONObject().put("p_creation_price",settings.creationPriceDiamonds).put("p_extra_mic_price",settings.extraMicPriceDiamonds).put("p_rooms_enabled",settings.roomsEnabled).put("p_gifts_enabled",settings.giftsEnabled)); Unit
    }

    fun adminSetVoiceRoomTier(session: StudentSession, capacity:Int, diamonds:Int, active:Boolean): Result<Unit> = runCatching {
        rpcRaw(session,"student_voice_room_admin_tier_v24",JSONObject().put("p_capacity",capacity).put("p_diamonds",diamonds).put("p_active",active)); Unit
    }

    fun voiceRoomCapacityTiers(session: StudentSession): Result<List<VoiceRoomCapacityTier>> = runCatching {
        val arr=getArray(session,"student_voice_room_capacity_tiers?select=capacity,diamonds&is_active=eq.true&order=capacity.asc")
        buildList { for(i in 0 until arr.length()){ val o=arr.getJSONObject(i); add(VoiceRoomCapacityTier(o.optInt("capacity"),o.optInt("diamonds"))) } }
    }

    fun voiceRoomGiftPacks(session: StudentSession): Result<List<VoiceRoomGiftPack>> = runCatching {
        val arr=getArray(session,"student_voice_room_gift_packs?select=id,name,diamonds,icon_key,sort_order&is_active=eq.true&order=sort_order.asc")
        buildList { for(i in 0 until arr.length()){ val o=arr.getJSONObject(i); add(VoiceRoomGiftPack(o.optString("id"),o.optString("name"),o.optInt("diamonds"),o.optString("icon_key","gift"),o.optInt("sort_order"))) } }
    }

    fun joinVoiceRoom(session: StudentSession, roomId: String): Result<Unit> = runCatching {
        rpcRaw(session,"student_voice_room_join_v24",JSONObject().put("p_room_id",roomId)); Unit
    }

    fun leaveVoiceRoom(session: StudentSession, roomId: String): Result<Unit> = runCatching {
        // v27 explicitly clears any microphone slot before leaving. Fall back to the legacy RPC
        // only on deployments where the v27 migration has not been applied yet.
        runCatching { rpcRaw(session,"student_voice_room_leave_v27",JSONObject().put("p_room_id",roomId)) }
            .getOrElse { rpcRaw(session,"student_voice_room_leave_v24",JSONObject().put("p_room_id",roomId)) }
        Unit
    }

    fun requestVoiceMic(session: StudentSession, roomId: String, slot: Int): Result<Unit> = runCatching {
        rpcRaw(session,"student_voice_room_request_mic_v25",JSONObject().put("p_room_id",roomId).put("p_slot",slot)); Unit
    }

    fun unlockVoiceMic(session: StudentSession, roomId: String): Result<Int> = runCatching {
        val raw=rpcRaw(session,"student_voice_room_unlock_mic_v25",JSONObject().put("p_room_id",roomId))
        val o=parseObjectFromRpc(raw); o.optInt("unlocked_mics",5)
    }

    fun toggleSavedVoiceRoom(session: StudentSession, roomId: String, save: Boolean): Result<Unit> = runCatching {
        rpcRaw(session,"student_voice_room_save_v25",JSONObject().put("p_room_id",roomId).put("p_save",save)); Unit
    }

    fun voiceRoomFeed(session: StudentSession, roomId: String): Result<List<VoiceRoomFeedItem>> = runCatching {
        val raw=rpcRaw(session,"student_voice_room_feed_v26",JSONObject().put("p_room_id",roomId).put("p_limit",80))
        val arr=if(raw.isBlank()) JSONArray() else JSONArray(raw)
        buildList {
            for(i in 0 until arr.length()){
                val o=arr.getJSONObject(i)
                val rx=o.optJSONObject("reactions")
                val reactionMap=buildMap<String,Int>{
                    if(rx!=null){ val keys=rx.keys(); while(keys.hasNext()){ val k=keys.next(); put(k,rx.optInt(k,0)) } }
                }
                add(VoiceRoomFeedItem(
                    id=o.optString("id"),kind=o.optString("kind"),userId=o.optString("user_id"),userName=o.optString("user_name","مستخدم"),
                    targetUserId=o.optString("target_user_id").takeIf{it.isNotBlank()&&it!="null"},
                    targetName=o.optString("target_name").takeIf{it.isNotBlank()&&it!="null"},message=o.optString("message"),
                    giftEmoji=o.optString("gift_emoji").takeIf{it.isNotBlank()&&it!="null"},createdAt=o.optString("created_at"),
                    replyToId=o.optString("reply_to_id").takeIf{it.isNotBlank()&&it!="null"},
                    replyToName=o.optString("reply_to_name").takeIf{it.isNotBlank()&&it!="null"},
                    replyToMessage=o.optString("reply_to_message").takeIf{it.isNotBlank()&&it!="null"},
                    reactions=reactionMap,myReaction=o.optString("my_reaction").takeIf{it.isNotBlank()&&it!="null"}
                ))
            }
        }
    }

    fun sendVoiceRoomMessage(session: StudentSession, roomId: String, message: String, replyToId: String? = null): Result<Unit> = runCatching {
        rpcRaw(session,"student_voice_room_message_v26",JSONObject().put("p_room_id",roomId).put("p_message",message.trim()).put("p_reply_to_id",replyToId ?: JSONObject.NULL)); Unit
    }

    fun reactVoiceRoomMessage(session: StudentSession, roomId: String, feedId: String, reaction: String): Result<Unit> = runCatching {
        rpcRaw(session,"student_voice_room_react_v26",JSONObject().put("p_room_id",roomId).put("p_feed_id",feedId).put("p_reaction",reaction)); Unit
    }

    fun voiceRoomBackgrounds(session: StudentSession): Result<List<VoiceRoomBackground>> = runCatching {
        val raw=rpcRaw(session,"student_voice_room_backgrounds_v25",JSONObject())
        val arr=if(raw.isBlank()) JSONArray() else JSONArray(raw)
        buildList { for(i in 0 until arr.length()){ val o=arr.getJSONObject(i); add(VoiceRoomBackground(o.optString("id"),o.optString("name"),o.optString("image_url"),o.optInt("diamonds",0),o.optBoolean("is_owned",false),o.optBoolean("is_active",true))) } }
    }

    fun purchaseVoiceRoomBackground(session: StudentSession, backgroundId: String): Result<Unit> = runCatching {
        rpcRaw(session,"student_voice_room_background_purchase_v25",JSONObject().put("p_background_id",backgroundId)); Unit
    }

    fun applyVoiceRoomBackground(session: StudentSession, roomId: String, backgroundId: String?): Result<Unit> = runCatching {
        rpcRaw(session,"student_voice_room_background_apply_v25",JSONObject().put("p_room_id",roomId).put("p_background_id",backgroundId ?: JSONObject.NULL)); Unit
    }

    fun applyCustomVoiceRoomBackground(session: StudentSession, roomId: String, imageUrl: String?): Result<Unit> = runCatching {
        rpcRaw(session,"student_voice_room_background_custom_v26",JSONObject().put("p_room_id",roomId).put("p_image_url",imageUrl ?: JSONObject.NULL)); Unit
    }

    fun adminAddVoiceRoomBackground(session: StudentSession, name: String, imageUrl: String, diamonds: Int, active: Boolean=true): Result<Unit> = runCatching {
        rpcRaw(session,"student_voice_room_background_admin_upsert_v25",JSONObject().put("p_id",JSONObject.NULL).put("p_name",name.trim()).put("p_image_url",imageUrl).put("p_diamonds",diamonds).put("p_active",active)); Unit
    }

    fun setVoiceMemberMic(session: StudentSession, roomId: String, userId: String, allow: Boolean): Result<Unit> = runCatching {
        rpcRaw(session,"student_voice_room_set_mic_v25",JSONObject().put("p_room_id",roomId).put("p_user_id",userId).put("p_allow",allow)); Unit
    }

    fun manageVoiceRoomMember(session: StudentSession, roomId: String, userId: String, action: String, reason: String = ""): Result<Unit> = runCatching {
        rpcRaw(
            session,
            "student_voice_room_manage_member_v28",
            JSONObject()
                .put("p_room_id", roomId)
                .put("p_user_id", userId)
                .put("p_action", action)
                .put("p_reason", reason.trim())
        )
        Unit
    }

    fun upgradeVoiceRoom(session: StudentSession, roomId: String, targetCapacity: Int): Result<Unit> = runCatching {
        rpcRaw(session,"student_voice_room_upgrade_v24",JSONObject().put("p_room_id",roomId).put("p_target_capacity",targetCapacity)); Unit
    }

    fun sendVoiceRoomGift(session: StudentSession, roomId: String, packId: String, recipientId: String?): Result<Unit> = runCatching {
        rpcRaw(session,"student_voice_room_send_gift_v26",JSONObject().put("p_room_id",roomId).put("p_pack_id",packId).put("p_recipient_id",recipientId ?: JSONObject.NULL)); Unit
    }

    fun voiceRoomToken(session: StudentSession, roomId: String, studyRoom: Boolean = false): Result<VoiceRoomToken> = runCatching {
        val body=JSONObject().put("room_id",roomId).put("action",if(studyRoom) "study_token" else "token").toString()
        val request=Request.Builder()
            .url("${StudentConfig.SUPABASE_URL}/functions/v1/livekit-room-token")
            .header("apikey",StudentConfig.SUPABASE_KEY)
            .header("Authorization","Bearer ${session.accessToken}")
            .post(body.toRequestBody(jsonType)).build()
        client.newCall(request).execute().use { response ->
            val raw=response.body?.string().orEmpty()
            if(!response.isSuccessful) throw IllegalStateException(errorMessage(raw,response.code))
            val o=JSONObject(raw)
            VoiceRoomToken(o.getString("url"),o.getString("token"),o.optBoolean("can_publish",false),o.optString("room_role","listener"))
        }
    }

    fun moderatePublicMedia(
        session: StudentSession,
        mediaUrl: String,
        mediaType: String,
        text: String = "",
        previewUrls: List<String> = emptyList()
    ): Result<String> = runCatching {
        val payload = JSONObject()
            .put("media_url", mediaUrl)
            .put("media_type", mediaType)
            .put("text", text.take(1000))
            .put("preview_urls", JSONArray(previewUrls))
            .toString()
        val request = Request.Builder()
            .url("${StudentConfig.SUPABASE_URL}/functions/v1/moderate-public-media")
            .header("apikey", StudentConfig.SUPABASE_KEY)
            .header("Authorization", "Bearer ${session.accessToken}")
            .post(payload.toRequestBody(jsonType))
            .build()
        client.newCall(request).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            if (!response.isSuccessful) throw IllegalStateException(errorMessage(raw, response.code))
            JSONObject(raw).optString("status", "review")
        }
    }

    // Chat refreshes are deliberately bounded. Do not shorten timeouts for unrelated features.
    private fun chatGetArray(session: StudentSession, path: String): JSONArray {
        val raw = requestJson(session, path, "GET", null, null, timeoutSeconds=10L)
        return if (raw.isBlank()) JSONArray() else JSONArray(raw)
    }

    private fun chatRpcArray(session: StudentSession, name: String, args: JSONObject): JSONArray {
        val raw = requestJson(session, "rpc/$name", "POST", args, null, timeoutSeconds=10L).trim()
        if (raw.isBlank() || raw == "null") return JSONArray()
        return when (raw.firstOrNull()) {
            '[' -> JSONArray(raw)
            '{' -> JSONArray().put(JSONObject(raw))
            else -> error("استجابة غير صالحة من خدمة الرسائل.")
        }
    }

    private fun chatRpcRaw(session: StudentSession, name: String, args: JSONObject): String =
        requestJson(session, "rpc/$name", "POST", args, null, timeoutSeconds=15L, allowRetryOnConnectionFailure=false)

    // Small user-scoped, short-lived display cache avoids refetching the same
    // peer profiles on every chat poll; no cache lock is held across HTTP.
    private data class TimedChatProfile(val fetchedMs: Long,val profile: StudentProfile)
    private val chatProfiles=LinkedHashMap<Pair<String,String>,TimedChatProfile>()
    private fun chatProfileMap(session: StudentSession,ids: List<String>): Map<String,StudentProfile> {
        val distinctIds=ids.distinct().filter{runCatching{java.util.UUID.fromString(it)}.isSuccess}
        val now=System.nanoTime()/1_000_000L
        val result=mutableMapOf<String,StudentProfile>()
        synchronized(chatProfiles) {
            distinctIds.forEach { id ->
                val entry=chatProfiles[session.userId to id]
                if(entry!=null&&now-entry.fetchedMs in 0L..30000L)result[id]=entry.profile
            }
        }
        distinctIds.filterNot{it in result}.chunked(80).forEach{batch->
            runCatching{
                val arr=chatGetArray(session,"profiles?select=id,full_name,display_name,username,role,avatar_url,profile_frame_url,is_verified,verification_color,last_active_at&id=in.(${batch.joinToString(",")})")
                val fetched=buildList{for(i in 0 until arr.length())add(parseProfile(arr.getJSONObject(i),""))}
                synchronized(chatProfiles){
                    fetched.forEach{p->
                        if(p.id in batch){
                            result[p.id]=p
                            chatProfiles[session.userId to p.id]=TimedChatProfile(System.nanoTime()/1_000_000L,p)
                        }
                    }
                    while(chatProfiles.size>400)chatProfiles.remove(chatProfiles.keys.first())
                }
            }
        }
        return result
    }

    private fun getArray(session: StudentSession, path: String): JSONArray {
        val raw = requestJson(session, path, "GET", null, null)
        return if (raw.isBlank()) JSONArray() else JSONArray(raw)
    }

    private fun rpcArray(session: StudentSession, name: String, args: JSONObject): JSONArray {
        val raw = rpcRaw(session, name, args).trim()
        if (raw.isBlank() || raw == "null") return JSONArray()
        return when (raw.firstOrNull()) {
            '[' -> JSONArray(raw)
            '{' -> JSONArray().put(JSONObject(raw))
            else -> JSONArray()
        }
    }

    private fun rpcRaw(session: StudentSession, name: String, args: JSONObject): String =
        requestJson(session, "rpc/$name", "POST", args, null)

    private fun requestJson(
        session: StudentSession,
        path: String,
        method: String,
        body: JSONObject?,
        prefer: String?,
        timeoutSeconds: Long? = null,
        allowRetryOnConnectionFailure: Boolean = true
    ): String {
        val builder = Request.Builder()
            .url("${StudentConfig.SUPABASE_URL}/rest/v1/$path")
            .header("apikey", StudentConfig.SUPABASE_KEY)
            .header("Authorization", "Bearer ${session.accessToken}")
        if (!prefer.isNullOrBlank()) builder.header("Prefer", prefer)
        when (method) {
            "GET" -> builder.get()
            "POST" -> builder.post((body ?: JSONObject()).toString().toRequestBody(jsonType))
            "PATCH" -> builder.patch((body ?: JSONObject()).toString().toRequestBody(jsonType))
            "DELETE" -> builder.delete()
            else -> error("Unsupported HTTP method")
        }
        val networkClient=if(allowRetryOnConnectionFailure) client else client.newBuilder().retryOnConnectionFailure(false).build()
        val call=networkClient.newCall(builder.build())
        timeoutSeconds?.let { call.timeout().timeout(it,TimeUnit.SECONDS) }
        call.execute().use { response ->
            val raw = response.body?.string().orEmpty()
            if (!response.isSuccessful) throw IllegalStateException(errorMessage(raw, response.code))
            return raw
        }
    }

    private fun executeAuth(request: Request): StudentSession {
        client.newCall(request).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            if (!response.isSuccessful) throw IllegalStateException(errorMessage(raw, response.code))
            return sessionFrom(JSONObject(raw))
        }
    }

    private fun sessionFrom(root: JSONObject): StudentSession {
        val user = root.optJSONObject("user") ?: throw IllegalStateException("بيانات المستخدم غير مكتملة.")
        return StudentSession(
            accessToken = root.getString("access_token"),
            refreshToken = root.getString("refresh_token"),
            userId = user.getString("id"),
            email = user.optString("email", "")
        )
    }

    private fun parseIdFromRpc(rawValue: String): String {
        val raw = rawValue.trim()
        if (raw.isBlank() || raw == "null") return ""
        if (raw.startsWith("\"")) return raw.trim('"')
        return runCatching {
            val o = parseObjectFromRpc(raw)
            first(o, "id", "conversation_id", "order_id", "result")
        }.getOrDefault(raw)
    }

    private fun parseObjectFromRpc(rawValue: String): JSONObject {
        val raw = rawValue.trim()
        if (raw.startsWith("[")) {
            val a = JSONArray(raw)
            return if (a.length() > 0 && a.opt(0) is JSONObject) a.getJSONObject(0) else JSONObject()
        }
        if (raw.startsWith("{")) return JSONObject(raw)
        return JSONObject()
    }

    private fun nullable(o: JSONObject, key: String): String? =
        if (!o.has(key) || o.isNull(key)) null else o.optString(key).takeIf { it.isNotBlank() && it != "null" }

    private fun first(o: JSONObject, vararg keys: String): String {
        keys.forEach { key ->
            if (o.has(key) && !o.isNull(key)) {
                val value = o.optString(key, "")
                if (value.isNotBlank() && value != "null") return value
            }
        }
        return ""
    }

    private fun nullableFirst(o: JSONObject, vararg keys: String): String? = first(o, *keys).takeIf { it.isNotBlank() }

    private fun intFirst(o: JSONObject, vararg keys: String): Int {
        keys.forEach { if (o.has(it) && !o.isNull(it)) return o.optInt(it, 0) }
        return 0
    }

    private fun doubleFirst(o: JSONObject, vararg keys: String): Double {
        keys.forEach { if (o.has(it) && !o.isNull(it)) return o.optDouble(it, 0.0) }
        return 0.0
    }

    private fun boolFirst(o: JSONObject, vararg keys: String, default: Boolean): Boolean {
        keys.forEach { if (o.has(it) && !o.isNull(it)) return o.optBoolean(it, default) }
        return default
    }

    private fun errorMessage(raw: String, code: Int): String = try {
        val o = JSONObject(raw)
        o.optString("msg").ifBlank { o.optString("message") }.ifBlank { o.optString("error_description") }
            .ifBlank { o.optString("hint") }.ifBlank { "تعذر إكمال العملية ($code)." }
    } catch (_: Exception) {
        "تعذر إكمال العملية ($code)."
    }
}

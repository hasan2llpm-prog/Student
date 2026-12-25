package com.student.app

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.lifecycle.lifecycleScope
import com.google.firebase.messaging.FirebaseMessaging
import com.student.core.data.*
import com.student.feature.auth.AuthScreen
import com.student.feature.auth.ResetPasswordScreen
import com.student.feature.home.HomeScreen
import com.student.feature.home.LocalStudentAdminLiveEvents
import com.student.feature.home.rememberStudentAdminLiveEvents
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class MainActivity : ComponentActivity() {
    private val api = SupabaseApi()
    private val sharedBeta: Boolean get() = packageName.endsWith(".beta")
    private var pendingDestination by mutableStateOf<String?>(null)
    private var pendingRecoveryToken by mutableStateOf<String?>(null)
    private var pendingOAuthTokens by mutableStateOf<Pair<String, String>?>(null)
    private lateinit var store: SessionStore
    private lateinit var offline: OfflineStore

    private val notificationPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

    private fun destinationFromIntent(intent: Intent?): String? {
        if (intent == null) return null
        if (StudentLegacyNotificationCleanup.shouldIgnoreIntent(intent)) return null
        if (intent.getStringExtra("student_destination") in setOf("update_ready", "update_downloading")) return null
        val data = intent.data
        if (data?.scheme == "student") {
            val id = data.pathSegments.firstOrNull().orEmpty()
            when (data.host.orEmpty().lowercase()) {
                "post" -> if (id.isNotBlank()) return "post/$id"
                "reel" -> if (id.isNotBlank()) return "reel/$id"
                "story" -> if(id.isNotBlank()) return "story/$id"
                "message","chat" -> if(id.isNotBlank()) return "message/$id"
                "profile" -> if (id.isNotBlank()) return "profile/$id"
                "room" -> if (id.isNotBlank()) return "room/$id"
            }
        }
        val meta = runCatching { org.json.JSONObject(intent.getStringExtra("metadata") ?: intent.getStringExtra("student_metadata") ?: "") }.getOrNull()
        val metaTarget = meta?.let { m ->
            val post=m.optString("post_id");val comment=m.optString("comment_id")
            val t=m.optString("target_type");val id=m.optString("target_id")
            when {
                post.isNotBlank() -> "post/$post"+if(comment.isNotBlank())"/comment/$comment" else ""
                m.optString("story_id").isNotBlank() -> "story/${m.optString("story_id")}"
                m.optString("conversation_id").isNotBlank() -> "message/${m.optString("conversation_id")}"
                t.isNotBlank() && id.isNotBlank() -> "$t/$id"
                else -> null
            }
        }
        return intent.getStringExtra("student_destination")?.takeIf { it.isNotBlank() }
            ?: intent.getStringExtra("link")?.takeIf { it.isNotBlank() }
            ?: intent.getStringExtra("student_link")?.takeIf { it.isNotBlank() }
            ?: metaTarget
            ?: intent.getStringExtra("kind")?.takeIf { it.isNotBlank() }
            ?: intent.getStringExtra("student_kind")?.takeIf { it.isNotBlank() }
            ?: intent.getStringExtra("notification_id")?.takeIf { it.isNotBlank() }?.let { "notifications/$it" }
    }

    private fun recoveryTokenFromIntent(intent: Intent?): String? {
        val data = intent?.data ?: return null
        if (data.scheme != "student" || data.host != "reset-password") return null

        fun fromUri(uri: Uri): String? = uri.getQueryParameter("access_token")?.takeIf { it.isNotBlank() }

        fromUri(data)?.let { return it }
        val fragment = data.fragment.orEmpty()
        if (fragment.isNotBlank()) {
            val fragmentUri = Uri.parse("student://recovery?$fragment")
            val type = fragmentUri.getQueryParameter("type")
            if (type == null || type == "recovery") {
                fromUri(fragmentUri)?.let { return it }
            }
        }
        return null
    }

    private fun captureRecoveryIntent(intent: Intent?) {
        recoveryTokenFromIntent(intent)?.let { pendingRecoveryToken = it }
    }

    private fun oauthTokensFromIntent(intent: Intent?): Pair<String, String>? {
        val data = intent?.data ?: return null
        if (data.scheme != "student" || data.host != "oauth-callback") return null
        fun read(uri: Uri): Pair<String, String>? {
            val access = uri.getQueryParameter("access_token").orEmpty()
            val refresh = uri.getQueryParameter("refresh_token").orEmpty()
            return access.takeIf { it.isNotBlank() }?.let { a ->
                refresh.takeIf { it.isNotBlank() }?.let { a to it }
            }
        }
        read(data)?.let { return it }
        val fragment = data.fragment.orEmpty()
        return if (fragment.isBlank()) null else read(Uri.parse("student://oauth?$fragment"))
    }

    private fun captureOAuthIntent(intent: Intent?) {
        oauthTokensFromIntent(intent)?.let { pendingOAuthTokens = it }
    }

    /** The ready notification opens the verified, already downloaded APK installer. */
    private fun installReadyUpdateFromIntent(incoming: Intent?) {
        if (sharedBeta || incoming?.getStringExtra("student_destination") != "update_ready") return
        lifecycleScope.launch {
            kotlinx.coroutines.delay(350)
            val ready = StudentUpdateManager.infoFromPrefs(this@MainActivity) ?: return@launch
            if (withContext(Dispatchers.IO) { StudentUpdateManager.status(this@MainActivity, ready) } == UpdateDownloadStatus.READY) {
                StudentUpdateManager.install(this@MainActivity, ready)
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        StudentLegacyNotificationCleanup.run(this)
        store = SessionStore(this)
        offline = OfflineStore(this)
        pendingDestination = destinationFromIntent(intent)
        captureRecoveryIntent(intent)
        captureOAuthIntent(intent)
        installReadyUpdateFromIntent(intent)
        if (!sharedBeta) {
            FirebaseMessaging.getInstance().isAutoInitEnabled = true
            if (Build.VERSION.SDK_INT >= 33) notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
        setContent {
            StudentTheme {
                // Reserve the IME inset at the app root; scrollable forms can keep focused fields visible.
                Surface(Modifier.fillMaxSize().imePadding(), color = MaterialTheme.colorScheme.background) {
                    if (sharedBeta) {
                        androidx.compose.foundation.layout.Column {
                            androidx.compose.material3.Text(
                                "نسخة Beta تجريبية: بيانات الحساب والرسائل مشتركة مع الأصلية. الإدارة والمدفوعات والتحديثات والإشعارات الآلية معطّلة.",
                                modifier = Modifier,
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.error
                            )
                            StudentRoot()
                        }
                    } else StudentRoot()
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        pendingDestination = destinationFromIntent(intent)
        captureRecoveryIntent(intent)
        captureOAuthIntent(intent)
        installReadyUpdateFromIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        val current = if (::store.isInitialized) store.load() else null
        if (current != null) {
            registerPush(current)
            lifecycleScope.launch(Dispatchers.IO) { api.markActive(current) }
        }
    }

    @Composable
    private fun StudentRoot() {
        val scope = rememberCoroutineScope()
        var session by remember { mutableStateOf<StudentSession?>(store.load()) }
        var profile by remember { mutableStateOf(offline.loadProfile()?.takeIf { it.id == session?.userId }) }
        var profileCheckedUser by remember { mutableStateOf<String?>(null) }
        val appVersionForDiagnostics = remember { runCatching { packageManager.getPackageInfo(packageName, 0).versionName }.getOrNull()?.takeIf { Regex("[0-9]+\\.[0-9]+\\.[0-9]+(?:[-+][A-Za-z0-9.-]+)?").matches(it) } ?: "0.0.0" }
        val adminLive = if (sharedBeta) null else session?.let { rememberStudentAdminLiveEvents(api, it, appVersionForDiagnostics) }
        var busy by remember { mutableStateOf(false) }
        var message by remember { mutableStateOf<String?>(null) }
        var offlineMode by remember { mutableStateOf(false) }
        var updateChecked by remember { mutableStateOf(sharedBeta) }
        var forcedUpdate by remember { mutableStateOf<ForcedUpdateInfo?>(null) }
        var downloadedUpdate by remember { mutableStateOf<ForcedUpdateInfo?>(null) }

        LaunchedEffect(Unit) {
            if (sharedBeta) return@LaunchedEffect
            val prefs = getSharedPreferences("student_update_gate", MODE_PRIVATE)
            val runtime = withContext(Dispatchers.IO) { api.runtimeUpdateConfig() }.getOrNull()
            val remote = if (runtime == null) withContext(Dispatchers.IO) { api.nativeRemoteConfig() }.getOrNull() else null
            val force: Boolean
            val minimum: Int
            val latest: Int
            val url: String
            val updateMessage: String
            if (runtime != null) {
                force = runtime.forceUpdate
                minimum = runtime.minimumVersionCode
                latest = runtime.latestVersionCode
                url = runtime.apkUrl
                updateMessage = runtime.message.ifBlank { "يتوفر تحديث ضروري لمتابعة استخدام Student." }
                prefs.edit()
                    .putBoolean("force", force)
                    .putInt("minimum", minimum)
                    .putInt("latest", latest)
                    .putString("url", url)
                    .putString("message", updateMessage)
                    .apply()
            } else if (remote != null) {
                force = remote.bool("update.force_update", false)
                minimum = remote.int("update.minimum_version_code", 0, 0, 1000000)
                latest = remote.int("update.latest_version_code", minimum, 0, 1000000)
                url = remote.string("update.apk_url", "")
                updateMessage = remote.string("update.message", "يتوفر تحديث ضروري لمتابعة استخدام Student.")
                prefs.edit()
                    .putBoolean("force", force)
                    .putInt("minimum", minimum)
                    .putInt("latest", latest)
                    .putString("url", url)
                    .putString("message", updateMessage)
                    .apply()
            } else {
                force = prefs.getBoolean("force", false)
                minimum = prefs.getInt("minimum", 0)
                latest = prefs.getInt("latest", minimum)
                url = prefs.getString("url", "").orEmpty()
                updateMessage = prefs.getString("message", "يتوفر تحديث ضروري لمتابعة استخدام Student.").orEmpty()
            }
            val currentVersionCode = runCatching {
                val packageInfo = packageManager.getPackageInfo(packageName, 0)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    packageInfo.longVersionCode.toInt()
                } else {
                    @Suppress("DEPRECATION")
                    packageInfo.versionCode
                }
            }.getOrDefault(0)
            if (force && currentVersionCode < minimum) {
                // Show true download progress immediately; the OS keeps the same download across interruptions.
                forcedUpdate = ForcedUpdateInfo(minimum, latest, url, updateMessage)
            } else if (latest > currentVersionCode && url.isNotBlank()) {
                val info = ForcedUpdateInfo(minimum, latest, url, updateMessage)
                val downloadId = withContext(Dispatchers.IO) {
                    runCatching { StudentUpdateManager.ensureDownload(this@MainActivity, info) }.getOrNull()
                }
                var state = withContext(Dispatchers.IO) { StudentUpdateManager.status(this@MainActivity, info) }
                when (state) {
                    UpdateDownloadStatus.READY -> {
                        StudentUpdateManager.notifyReadyOnce(this@MainActivity, info)
                        if (force && currentVersionCode < minimum) downloadedUpdate = info
                    }
                    UpdateDownloadStatus.FAILED -> if (force && currentVersionCode < minimum) forcedUpdate = info
                    else -> Unit
                }
                // The app remains usable while the APK downloads quietly. As soon as the
                // download completes, installation becomes the only available path.
                if (downloadId != null && state == UpdateDownloadStatus.DOWNLOADING) {
                    scope.launch {
                        while (true) {
                            kotlinx.coroutines.delay(1200)
                            state = withContext(Dispatchers.IO) { StudentUpdateManager.status(this@MainActivity, info) }
                            when (state) {
                                UpdateDownloadStatus.READY -> {
                                    StudentUpdateManager.notifyReadyOnce(this@MainActivity, info)
                                    if (force && currentVersionCode < minimum) downloadedUpdate = info
                                    break
                                }
                                UpdateDownloadStatus.FAILED -> {
                                    if (force && currentVersionCode < minimum) forcedUpdate = info
                                    break
                                }
                                else -> Unit
                            }
                        }
                    }
                }
            }
            updateChecked = true
        }

        LaunchedEffect(Unit) {
            if (sharedBeta) return@LaunchedEffect
            while(true){
                kotlinx.coroutines.delay(30_000L)
                val runtime=withContext(Dispatchers.IO){api.runtimeUpdateConfig()}.getOrNull()?:continue
                val installed=runCatching {
                    val info=packageManager.getPackageInfo(packageName,0)
                    if(Build.VERSION.SDK_INT>=Build.VERSION_CODES.P)info.longVersionCode.toInt() else info.versionCode
                }.getOrDefault(0)
                if(installed>0 && runtime.forceUpdate && installed<runtime.minimumVersionCode){
                    val info=ForcedUpdateInfo(runtime.minimumVersionCode,runtime.latestVersionCode,runtime.apkUrl,runtime.message)
                    forcedUpdate=info
                    break
                }
            }
        }

        if (!updateChecked) {
            Surface(Modifier.fillMaxSize()) {
                androidx.compose.foundation.layout.Box(Modifier.fillMaxSize(), contentAlignment = androidx.compose.ui.Alignment.Center) {
                    androidx.compose.material3.CircularProgressIndicator()
                }
            }
            return
        }
        downloadedUpdate?.let {
            DownloadedUpdateScreen(it)
            return
        }
        forcedUpdate?.let {
            ForcedUpdateScreen(it)
            return
        }

        LaunchedEffect(pendingOAuthTokens) {
            val tokens = pendingOAuthTokens ?: return@LaunchedEffect
            pendingOAuthTokens = null
            busy = true
            message = null
            withContext(Dispatchers.IO) { api.sessionFromOAuthTokens(tokens.first, tokens.second) }
                .onSuccess {
                    store.save(it)
                    session = it
                    message = "تم تسجيل الدخول بحساب Google."
                }
                .onFailure { message = it.message ?: "تعذر إكمال تسجيل الدخول بحساب Google." }
            busy = false
        }

        LaunchedEffect(message) { if (message != null && !offlineMode) { kotlinx.coroutines.delay(3000); message = null } }

        fun loadProfile(current: StudentSession) {
            scope.launch {
                busy = true
                val pair = withContext(Dispatchers.IO) {
                    var active = current
                    var result = api.profile(active)
                    if (result.isFailure && active.refreshToken.isNotBlank()) {
                        api.refresh(active.refreshToken).getOrNull()?.let { fresh ->
                            active = fresh
                            result = api.profile(fresh)
                        }
                    }
                    active to result
                }
                // A completed old request must not revive a signed-out or banned session.
                if (session?.accessToken != current.accessToken) return@launch
                if (pair.first.accessToken != current.accessToken) store.save(pair.first)
                session = pair.first
                val freshProfile = pair.second.getOrNull()
                if (freshProfile != null) {
                    profile = freshProfile
                    offline.saveProfile(freshProfile)
                    offlineMode = false
                    val flushed = withContext(Dispatchers.IO) { offline.flushPending(api, pair.first) }
                    message = if (flushed > 0) "تمت مزامنة $flushed عملية محفوظة من وضع Offline." else null
                } else {
                    val cached = offline.loadProfile()?.takeIf { it.id == current.userId }
                    if (cached != null) {
                        profile = cached
                        offlineMode = true
                        message = "وضع Offline: نعرض آخر بيانات محفوظة."
                    } else {
                        message = pair.second.exceptionOrNull()?.message ?: "تعذر تحميل الحساب."
                    }
                }
                profileCheckedUser = current.userId
                busy = false
                registerPush(session ?: current)
            }
        }

        LaunchedEffect(session?.accessToken) {
            session?.let { loadProfile(it) }
        }
        // This signed client can decode private chat references. Register in the
        // background at session startup so peers need not first open Messages.
        // Server authorization, participant readiness and object RLS remain authoritative.
        LaunchedEffect(session?.accessToken) {
            val active=session ?: return@LaunchedEffect
            repeat(3){
                if(withContext(Dispatchers.IO){api.registerPrivateChatMedia(active)}.isSuccess)return@LaunchedEffect
                if(it<2)kotlinx.coroutines.delay(30000L)
            }
        }
        LaunchedEffect(session?.accessToken, adminLive?.accountRevision) {
            val active = session ?: return@LaunchedEffect
            val status = withContext(Dispatchers.IO) { api.adminClientAccountStatus(active) }
            if (session?.accessToken != active.accessToken) return@LaunchedEffect
            status.onSuccess { confirmed ->
                if (confirmed.banned) {
                    store.clear()
                    offline.clear()
                    profile = null
                    profileCheckedUser = null
                    pendingDestination = null
                    session = null
                    offlineMode = false
                    busy = false
                    message = "هذا الحساب محظور حاليًا من الإدارة."
                } else if (confirmed.identityLockKnown) {
                    val local = profile
                    if (local?.id == active.userId && local.identityLockedUntil != confirmed.identityLockedUntil &&
                        (!local.hasRequiredIdentity || !local.requiresIdentityV2 || confirmed.identityLockedUntil != null)) {
                        // Do not send a profile mutation; the server has already
                        // authorized the new expiration. Only update local UI.
                        val updated = local.copy(identityLockedUntil = confirmed.identityLockedUntil)
                        profile = updated
                        offline.saveProfile(updated)
                    }
                }
            }.onFailure {
                adminLive?.reportFailure(api, active, "ACCOUNT_STATUS_FAILED", "account")
            }
        }
        DisposableEffect(session?.accessToken) {
            val current = session
            val observer = if (current != null) api.observeOwnProfile(current) {
                scope.launch {
                    withContext(Dispatchers.IO) { api.profile(current) }.onSuccess { fresh ->
                        if (session?.accessToken == current.accessToken) {
                            profile = fresh
                            offline.saveProfile(fresh)
                        }
                    }
                }
            } else null
            onDispose { observer?.close() }
        }

        val recoveryToken = pendingRecoveryToken
        if (recoveryToken != null) {
            ResetPasswordScreen(
                busy = busy,
                message = message,
                onSave = { newPassword ->
                    scope.launch {
                        busy = true
                        message = null
                        val result = withContext(Dispatchers.IO) {
                            api.updateRecoveredPassword(recoveryToken, newPassword)
                        }
                        result.onSuccess {
                            store.clear()
                            offline.clear()
                            session = null
                            profile = null
                            pendingRecoveryToken = null
                            offlineMode = false
                            message = "تم تغيير كلمة المرور. سجّل الدخول بكلمة المرور الجديدة."
                        }.onFailure {
                            message = it.message ?: "تعذر تغيير كلمة المرور. اطلب رابط استعادة جديدًا."
                        }
                        busy = false
                    }
                },
                onCancel = {
                    if (!busy) {
                        pendingRecoveryToken = null
                        message = null
                    }
                }
            )
        } else if (session == null) {
            AuthScreen(
                busy = busy,
                message = message,
                onLogin = { email, password ->
                    scope.launch {
                        busy = true
                        message = null
                        val result = withContext(Dispatchers.IO) { api.login(email, password) }
                        result.onSuccess {
                            store.save(it)
                            session = it
                        }.onFailure { message = it.message ?: "تعذر تسجيل الدخول." }
                        busy = false
                    }
                },
                onRegister = { name, email, password, requestedRole ->
                    if (sharedBeta) { message = "إنشاء الحساب من النسخة الأصلية، ثم سجّل الدخول هنا." }
                    else scope.launch {
                        busy = true
                        message = null
                        val result = withContext(Dispatchers.IO) { api.register(name, email, password, requestedRole) }
                        result.onSuccess { created ->
                            if (created == null) message = "تم إنشاء الحساب. أكّد البريد ثم سجّل الدخول."
                            else {
                                store.save(created)
                                session = created
                            }
                        }.onFailure { message = it.message ?: "تعذر إنشاء الحساب." }
                        busy = false
                    }
                },
                onForgotPassword = { email ->
                    if (sharedBeta) { message = "استعد كلمة المرور من النسخة الأصلية." }
                    else scope.launch {
                        busy = true
                        message = null
                        val result = withContext(Dispatchers.IO) { api.sendPasswordRecovery(email) }
                        result.onSuccess {
                            message = "تم إرسال رابط استعادة كلمة المرور إلى بريدك."
                        }.onFailure { message = it.message ?: "تعذر إرسال رسالة الاستعادة." }
                        busy = false
                    }
                }
            )
        } else if (profileCheckedUser != session?.userId || profile?.id != session?.userId) {
            ProfileLoadingGate(busy=busy, message=message, onRetry={session?.let{loadProfile(it)}}, onLogout={
                store.clear();offline.clear();profile=null;session=null;profileCheckedUser=null;message=null
            })
        } else if (profile?.hasRequiredIdentity != true) {
            RequiredProfileScreen(api,session!!,profile!!,onComplete={fresh ->
                profile=fresh;offline.saveProfile(fresh)
            },onLogout={store.clear();offline.clear();profile=null;session=null;profileCheckedUser=null;message=null})
        } else {
            CompositionLocalProvider(LocalStudentAdminLiveEvents provides adminLive) {
            HomeScreen(
                api = api,
                session = session!!,
                profile = profile,
                loadingProfile = busy,
                offlineMode = offlineMode,
                rootMessage = message,
                initialDestination = pendingDestination,
                onInitialDestinationConsumed = { pendingDestination = null },
                onProfileChanged = { fresh ->
                    profile = fresh
                    offline.saveProfile(fresh)
                },
                onRefreshProfile = { session?.let { loadProfile(it) } },
                onLogout = {
                    store.clear()
                    offline.clear()
                    profile = null
                    session = null
                    profileCheckedUser = null
                    message = null
                    offlineMode = false
                },
                onExitApp = { finishAndRemoveTask() }
            )
            }
        }
    }

    private fun registerPush(session: StudentSession) {
        if (sharedBeta) return
        FirebaseMessaging.getInstance().token.addOnSuccessListener { token ->
            getSharedPreferences("student_push", MODE_PRIVATE).edit().putString("fcm_token", token).apply()
            Thread { api.registerPushToken(session, token) }.start()
        }
    }
}

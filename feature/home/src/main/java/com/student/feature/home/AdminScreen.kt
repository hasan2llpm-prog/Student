package com.student.feature.home

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import coil.compose.AsyncImage
import com.student.core.data.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.time.Duration
import java.time.Instant

private enum class NativeAdminSection(val title: String, val icon: ImageVector, val dataKey: String = "") {
    HOME("لوحة التحكم", Icons.Rounded.AdminPanelSettings),
    FEATURES("الميزات والأقسام", Icons.Rounded.Tune),
    USERS("المستخدمون", Icons.Rounded.People, "users"),
    PRODUCTS("المنتجات", Icons.Rounded.Storefront, "products"),
    PACKAGES("باقات الألماس", Icons.Rounded.Diamond, "packages"),
    RECHARGE("الحوالات والشحن", Icons.Rounded.ReceiptLong, "recharge"),
    TASKS("المهام اليومية", Icons.Rounded.Checklist, "tasks"),
    REPORTS("البلاغات والمحتوى", Icons.Rounded.GppGood, "reports"),
    NOTICE("الإشعارات الإدارية", Icons.Rounded.NotificationsActive),
    ERRORS("الأخطاء التقنية", Icons.Rounded.BugReport, "errors"),
    AUDIT("سجل إجراءات الإدارة", Icons.Rounded.History, "audit"),
    CLEANUP("تنظيف الإشعارات", Icons.Rounded.DeleteSweep),
    TEACHERS("طلبات المدرسين", Icons.Rounded.School),
    SUPPORT("التوثيق والدعم", Icons.Rounded.VerifiedUser),
    ADS("الإعلانات", Icons.Rounded.Campaign),
    LEARN("Learn English", Icons.Rounded.Language),
    EDUCATION("المحتوى التعليمي", Icons.Rounded.MenuBook),
    GAME_REWARDS("قواعد مكافآت الألعاب", Icons.Rounded.SportsEsports),
    AI("مراقبة Ask AI", Icons.Rounded.Psychology),
    ROOMS("إدارة الغرف", Icons.Rounded.Groups),
    UPDATE("التحديثات", Icons.Rounded.SystemUpdate)
}

/** The user-facing route stays unchanged; only the administration shell is replaced. */
@Composable
fun AdminScreen(api: SupabaseApi, session: StudentSession, profile: StudentProfile?, onBack: () -> Unit = {}) {
    val gateway = remember(session.accessToken, session.userId) { NativeAdminGateway(session) }
    val owner = LocalLifecycleOwner.current
    val scope = rememberCoroutineScope()
    var started by remember(owner) { mutableStateOf(owner.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) }
    DisposableEffect(owner) {
        val observer = LifecycleEventObserver { _, _ -> started = owner.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED) }
        owner.lifecycle.addObserver(observer)
        onDispose { owner.lifecycle.removeObserver(observer) }
    }
    var section by remember(session.userId) { mutableStateOf(NativeAdminSection.HOME) }
    var authorized by remember(gateway) { mutableStateOf<Boolean?>(null) }
    var authError by remember(gateway) { mutableStateOf<String?>(null) }
    var authRetry by remember { mutableIntStateOf(0) }
    var revision by remember { mutableIntStateOf(0) }
    var reconnect by remember { mutableIntStateOf(0) }
    var message by remember { mutableStateOf<String?>(null) }
    var panelBack by remember { mutableStateOf<(() -> Unit)?>(null) }
    val registerPanelBack: ((() -> Unit)?) -> Unit = remember { { action -> panelBack = action } }
    val changeSignals = remember(gateway) { Channel<Unit>(Channel.CONFLATED) }
    DisposableEffect(changeSignals) { onDispose { changeSignals.close() } }
    LaunchedEffect(gateway, started, authRetry) {
        if (!started) return@LaunchedEffect
        authorized = null; authError = null
        try { authorized = gateway.authorized() }
        catch (ce: CancellationException) { throw ce }
        catch (problem: Throwable) { authError = nativeAdminError(problem) }
    }
    LaunchedEffect(changeSignals) {
        for (ignored in changeSignals) {
            delay(350)
            revision++
        }
    }
    DisposableEffect(api, session.accessToken, started, authorized, reconnect) {
        var job: Job? = null
        var disposed = false
        val socket = if (started && authorized == true) {
            runCatching { api.observeAdminRevision(session, { changeSignals.trySend(Unit) }, {
                scope.launch {
                    if (!disposed && job?.isActive != true) job = scope.launch { delay(5_000); if (!disposed) reconnect++ }
                }
            }) }.getOrNull()
        } else null
        onDispose { disposed = true; job?.cancel(); socket?.close() }
    }
    // Poll fallback remains bounded and stops when the screen is backgrounded.
    LaunchedEffect(started, authorized) {
        if (started && authorized == true) {
            while (true) { delay(25_000); changeSignals.trySend(Unit) }
        }
    }
    fun navigateBack() {
        val action=panelBack
        if(action!=null){action();return}
        if(section==NativeAdminSection.HOME)onBack() else section=NativeAdminSection.HOME
    }
    BackHandler { navigateBack() }

    if (authorized != true) {
        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
            Column(Modifier.fillMaxSize().padding(18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                TextButton(onClick = onBack) { Icon(Icons.Rounded.ArrowBack, null); Text("رجوع") }
                Text("لوحة التحكم", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                when {
                    authError != null -> {
                        Text(authError.orEmpty(), color = MaterialTheme.colorScheme.error)
                        Button(onClick = { authRetry++ }) { Text("إعادة التحقق") }
                    }
                    authorized == false -> Text("هذه الصفحة متاحة فقط لحساب إدارة موثّق بصلاحية فعالة.")
                    else -> LinearProgressIndicator(Modifier.fillMaxWidth())
                }
            }
        }
        return
    }
    val onMessage: (String) -> Unit = { message = it }
    val deny: () -> Unit = { authorized = false; authError = null }
    val refresh: () -> Unit = { revision++ }

    // Preserve the preexisting voice-room control pane and its route. Do not add new room controls.
    if (section == NativeAdminSection.ROOMS) {
        Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).padding(horizontal = 10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { section = NativeAdminSection.HOME }) { Icon(Icons.Rounded.ArrowBack, "العودة للوحة") }
                Text(section.title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            }
            message?.let { Text(it, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(6.dp)) }
            Box(Modifier.weight(1f)) { AdminRoomsControl(api, session, onMessage) }
        }
        return
    }
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl, LocalNativeAdminPanelBack provides registerPanelBack) {
        Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
            Surface(tonalElevation = 2.dp) {
                Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = ::navigateBack) {
                        Icon(Icons.Rounded.ArrowBack, "رجوع")
                    }
                    Column(Modifier.weight(1f)) {
                        Text(section.title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, maxLines = 1)
                        if (section == NativeAdminSection.HOME) Text("صلاحية الإدارة مؤكدة", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
                    }
                    IconButton(onClick = refresh) { Icon(Icons.Rounded.Refresh, "تحديث الصفحة") }
                }
            }
            message?.let {
                Surface(color = MaterialTheme.colorScheme.secondaryContainer, modifier = Modifier.fillMaxWidth()) {
                    Row(Modifier.padding(start = 14.dp, end = 6.dp, top = 3.dp, bottom = 3.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(it, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSecondaryContainer)
                        IconButton(onClick = { message = null }) { Icon(Icons.Rounded.Close, "إخفاء التنبيه") }
                    }
                }
            }
            Box(Modifier.weight(1f).padding(horizontal = 12.dp)) {
                key(section) {
                    when (section) {
                        NativeAdminSection.HOME -> NativeAdminHome { section = it; message = null }
                        NativeAdminSection.FEATURES -> NativeAdminFeatureList(gateway, revision, started, deny, { refresh(); onMessage("تم حفظ إعدادات الميزة.") })
                        NativeAdminSection.NOTICE -> NativeAdminNoticeSection(gateway) { onMessage("تم إرسال الإشعار."); refresh() }
                        NativeAdminSection.CLEANUP -> NativeAdminCleanupSection(gateway) { count -> onMessage("تم حذف " + count + " إشعار مطابق."); refresh() }
                        NativeAdminSection.TEACHERS -> AdminOperationsPane(api, session, onMessage, initialSection = 0, showTabs = false)
                        NativeAdminSection.ADS -> AdminOperationsPane(api, session, onMessage, initialSection = 1, showTabs = false)
                        NativeAdminSection.LEARN -> AdminOperationsPane(api, session, onMessage, initialSection = 2, showTabs = false)
                        NativeAdminSection.EDUCATION -> AdminOperationsPane(api, session, onMessage, initialSection = 3, showTabs = false)
                        NativeAdminSection.SUPPORT -> AdminV14Pane(api, session, onMessage)
                        NativeAdminSection.GAME_REWARDS -> GameRewardAdminPane(api, session)
                        NativeAdminSection.AI -> NativeAdminAiLegacy(api, session, revision, onMessage, refresh)
                        NativeAdminSection.UPDATE -> AdminUpdateControl(api, session, onMessage)
                        else -> NativeAdminRows(section, gateway, api, session, revision, started, deny) {
                            onMessage("تم تنفيذ الإجراء."); refresh()
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun NativeAdminHome(open: (NativeAdminSection) -> Unit) {
    val groups = listOf(
        "الأقسام والحسابات" to listOf(NativeAdminSection.FEATURES, NativeAdminSection.USERS),
        "المتجر والمكافآت" to listOf(NativeAdminSection.PRODUCTS, NativeAdminSection.PACKAGES, NativeAdminSection.RECHARGE, NativeAdminSection.TASKS),
        "الرقابة والتواصل" to listOf(NativeAdminSection.REPORTS, NativeAdminSection.NOTICE, NativeAdminSection.ERRORS, NativeAdminSection.AUDIT, NativeAdminSection.CLEANUP),
        "عمليات إضافية" to listOf(NativeAdminSection.TEACHERS, NativeAdminSection.SUPPORT, NativeAdminSection.ADS, NativeAdminSection.LEARN,
            NativeAdminSection.EDUCATION, NativeAdminSection.GAME_REWARDS, NativeAdminSection.AI, NativeAdminSection.ROOMS, NativeAdminSection.UPDATE)
    )
    BoxWithConstraints {
        val columns = if (maxWidth >= 700.dp) 3 else 2
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            groups.forEach { (heading, entries) ->
                item(key = heading) { Text(heading, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium) }
                entries.chunked(columns).forEachIndexed { i, row ->
                    item(key = heading + i) {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            row.forEach { item ->
                                OutlinedCard(onClick = { open(item) }, modifier = Modifier.weight(1f).heightIn(min = 112.dp),
                                    shape = RoundedCornerShape(16.dp)) {
                                    Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                        Surface(color = MaterialTheme.colorScheme.primaryContainer, shape = RoundedCornerShape(12.dp)) {
                                            Icon(item.icon, null, Modifier.padding(9.dp).size(25.dp), tint = MaterialTheme.colorScheme.onPrimaryContainer)
                                        }
                                        Text(item.title, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium)
                                    }
                                }
                            }
                            repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun NativeAdminFeatureList(gateway: NativeAdminGateway, revision: Int, started: Boolean, deny: () -> Unit, success: () -> Unit) {
    var snapshot by remember { mutableStateOf<JSONObject?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var retry by remember { mutableIntStateOf(0) }
    var loading by remember { mutableStateOf(false) }
    var selected by remember { mutableStateOf<JSONObject?>(null) }
    var serverAnchor by remember { mutableStateOf<Instant?>(null) }
    var monotonicAnchor by remember { mutableLongStateOf(0L) }
    var displayNow by remember { mutableStateOf<Instant?>(null) }
    LaunchedEffect(gateway, revision, retry, started) {
        if (!started) return@LaunchedEffect
        loading = true; error = null
        try {
            val result = gateway.features()
            val anchor = featureInstant(result.nativeAdminStr("server_now")) ?: kotlin.error("وقت الخادم غير صالح.")
            result.getJSONArray("controls")
            serverAnchor = anchor; monotonicAnchor = android.os.SystemClock.elapsedRealtime(); displayNow = anchor
            snapshot = result
        } catch (ce: CancellationException) { throw ce }
        catch (problem: Throwable) {
            if (problem is NativeAdminHttpError && problem.status in setOf(401,403)) deny()
            else error = nativeAdminError(problem)
        } finally { loading = false }
    }
    LaunchedEffect(serverAnchor, started) {
        val anchor = serverAnchor ?: return@LaunchedEffect
        if (!started) return@LaunchedEffect
        while (true) {
            displayNow = anchor.plusMillis((android.os.SystemClock.elapsedRealtime() - monotonicAnchor).coerceAtLeast(0))
            delay(1_000)
        }
    }
    val now = displayNow
    selected?.let { record ->
        if (now != null) {
            key(record.nativeAdminStr("feature_key")) {
                NativeAdminFeatureEditor(record, now, gateway, { selected = null; retry++ }) { selected = null; success() }
            }
            return // Never compose a list underneath an active action editor.
        }
    }
    val rows = snapshot?.optJSONArray("controls")?.nativeAdminObjects().orEmpty().filter { it.nativeAdminStr("feature_key") != "rooms" }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(9.dp)) {
        if (loading) item { LinearProgressIndicator(Modifier.fillMaxWidth()) }
        error?.let { reason -> item { NativeAdminReadError(reason) { retry++ } } }
        items(rows, key = { it.nativeAdminStr("feature_key") }) { row ->
            val key = row.nativeAdminStr("feature_key")
            val status = row.nativeAdminStr("availability")
            val launch = featureInstant(row.nativeAdminStr("launch_at"))
            val elapsed = status == "SCHEDULED" && launch != null && now != null && !now.isBefore(launch)
            val name = row.nativeAdminStr("display_name").ifBlank { StudentFeature.fromKey(key)?.label ?: key }
            NativeAdminCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        Text(name, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
                        Text(FeatureAvailability.values().find { it.name == if (elapsed) "ACTIVE" else status }?.label ?: status,
                            color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelMedium)
                    }
                    OutlinedButton(onClick = { selected = row }, enabled = !loading && now != null && error == null) { Text("تعديل") }
                }
                row.nativeAdminStr("description").takeIf(String::isNotBlank)?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
                if (!elapsed && status != "ACTIVE") row.nativeAdminStr("custom_message").takeIf(String::isNotBlank)?.let { Text(it) }
                if (status == "SCHEDULED" && launch != null && now != null && !elapsed) {
                    val remaining = Duration.between(now, launch).seconds.coerceAtLeast(0)
                    Text((remaining / 86400).toString() + " يوم · " + ((remaining / 3600) % 24) + " ساعة · " +
                        ((remaining / 60) % 60) + " دقيقة · " + remaining % 60 + " ثانية", color = MaterialTheme.colorScheme.primary)
                }
            }
        }
        if (!loading && snapshot != null && rows.isEmpty() && error == null) item { Text("لا توجد إعدادات متاحة.") }
    }
}

@Composable
private fun NativeAdminCard(content: @Composable ColumnScope.() -> Unit) {
    Card(Modifier.fillMaxWidth(), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        shape = RoundedCornerShape(16.dp), border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant)) {
        Column(Modifier.padding(13.dp), verticalArrangement = Arrangement.spacedBy(7.dp), content = content)
    }
}

@Composable
private fun NativeAdminReadError(message: String, retry: () -> Unit) {
    NativeAdminCard {
        Text(message, color = MaterialTheme.colorScheme.error)
        OutlinedButton(onClick = retry) { Text("إعادة المحاولة") }
    }
}

@Composable
private fun NativeAdminNoticeSection(gateway: NativeAdminGateway, success: () -> Unit) {
    var open by remember { mutableStateOf(false) }
    if (open) {
        NativeAdminNoticeDialog(gateway, null, { open = false }) { open = false; success() }
        return
    }
    Column(Modifier.padding(vertical = 15.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        NativeAdminCard {
            Text("إرسال إعلان رسمي داخل التطبيق", fontWeight = FontWeight.Bold)
            Button(onClick = { open = true }, modifier = Modifier.fillMaxWidth()) { Text("إشعار للجميع") }
        }
    }
}

@Composable
private fun NativeAdminCleanupSection(gateway: NativeAdminGateway, success: (Int) -> Unit) {
    var open by remember { mutableStateOf(false) }
    if (open) {
        NativeAdminCleanupDialog(gateway, { open = false }) { open = false; success(it) }
        return
    }
    Column(Modifier.padding(vertical = 15.dp)) {
        NativeAdminCard {
            Text("تنظيف الإشعارات الثابتة المتوقفة فقط", fontWeight = FontWeight.Bold)
            OutlinedButton(onClick = { open = true }) { Text("معاينة وحذف") }
        }
    }
}

private data class AdminSelectedRow(val action: String, val record: JSONObject?)

@Composable
private fun NativeAdminRows(
    section: NativeAdminSection, gateway: NativeAdminGateway, api: SupabaseApi, session: StudentSession,
    revision: Int, started: Boolean, deny: () -> Unit, onSuccess: () -> Unit
) {
    val pageSize = 50
    var query by remember { mutableStateOf("") }
    var role by remember { mutableStateOf("") }
    var governorate by remember { mutableStateOf("") }
    var offset by remember { mutableIntStateOf(0) }
    var rows by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    var hasMore by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(false) }
    var loaded by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var retry by remember { mutableIntStateOf(0) }
    var selected by remember { mutableStateOf<AdminSelectedRow?>(null) }
    val catalog = when (section) {
        NativeAdminSection.PRODUCTS -> "product"
        NativeAdminSection.PACKAGES -> "package"
        NativeAdminSection.TASKS -> "task"
        else -> ""
    }
    LaunchedEffect(gateway, section, query, role, governorate, offset, revision, retry, started) {
        if (!started) return@LaunchedEffect
        loading = true; error = null
        delay(250)
        try {
            val fresh = gateway.rows(section.dataKey, query.trim(), offset,
                role.takeIf { it.isNotBlank() }, governorate.takeIf { it.isNotBlank() }, pageSize)
            rows = fresh.distinctBy { it.nativeAdminStr("id") }; hasMore = fresh.size == pageSize; loaded = true
        } catch (ce: CancellationException) { throw ce }
        catch (problem: Throwable) {
            if (problem is NativeAdminHttpError && problem.status in setOf(401,403)) deny()
            else error = nativeAdminError(problem)
        } finally { loading = false }
    }
    fun open(action: String, row: JSONObject?) { selected = AdminSelectedRow(action, row) }
    val close: () -> Unit = { selected = null; retry++ }
    val done: () -> Unit = { selected = null; onSuccess() }
    selected?.let { choice -> key(choice.action, choice.record?.nativeAdminStr("id")) {
        val row = choice.record
        when (choice.action) {
            "manage" -> if (row != null) NativeAdminUserEditor(row, gateway, close, done)
            "notice" -> NativeAdminNoticeDialog(gateway, row, close, done)
            "gift" -> if (row != null) NativeAdminGiftExtras(api, session, row, close, done)
            "edit", "add" -> NativeAdminCatalogEditor(catalog, row, gateway, close, done)
            "archive" -> if (row != null) NativeAdminCatalogArchive(catalog, row, gateway, close, done)
            "approve", "reject" -> if (row != null) NativeAdminReviewDialog(row, choice.action == "approve", gateway, close, done)
            "receipt" -> if (row != null) NativeAdminReceiptDialog(row, gateway, close)
            "close", "remove" -> if (row != null) NativeAdminModerationDialog(row, choice.action == "remove", gateway, close, done)
        }
    }; return }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        item {
            NativeAdminTextField(query, { query = it; offset = 0; rows = emptyList(); loaded = false }, "البحث", maxLength = 100)
            if (section == NativeAdminSection.USERS) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Box(Modifier.weight(1f)) { NativeAdminChoiceField("الدور", role,
                        listOf("" to "الجميع", "student" to "طالب", "teacher" to "مدرس", "admin" to "إدارة")) {
                        role = it; offset = 0; rows = emptyList(); loaded = false
                    } }
                    Box(Modifier.weight(1f)) { NativeAdminChoiceField("المحافظة", governorate,
                        listOf("" to "الجميع") + StudentProfileIdentity.governorates.map { it to it }) {
                        governorate = it; offset = 0; rows = emptyList(); loaded = false
                    } }
                }
            }
            if (catalog.isNotBlank()) Button(onClick = { open("add", null) }, modifier = Modifier.fillMaxWidth(), enabled = loaded && error == null) {
                Icon(Icons.Rounded.Add, null); Spacer(Modifier.width(5.dp)); Text("إضافة")
            }
        }
        if (loading) item { LinearProgressIndicator(Modifier.fillMaxWidth()) }
        error?.let { reason -> item { NativeAdminReadError(reason) { retry++ } } }
        if (!loaded && !loading && error == null) item { Text("جارٍ التحقق من بيانات الخادم…") }
        if (loaded && rows.isEmpty() && !loading && error == null) item { Text("لا توجد نتائج.", color = MaterialTheme.colorScheme.onSurfaceVariant) }
        items(rows, key = { it.nativeAdminStr("id") }) { row ->
            NativeAdminRecord(section, row, !loading && error == null) { action -> open(action, row) }
        }
        if (loaded && (offset > 0 || hasMore)) item {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedButton(onClick = { offset = (offset - pageSize).coerceAtLeast(0); rows = emptyList(); loaded = false },
                    enabled = offset > 0 && !loading, modifier = Modifier.weight(1f)) { Text("السابق") }
                Text((offset / pageSize + 1).toString())
                OutlinedButton(onClick = { offset += pageSize; rows = emptyList(); loaded = false },
                    enabled = hasMore && !loading, modifier = Modifier.weight(1f)) { Text("التالي") }
            }
        }
    }
}

private fun adminRole(raw: String): String = when (raw) {
    "student" -> "طالب"; "teacher" -> "مدرس"; "admin" -> "إدارة"; else -> raw.ifBlank { "—" }
}
private fun adminStatus(raw: String): String = when (raw) {
    "pending" -> "معلق"; "approved" -> "موافق عليه"; "rejected" -> "مرفوض"; "open" -> "مفتوح"
    "reviewed" -> "قيد المراجعة"; "closed" -> "مغلق"; "removed" -> "تمت الإزالة"; else -> raw.ifBlank { "—" }
}

@Composable
private fun NativeAdminRecord(section: NativeAdminSection, row: JSONObject, enabled: Boolean, action: (String) -> Unit) {
    NativeAdminCard {
        when (section) {
            NativeAdminSection.USERS -> {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    StudentAvatar(row.nativeAdminStr("full_name"), row.nativeAdminStr("avatar_url").ifBlank { null }, null, 44.dp)
                    Column(Modifier.weight(1f)) {
                        Text(row.nativeAdminStr("full_name").ifBlank { row.nativeAdminStr("username") }, fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        Text("@" + row.nativeAdminStr("username") + " • " + adminRole(row.nativeAdminStr("role")), style = MaterialTheme.typography.bodySmall)
                        row.nativeAdminStr("governorate").takeIf(String::isNotBlank)?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
                    }
                    if (row.optBoolean("is_verified")) Icon(Icons.Rounded.VerifiedUser, "موثّق", tint = MaterialTheme.colorScheme.primary)
                }
                if (row.optBoolean("banned")) Text("محظور", color = MaterialTheme.colorScheme.error)
                Text("الرصيد: " + row.nativeAdminStr("balance").ifBlank { "—" } + " ♦", color = MaterialTheme.colorScheme.primary)
                if (row.optBoolean("wallet_mismatch")) Text("تعارض محفظة: الرصيد السابق " + row.nativeAdminStr("legacy_balance").ifBlank { "—" }, color = MaterialTheme.colorScheme.error)
                row.nativeAdminStr("identity_locked_until").takeIf(String::isNotBlank)?.let { Text("قفل البيانات: " + nativeAdminDateLabel(it), style = MaterialTheme.typography.labelSmall) }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Button(onClick = { action("manage") }, enabled = enabled, modifier = Modifier.weight(1f)) { Text("إدارة") }
                    OutlinedButton(onClick = { action("notice") }, enabled = enabled, modifier = Modifier.weight(1f)) { Text("إشعار") }
                    IconButton(onClick = { action("gift") }, enabled = enabled) { Icon(Icons.Rounded.CardGiftcard, "هدايا غير مالية") }
                }
            }
            NativeAdminSection.PRODUCTS, NativeAdminSection.PACKAGES, NativeAdminSection.TASKS -> {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    row.nativeAdminStr("image_url").takeIf { isAdminCatalogImage(it) && section != NativeAdminSection.TASKS }?.let {
                        AsyncImage(model = it, contentDescription = null, modifier = Modifier.size(58.dp))
                    }
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        Text(row.nativeAdminStr("title").ifBlank { row.nativeAdminStr("name") }, fontWeight = FontWeight.Bold)
                        Text(if (row.optBoolean("is_active")) "مفعّل" else "مؤرشف", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelSmall)
                        when (section) {
                            NativeAdminSection.PRODUCTS -> Text(row.nativeAdminStr("price_money") + " د.ع · " + row.nativeAdminStr("price_diamonds") + " ♦")
                            NativeAdminSection.PACKAGES -> Text(row.nativeAdminStr("diamonds") + " ♦ · " + row.nativeAdminStr("user_price_iqd") + " د.ع")
                            else -> Text("الجائزة: " + row.nativeAdminStr("reward_diamonds") + " ♦")
                        }
                    }
                }
                row.nativeAdminStr("description").takeIf(String::isNotBlank)?.let { Text(it, maxLines = 2, overflow = TextOverflow.Ellipsis) }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = { action("edit") }, enabled = enabled, modifier = Modifier.weight(1f)) { Text("تعديل") }
                    OutlinedButton(onClick = { action("archive") }, enabled = enabled && row.optBoolean("is_active"), modifier = Modifier.weight(1f)) { Text("أرشفة") }
                }
            }
            NativeAdminSection.RECHARGE -> {
                Text("@" + row.nativeAdminStr("username"), fontWeight = FontWeight.Bold)
                Text(row.nativeAdminStr("diamonds") + " ♦ · " + row.nativeAdminStr("amount_iqd") + " د.ع")
                Text(adminStatus(row.nativeAdminStr("status")), color = MaterialTheme.colorScheme.primary)
                if (row.nativeAdminStr("payment_reference").isNotBlank()) Text("مرجع: " + row.nativeAdminStr("payment_reference"), style = MaterialTheme.typography.bodySmall)
                if (row.nativeAdminStr("proof_path").isNotBlank()) OutlinedButton(onClick = { action("receipt") }, enabled = enabled) { Text("فتح الإيصال الخاص") }
                else Text("لا يوجد إيصال مصور", style = MaterialTheme.typography.labelSmall)
                if (row.nativeAdminStr("status") == "pending") Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Button(onClick = { action("approve") }, enabled = enabled, modifier = Modifier.weight(1f)) { Text("موافقة") }
                    OutlinedButton(onClick = { action("reject") }, enabled = enabled, modifier = Modifier.weight(1f)) { Text("رفض") }
                }
            }
            NativeAdminSection.REPORTS -> {
                Text(when (row.nativeAdminStr("kind")) { "user" -> "حساب"; "post" -> "منشور"; "reel" -> "ريلز"; "direct_message", "group_message" -> "رسالة"; else -> "بلاغ" }, fontWeight = FontWeight.Bold)
                Text(row.nativeAdminStr("reason"), style = MaterialTheme.typography.bodyMedium)
                row.nativeAdminStr("content_excerpt").takeIf(String::isNotBlank)?.let { Text(it, maxLines = 6, overflow = TextOverflow.Ellipsis, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                Text(adminStatus(row.nativeAdminStr("status")), color = MaterialTheme.colorScheme.primary)
                if (row.nativeAdminStr("status") in setOf("open", "reviewed")) Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    OutlinedButton(onClick = { action("close") }, enabled = enabled, modifier = Modifier.weight(1f)) { Text("إغلاق البلاغ") }
                    if (row.nativeAdminStr("kind") != "user") Button(onClick = { action("remove") }, enabled = enabled, modifier = Modifier.weight(1f)) { Text("إزالة المحتوى") }
                }
            }
            NativeAdminSection.ERRORS -> {
                val clipboard = LocalClipboardManager.current
                Text(row.nativeAdminStr("code"), fontWeight = FontWeight.Bold)
                Text(row.nativeAdminStr("component") + " · " + row.nativeAdminStr("app_version"))
                Text(nativeAdminDateLabel(row.nativeAdminStr("created_at")), style = MaterialTheme.typography.labelSmall)
                OutlinedButton(onClick = {
                    clipboard.setText(AnnotatedString(listOf("code=" + row.nativeAdminStr("code"), "component=" + row.nativeAdminStr("component"),
                        "version=" + row.nativeAdminStr("app_version"), "time=" + row.nativeAdminStr("created_at")).joinToString("\n")))
                }) { Icon(Icons.Rounded.ContentCopy, null); Spacer(Modifier.width(5.dp)); Text("نسخ الخطأ") }
            }
            NativeAdminSection.AUDIT -> {
                Text(row.nativeAdminStr("action"), fontWeight = FontWeight.Bold)
                Text(row.nativeAdminStr("target_type") + " · " + row.nativeAdminStr("target_id"), style = MaterialTheme.typography.bodySmall)
                Text(nativeAdminDateLabel(row.nativeAdminStr("created_at")), color = MaterialTheme.colorScheme.onSurfaceVariant)
                row.nativeAdminStr("details").takeIf { it.isNotBlank() && it != "{}" }?.let { Text(it, style = MaterialTheme.typography.labelSmall, maxLines = 5) }
            }
            else -> Unit
        }
    }
}

/** Preserve non-financial account gifts separately. Wallet mutations never use these legacy APIs. */
@Composable
private fun NativeAdminGiftExtras(api: SupabaseApi, session: StudentSession, row: JSONObject, dismiss: () -> Unit, success: () -> Unit) {
    var type by remember { mutableStateOf("verification") }
    var color by remember { mutableStateOf("blue") }
    var frame by remember { mutableStateOf("fire") }
    var days by remember { mutableStateOf("30") }
    var badge by remember { mutableStateOf("") }
    var badgeColor by remember { mutableStateOf("#7c3aed") }
    val valid = type != "badge" || badge.isNotBlank()
    NativeAdminOperationDialog("هدية غير مالية @" + row.nativeAdminStr("username"), "إرسال", valid, dismiss, { success() }, { _ ->
        withContext(Dispatchers.IO) {
            when (type) {
                "verification" -> api.grantVerification(session, row.nativeAdminStr("id"), color).getOrThrow()
                "frame" -> api.grantProfileFrame(session, row.nativeAdminStr("id"), frame, days.toIntOrNull()?.takeIf { it > 0 }).getOrThrow()
                else -> api.grantCustomBadge(session, row.nativeAdminStr("id"), badge.trim(), badgeColor.trim()).getOrThrow()
            }
        }
        JSONObject()
    }, allowRetry = false) { enabled ->
        NativeAdminChoiceField("النوع", type, listOf("verification" to "توثيق", "frame" to "إطار", "badge" to "علامة"), enabled) { type = it }
        when (type) {
            "verification" -> NativeAdminChoiceField("اللون", color, listOf("blue" to "أزرق", "red" to "أحمر", "orange" to "برتقالي"), enabled) { color = it }
            "frame" -> {
                NativeAdminChoiceField("الإطار", frame, listOf("fire" to "نار", "blue-fire" to "نار زرقاء", "neon" to "نيون", "lightning" to "برق",
                    "royal" to "ملكي", "ember" to "جمر"), enabled) { frame = it }
                NativeAdminTextField(days, { days = it.filter(Char::isDigit) }, "المدة بالأيام (فارغ للدائم)", enabled, 4)
            }
            else -> {
                NativeAdminTextField(badge, { badge = it }, "اسم العلامة", enabled, 40)
                NativeAdminTextField(badgeColor, { badgeColor = it }, "اللون", enabled, 20)
            }
        }
    }
}

@Composable
private fun NativeAdminAiLegacy(api: SupabaseApi, session: StudentSession, revision: Int, message: (String) -> Unit, refresh: () -> Unit) {
    var alerts by remember { mutableStateOf<List<StudentNotification>>(emptyList()) }
    LaunchedEffect(revision) {
        withContext(Dispatchers.IO) { api.notifications(session, 100) }
            .onSuccess { alerts = it.filter { n -> n.kind == "admin_student_ai_error" } }
            .onFailure { message("تعذر تحميل إشعارات Ask AI.") }
    }
    AdminAiAlertsPane(api, session, alerts, refresh, message)
}

@Composable
private fun AdminRoomsControl(api: SupabaseApi, session: StudentSession, onMessage:(String)->Unit) {
    val scope=rememberCoroutineScope()
    var settings by remember{mutableStateOf(VoiceRoomSettings())}
    var price by remember{mutableStateOf("100")}
    var micPrice by remember{mutableStateOf("50")}
    var tiers by remember{mutableStateOf<List<VoiceRoomCapacityTier>>(emptyList())}
    var loading by remember{mutableStateOf(true)}
    var confirmSave by remember{mutableStateOf(false)}
    fun reload(){ scope.launch{ loading=true; withContext(Dispatchers.IO){api.voiceRoomSettings(session)}.onSuccess{settings=it;price=it.creationPriceDiamonds.toString();micPrice=it.extraMicPriceDiamonds.toString()}; withContext(Dispatchers.IO){api.voiceRoomCapacityTiers(session)}.onSuccess{tiers=it}; loading=false } }
    LaunchedEffect(Unit){reload()}
    LazyColumn(Modifier.fillMaxSize(),contentPadding=PaddingValues(vertical=10.dp),verticalArrangement=Arrangement.spacedBy(10.dp)){
        item{StudentOutlinedCard(Modifier.fillMaxWidth()){Column(Modifier.padding(14.dp),verticalArrangement=Arrangement.spacedBy(9.dp)){
            Text("إعدادات الغرف",fontWeight=FontWeight.Bold,fontSize=19.sp)
            OutlinedTextField(price,{price=it.filter(Char::isDigit).take(7)},label={Text("سعر إنشاء الغرفة بالماس")},modifier=Modifier.fillMaxWidth())
            OutlinedTextField(micPrice,{micPrice=it.filter(Char::isDigit).take(7)},label={Text("سعر فتح مايك إضافي")},modifier=Modifier.fillMaxWidth())
            Row(verticalAlignment=Alignment.CenterVertically){Text("تفعيل الغرف",Modifier.weight(1f));Switch(settings.roomsEnabled,{settings=settings.copy(roomsEnabled=it)})}
            Row(verticalAlignment=Alignment.CenterVertically){Text("تفعيل الهدايا",Modifier.weight(1f));Switch(settings.giftsEnabled,{settings=settings.copy(giftsEnabled=it)})}
            Button(onClick={ if(!confirmSave){confirmSave=true;onMessage("اضغط حفظ مرة ثانية لتأكيد تغيير إعدادات الغرف.")} else scope.launch{loading=true;val next=settings.copy(creationPriceDiamonds=price.toIntOrNull()?:0,extraMicPriceDiamonds=micPrice.toIntOrNull()?:0,maxSpeakers=10);withContext(Dispatchers.IO){api.adminSetVoiceRoomSettingsV25(session,next)}.onSuccess{onMessage("تم تحديث إعدادات الغرف.");settings=next;confirmSave=false}.onFailure{onMessage(it.message?:"تعذر الحفظ")};loading=false}},enabled=!loading,modifier=Modifier.fillMaxWidth()){Text(if(confirmSave)"تأكيد الحفظ" else "حفظ الإعدادات")}
        }}}
        item{Text("توسعة السعة",fontWeight=FontWeight.Bold,fontSize=18.sp)}
        items(tiers,key={it.capacity}){tier->StudentOutlinedCard(Modifier.fillMaxWidth()){Row(Modifier.padding(13.dp),verticalAlignment=Alignment.CenterVertically){Text("${tier.capacity} عضو",Modifier.weight(1f),fontWeight=FontWeight.Bold);Text("${tier.diamonds} ♦",color=MaterialTheme.colorScheme.primary)}}}
        item{Text("10 مايكات ثابتة: 5 أساسية و5 إضافية مدفوعة.",color=MaterialTheme.colorScheme.onSurfaceVariant,fontSize=12.sp)}
    }
}

@Composable
private fun AdminUpdateControl(api:SupabaseApi, session:StudentSession, onMessage:(String)->Unit) {
    val scope=rememberCoroutineScope()
    var force by remember{mutableStateOf(false)}
    var minimum by remember{mutableStateOf("0")}
    var latest by remember{mutableStateOf("0")}
    var apkUrl by remember{mutableStateOf("")}
    var updateMessage by remember{mutableStateOf("يتوفر تحديث ضروري لمتابعة استخدام Student.")}
    var loading by remember{mutableStateOf(true)}

    LaunchedEffect(Unit){
        withContext(Dispatchers.IO){api.runtimeUpdateConfig()}
            .onSuccess{
                force=it.forceUpdate
                minimum=it.minimumVersionCode.toString()
                latest=it.latestVersionCode.toString()
                apkUrl=it.apkUrl
                updateMessage=it.message.ifBlank{updateMessage}
            }.onFailure{onMessage(it.message?:"تعذر تحميل إعدادات التحديث.")}
        loading=false
    }

    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding=PaddingValues(vertical=12.dp),
        verticalArrangement=Arrangement.spacedBy(10.dp)
    ){
        item{
            Surface(color=MaterialTheme.colorScheme.secondaryContainer,shape=RoundedCornerShape(16.dp),
                modifier=Modifier.fillMaxWidth(),border=BorderStroke(1.dp,MaterialTheme.colorScheme.outlineVariant)){
                Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Icon(Icons.Rounded.Info, null, tint = MaterialTheme.colorScheme.onSecondaryContainer)
                    Text("عند تفعيل التحديث الإجباري، أي نسخة أقل من أقل Version Code مسموح لن تدخل التطبيق حتى تتحدث.",
                        style=MaterialTheme.typography.bodySmall,color=MaterialTheme.colorScheme.onSecondaryContainer)
                }
            }
        }
        item{
            Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically){
                Text("تحديث إجباري",Modifier.weight(1f),fontWeight=FontWeight.Bold)
                Switch(force,{force=it})
            }
        }
        item{OutlinedTextField(minimum,{minimum=it.filter(Char::isDigit).take(7)},label={Text("أقل Version Code مسموح")},modifier=Modifier.fillMaxWidth(),singleLine=true)}
        item{OutlinedTextField(latest,{latest=it.filter(Char::isDigit).take(7)},label={Text("Latest Version Code")},modifier=Modifier.fillMaxWidth(),singleLine=true)}
        item{OutlinedTextField(apkUrl,{apkUrl=it.take(800)},label={Text("رابط APK")},modifier=Modifier.fillMaxWidth(),singleLine=true)}
        item{OutlinedTextField(updateMessage,{updateMessage=it.take(500)},label={Text("رسالة التحديث")},modifier=Modifier.fillMaxWidth(),minLines=3)}
        item{
            Button(
                onClick={
                    scope.launch{
                        loading=true
                        val min=minimum.toIntOrNull()?:0
                        val last=(latest.toIntOrNull()?:min).coerceAtLeast(min)
                        withContext(Dispatchers.IO){api.adminSetRuntimeUpdate(session,force,min,last,apkUrl,updateMessage)}
                            .onSuccess{onMessage("تم حفظ إعدادات التحديث.")}
                            .onFailure{onMessage(it.message?:"تعذر حفظ إعدادات التحديث.")}
                        loading=false
                    }
                },
                enabled=!loading && (!force || apkUrl.isNotBlank()),
                modifier=Modifier.fillMaxWidth()
            ){Text(if(loading)"جارٍ الحفظ..." else "حفظ إعدادات التحديث")}
        }
    }
}


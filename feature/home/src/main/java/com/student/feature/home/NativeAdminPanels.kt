package com.student.feature.home

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.compose.foundation.background
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import coil.request.CachePolicy
import coil.request.ImageRequest
import com.student.core.data.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.util.Locale
import java.util.UUID

internal fun nativeAdminError(failure: Throwable): String = when (failure) {
    is NativeAdminHttpError -> failure.message.orEmpty()
    is IllegalArgumentException, is IllegalStateException -> failure.message.orEmpty().take(180).ifBlank { "تعذر تنفيذ الطلب." }
    else -> "تعذر الاتصال بالخادم. تحقق من الإنترنت وأعد المحاولة."
}

internal fun nativeAdminDateLabel(raw: String): String {
    val parsed = featureInstant(raw)
    return parsed?.atZone(studentFeatureZone)?.format(DateTimeFormatter.ofPattern("yyyy/MM/dd HH:mm", Locale.US)) ?: "—"
}

// Menus expand inside their current page; no Popup or second window behind a dialog.
@Composable
internal fun NativeAdminChoiceField(
    label: String, value: String, options: List<Pair<String, String>>, enabled: Boolean = true, onChange: (String) -> Unit
) {
    var expanded by remember { mutableStateOf(false) }
    LaunchedEffect(enabled) { if (!enabled) expanded = false }
    Column(Modifier.fillMaxWidth()) {
        OutlinedButton(onClick = { expanded = !expanded }, enabled = enabled, modifier = Modifier.fillMaxWidth()) {
            Text(label + ": " + (options.find { it.first == value }?.second ?: value), Modifier.weight(1f))
            Icon(if (expanded) Icons.Rounded.ArrowDropUp else Icons.Rounded.ArrowDropDown, contentDescription = null)
        }
        if (expanded && enabled) {
            Surface(Modifier.fillMaxWidth(), color = MaterialTheme.colorScheme.surfaceVariant, shape = MaterialTheme.shapes.medium) {
                Column(Modifier.padding(4.dp)) {
                    options.forEach { (key, title) ->
                        TextButton(onClick = { expanded = false; onChange(key) }, modifier = Modifier.fillMaxWidth()) {
                            Text(title, Modifier.weight(1f)); if (key == value) Icon(Icons.Rounded.Check, "محدد")
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun NativeAdminDateField(
    label: String, value: String, enabled: Boolean, allowClear: Boolean = true, onChange: (String) -> Unit
) {
    val context = LocalContext.current
    Row(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
        OutlinedButton(enabled = enabled, modifier = Modifier.weight(1f), onClick = {
            val current = (featureInstant(value) ?: Instant.now().plusSeconds(3600)).atZone(studentFeatureZone)
            DatePickerDialog(context, { _, year, month, day ->
                TimePickerDialog(context, { _, hour, minute ->
                    val at = LocalDateTime.of(LocalDate.of(year, month + 1, day), LocalTime.of(hour, minute))
                        .atZone(studentFeatureZone).toInstant()
                    onChange(at.toString())
                }, current.hour, current.minute, true).show()
            }, current.year, current.monthValue - 1, current.dayOfMonth).show()
        }) { Text(label + ": " + nativeAdminDateLabel(value), Modifier.weight(1f)); Icon(Icons.Rounded.CalendarMonth, null) }
        if (allowClear && value.isNotBlank()) IconButton(onClick = { onChange("") }, enabled = enabled) {
            Icon(Icons.Rounded.Close, "إزالة الموعد")
        }
    }
}

@Composable
internal fun NativeAdminTextField(value: String, onChange: (String) -> Unit, label: String, enabled: Boolean = true, maxLength: Int = 100, multiline: Boolean = false) {
    OutlinedTextField(value = value, onValueChange = { onChange(it.take(maxLength)) }, label = { Text(label) },
        enabled = enabled, modifier = Modifier.fillMaxWidth(), singleLine = !multiline,
        minLines = if (multiline) 3 else 1)
}

@Composable
internal fun NativeAdminToggle(label: String, selected: Boolean, enabled: Boolean, change: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f)); Switch(selected, onCheckedChange = change, enabled = enabled)
    }
}

// Parent header and Android back both delegate to the active page, including while a request is pending.
internal val LocalNativeAdminPanelBack = staticCompositionLocalOf<((() -> Unit)?) -> Unit> { { _ -> } }

@Composable
private fun NativeAdminInlinePanel(
    title: String, busy: Boolean, onDismiss: () -> Unit,
    footer: @Composable RowScope.() -> Unit = {},
    content: @Composable ColumnScope.() -> Unit
) {
    val register = LocalNativeAdminPanelBack.current
    val latestDismiss by rememberUpdatedState(onDismiss)
    val latestBusy by rememberUpdatedState(busy)
    DisposableEffect(register) {
        register { if (!latestBusy) latestDismiss() }
        onDispose { register(null) }
    }
    BackHandler { if (!busy) onDismiss() }
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).imePadding()) {
        Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onDismiss, enabled = !busy) { Icon(Icons.Rounded.ArrowBack, "رجوع") }
            Text(title, Modifier.weight(1f), style = MaterialTheme.typography.titleLarge)
        }
        HorizontalDivider()
        Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp), content = content)
        Row(Modifier.fillMaxWidth().padding(8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically, content = footer)
    }
}

/**
 * Stable operation UUID. After uncertain HTTP response, retry the exact operation or refresh.
 * The form is the only content in the section; no nested dialog/popup windows.
 */
@Composable
internal fun NativeAdminOperationDialog(
    title: String,
    submitLabel: String = "تأكيد",
    valid: Boolean,
    onDismiss: () -> Unit,
    onSuccess: (JSONObject) -> Unit,
    submit: suspend (String) -> JSONObject,
    allowRetry: Boolean = true,
    content: @Composable ColumnScope.(Boolean) -> Unit
) {
    val scope = rememberCoroutineScope()
    val operation = remember { UUID.randomUUID().toString() }
    var busy by remember { mutableStateOf(false) }
    var attempted by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    NativeAdminInlinePanel(title, busy, onDismiss, footer = {
        OutlinedButton(onClick = onDismiss, enabled = !busy, modifier = Modifier.weight(1f)) { Text("إلغاء") }
        Button(enabled = valid && !busy && (!attempted || allowRetry), modifier = Modifier.weight(1f), onClick = {
            if (!busy) {
                error = null; attempted = true; busy = true
                scope.launch {
                    try { onSuccess(submit(operation)) }
                    catch (ce: CancellationException) { throw ce }
                    catch (problem: Throwable) { error = nativeAdminError(problem) }
                    finally { busy = false }
                }
            }
        }) { Text(if (busy) "جارٍ التنفيذ" else if (attempted) "إعادة المحاولة" else submitLabel) }
    }) {
        content(!attempted && !busy)
        error?.let {
            Text(it, color = MaterialTheme.colorScheme.error)
            if (attempted) Text(if (allowRetry) "تحقق من النتيجة قبل إنشاء عملية أخرى. إعادة المحاولة تستخدم نفس العملية." else "حدّث بيانات الحساب قبل إعادة الإجراء.", style = MaterialTheme.typography.bodySmall)
        }
        if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
    }
}

@Composable
internal fun NativeAdminFeatureEditor(row: JSONObject, now: Instant, gateway: NativeAdminGateway, dismiss: () -> Unit, success: () -> Unit) {
    val key = row.nativeAdminStr("feature_key")
    require(key != "rooms")
    var availability by remember { mutableStateOf(row.nativeAdminStr("availability")) }
    var message by remember { mutableStateOf(row.nativeAdminStr("custom_message")) }
    var label by remember { mutableStateOf(row.nativeAdminStr("display_name").ifBlank { StudentFeature.fromKey(key)?.label ?: key }) }
    var description by remember { mutableStateOf(row.nativeAdminStr("description")) }
    var launchAt by remember { mutableStateOf(row.nativeAdminStr("launch_at")) }
    val scheduled = availability == "SCHEDULED"
    val valid = row.nativeAdminStr("updated_at").isNotBlank() && label.trim().length in 1..80 && availability in FeatureAvailability.values().map { it.name } &&
        (!scheduled || featureInstant(launchAt)?.isAfter(now) == true)
    NativeAdminOperationDialog("تعديل الميزة", "حفظ", valid, dismiss, { success() }, { _ ->
        gateway.mutate("student_admin_feature_save_v2", nativeAdminArgs(
            "p_feature_key" to key, "p_availability" to availability, "p_custom_message" to message.trim(),
            "p_launch_at" to launchAt.takeIf { scheduled }, "p_name" to label.trim(), "p_description" to description.trim(),
            "p_expected_updated_at" to row.nativeAdminStr("updated_at")
        ))
    }) { enabled ->
        NativeAdminTextField(label, { label = it }, "اسم القسم", enabled, 80)
        NativeAdminTextField(description, { description = it }, "وصف القسم", enabled, 500, true)
        NativeAdminChoiceField("الحالة", availability, FeatureAvailability.values().map { it.name to it.label }, enabled) { availability = it }
        NativeAdminTextField(message, { message = it }, "الرسالة المخصصة", enabled, 500, true)
        if (scheduled) {
            NativeAdminDateField("توقيت الإطلاق (بغداد)", launchAt, enabled, false) { launchAt = it }
            if (!valid) Text("اختر وقتاً مستقبلياً حسب ساعة الخادم.", color = MaterialTheme.colorScheme.error)
        }
    }
}

@Composable
internal fun NativeAdminUserEditor(row: JSONObject, gateway: NativeAdminGateway, dismiss: () -> Unit, success: () -> Unit) {
    val mismatch = row.optBoolean("wallet_mismatch", false)
    val isAdmin = row.nativeAdminStr("role") == "admin"
    val banned = row.optBoolean("banned", false)
    val ops = buildList {
        if (!isAdmin) add((if (banned) "unban" else "ban") to (if (banned) "رفع الحظر" else "حظر الحساب"))
        if (row.nativeAdminStr("identity_locked_until").isNotBlank()) add("unlock" to "فك قفل البيانات لمدة 30 يوماً")
        if (!mismatch) add("adjust" to "تعديل رصيد الألماس")
    }
    if (ops.isEmpty()) {
        NativeAdminInlinePanel("إدارة الحساب", false, dismiss) {
            Text("لا توجد إجراءات متاحة لهذا الحساب. " + if (mismatch) "تجب مطابقة أرصدة المحفظة." else "")
        }
        return
    }
    var action by remember { mutableStateOf(ops.first().first) }
    var reason by remember { mutableStateOf("") }
    var delta by remember { mutableStateOf("") }
    val n = delta.toLongOrNull()
    val valid = reason.trim().length in 2..500 && action in ops.map { it.first } &&
        (action != "adjust" || (n != null && n != 0L && n in -1_000_000_000L..1_000_000_000L))
    NativeAdminOperationDialog("إدارة @" + row.nativeAdminStr("username"), "تنفيذ", valid, dismiss, { success() }, { operation ->
        gateway.mutate("student_admin_user_action_v1", nativeAdminArgs(
            "p_user" to row.nativeAdminStr("id"), "p_action" to action, "p_reason" to reason.trim(),
            "p_operation" to operation, "p_delta" to n?.takeIf { action == "adjust" }
        ))
    }) { enabled ->
        Text(row.nativeAdminStr("full_name"))
        NativeAdminChoiceField("الإجراء", action, ops, enabled) { action = it }
        if (action == "adjust") {
            Text("الرصيد الحالي: " + row.nativeAdminStr("balance").ifBlank { "—" })
            NativeAdminTextField(delta, { delta = it.filter { ch -> ch.isDigit() || ch == '-' } }, "التغيير (+ أو -)", enabled, 12)
        }
        if (action == "ban") Text("سيُمنع الحساب من استخدام التطبيق.", color = MaterialTheme.colorScheme.error)
        NativeAdminTextField(reason, { reason = it }, "سبب الإجراء", enabled, 500, true)
    }
}

@Composable
internal fun NativeAdminNoticeDialog(gateway: NativeAdminGateway, user: JSONObject?, dismiss: () -> Unit, success: () -> Unit) {
    var title by remember { mutableStateOf("") }
    var body by remember { mutableStateOf("") }
    NativeAdminOperationDialog(if (user == null) "إشعار لجميع المستخدمين" else "إشعار @" + user.nativeAdminStr("username"),
        "إرسال الإشعار", title.trim().isNotEmpty() && body.trim().isNotEmpty(), dismiss, { success() }, { operation ->
        gateway.mutate("student_admin_send_notice_v1", nativeAdminArgs(
            "p_user" to user?.nativeAdminStr("id"), "p_title" to title.trim(), "p_body" to body.trim(), "p_operation" to operation
        ))
    }) { enabled ->
        if (user == null) Text("سيصل الإشعار لكل المستخدمين.", color = MaterialTheme.colorScheme.primary)
        NativeAdminTextField(title, { title = it }, "العنوان", enabled, 120)
        NativeAdminTextField(body, { body = it }, "النص", enabled, 2000, true)
    }
}

@Composable
internal fun NativeAdminReviewDialog(row: JSONObject, approve: Boolean, gateway: NativeAdminGateway, dismiss: () -> Unit, success: () -> Unit) {
    NativeAdminOperationDialog(
        if (approve) "موافقة على الحوالة" else "رفض الحوالة", if (approve) "تأكيد إضافة الرصيد" else "تأكيد الرفض",
        row.nativeAdminStr("status") == "pending", dismiss, { success() }, { operation ->
            gateway.mutate("student_admin_review_recharge_v1", nativeAdminArgs(
                "p_request_id" to row.nativeAdminStr("id"), "p_approve" to approve, "p_operation" to operation
            ))
        }
    ) {
        Text("الحساب: @" + row.nativeAdminStr("username"))
        Text("الألماس: " + row.nativeAdminStr("diamonds"))
        Text("المبلغ: " + row.nativeAdminStr("amount_iqd") + " د.ع")
        if (row.nativeAdminStr("proof_path").isBlank() && approve) Text("لا يوجد إيصال مصور لهذا الطلب. راجع مرجع الدفع قبل الموافقة.", color = MaterialTheme.colorScheme.error)
        if (row.nativeAdminStr("payment_reference").isNotBlank()) Text("مرجع الدفع: " + row.nativeAdminStr("payment_reference"))
    }
}

@Composable
internal fun NativeAdminReceiptDialog(row: JSONObject, gateway: NativeAdminGateway, dismiss: () -> Unit) {
    val context = LocalContext.current
    var url by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var retry by remember { mutableIntStateOf(0) }
    LaunchedEffect(retry) {
        url = null; error = null
        try {
            url = gateway.signReceipt(row.nativeAdminStr("proof_path"))
            delay(55_000)
            url = null; error = "انتهت صلاحية المعاينة."
        } catch (ce: CancellationException) { throw ce }
        catch (problem: Throwable) { error = nativeAdminError(problem) }
    }
    NativeAdminInlinePanel("إيصال الحوالة الخاص", false, dismiss) {
        Column(verticalArrangement = Arrangement.spacedBy(9.dp)) {
            val signedUrl = url
            if (signedUrl != null) {
                AsyncImage(model = ImageRequest.Builder(context).data(signedUrl)
                    .memoryCachePolicy(CachePolicy.DISABLED).diskCachePolicy(CachePolicy.DISABLED)
                    .build(), contentDescription = "إيصال التحويل",
                    modifier = Modifier.fillMaxWidth().heightIn(min = 160.dp, max = 420.dp),
                    onError = { error = "تعذر عرض الإيصال."; url = null })
            } else if (error == null) LinearProgressIndicator(Modifier.fillMaxWidth())
            error?.let { Text(it, color = MaterialTheme.colorScheme.error); OutlinedButton(onClick = { retry++ }) { Text("إعادة المعاينة") } }
        }
    }
}

@Composable
internal fun NativeAdminModerationDialog(row: JSONObject, remove: Boolean, gateway: NativeAdminGateway, dismiss: () -> Unit, success: () -> Unit) {
    var reason by remember { mutableStateOf("") }
    NativeAdminOperationDialog(if (remove) "إزالة المحتوى المخالف" else "إغلاق البلاغ",
        if (remove) "تأكيد الإزالة" else "إغلاق البلاغ",
        reason.trim().length in 2..500 && (!remove || row.nativeAdminStr("kind") != "user"), dismiss, { success() }, { operation ->
            gateway.mutate("student_admin_moderate_v1", nativeAdminArgs(
                "p_report_id" to row.nativeAdminStr("id"), "p_action" to if (remove) "remove" else "close",
                "p_reason" to reason.trim(), "p_operation" to operation
            ))
        }) { enabled ->
        Text(row.nativeAdminStr("reason"))
        if (remove) Text("سيصبح المحتوى غير متاح للمستخدمين.", color = MaterialTheme.colorScheme.error)
        NativeAdminTextField(reason, { reason = it }, "سبب القرار", enabled, 500, true)
    }
}

@Composable
internal fun NativeAdminCleanupDialog(gateway: NativeAdminGateway, dismiss: () -> Unit, success: (Int) -> Unit) {
    val scope = rememberCoroutineScope()
    var before by remember { mutableStateOf(Instant.now().toString()) }
    var matched by remember { mutableStateOf<Int?>(null) }
    var loading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var attempted by remember { mutableStateOf(false) }
    val op = remember { UUID.randomUUID().toString() }
    NativeAdminInlinePanel("تنظيف الإشعارات القديمة", loading, dismiss, footer = {
        OutlinedButton(onClick = dismiss, enabled = !loading, modifier = Modifier.weight(1f)) { Text("إلغاء") }
        Button(enabled = !loading && (matched ?: 0) > 0, modifier = Modifier.weight(1f), onClick = {
            if (!loading) {
                loading = true; error = null; attempted = true
                scope.launch {
                    try {
                        val result = gateway.mutate("student_admin_cleanup_retired_v1", nativeAdminArgs(
                            "p_before" to before, "p_confirm" to true, "p_operation" to op
                        ))
                        success(result.getInt("deleted"))
                    } catch (ce: CancellationException) { throw ce }
                    catch (problem: Throwable) { error = nativeAdminError(problem) }
                    finally { loading = false }
                }
            }
        }) { Text(if (attempted) "إعادة التأكيد" else "حذف المطابقة فقط") }
    }) {
        Text("يحذف الإشعارات الثابتة المتوقفة فقط. لا يمس مفردات اليوم أو الإشعارات الإدارية أو التفاعلات.")
        NativeAdminDateField("قبل", before, !loading && !attempted, false) { before = it; matched = null }
        OutlinedButton(enabled = !loading && !attempted && featureInstant(before)?.isAfter(Instant.now()) == false, onClick = {
            if (!loading) {
                loading = true; error = null; matched = null
                scope.launch {
                    try {
                        val result = gateway.mutate("student_admin_cleanup_retired_v1", nativeAdminArgs(
                            "p_before" to before, "p_confirm" to false, "p_operation" to UUID.randomUUID().toString()
                        ))
                        matched = result.getInt("matched")
                    } catch (ce: CancellationException) { throw ce }
                    catch (problem: Throwable) { error = nativeAdminError(problem) }
                    finally { loading = false }
                }
            }
        }) { Text("معاينة العدد") }
        matched?.let { Text("عدد الإشعارات المطابقة: " + it) }
        error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        if (loading) LinearProgressIndicator(Modifier.fillMaxWidth())
    }
}

private data class AdminField(val key: String, val label: String, val kind: String, val default: String = "", val required: Boolean = false, val options: List<Pair<String, String>> = emptyList(), val max: Int = 500)

private val adminConditions = listOf(
    "english_open_daily" to "فتح التعلم اليومي", "english_open_challenge" to "فتح التحدي",
    "english_vocabulary" to "المفردات", "english_grammar" to "القواعد",
    "english_mcq_answered" to "إجابة أسئلة", "english_mcq_correct" to "إجابات صحيحة",
    "english_level_reached" to "بلوغ مستوى", "english_daily_complete" to "إكمال التعلم اليومي"
)
private fun catalogFields(kind: String): List<AdminField> = when (kind) {
    "product" -> listOf(
        AdminField("name", "الاسم", "text", required = true, max = 120),
        AdminField("description", "الوصف", "longtext", max = 3000),
        AdminField("product_type", "النوع", "choice", "physical", options = listOf("physical" to "مادي", "digital" to "رقمي")),
        AdminField("price_money", "السعر (د.ع)", "decimal", "0", true),
        AdminField("price_diamonds", "السعر (ألماس)", "number", "0", true),
        AdminField("allow_money", "الدفع بالدينار", "bool", "true"),
        AdminField("allow_diamonds", "الدفع بالألماس", "bool", "false"),
        AdminField("stock", "الكمية (فارغ = غير محدد)", "number", ""),
        AdminField("sort_order", "الترتيب", "signed", "0", true),
        AdminField("is_active", "ظاهر في المتجر", "bool", "true")
    )
    "package" -> listOf(
        AdminField("title", "اسم الباقة", "text", required = true, max = 120),
        AdminField("diamonds", "عدد الألماس", "number", required = true),
        AdminField("user_price_iqd", "سعر المستخدم (د.ع)", "number", required = true),
        AdminField("agent_price_iqd", "سعر الوكيل (د.ع)", "number", required = true),
        AdminField("sort_order", "الترتيب", "signed", "0", true),
        AdminField("is_active", "ظاهرة في المتجر", "bool", "true")
    )
    "task" -> listOf(
        AdminField("title", "عنوان المهمة", "text", required = true, max = 120),
        AdminField("description", "الوصف", "longtext", max = 3000),
        AdminField("reward_diamonds", "جائزة الألماس", "number", required = true),
        AdminField("repeat_kind", "التكرار", "choice", "daily", options = listOf("daily" to "يومية", "once" to "مرة واحدة")),
        AdminField("verification_type", "التحقق", "choice", "daily_visit", options = listOf("daily_visit" to "زيارة يومية", "system" to "تقدم نظامي")),
        AdminField("condition_type", "شرط الإنجاز", "choice", "english_open_daily", options = adminConditions),
        AdminField("target_count", "العدد المستهدف", "number", "1", true),
        AdminField("starts_at", "تاريخ البدء", "date"),
        AdminField("ends_at", "تاريخ الانتهاء", "date"),
        AdminField("sort_order", "الترتيب", "signed", "0", true),
        AdminField("is_active", "مفعّلة", "bool", "true")
    )
    else -> error("Unknown catalog")
}

@Composable
internal fun NativeAdminCatalogEditor(kind: String, row: JSONObject?, gateway: NativeAdminGateway, dismiss: () -> Unit, success: () -> Unit) {
    val fields = remember {
        catalogFields(kind).map { field ->
            val existingType = row?.nativeAdminStr("product_type").orEmpty()
            if (field.key == "product_type" && existingType.isNotBlank() && field.options.none { it.first == existingType })
                field.copy(options = field.options + (existingType to existingType)) else field
        }
    }
    val data = remember {
        mutableStateMapOf<String, String>().apply {
            fields.forEach { f -> put(f.key, if (row == null || !row.has(f.key)) f.default else row.nativeAdminStr(f.key)) }
            if (kind == "task" && get("condition_type").isNullOrBlank() && get("verification_type") == "system") put("condition_type", "english_open_daily")
            if (kind == "task" && get("verification_type") == "daily_visit") put("target_count", "1")
        }
    }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var uploadUri by remember { mutableStateOf<Uri?>(null) }
    var uploadMime by remember { mutableStateOf("") }
    var imageUrl by remember { mutableStateOf(row?.nativeAdminStr("image_url").orEmpty()) }
    var imageChanged by remember { mutableStateOf(false) }
    var pickError by remember { mutableStateOf<String?>(null) }
    var picking by remember { mutableStateOf(false) }
    var uploaded by remember { mutableStateOf<String?>(null) }
    val catalogImage = kind != "task"
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            picking = true; pickError = null
            val mime = withContext(Dispatchers.IO) { context.contentResolver.getType(uri).orEmpty() }
            if (mime in setOf("image/jpeg", "image/png", "image/webp")) {
                uploadUri = uri; uploadMime = mime; imageChanged = true; uploaded = null
            } else pickError = "اختر صورة JPEG أو PNG أو WebP."
            picking = false
        }
    }
    val applicable = fields.filter { it.key !in setOf("condition_type", "target_count") || data["verification_type"] == "system" }
    // Unsupported legacy product/task variants are not silently coerced; edit to an explicitly supported value.
    val valid = !picking && applicable.all { f ->
        val value = data[f.key].orEmpty()
        when (f.kind) {
            "number" -> (value.isBlank() && !f.required) || value.toLongOrNull()?.let { n ->
                n in 0L..1_000_000_000L && when (f.key) {
                    "diamonds", "user_price_iqd", "agent_price_iqd" -> n > 0
                    "reward_diamonds" -> n in 1L..10000L
                    "target_count" -> n in 1L..100000L
                    else -> true
                }
            } == true
            "signed" -> value.toIntOrNull() != null
            "decimal" -> value.toBigDecimalOrNull()?.let { it.signum() >= 0 && it <= java.math.BigDecimal("1000000000") } == true
            "choice" -> f.options.any { it.first == value }
            "date" -> value.isBlank() || featureInstant(value) != null
            else -> !f.required || value.trim().isNotEmpty()
        }
    } && (kind != "package" || ((data["agent_price_iqd"]?.toLongOrNull() ?: 0) <= (data["user_price_iqd"]?.toLongOrNull() ?: 0))) &&
        (kind != "product" || data["allow_money"] == "true" || data["allow_diamonds"] == "true") &&
        (kind != "task" || (data["target_count"]?.toLongOrNull() ?: 0) > 0) &&
        (kind != "task" || (featureInstant(data["starts_at"])?.let { start ->
            featureInstant(data["ends_at"])?.isAfter(start) ?: true
        } ?: true))

    NativeAdminOperationDialog(if (row == null) "إضافة جديد" else "تعديل", "حفظ", valid, dismiss, { success() }, { operation ->
        val pick = uploadUri
        if (catalogImage && pick != null && uploaded == null) {
            val temp = withContext(Dispatchers.IO) {
                val ext = when (uploadMime) { "image/png" -> "png"; "image/webp" -> "webp"; else -> "jpg" }
                materializeUriToCacheFile(context, pick, ext, 5L * 1024L * 1024L)
            }
            try {
                val bounds = withContext(Dispatchers.IO) { BitmapFactory.Options().apply {
                    inJustDecodeBounds = true; BitmapFactory.decodeFile(temp.absolutePath, this)
                } }
                require(bounds.outWidth > 0 && bounds.outHeight > 0 && bounds.outWidth <= 8192 && bounds.outHeight <= 8192) {
                    "أبعاد الصورة غير صالحة."
                }
                uploaded = gateway.uploadCatalogImage(temp, uploadMime, operation)
            } finally { withContext(Dispatchers.IO) { temp.delete() } }
        }
        val payload = JSONObject()
        fields.forEach { f ->
            val v = data[f.key].orEmpty().trim()
            val parsed: Any? = when (f.kind) {
                "number" -> if (f.key == "target_count" && data["verification_type"] == "daily_visit") 1L else v.toLongOrNull()
                "signed" -> v.toIntOrNull()
                "decimal" -> v.toBigDecimalOrNull()
                "bool" -> v == "true"
                "date" -> v.takeIf { it.isNotBlank() }
                else -> if (f.key == "condition_type" && data["verification_type"] != "system") null else v
            }
            payload.put(f.key, parsed ?: JSONObject.NULL)
        }
        if (catalogImage && imageChanged) payload.put("image_url", uploaded ?: if (imageUrl.isBlank()) JSONObject.NULL else imageUrl)
        gateway.mutate("student_admin_catalog_save_v1", nativeAdminArgs(
            "p_kind" to kind, "p_id" to row?.nativeAdminStr("id"), "p_data" to payload, "p_operation" to operation
        ))
    }) { enabled ->
        applicable.forEach { f ->
            val value = data[f.key].orEmpty()
            when (f.kind) {
                "bool" -> NativeAdminToggle(f.label, value == "true", enabled) { data[f.key] = it.toString() }
                "choice" -> NativeAdminChoiceField(f.label, value, f.options, enabled && !(f.key == "product_type" && row != null)) {
                    data[f.key] = it
                    if (f.key == "verification_type" && it == "daily_visit") data["target_count"] = "1"
                    if (f.key == "verification_type" && it == "system" && data["condition_type"].isNullOrBlank()) data["condition_type"] = "english_open_daily"
                }
                "date" -> NativeAdminDateField(f.label, value, enabled) { data[f.key] = it }
                "number" -> NativeAdminTextField(value, { data[f.key] = it.filter(Char::isDigit) }, f.label, enabled, 12)
                "signed" -> NativeAdminTextField(value, { data[f.key] = it.filter { ch -> ch.isDigit() || ch == '-' } }, f.label, enabled, 12)
                "decimal" -> NativeAdminTextField(value, { data[f.key] = it.filter { ch -> ch.isDigit() || ch == '.' } }, f.label, enabled, 15)
                else -> NativeAdminTextField(value, { data[f.key] = it }, f.label, enabled, f.max, f.kind == "longtext")
            }
        }
        if (kind == "task" && data["verification_type"] == "system") {
            Text("الإنجاز مبني على عدّادات التعلم المسجلة فعلياً.", style = MaterialTheme.typography.labelSmall)
        }
        if (catalogImage) {
            val preview = uploadUri ?: imageUrl.takeIf(::isAdminCatalogImage)
            if (preview != null) AsyncImage(model = preview, contentDescription = "صورة المنتج أو الباقة",
                modifier = Modifier.fillMaxWidth().heightIn(max = 160.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                OutlinedButton(onClick = { picker.launch("image/*") }, enabled = enabled && !picking, modifier = Modifier.weight(1f)) {
                    Text(if (picking) "جارٍ التحضير" else "اختيار صورة")
                }
                if (preview != null || imageUrl.isNotBlank()) TextButton(enabled = enabled, onClick = {
                    uploadUri = null; uploaded = null; imageUrl = ""; imageChanged = true
                }) { Text("إزالة") }
            }
            pickError?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        }
    }
}

@Composable
internal fun NativeAdminCatalogArchive(kind: String, row: JSONObject, gateway: NativeAdminGateway, dismiss: () -> Unit, success: () -> Unit) {
    NativeAdminOperationDialog("أرشفة العنصر", "تأكيد الأرشفة", row.optBoolean("is_active"), dismiss, { success() }, { operation ->
        gateway.mutate("student_admin_catalog_archive_v1", nativeAdminArgs(
            "p_kind" to kind, "p_id" to row.nativeAdminStr("id"), "p_operation" to operation
        ))
    }) {
        Text(row.nativeAdminStr("title").ifBlank { row.nativeAdminStr("name") })
        Text("سيختفي العنصر دون حذف الطلبات أو سجلات المستخدمين المرتبطة به.")
    }
}

package com.student.feature.home

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.student.core.data.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.util.Locale

private val featureDateFormat = DateTimeFormatter.ofPattern("yyyy/MM/dd HH:mm", Locale.US)

private fun featureLaunchLabel(at: Instant): String =
    featureDateFormat.format(at.atZone(studentFeatureZone)) + " (توقيت بغداد)"

@Composable
private fun FeatureCountdown(manager: StudentFeatureManager, control: StudentFeatureControl) {
    val at = control.launchAt ?: return
    val seconds by produceState(
        initialValue = Duration.between(manager.now(), at).seconds.coerceAtLeast(0),
        key1 = manager, key2 = at
    ) {
        while (true) {
            val millis = Duration.between(manager.now(), at).toMillis()
            value = ((millis + 999) / 1000).coerceAtLeast(0)
            if (millis <= 0) break
            delay(minOf(1000L, millis))
        }
    }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        FeatureTimeChip((seconds / 86400).toString(), "يوم", Modifier.weight(1f))
        FeatureTimeChip(((seconds / 3600) % 24).toString(), "ساعة", Modifier.weight(1f))
        FeatureTimeChip(((seconds / 60) % 60).toString(), "دقيقة", Modifier.weight(1f))
        FeatureTimeChip((seconds % 60).toString(), "ثانية", Modifier.weight(1f))
    }
    Text(featureLaunchLabel(at), color = MaterialTheme.colorScheme.onSurfaceVariant,
        style = MaterialTheme.typography.bodySmall, textAlign = TextAlign.Center)

}

@Composable
private fun FeatureTimeChip(value: String, label: String, modifier: Modifier = Modifier) {
    val color = MaterialTheme.colorScheme
    Surface(modifier, shape = RoundedCornerShape(14.dp), color = color.surfaceVariant,
        border = BorderStroke(1.dp, color.outlineVariant)) {
        Column(Modifier.padding(horizontal = 4.dp, vertical = 10.dp), horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(value, color = color.primary, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
            Text(label, color = color.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
        }
    }
}

private fun studentFeatureIcon(feature: StudentFeature): ImageVector = when (feature) {
    StudentFeature.STORIES -> Icons.Rounded.AutoStories
    StudentFeature.REELS -> Icons.Rounded.SmartDisplay
    StudentFeature.POSTS -> Icons.Rounded.Article
    StudentFeature.CHATS -> Icons.Rounded.ChatBubbleOutline
    StudentFeature.ROOMS -> Icons.Rounded.Groups
    StudentFeature.STORE -> Icons.Rounded.Storefront
    StudentFeature.DIAMONDS -> Icons.Rounded.Diamond
    StudentFeature.FILE_READER -> Icons.Rounded.Description
    StudentFeature.SPEECH -> Icons.Rounded.RecordVoiceOver
    StudentFeature.EDUCATION -> Icons.Rounded.School
    StudentFeature.GAME_HUB -> Icons.Rounded.SportsEsports
    StudentFeature.GUESS_GAME -> Icons.Rounded.Psychology
    StudentFeature.WORD_DUEL -> Icons.Rounded.Groups
    StudentFeature.CONTEXT_RUN -> Icons.Rounded.Timer
    StudentFeature.LISTEN_SPELL -> Icons.Rounded.Headphones
    StudentFeature.GUESS_GAME_DIAMONDS -> Icons.Rounded.Diamond
}

@Composable
private fun FeatureUnavailableMessage(manager: StudentFeatureManager, feature: StudentFeature) {
    val control = manager.control(feature)
    val now = manager.now()
    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Surface(Modifier.size(68.dp), shape = RoundedCornerShape(16.dp), color = MaterialTheme.colorScheme.primaryContainer) {
            Box(contentAlignment = Alignment.Center) {
                Icon(Icons.Rounded.Schedule, null, tint = MaterialTheme.colorScheme.onPrimaryContainer, modifier = Modifier.size(36.dp))
            }
        }
        Text(control.messageAt(now), style = MaterialTheme.typography.titleLarge,
            fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
        if (control.effectiveAt(now) == FeatureAvailability.SCHEDULED) FeatureCountdown(manager, control)
    }
}

/** Real modal for a blocked feature tap, including taps from reader or speech components. */
@Composable
fun StudentFeatureGateDialog(
    manager: StudentFeatureManager,
    feature: StudentFeature,
    onDismiss: () -> Unit,
    onAvailable: () -> Unit = onDismiss
) {
    val status = manager.effectiveStatus(feature)
    val availableCallback by rememberUpdatedState(onAvailable)
    LaunchedEffect(feature, status) {
        if (status == FeatureAvailability.ACTIVE) availableCallback()
    }
    if (status == FeatureAvailability.ACTIVE) return
    androidx.compose.material3.AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(feature.label, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold) },
        shape = RoundedCornerShape(16.dp),
        containerColor = MaterialTheme.colorScheme.surface,
        text = { Box(Modifier.fillMaxWidth().heightIn(max = 320.dp).verticalScroll(rememberScrollState()), contentAlignment = Alignment.Center) { FeatureUnavailableMessage(manager, feature) } },
        confirmButton = { Button(onClick = onDismiss, shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth()) { Text("حسناً") } }
    )
}

/** Guard a route that is already open when Realtime hides or suspends it. */
@Composable
fun StudentFeatureUnavailableContent(manager: StudentFeatureManager, feature: StudentFeature) {
    Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).padding(22.dp), contentAlignment = Alignment.Center) {
        Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp), color = MaterialTheme.colorScheme.surface,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant)) {
            Box(Modifier.padding(24.dp), contentAlignment = Alignment.Center) { FeatureUnavailableMessage(manager, feature) }
        }
    }
}

@Composable
internal fun AdminFeatureControlPane(manager: StudentFeatureManager, onMessage: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    var editing by remember { mutableStateOf<StudentFeatureControl?>(null) }
    editing?.let { previous ->
        AdminFeatureEditor(
            manager = manager, previous = previous,
            onBack = { editing = null },
            onSaved = { editing = null; onMessage("تم حفظ إعداد الميزة ونشره لـBeta.") }
        )
        return
    }
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        item {
            Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp),
                color = MaterialTheme.colorScheme.surface, border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant)) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Icon(Icons.Rounded.Tune, null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(28.dp))
                        Text("التحكم الديناميكي بالميزات", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleLarge)
                    }
                    Text("تغييرات Beta مستقلة عن النسخة الأصلية، وتصل للمستخدمين من الخادم.",
                        color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                    if (!manager.connected) {
                        Surface(color = MaterialTheme.colorScheme.errorContainer, shape = RoundedCornerShape(14.dp)) {
                            Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Icon(Icons.Rounded.Info, null, tint = MaterialTheme.colorScheme.onErrorContainer)
                                    Text("إعدادات الخادم غير متاحة حالياً. الحفظ متوقف، وتُعرض آخر الإعدادات المؤكدة أو القيم الافتراضية.",
                                        color = MaterialTheme.colorScheme.onErrorContainer, style = MaterialTheme.typography.bodySmall)
                                }
                                OutlinedButton(onClick = manager::requestRefresh, enabled = !manager.loading,
                                    modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(14.dp)) {
                                    Icon(Icons.Rounded.Refresh, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); Text("إعادة الاتصال")
                                }
                            }
                        }
                    }
                }
            }
        }
        items(StudentFeature.values().toList(), key = { it.key }) { feature ->
            val control = manager.control(feature)
            val effective = manager.effectiveStatus(feature)
            val enabled = effective == FeatureAvailability.ACTIVE
            Surface(modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp), color = MaterialTheme.colorScheme.surface,
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant)) {
                Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Surface(Modifier.size(46.dp), shape = RoundedCornerShape(14.dp), color = MaterialTheme.colorScheme.primaryContainer) {
                            Box(contentAlignment = Alignment.Center) {
                                Icon(studentFeatureIcon(feature), null, tint = MaterialTheme.colorScheme.onPrimaryContainer, modifier = Modifier.size(24.dp))
                            }
                        }
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                            Text(feature.label, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
                            Surface(shape = RoundedCornerShape(14.dp), color = if (enabled) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceVariant) {
                                Text(effective.label, modifier = Modifier.padding(horizontal = 9.dp, vertical = 4.dp),
                                    color = if (enabled) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.onSurfaceVariant,
                                    style = MaterialTheme.typography.labelSmall)
                            }
                        }
                        Switch(
                            checked = enabled,
                            enabled = manager.connected && !manager.loading && !manager.saving,
                            onCheckedChange = { checked ->
                                scope.launch {
                                    manager.save(control, if (checked) FeatureAvailability.ACTIVE else FeatureAvailability.HIDDEN,
                                        control.customMessage, null)
                                        .onSuccess { onMessage("تم تحديث ${feature.label}.") }
                                        .onFailure { onMessage("تعذر حفظ الإعداد. حدّث البيانات وحاول مجدداً.") }
                                }
                            }
                        )
                    }
                    if (effective != FeatureAvailability.ACTIVE && control.customMessage.isNotBlank())
                        Text(control.customMessage, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    if (effective == FeatureAvailability.SCHEDULED) {
                        control.launchAt?.let {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Icon(Icons.Rounded.Schedule, null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(18.dp))
                                Text(featureLaunchLabel(it), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                    }
                    OutlinedButton(onClick = { editing = control }, enabled = manager.connected && !manager.loading && !manager.saving,
                        modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(14.dp)) {
                        Icon(Icons.Rounded.Edit, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp))
                        Text("الحالة، الرسالة والموعد")
                    }
                }
            }
        }
    }
}

@Composable
private fun AdminFeatureEditor(
    manager: StudentFeatureManager,
    previous: StudentFeatureControl,
    onBack: () -> Unit,
    onSaved: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val initial = (previous.launchAt?.takeIf { it.isAfter(manager.now()) } ?: manager.now().plusSeconds(3600))
        .atZone(studentFeatureZone).toLocalDateTime()
    var status by remember(previous.feature) { mutableStateOf(previous.effectiveAt(manager.now())) }
    var message by remember(previous.feature) { mutableStateOf(previous.customMessage) }
    var date by remember(previous.feature) { mutableStateOf(initial.toLocalDate()) }
    var time by remember(previous.feature) { mutableStateOf(initial.toLocalTime().withSecond(0).withNano(0)) }
    var error by remember(previous.feature) { mutableStateOf<String?>(null) }
    val launchAt = LocalDateTime.of(date, time).atZone(studentFeatureZone).toInstant()
    BackHandler(enabled = !manager.saving, onBack = onBack)
    Column(
        Modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        TextButton(onClick = onBack, enabled = !manager.saving) {
            Icon(Icons.Rounded.ArrowBack, null, Modifier.size(19.dp)); Spacer(Modifier.width(6.dp)); Text("رجوع")
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Surface(Modifier.size(46.dp), shape = RoundedCornerShape(14.dp), color = MaterialTheme.colorScheme.primaryContainer) {
                Box(contentAlignment = Alignment.Center) {
                    Icon(studentFeatureIcon(previous.feature), null, tint = MaterialTheme.colorScheme.onPrimaryContainer)
                }
            }
            Text(previous.feature.label, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        }
        FeatureAvailability.values().forEach { value ->
            Surface(
                modifier = Modifier.fillMaxWidth().clickable(enabled = !manager.saving) { status = value; error = null },
                shape = RoundedCornerShape(14.dp),
                color = if (status == value) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surface,
                border = BorderStroke(1.dp, if (status == value) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant)
            ) {
                Row(Modifier.padding(horizontal = 10.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                    RadioButton(selected = status == value, onClick = { status = value; error = null }, enabled = !manager.saving)
                    Text(value.label, color = if (status == value) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.onSurface,
                        fontWeight = if (status == value) FontWeight.SemiBold else FontWeight.Normal)
                }
            }
        }
        OutlinedTextField(
            value = message, onValueChange = { message = it.take(500) },
            label = { Text("رسالة مخصصة للمستخدم (اختياري)") },
            modifier = Modifier.fillMaxWidth(), minLines = 2, maxLines = 5,
            shape = RoundedCornerShape(14.dp), enabled = !manager.saving
        )
        if (status == FeatureAvailability.SCHEDULED) {
            Text("اختر تاريخ ووقت الإطلاق بتوقيت بغداد", fontWeight = FontWeight.Bold)
            OutlinedButton(
                onClick = {
                    DatePickerDialog(context, { _, y, m, d -> date = LocalDate.of(y, m + 1, d); error = null },
                        date.year, date.monthValue - 1, date.dayOfMonth).show()
                }, enabled = !manager.saving, modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(14.dp)
            ) { Icon(Icons.Rounded.CalendarMonth, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); Text(date.toString()) }
            OutlinedButton(
                onClick = {
                    TimePickerDialog(context, { _, h, m -> time = LocalTime.of(h, m); error = null },
                        time.hour, time.minute, true).show()
                }, enabled = !manager.saving, modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(14.dp)
            ) { Icon(Icons.Rounded.Schedule, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); Text(time.toString()) }
            Text(featureLaunchLabel(launchAt), color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        Button(
            onClick = {
                if (status == FeatureAvailability.SCHEDULED && !launchAt.isAfter(manager.now())) {
                    error = "اختر موعداً في المستقبل."
                } else {
                    scope.launch {
                        manager.save(previous, status, message, launchAt.takeIf { status == FeatureAvailability.SCHEDULED })
                            .onSuccess { onSaved() }
                            .onFailure {
                                error = "تعذر الحفظ أو تغير الإعداد على الخادم. حدّث القائمة وحاول مجدداً."
                            }
                    }
                }
            },
            enabled = manager.connected && !manager.saving && !manager.loading,
            modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(14.dp)
        ) { Icon(Icons.Rounded.Save, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); Text(if (manager.saving) "جارٍ الحفظ..." else "حفظ") }
    }
}

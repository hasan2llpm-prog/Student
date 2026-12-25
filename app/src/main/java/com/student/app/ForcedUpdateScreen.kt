package com.student.app

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import java.util.Locale
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

data class ForcedUpdateInfo(
    val minimumVersionCode: Int,
    val latestVersionCode: Int,
    val apkUrl: String,
    val message: String
)

@Composable
fun ForcedUpdateScreen(info: ForcedUpdateInfo) {
    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.surface) {
        Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
            Column(
                Modifier.fillMaxWidth().padding(12.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(16.dp)
            ) {
                Text("تحديث Student مطلوب", fontSize = 23.sp, fontWeight = FontWeight.Bold)
                Text(info.message.ifBlank { "يجب تحديث التطبيق للمتابعة." })
                if (info.apkUrl.isNotBlank()) UpdateDownloadPanel(info)
            }
        }
    }
}

@Composable
private fun UpdateDownloadPanel(info: ForcedUpdateInfo) {
    val context = LocalContext.current
    var state by remember(info) { mutableStateOf(UpdateDownloadProgress()) }
    var retry by remember(info) { mutableIntStateOf(0) }
    LaunchedEffect(info, retry) {
        state = UpdateDownloadProgress()
        val started = withContext(Dispatchers.IO) {
            runCatching { StudentUpdateManager.ensureDownload(context, info) }.getOrNull()
        }
        if (started == null) {
            state = UpdateDownloadProgress(status = UpdateDownloadStatus.FAILED)
            return@LaunchedEffect
        }
        while (true) {
            state = withContext(Dispatchers.IO) { StudentUpdateManager.progress(context, info) }
            when (state.status) {
                UpdateDownloadStatus.READY -> {
                    StudentUpdateManager.notifyReadyOnce(context, info)
                    break
                }
                UpdateDownloadStatus.FAILED, UpdateDownloadStatus.NONE -> {
                    state = state.copy(status = UpdateDownloadStatus.FAILED)
                    break
                }
                UpdateDownloadStatus.DOWNLOADING -> StudentUpdateManager.notifyAvailableOnce(context, info)
            }
            delay(1000L)
        }
    }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        when (state.status) {
            UpdateDownloadStatus.READY -> {
                Text("اكتمل التنزيل والتحقق من التحديث.")
                Button(
                    onClick = { StudentUpdateManager.install(context, info) },
                    modifier = Modifier.fillMaxWidth().height(52.dp)
                ) { Text("تثبيت الآن") }
            }
            UpdateDownloadStatus.FAILED -> {
                Text("تعذر إكمال التنزيل. تحقق من الاتصال والمساحة المتاحة.", color = MaterialTheme.colorScheme.error)
                Button(onClick = { retry++ }, modifier = Modifier.fillMaxWidth()) { Text("إعادة المحاولة") }
            }
            else -> {
                Text(when {
                    state.waitingForNetwork -> "بانتظار عودة الإنترنت"
                    state.paused -> "التنزيل متوقف مؤقتاً، وسيحاول النظام استئنافه"
                    state.pending || state.status == UpdateDownloadStatus.NONE -> "جارٍ تجهيز التنزيل"
                    state.differential && state.fraction == 1f -> "جارٍ تجهيز التحديث والتحقق منه"
                    state.differential -> "جارٍ تنزيل حزمة الفروقات"
                    else -> "جارٍ تنزيل التحديث"
                })
                val fraction = state.fraction
                if (fraction != null) {
                    LinearProgressIndicator(progress = { fraction }, modifier = Modifier.fillMaxWidth())
                    Text("${(fraction * 100).toInt()}% • ${formatUpdateBytes(state.downloadedBytes)} / ${formatUpdateBytes(state.totalBytes)}")
                } else {
                    LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
                    if (state.downloadedBytes > 0) Text("تم تنزيل ${formatUpdateBytes(state.downloadedBytes)}")
                }
            }
        }
    }
}

private fun formatUpdateBytes(bytes: Long): String =
    String.format(Locale.US, "%.1f MB", bytes / 1_000_000.0)

@Composable
fun UpdateAvailableDialog(info: ForcedUpdateInfo, onLater: () -> Unit) {
    val uri = LocalUriHandler.current
    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Column(Modifier.fillMaxSize()) {
            Row(Modifier.fillMaxWidth().padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = onLater) { Text("رجوع") }
                Text("تحديث Student", fontWeight = FontWeight.Black, style = MaterialTheme.typography.titleLarge)
            }
            HorizontalDivider()
            Column(Modifier.weight(1f).fillMaxWidth().padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("تحديث جديد متوفر", fontSize = 23.sp, fontWeight = FontWeight.Black)
                Text(info.message.ifBlank { "يتوفر إصدار أحدث من Student." })
                Text(
                    "يمكنك بدء التحديث من داخل التطبيق. سيطلب Android تأكيد التثبيت لحماية جهازك.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                Spacer(Modifier.weight(1f))
                Button(
                    onClick = { if (info.apkUrl.isNotBlank()) runCatching { uri.openUri(info.apkUrl) } },
                    enabled = info.apkUrl.isNotBlank(),
                    modifier = Modifier.fillMaxWidth().height(52.dp)
                ) { Text("تحديث الآن", fontWeight = FontWeight.Bold) }
                OutlinedButton(onClick = onLater, modifier = Modifier.fillMaxWidth().height(50.dp)) { Text("لاحقاً") }
            }
        }
    }
}

@Composable
fun DownloadedUpdateScreen(info: ForcedUpdateInfo) {
    val context = androidx.compose.ui.platform.LocalContext.current
    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.surface) {
        Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
            Card(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(28.dp),
                elevation = CardDefaults.cardElevation(defaultElevation = 0.dp)
            ) {
                Column(
                    Modifier.fillMaxWidth().padding(24.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(13.dp)
                ) {
                    Text("✓", fontSize = 42.sp, fontWeight = FontWeight.Black, color = MaterialTheme.colorScheme.primary)
                    Text("التحديث جاهز للتثبيت", fontSize = 23.sp, fontWeight = FontWeight.Black)
                    Text("اكتمل تنزيل Student في الخلفية. يجب تثبيت الإصدار الجديد للمتابعة.")
                    Button(
                        onClick = { StudentUpdateManager.install(context, info) },
                        modifier = Modifier.fillMaxWidth().height(52.dp)
                    ) { Text("تثبيت الآن", fontWeight = FontWeight.Bold) }
                    Text(
                        "قد يطلب Android السماح بتثبيت التطبيقات من Student في المرة الأولى فقط.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }
    }
}

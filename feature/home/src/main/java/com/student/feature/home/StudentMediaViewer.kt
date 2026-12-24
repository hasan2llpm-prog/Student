package com.student.feature.home

import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Environment
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.OpenInNew
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import coil.compose.AsyncImage
import com.student.core.data.StudentSession
import com.student.core.data.SupabaseApi
import com.student.core.data.StudentFeature
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID

internal fun studentDownload(context: Context, url: String, fileName: String? = null): Boolean = runCatching {
    val safeName = fileName?.takeIf { it.isNotBlank() }
        ?: Uri.parse(url).lastPathSegment?.substringBefore('?')?.takeIf { it.isNotBlank() }
        ?: "student-${System.currentTimeMillis()}"
    val request = DownloadManager.Request(Uri.parse(url))
        .setTitle(safeName)
        .setDescription("Student")
        .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
        .setAllowedOverMetered(true)
        .setAllowedOverRoaming(true)
        .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, safeName)
    (context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager).enqueue(request)
    true
}.getOrDefault(false)

internal fun studentOpenExternal(context: Context, url: String): Boolean = runCatching {
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    context.startActivity(intent)
    true
}.getOrDefault(false)

@Composable
fun StudentImageViewer(
    url: String,
    fileName: String? = null,
    onDismiss: () -> Unit
) {
    val context = LocalContext.current
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Box(Modifier.fillMaxSize().background(Color.Black), contentAlignment = Alignment.Center) {
            AsyncImage(
                model = url,
                contentDescription = fileName ?: "صورة",
                modifier = Modifier.fillMaxSize(),
                contentScale = ContentScale.Fit
            )
            Row(
                modifier = Modifier.align(Alignment.TopEnd).padding(12.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                FilledIconButton(
                    onClick = { studentDownload(context, url, fileName) },
                    colors = IconButtonDefaults.filledIconButtonColors(containerColor = Color.Black.copy(alpha = .55f))
                ) { Icon(Icons.Rounded.Download, "تحميل", tint = Color.White) }
                FilledIconButton(
                    onClick = onDismiss,
                    colors = IconButtonDefaults.filledIconButtonColors(containerColor = Color.Black.copy(alpha = .55f))
                ) { Icon(Icons.Rounded.Close, "إغلاق", tint = Color.White) }
            }
        }
    }
}

/**
 * Viewer requests are kept by the screen, never by an item inside a LazyColumn.
 * The actual reader uses a single continuous, vertical page list.
 */
internal data class StudentFileSelection(
    val url: String,
    val name: String,
    val kind: String
)

private fun studentFileSelection(url: String, fileName: String?, materialType: String?): StudentFileSelection {
    val urlName = Uri.parse(url).lastPathSegment.orEmpty().substringBefore('?')
    val givenName = fileName.orEmpty().trim()
    val imageExtensions = setOf("jpg", "jpeg", "png", "webp", "gif", "bmp")
    val documentExtensions = setOf("pdf", "docx", "txt")
    fun extension(name: String) = name.substringAfterLast('.', "").lowercase()
    val hint = materialType.orEmpty().lowercase().substringBefore(';').trim()
    val knownExtension = listOf(extension(urlName), extension(givenName)).firstOrNull {
        it in imageExtensions || it in documentExtensions
    }
    val kind = when {
        hint == "pdf" || hint == "application/pdf" -> "pdf"
        hint == "docx" || hint == "application/vnd.openxmlformats-officedocument.wordprocessingml.document" -> "docx"
        hint == "txt" || hint == "text/plain" -> "txt"
        hint == "image" || hint.startsWith("image/") -> "image"
        knownExtension != null && knownExtension in documentExtensions -> knownExtension
        knownExtension != null && knownExtension in imageExtensions -> "image"
        else -> "external"
    }
    var name = givenName.ifBlank { urlName.ifBlank { "student-file" } }
        .replace('/', '_').replace('\\', '_').filterNot { it.isISOControl() }.take(160).ifBlank { "student-file" }
    val suffix = if (kind == "image") knownExtension?.takeIf { it in imageExtensions } else kind.takeIf { it in documentExtensions }
    if (suffix != null && extension(name) != suffix) name += ".$suffix"
    return StudentFileSelection(url, name, kind)
}

@Composable
internal fun StudentFileViewer(
    api: SupabaseApi,
    session: StudentSession,
    selection: StudentFileSelection,
    onDismiss: () -> Unit
) {
    val manager = LocalStudentFeatureManager.current
    when (selection.kind) {
        "image" -> StudentImageViewer(selection.url, selection.name, onDismiss)
        "pdf", "docx", "txt" -> {
            when {
                manager != null && !manager.isVisible(StudentFeature.FILE_READER) -> {
                    LaunchedEffect(selection.url) { onDismiss() }
                    StudentFeatureUnavailableContent(manager, StudentFeature.FILE_READER)
                }
                manager != null && !manager.isActive(StudentFeature.FILE_READER) -> {
                    StudentFeatureUnavailableContent(manager, StudentFeature.FILE_READER)
                    StudentFeatureGateDialog(manager, StudentFeature.FILE_READER, onDismiss = onDismiss)
                }
                else -> StudentDocumentViewer(api, session, selection, onDismiss)
            }
        }
    }
}

@Composable
private fun StudentDocumentViewer(
    api: SupabaseApi,
    session: StudentSession,
    selection: StudentFileSelection,
    onDismiss: () -> Unit
) {
    val context = LocalContext.current
    val localFile = remember(selection.url, selection.kind) {
        File(context.cacheDir, "student-document-${UUID.randomUUID()}.${selection.kind}")
    }
    var ready by remember(localFile) { mutableStateOf(false) }
    var error by remember(localFile) { mutableStateOf<String?>(null) }
    DisposableEffect(localFile) { onDispose { localFile.delete() } }
    LaunchedEffect(localFile) {
        try {
            withContext(Dispatchers.IO) {
                val limit = when (selection.kind) {
                    "pdf" -> 50L * 1024L * 1024L
                    "docx" -> 20L * 1024L * 1024L
                    else -> 8L * 1024L * 1024L
                }
                var source = URL(selection.url)
                var redirects = 0
                while (true) {
                    coroutineContext.ensureActive()
                    require(source.protocol == "https") { "يجب أن يبدأ رابط الملف بـ HTTPS." }
                    val connection = (source.openConnection() as HttpURLConnection).apply {
                        connectTimeout = 15000
                        readTimeout = 30000
                        instanceFollowRedirects = false
                    }
                    try {
                        val status = connection.responseCode
                        if (status in setOf(301, 302, 303, 307, 308)) {
                            require(++redirects <= 5) { "تعذر تحميل الملف بعد عدة عمليات إعادة توجيه." }
                            val target = connection.getHeaderField("Location")
                                ?: error("رابط إعادة التوجيه غير صالح.")
                            source = URL(source, target)
                            require(source.protocol == "https") { "إعادة التوجيه إلى رابط غير آمن." }
                            continue
                        }
                        require(status in 200..299) { "تعذر تحميل الملف." }
                        require(connection.contentLengthLong <= limit) { "الملف أكبر من الحد المتاح للقراءة." }
                        connection.inputStream.use { input ->
                            FileOutputStream(localFile).use { output ->
                                val buffer = ByteArray(64 * 1024)
                                var total = 0L
                                while (true) {
                                    coroutineContext.ensureActive()
                                    val size = input.read(buffer)
                                    if (size < 0) break
                                    total += size
                                    require(total <= limit) { "الملف أكبر من الحد المتاح للقراءة." }
                                    output.write(buffer, 0, size)
                                }
                                require(total > 0L) { "الملف فارغ." }
                            }
                        }
                        break
                    } finally {
                        connection.disconnect()
                    }
                }
            }
            ready = true
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            error = failure.message ?: "تعذر فتح الملف."
        } finally {
            if (!ready) localFile.delete()
        }
    }

    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        if (ready) {
            InteractiveFileReaderScreen(
                api = api,
                session = session,
                onBack = onDismiss,
                initialFile = localFile,
                initialFileName = selection.name
            )
        } else {
            Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
                TextButton(onClick = onDismiss, modifier = Modifier.align(Alignment.TopStart).padding(8.dp)) {
                    Text("رجوع")
                }
                if (error != null) {
                    Text(error.orEmpty(), modifier = Modifier.align(Alignment.Center).padding(24.dp), color = MaterialTheme.colorScheme.error)
                } else {
                    Column(Modifier.align(Alignment.Center), horizontalAlignment = Alignment.CenterHorizontally) {
                        CircularProgressIndicator()
                        Spacer(Modifier.height(12.dp))
                        Text("جارٍ فتح الملف...")
                    }
                }
            }
        }
    }
}

@Composable
internal fun StudentFileActions(
    url: String,
    fileName: String? = null,
    materialType: String? = null,
    openLabel: String = "فتح",
    onOpen: (StudentFileSelection) -> Unit
) {
    val context = LocalContext.current
    val selection = remember(url, fileName, materialType) { studentFileSelection(url, fileName, materialType) }
    val manager = LocalStudentFeatureManager.current
    val document = selection.kind in setOf("pdf", "docx", "txt")
    val canOpen = !document || manager?.isVisible(StudentFeature.FILE_READER) != false
    val active = !document || manager?.isActive(StudentFeature.FILE_READER) != false
    var gateOpen by remember(selection.url, selection.kind) { mutableStateOf(false) }
    LaunchedEffect(active, canOpen) { if (active || !canOpen) gateOpen = false }
    if (gateOpen && manager != null && canOpen && !active) {
        StudentFeatureGateDialog(manager, StudentFeature.FILE_READER, onDismiss = { gateOpen = false }, onAvailable = { gateOpen = false })
    }
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
        if (canOpen) TextButton(onClick = {
            if (selection.kind == "external") studentOpenExternal(context, url)
            else if (document && manager?.isActive(StudentFeature.FILE_READER) == false) {
                if (manager?.isVisible(StudentFeature.FILE_READER) == true) gateOpen = true
            } else onOpen(selection)
        }) {
            Icon(Icons.Rounded.OpenInNew, null)
            Spacer(Modifier.width(4.dp))
            Text(openLabel)
        }
        TextButton(onClick = { studentDownload(context, url, selection.name) }) {
            Icon(Icons.Rounded.Download, null)
            Spacer(Modifier.width(4.dp))
            Text("تحميل")
        }
    }
}

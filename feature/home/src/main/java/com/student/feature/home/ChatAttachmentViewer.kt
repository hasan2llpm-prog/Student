package com.student.feature.home

import android.graphics.Bitmap
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import android.net.Uri
import android.widget.MediaController
import android.widget.VideoView
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

internal data class ChatAttachment(val url: String, val type: String, val name: String)

@Composable
internal fun ChatAttachmentViewer(attachment: ChatAttachment, onClose: () -> Unit, onExternal: () -> Unit) {
    val context = LocalContext.current
    val isPdf = attachment.name.endsWith(".pdf", true) || attachment.url.substringBefore('?').endsWith(".pdf", true)
    val playable = attachment.type in listOf("video","audio")
    val safeUrl = Uri.parse(attachment.url).scheme == "https"
    var video by remember(attachment.url) { mutableStateOf<VideoView?>(null) }
    var error by remember(attachment.url) { mutableStateOf<String?>(null) }
    var file by remember(attachment.url) { mutableStateOf<File?>(null) }
    var page by remember(attachment.url) { mutableIntStateOf(0) }
    var total by remember(attachment.url) { mutableIntStateOf(0) }
    var bitmap by remember(attachment.url) { mutableStateOf<Bitmap?>(null) }
    val cache = remember(attachment.url) { File.createTempFile("student_attachment_", ".pdf", context.cacheDir) }
    DisposableEffect(attachment.url) {
        onDispose { video?.stopPlayback(); cache.delete() }
    }
    LaunchedEffect(attachment.url) {
        if (!safeUrl || !isPdf) return@LaunchedEffect
        val result = withContext(Dispatchers.IO) {
            runCatching {
                val conn = URL(attachment.url).openConnection() as HttpURLConnection
                conn.instanceFollowRedirects = false
                conn.connectTimeout = 15000; conn.readTimeout = 20000
                try {
                    check(conn.responseCode == 200) { "تعذر تحميل المستند." }
                    val limit = 100L * 1024 * 1024
                    check(conn.contentLengthLong <= limit) { "المستند كبير جدًا." }
                    conn.inputStream.use { input -> cache.outputStream().use { output ->
                        val buffer = ByteArray(32768); var count = 0L
                        while (true) {
                            val n = input.read(buffer); if (n < 0) break
                            count += n; check(count <= limit) { "المستند كبير جدًا." }; output.write(buffer, 0, n)
                        }
                    } }
                    cache
                } finally { conn.disconnect() }
            }
        }
        result.onSuccess { file = it }.onFailure { error = it.message ?: "تعذر فتح المستند." }
    }
    LaunchedEffect(file, page) {
        val pdf = file ?: return@LaunchedEffect
        val result = withContext(Dispatchers.IO) {
            runCatching {
                PdfRenderer(ParcelFileDescriptor.open(pdf, ParcelFileDescriptor.MODE_READ_ONLY)).use { reader ->
                    val pages = reader.pageCount
                    reader.openPage(page.coerceIn(0, pages - 1)).use { p ->
                        val scale = (1400f / maxOf(p.width, p.height)).coerceAtMost(2f)
                        val b = Bitmap.createBitmap((p.width*scale).toInt().coerceAtLeast(1), (p.height*scale).toInt().coerceAtLeast(1), Bitmap.Config.ARGB_8888)
                        b.eraseColor(android.graphics.Color.WHITE)
                        p.render(b,null,null,PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                        pages to b
                    }
                }
            }
        }
        result.onSuccess { (pages, image) -> total=pages; bitmap=image }.onFailure { error="تعذر قراءة PDF." }
    }
    Dialog(onDismissRequest=onClose,properties=DialogProperties(usePlatformDefaultWidth=false)) {
        Surface(Modifier.fillMaxSize(),color=MaterialTheme.colorScheme.surface) {
            Column(Modifier.fillMaxSize().padding(16.dp),horizontalAlignment=Alignment.CenterHorizontally) {
                Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically) {
                    Text(attachment.name.ifBlank{"مرفق"},Modifier.weight(1f),maxLines=2)
                    TextButton(onClick=onClose){Text("إغلاق")}
                }
                when {
                    !safeUrl -> Text("رابط المرفق غير مدعوم.")
                    playable -> AndroidView(modifier=Modifier.fillMaxWidth().weight(1f),factory={ ctx ->
                        VideoView(ctx).apply {
                            val controller=MediaController(ctx)
                            controller.setAnchorView(this); setMediaController(controller)
                            setOnErrorListener { _,_,_ -> error="تعذر تشغيل المرفق.";true }
                            setVideoURI(Uri.parse(attachment.url)); setOnPreparedListener { start() }; video=this
                        }
                    })
                    isPdf -> {
                        Box(Modifier.weight(1f).fillMaxWidth(),contentAlignment=Alignment.Center) {
                            if (bitmap != null) Image(bitmap!!.asImageBitmap(),null,Modifier.fillMaxSize()) else if(error==null) CircularProgressIndicator()
                        }
                        Row(verticalAlignment=Alignment.CenterVertically) {
                            TextButton(onClick={page--},enabled=page>0){Text("السابق")}
                            Text(if(total>0) "${page+1} / $total" else "PDF")
                            TextButton(onClick={page++},enabled=page+1<total){Text("التالي")}
                        }
                    }
                    else -> Box(Modifier.weight(1f),contentAlignment=Alignment.Center){Text("هذا النوع يحتاج تطبيقًا يدعم الملف.")}
                }
                error?.let { Text(it,color=MaterialTheme.colorScheme.error) }
                if(safeUrl) OutlinedButton(onClick=onExternal){Text("فتح باستخدام تطبيق آخر")}
            }
        }
    }
}

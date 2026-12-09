package com.student.feature.home

import android.graphics.Bitmap
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.text.ClickableText
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Description
import androidx.compose.material.icons.rounded.FolderOpen
import androidx.compose.material.icons.rounded.RecordVoiceOver
import androidx.compose.material.icons.rounded.Translate
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.platform.LocalContext
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import com.student.core.data.StudentSession
import com.student.core.data.SupabaseApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import java.io.File
import java.io.FileOutputStream

private data class FileWordCard(val word: String, val translation: String, val synonyms: String)

private fun fileNameOf(context: android.content.Context, uri: Uri): String {
    return runCatching {
        context.contentResolver.query(uri, arrayOf("_display_name"), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) cursor.getString(0) else null
        }
    }.getOrNull() ?: uri.lastPathSegment?.substringAfterLast('/') ?: "الملف"
}

private fun isPdf(context: android.content.Context, uri: Uri): Boolean =
    context.contentResolver.getType(uri).equals("application/pdf", true) || uri.toString().contains(".pdf", true)

private suspend fun readTextFile(context: android.content.Context, uri: Uri): String = withContext(Dispatchers.IO) {
    context.contentResolver.openInputStream(uri)?.bufferedReader()?.use { it.readText() }.orEmpty()
}

private suspend fun copyUriToCache(context: android.content.Context, uri: Uri): File = withContext(Dispatchers.IO) {
    val file = File(context.cacheDir, "student-learning-${uri.hashCode()}-${System.currentTimeMillis()}")
    context.contentResolver.openInputStream(uri)?.use { input -> FileOutputStream(file).use { output -> input.copyTo(output, 64 * 1024) } }
        ?: error("تعذر قراءة الملف")
    require(file.length() <= 50L * 1024L * 1024L) { "حجم الملف أكبر من الحد المدعوم (50MB)." }
    file
}

private suspend fun ocrBitmap(recognizer: com.google.mlkit.vision.text.TextRecognizer, bitmap: Bitmap): String =
    withContext(Dispatchers.IO) {
        kotlinx.coroutines.suspendCancellableCoroutine { continuation ->
            recognizer.process(InputImage.fromBitmap(bitmap, 0))
                .addOnSuccessListener { result -> if (continuation.isActive) continuation.resume(result.text) {} }
                .addOnFailureListener { if (continuation.isActive) continuation.resume("") {} }
        }
    }

private suspend fun extractFileText(context: android.content.Context, uri: Uri, recognizer: com.google.mlkit.vision.text.TextRecognizer): String {
    val type = context.contentResolver.getType(uri).orEmpty()
    if (!isPdf(context, uri) && (type.startsWith("text/") || type.isBlank())) return readTextFile(context, uri).take(100_000)
    if (!isPdf(context, uri)) {
        val bitmap = context.contentResolver.openInputStream(uri)?.use {
            val options = android.graphics.BitmapFactory.Options().apply {
                inSampleSize = 2
                inPreferredConfig = Bitmap.Config.RGB_565
            }
            android.graphics.BitmapFactory.decodeStream(it, null, options)
        }
            ?: return ""
        return ocrBitmap(recognizer, bitmap).take(100_000)
    }
    val file = copyUriToCache(context, uri)
    return try {
        withContext(Dispatchers.IO) {
            ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY).use { descriptor ->
                PdfRenderer(descriptor).use { renderer ->
                    buildString {
                        val pages = renderer.pageCount.coerceAtMost(30)
                        for (index in 0 until pages) {
                            renderer.openPage(index).use { page ->
                                val width = 1400.coerceAtMost(page.width * 2)
                                val height = (width.toFloat() / page.width * page.height).toInt().coerceAtLeast(1)
                                val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
                                bitmap.eraseColor(android.graphics.Color.WHITE)
                                page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                                val text = ocrBitmap(recognizer, bitmap)
                                if (text.isNotBlank()) append("\n\n").append(text)
                                bitmap.recycle()
                            }
                        }
                    }.toString().take(100_000)
                }
            }
        }
    } finally {
        file.delete()
    }
}

private fun clickableEnglishText(text: String): AnnotatedString = buildAnnotatedString {
    val pattern = Regex("[A-Za-z]+(?:'[A-Za-z]+)?")
    var cursor = 0
    pattern.findAll(text).forEach { match ->
        append(text.substring(cursor, match.range.first))
        val start = length
        addStringAnnotation("word", match.value, start, start + match.value.length)
        withStyle(SpanStyle(color = Color(0xFF126E82), fontWeight = FontWeight.Bold)) { append(match.value) }
        pop()
        cursor = match.range.last + 1
    }
    append(text.substring(cursor))
}

@Composable
fun FileLearningScreen(api: SupabaseApi, session: StudentSession) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val speech = rememberStudentSpeechController()
    val recognizer = remember { TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS) }
    var selectedUri by remember { mutableStateOf<Uri?>(null) }
    var name by remember { mutableStateOf("") }
    var content by remember { mutableStateOf("") }
    var loading by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    var selectedCard by remember { mutableStateOf<FileWordCard?>(null) }
    var cardLoading by remember { mutableStateOf(false) }

    DisposableEffect(Unit) { onDispose { recognizer.close(); speech.stop() } }
    LaunchedEffect(message) { if (message != null) { kotlinx.coroutines.delay(4500); message = null } }

    fun load(uri: Uri) {
        selectedUri = uri
        name = fileNameOf(context, uri)
        content = ""
        loading = true
        scope.launch {
            runCatching { extractFileText(context, uri, recognizer) }
                .onSuccess { text -> content = text; if (text.isBlank()) message = "لم يتم العثور على نص قابل للقراءة في الملف." }
                .onFailure { message = it.message ?: "تعذر قراءة الملف." }
            loading = false
        }
    }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        uri?.let {
            runCatching { context.contentResolver.takePersistableUriPermission(it, android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION) }
            load(it)
        }
    }
    val annotated = remember(content) { clickableEnglishText(content) }

    fun selectWord(word: String) {
        val clean = word.lowercase()
        speech.speak(clean, "british", "normal")
        selectedCard = FileWordCard(clean, "جاري جلب الترجمة...", "جاري جلب المرادفات...")
        cardLoading = true
        scope.launch {
            val prompt = "Create a compact English learning card for the word '$clean'. Return exactly three short lines: Arabic translation; Synonyms: two English synonyms; Example: one short sentence."
            withContext(Dispatchers.IO) { api.callStudentAi(session, "ask", prompt) }
                .onSuccess { answer ->
                    val lines = answer.lines().filter { it.isNotBlank() }
                    val translation = lines.firstOrNull().orEmpty().ifBlank { "ترجمة غير متاحة" }
                    val synonyms = lines.drop(1).joinToString(" ").ifBlank { "مرادفات غير متاحة" }
                    selectedCard = FileWordCard(clean, translation, synonyms)
                }
                .onFailure { selectedCard = FileWordCard(clean, "تعذر جلب الترجمة حالياً", "حاول مرة أخرى عند توفر الإنترنت") }
            cardLoading = false
        }
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize().background(Color(0xFFF5F7FA)),
        contentPadding = PaddingValues(14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            Card(Modifier.fillMaxWidth(), shape = RoundedCornerShape(22.dp), colors = CardDefaults.cardColors(Color.White), border = BorderStroke(1.dp, StudentBorder)) {
                Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Rounded.Description, null, tint = StudentTeal, modifier = Modifier.size(30.dp))
                        Spacer(Modifier.width(9.dp))
                        Column(Modifier.weight(1f)) {
                            Text("التعلم من ملف", fontWeight = FontWeight.Black, fontSize = 19.sp)
                            Text("افتح ملفاً واضغط على أي كلمة إنجليزية", color = StudentMuted, fontSize = 12.sp)
                        }
                    }
                    Button(onClick = { picker.launch(arrayOf("text/*", "application/pdf", "image/*", "text/markdown")) }, modifier = Modifier.fillMaxWidth(), colors = ButtonDefaults.buttonColors(containerColor = StudentTeal), shape = RoundedCornerShape(14.dp)) {
                        Icon(Icons.Rounded.FolderOpen, null); Spacer(Modifier.width(7.dp)); Text(if (name.isBlank()) "اختيار ملف من الهاتف" else "اختيار ملف آخر", fontWeight = FontWeight.Bold)
                    }
                    if (name.isNotBlank()) Text(name, color = StudentBlue, fontWeight = FontWeight.Bold, modifier = Modifier.fillMaxWidth(), textAlign = TextAlign.Center)
                }
            }
        }
        if (loading) item { Box(Modifier.fillMaxWidth().height(140.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(color = StudentTeal) } }
        if (content.isNotBlank()) item {
            Card(Modifier.fillMaxWidth(), shape = RoundedCornerShape(18.dp), colors = CardDefaults.cardColors(Color.White), border = BorderStroke(1.dp, StudentBorder)) {
                Column(Modifier.fillMaxWidth().padding(15.dp).verticalScroll(rememberScrollState())) {
                    Text("اضغط على الكلمة لسماعها ومعرفة معناها", color = StudentMuted, fontSize = 12.sp, modifier = Modifier.padding(bottom = 10.dp))
                    ClickableText(text = annotated, style = MaterialTheme.typography.bodyLarge.copy(color = StudentText, lineHeight = 29.sp), onClick = { offset -> annotated.getStringAnnotations("word", offset, offset).firstOrNull()?.let { selectWord(it.item) } })
                }
            }
        }
        message?.let { text -> item { Text(text, color = Color(0xFFB42318), fontSize = 12.sp) } }
    }

    selectedCard?.let { card ->
        Dialog(onDismissRequest = { selectedCard = null }, properties = DialogProperties(usePlatformDefaultWidth = false)) {
            Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
                Card(Modifier.fillMaxWidth(), shape = RoundedCornerShape(22.dp), colors = CardDefaults.cardColors(Color.White), border = BorderStroke(1.dp, Color(0xFFB9E5DA))) {
                    Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(card.word, fontSize = 27.sp, fontWeight = FontWeight.Black, color = StudentBlue, modifier = Modifier.weight(1f))
                            IconButton(onClick = { speech.speak(card.word, "british", "normal") }) { Icon(Icons.Rounded.RecordVoiceOver, "النطق البريطاني", tint = StudentTeal) }
                            IconButton(onClick = { selectedCard = null }) { Icon(Icons.Rounded.Close, "إغلاق", tint = StudentMuted) }
                        }
                        HorizontalDivider(color = StudentBorder)
                        if (cardLoading) CircularProgressIndicator(Modifier.size(22.dp), color = StudentTeal)
                        Text("الترجمة: ${card.translation}", fontSize = 17.sp, color = StudentText)
                        Text("المرادفات: ${card.synonyms}", fontSize = 16.sp, color = StudentText)
                    }
                }
            }
        }
    }
}

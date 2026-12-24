package com.student.feature.home

import android.graphics.Bitmap
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.ClickableText
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Bookmark
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.FolderOpen
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.student.core.data.StudentFeature
import com.student.core.data.StudentSession
import com.student.core.data.SupabaseApi
import kotlinx.coroutines.*
import java.io.File

private data class SelectedReaderWord(val page: Int, val offset: Int, val word: String)
private data class ReaderTextRun(val offset: Int, val text: String)
private data class ReaderPageLoad(val content: ReaderPageContent? = null, val error: String? = null)

private fun textRuns(text: String): List<ReaderTextRun> = buildList {
    var start = 0
    while (start < text.length) {
        val end = start + cutAt(text.subSequence(start, text.length), 1800)
        add(ReaderTextRun(start, text.substring(start, end)))
        start = end
    }
}

/**
 * Opens a local document (SAF picker) or a caller-owned cached attachment. All
 * page items are in a single continuous vertical LazyColumn, with visible-page
 * extraction and a six-page memory cache. No horizontal paging.
 */
@Composable
fun InteractiveFileReaderScreen(
    api: SupabaseApi,
    session: StudentSession,
    onBack: () -> Unit,
    initialFile: File? = null,
    initialFileName: String? = null
) {
    val manager = LocalStudentFeatureManager.current
    if (manager != null && !manager.isVisible(StudentFeature.FILE_READER)) {
        LaunchedEffect(manager) { onBack() }
        return
    }
    if (manager != null && !manager.isActive(StudentFeature.FILE_READER)) {
        StudentFeatureGateDialog(manager, StudentFeature.FILE_READER, onDismiss = onBack, onAvailable = {})
        return
    }
    val context = LocalContext.current
    val app = context.applicationContext
    val scope = rememberCoroutineScope()
    val speech = rememberStudentSpeechController()
    val lookup = remember(app) { ReaderWordLookup(app) }
    val reviewStore = remember(app, session.userId) { ReaderReviewStore(app, session.userId) }
    val wordCache = remember(session.userId) { linkedMapOf<String, ReaderWordMeaning>() }
    var request by remember(initialFile, initialFileName) {
        mutableStateOf(initialFile?.let { ReaderFileRequest(file = it, displayName = initialFileName) })
    }
    var document by remember { mutableStateOf<InteractiveReaderDocument?>(null) }
    var opening by remember { mutableStateOf(false) }
    var openError by remember { mutableStateOf<String?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    var selected by remember { mutableStateOf<SelectedReaderWord?>(null) }
    var localMeaning by remember { mutableStateOf<ReaderWordMeaning?>(null) }
    var onlineMeaning by remember { mutableStateOf<ReaderWordMeaning?>(null) }
    var looking by remember { mutableStateOf(false) }
    var lookupError by remember { mutableStateOf<String?>(null) }
    var reviewOpen by remember { mutableStateOf(false) }
    var reviewWords by remember { mutableStateOf<List<ReaderReviewWord>>(emptyList()) }
    var saving by remember { mutableStateOf(false) }
    var fontSize by remember { mutableIntStateOf(19) }
    var spacing by remember { mutableIntStateOf(1) }
    var night by remember { mutableStateOf(false) }
    var onlineEnabled by remember { mutableStateOf(true) }

    val pageBackground = if (night) Color(0xFF131A21) else Color(0xFFFFFDF7)
    val pageTextColor = if (night) Color(0xFFE8EDF0) else Color(0xFF232529)
    val dividerColor = if (night) Color(0xFF41505C) else Color(0xFFE0DDD5)
    val highlightColor = if (night) Color(0xFF66562B) else Color(0xFFFFE68B)
    val lineMultiplier = listOf(1.25f, 1.55f, 1.85f)[spacing]

    fun dismissWord() {
        speech.stop()
        selected = null
        localMeaning = null
        onlineMeaning = null
        lookupError = null
        looking = false
    }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) {
            dismissWord()
            request = ReaderFileRequest(uri = uri)
        }
    }
    fun chooseFile() {
        picker.launch(arrayOf("application/pdf",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "text/plain", "application/octet-stream"))
    }

    // Each request owns its resource until replacement or screen disposal. Assign
    // the handle within IO so cancellation during the dispatcher hand-off cannot
    // orphan an opened PDF/temp directory.
    LaunchedEffect(request) {
        document = null
        openError = null
        val input = request ?: return@LaunchedEffect
        dismissWord()
        opening = true
        var opened: InteractiveReaderDocument? = null
        try {
            withContext(Dispatchers.IO) {
                opened = InteractiveReaderDocument.open(app, input)
            }
            document = opened
            opening = false
            awaitCancellation()
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (failure: Exception) {
            openError = when (failure) {
                is java.nio.charset.CharacterCodingException -> "ملف TXT ليس بترميز UTF-8 أو UTF-16 مدعوم."
                is IllegalArgumentException, is IllegalStateException -> failure.message?.take(220) ?: "تعذر قراءة الملف."
                else -> "تعذر قراءة الملف. تأكد من أنه صالح وغير محمي."
            }
            opening = false
        } finally {
            opened?.close()
        }
    }

    LaunchedEffect(reviewStore) { reviewWords = reviewStore.list() }
    LaunchedEffect(message) {
        if (message != null) {
            delay(3800L)
            message = null
        }
    }

    LaunchedEffect(selected, onlineEnabled, session.userId) {
        localMeaning = null
        onlineMeaning = null
        lookupError = null
        val token = selected?.word ?: return@LaunchedEffect
        if (readerAlreadyArabic(token)) {
            looking = false
            lookupError = "الكلمة عربية بالفعل."
            return@LaunchedEffect
        }
        if (token.length > 100) {
            looking = false
            lookupError = "هذه الكلمة أطول من حد الترجمة المدعوم."
            return@LaunchedEffect
        }
        looking = true
        val key = readerWordKey(token)
        val saved = reviewWords.firstOrNull { readerWordKey(it.meaning.word) == key }?.meaning
            ?.let { it.copy(source = "مراجعتك على الجهاز") }
        try {
            val local = lookup.local(token)
            localMeaning = local ?: saved
            val cached = wordCache[key]
            if (onlineEnabled && cached != null) {
                onlineMeaning = cached
            } else if (onlineEnabled) {
                // The local dictionary appears immediately if found. Debounce
                // rapid taps, then try online only for the latest selected word.
                delay(260L)
                val online = lookup.online(api, session, token, local?.pos ?: saved?.pos)
                if (online != null) {
                    onlineMeaning = online
                    wordCache[key] = online
                    while (wordCache.size > 128) wordCache.remove(wordCache.keys.first())
                }
            }
            if (localMeaning == null && onlineMeaning == null) {
                lookupError = "الكلمة غير موجودة في القاموس المحلي، ولم تتوفر ترجمة عبر الإنترنت."
            }
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (_: Exception) {
            if (localMeaning == null) lookupError = "تعذر الحصول على ترجمة لهذه الكلمة."
        } finally {
            // A canceled effect cannot reset the spinner belonging to a new tap.
            if (currentCoroutineContext().isActive) looking = false
        }
    }

    fun pronounce(word: String, accent: String) {
        if (!speech.requestAccess()) return
        if (!speech.speak(word, accent, false)) message = "الصوت المطلوب غير متوفر في محرك النطق على جهازك."
    }

    BackHandler {
        when {
            reviewOpen -> reviewOpen = false
            selected != null -> dismissWord()
            else -> onBack()
        }
    }

    Column(Modifier.fillMaxSize().background(pageBackground)) {
        // Keep reading controls and document contents in a single-column layout.
        Surface(color = pageBackground) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 4.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = {
                        if (selected != null) dismissWord() else onBack()
                    }) { Icon(Icons.Rounded.ArrowBack, "رجوع", tint = pageTextColor) }
                    Text(
                        document?.title ?: "قارئ الملفات",
                        modifier = Modifier.weight(1f),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        style = MaterialTheme.typography.titleMedium,
                        color = pageTextColor
                    )
                    if (initialFile == null) {
                        IconButton(onClick = ::chooseFile) {
                            Icon(Icons.Rounded.FolderOpen, "فتح ملف", tint = pageTextColor)
                        }
                    }
                    IconButton(onClick = { reviewOpen = true }) {
                        Icon(Icons.Rounded.Bookmark, "مراجعة الكلمات", tint = pageTextColor)
                    }
                }
                Row(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceEvenly,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    TextButton(onClick = { fontSize = (fontSize - 1).coerceAtLeast(14) },
                        enabled = fontSize > 14) { Text("A−", color = pageTextColor) }
                    Text(fontSize.toString(), color = pageTextColor, style = MaterialTheme.typography.labelMedium)
                    TextButton(onClick = { fontSize = (fontSize + 1).coerceAtMost(32) },
                        enabled = fontSize < 32) { Text("A+", color = pageTextColor) }
                    TextButton(onClick = { spacing = (spacing + 1) % 3 }) {
                        Text("تباعد ${spacing + 1}", color = pageTextColor)
                    }
                    TextButton(onClick = { night = !night }) {
                        Text(if (night) "نهاري" else "ليلي", color = pageTextColor)
                    }
                }
                Row(Modifier.fillMaxWidth().padding(horizontal = 9.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        if (onlineEnabled) "أونلاين: تُرسل الكلمة المختارة فقط" else "بدون نت: القاموس المحلي والكلمات المحفوظة",
                        modifier = Modifier.weight(1f),
                        style = MaterialTheme.typography.labelSmall,
                        color = pageTextColor
                    )
                    Switch(checked = onlineEnabled, onCheckedChange = { onlineEnabled = it })
                }
            }
        }
        HorizontalDivider(color = dividerColor)

        message?.let {
            Text(it, Modifier.fillMaxWidth().padding(8.dp), color = pageTextColor,
                style = MaterialTheme.typography.bodySmall)
        }

        val currentDocument = document
        when {
            opening -> Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    CircularProgressIndicator()
                    Text("جارٍ تجهيز الملف للقراءة…", color = pageTextColor)
                }
            }
            openError != null -> Box(Modifier.weight(1f).fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(openError.orEmpty(), color = pageTextColor)
                    if (initialFile == null) Button(onClick = ::chooseFile) { Text("اختيار ملف آخر") }
                }
            }
            currentDocument == null -> Box(Modifier.weight(1f).fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Icon(Icons.Rounded.FolderOpen, contentDescription = null,
                        modifier = Modifier.size(52.dp), tint = pageTextColor)
                    Text("افتح PDF أو DOCX أو TXT، واضغط على أي كلمة لعرض ترجمتها.", color = pageTextColor)
                    Button(onClick = ::chooseFile) { Text("اختيار ملف من الجهاز") }
                }
            }
            else -> key(currentDocument) {
                LazyColumn(
                    modifier = Modifier.weight(1f).fillMaxWidth(),
                    contentPadding = PaddingValues(horizontal = 18.dp, vertical = 12.dp)
                ) {
                    items(currentDocument.pageCount, key = { it }) { index ->
                        ReaderPage(
                            document = currentDocument,
                            index = index,
                            fontSize = fontSize,
                            lineMultiplier = lineMultiplier,
                            textColor = pageTextColor,
                            dividerColor = dividerColor,
                            highlightColor = highlightColor,
                            selected = selected?.takeIf { it.page == index },
                            onWord = { offset, word ->
                                speech.stop()
                                if (selected?.page == index && selected?.offset == offset) dismissWord()
                                else {
                                    localMeaning = null
                                    onlineMeaning = null
                                    lookupError = null
                                    looking = true
                                    selected = SelectedReaderWord(index, offset, word)
                                }
                            }
                        )
                    }
                }
            }
        }

        // The explanation card does not close or replace the reader or reset
        // the LazyColumn scroll state. Tap another word to update it in place.
        selected?.let { selection ->
            val meaning = onlineMeaning ?: localMeaning
            Surface(
                color = if (night) Color(0xFF202B34) else MaterialTheme.colorScheme.surface,
                tonalElevation = 2.dp,
                shadowElevation = 5.dp
            ) {
                Column(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 6.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(selection.word.take(100), color = pageTextColor,
                                style = MaterialTheme.typography.titleLarge)
                            Text(
                                meaning?.pos?.let { "نوع الكلمة في القاموس: $it" } ?: "نوع الكلمة غير متوفر",
                                style = MaterialTheme.typography.labelSmall, color = pageTextColor
                            )
                        }
                        IconButton(onClick = ::dismissWord) {
                            Icon(Icons.Rounded.Close, "إغلاق الترجمة", tint = pageTextColor)
                        }
                    }
                    meaning?.let {
                        Column(Modifier.heightIn(max = 95.dp).verticalScroll(rememberScrollState())) {
                            Text(it.translation, color = pageTextColor, style = MaterialTheme.typography.bodyLarge)
                        }
                        Text(it.source, color = pageTextColor, style = MaterialTheme.typography.labelSmall)
                    }
                    if (looking) {
                        LinearProgressIndicator(Modifier.fillMaxWidth())
                        Text(if (meaning == null) "جارٍ البحث عن الكلمة…" else "جارٍ التحقق من الترجمة عبر الإنترنت…",
                            color = pageTextColor, style = MaterialTheme.typography.labelSmall)
                    }
                    lookupError?.let { Text(it, color = pageTextColor, style = MaterialTheme.typography.bodySmall) }
                    Row(
                        Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(5.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        if (speech.isVisible) {
                            TextButton(
                                enabled = selection.word.length <= 100 && Regex("[A-Za-z]").containsMatchIn(selection.word),
                                onClick = { pronounce(selection.word, "american") }
                            ) { Text("US 🔊", color = pageTextColor) }
                            TextButton(
                                enabled = selection.word.length <= 100 && Regex("[A-Za-z]").containsMatchIn(selection.word),
                                onClick = { pronounce(selection.word, "british") }
                            ) { Text("UK 🔊", color = pageTextColor) }
                        }
                        Spacer(Modifier.weight(1f))
                        Button(
                            enabled = meaning != null && !saving,
                            onClick = {
                                val value = meaning ?: return@Button
                                scope.launch {
                                    saving = true
                                    try {
                                        reviewStore.save(value).onSuccess {
                                            reviewWords = reviewStore.list()
                                            message = "تم حفظ ${value.word} في قائمة المراجعة."
                                        }.onFailure { message = it.message ?: "تعذر حفظ الكلمة." }
                                    } finally { saving = false }
                                }
                            }
                        ) { Text(if (saving) "جارٍ الحفظ" else "حفظ الكلمة") }
                    }
                }
            }
        }
    }

    if (reviewOpen) {
        AlertDialog(
            onDismissRequest = { reviewOpen = false },
            title = { Text("كلماتي للمراجعة • ${reviewWords.size}") },
            text = {
                if (reviewWords.isEmpty()) {
                    Text("لا توجد كلمات محفوظة. اضغط على كلمة أثناء القراءة ثم اختر حفظ الكلمة.")
                } else {
                    LazyColumn(Modifier.fillMaxWidth().heightIn(max = 400.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        items(reviewWords, key = { readerWordKey(it.meaning.word) }) { saved ->
                            val card = saved.meaning
                            Column(Modifier.fillMaxWidth()) {
                                Text(card.word, style = MaterialTheme.typography.titleMedium)
                                Text(card.translation)
                                card.pos?.let { Text(it, style = MaterialTheme.typography.labelSmall) }
                                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                    if (speech.isVisible) {
                                        TextButton(onClick = { pronounce(card.word, "american") }) { Text("US 🔊") }
                                        TextButton(onClick = { pronounce(card.word, "british") }) { Text("UK 🔊") }
                                    }
                                    TextButton(onClick = {
                                        scope.launch {
                                            reviewStore.remove(card.word).onSuccess {
                                                reviewWords = reviewStore.list()
                                            }.onFailure { message = it.message ?: "تعذر حذف الكلمة." }
                                        }
                                    }) { Text("حذف") }
                                }
                                HorizontalDivider()
                            }
                        }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { reviewOpen = false }) { Text("إغلاق") } }
        )
    }
}

@Composable
private fun ReaderPage(
    document: InteractiveReaderDocument,
    index: Int,
    fontSize: Int,
    lineMultiplier: Float,
    textColor: Color,
    dividerColor: Color,
    highlightColor: Color,
    selected: SelectedReaderWord?,
    onWord: (Int, String) -> Unit
) {
    val load by produceState(ReaderPageLoad(), document, index) {
        value = try {
            ReaderPageLoad(content = document.readPage(index))
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (_: Exception) {
            ReaderPageLoad(error = "تعذر استخراج نص هذا الجزء.")
        }
    }
    val page = load.content
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        // A thin separator and a small label, never a swipeable page container.
        if (index > 0) HorizontalDivider(color = dividerColor, thickness = 0.5.dp)
        Text(
            "${if (document.kind == ReaderFileKind.PDF) "صفحة" else "جزء"} ${index + 1} / ${document.pageCount}",
            color = textColor.copy(alpha = 0.65f),
            style = MaterialTheme.typography.labelSmall,
            modifier = Modifier.align(Alignment.CenterHorizontally).padding(vertical = 3.dp)
        )
        when {
            page == null && load.error == null ->
                Box(Modifier.fillMaxWidth().heightIn(min = 220.dp), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(Modifier.size(25.dp), strokeWidth = 2.dp)
                }
            page == null || page.text.isBlank() -> {
                if (document.kind == ReaderFileKind.PDF) {
                    ScannedReaderPage(document, index)
                    Text(load.error ?: "تحتوي هذه الصفحة على صورة أو لا تحتوي على نص قابل للاستخراج. ترجمة الكلمات تتطلب نصًا أو OCR.",
                        color = textColor, style = MaterialTheme.typography.bodySmall)
                } else {
                    Text(load.error ?: "لا يوجد نص في هذا الجزء.", color = textColor)
                }
            }
            else -> {
                val runs = remember(page.text) { textRuns(page.text) }
                runs.forEach { run ->
                    key(run.offset) {
                        ReaderTextRunView(
                            run, fontSize, lineMultiplier, textColor, highlightColor,
                            selected, onWord
                        )
                    }
                }
                if (page.limitReached) {
                    Text("نص هذه الصفحة طويل جدًا؛ عُرض أول 48,000 حرف للحفاظ على استقرار القراءة.",
                        style = MaterialTheme.typography.bodySmall, color = textColor)
                }
            }
        }
        Spacer(Modifier.height(12.dp))
    }
}

@Composable
private fun ScannedReaderPage(document: InteractiveReaderDocument, index: Int) {
    val image by produceState<Bitmap?>(null, document, index) { value = document.scannedPreview(index) }
    image?.let { bitmap ->
        Image(bitmap.asImageBitmap(), contentDescription = "صورة الصفحة ${index + 1}",
            modifier = Modifier.fillMaxWidth(), contentScale = ContentScale.FillWidth)
    }
}

@Suppress("DEPRECATION")
@Composable
private fun ReaderTextRunView(
    run: ReaderTextRun,
    fontSize: Int,
    lineMultiplier: Float,
    textColor: Color,
    highlightColor: Color,
    selected: SelectedReaderWord?,
    onWord: (Int, String) -> Unit
) {
    val selectedOffset = selected?.offset
    val matches = remember(run.text) { readerWordPattern.findAll(run.text).toList() }
    val text = remember(run, matches, selectedOffset, highlightColor, textColor) {
        buildAnnotatedString {
            append(run.text)
            matches.forEach { match ->
                val start = match.range.first
                val end = match.range.last + 1
                addStringAnnotation("reader_word", match.value, start, end)
                if (selectedOffset == run.offset + start) {
                    addStyle(SpanStyle(background = highlightColor, color = textColor), start, end)
                }
            }
        }
    }
    ClickableText(
        text = text,
        modifier = Modifier.fillMaxWidth(),
        style = TextStyle(
            color = textColor,
            fontSize = fontSize.sp,
            lineHeight = (fontSize * lineMultiplier).sp,
            textDirection = TextDirection.Content
        ),
        onClick = { offset ->
            // Tap a true word, not whitespace/punctuation or a neighboring run.
            text.getStringAnnotations("reader_word", offset, offset).firstOrNull {
                offset >= it.start && offset < it.end
            }?.let { onWord(run.offset + it.start, it.item) }
        }
    )
}

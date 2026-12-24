package com.student.feature.home

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.ClickableText
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextAlign
import com.google.mlkit.common.model.DownloadConditions
import com.google.mlkit.nl.translate.TranslateLanguage
import com.google.mlkit.nl.translate.Translation
import com.google.mlkit.nl.translate.Translator
import com.google.mlkit.nl.translate.TranslatorOptions
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import com.student.core.data.StudentSession
import com.student.core.data.SupabaseApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext


private fun bidiTextDirection(text: String): TextDirection =
    if (Regex("[\u0600-\u06FF]").containsMatchIn(text.trim().take(24))) TextDirection.ContentOrRtl else TextDirection.ContentOrLtr

private fun createTranslator(source: String, target: String): Translator {
    val options = TranslatorOptions.Builder()
        .setSourceLanguage(source)
        .setTargetLanguage(target)
        .build()
    return Translation.getClient(options)
}

private fun normalizeOcrParagraphs(blocks: List<String>): String {
    val cleaned = blocks.map { block ->
        block.lines()
            .map { it.trim().replace(Regex("\\s+"), " ") }
            .filter { it.isNotBlank() }
            .joinToString(" ")
            .trim()
    }.filter { it.isNotBlank() }
    if (cleaned.isEmpty()) return ""

    val totalLength = cleaned.sumOf { it.length }
    // Short OCR results should read as one natural paragraph, not fragmented ML Kit blocks.
    if (cleaned.size <= 2 || totalLength < 500) return cleaned.joinToString(" ").replace(Regex("\\s+"), " ").trim()

    // For longer pages, keep paragraph boundaries inside the editable white field.
    val paragraphs = mutableListOf<String>()
    val current = StringBuilder()
    cleaned.forEach { block ->
        val startsLikeHeading = block.length <= 80 && !block.endsWith(".") && !block.endsWith("?") && !block.endsWith("!")
        if (startsLikeHeading && current.isNotEmpty()) {
            paragraphs += current.toString().trim()
            current.clear()
        }
        if (current.isNotEmpty()) current.append(' ')
        current.append(block)
        if (current.length >= 380 && (block.endsWith(".") || block.endsWith("?") || block.endsWith("!"))) {
            paragraphs += current.toString().trim()
            current.clear()
        }
    }
    if (current.isNotEmpty()) paragraphs += current.toString().trim()
    return paragraphs.joinToString("\n\n")
}

private fun splitParagraphs(text: String): List<String> =
    text.trim()
        .split(Regex("\\n\\s*\\n+"))
        .map { it.trim() }
        .filter { it.isNotBlank() }

private fun localContextText(word: EnglishWord?, fallback: String): String = word?.let {
    buildString {
        append("المعنى: ${it.meaningAr}")
        if (it.example.isNotBlank()) append("\nمثال: ${it.example}")
        if (it.exampleAr.isNotBlank()) append("\n${it.exampleAr}")
    }
} ?: "لا توجد بطاقة سياق محفوظة لكلمة $fallback."

@Composable
fun StudentAiScreen(api: SupabaseApi, session: StudentSession) {
    // api/session intentionally kept in signature to preserve current navigation contract.
    val context = LocalContext.current
    val speech = rememberStudentSpeechController()
    val scope = rememberCoroutineScope()

    var input by remember { mutableStateOf("") }
    var output by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var ocrBusy by remember { mutableStateOf(false) }
    var preparing by remember { mutableStateOf(true) }
    var modelsReady by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var status by remember { mutableStateOf<String?>(null) }
    var accent by remember { mutableStateOf("american") }
    var speed by remember { mutableStateOf("normal") }
    var selectedTab by remember { mutableIntStateOf(0) }
    var translationMode by remember { mutableStateOf("auto") }
    var lastTranslationEngine by remember { mutableStateOf<String?>(null) }
    var speechBusy by remember { mutableStateOf(false) }
    var contextBusy by remember { mutableStateOf(false) }
    var selectedContextWord by remember { mutableStateOf<String?>(null) }
    var contextText by remember { mutableStateOf("") }
    val translationCache = remember { mutableStateMapOf<String, String>() }
    val offlineStore = remember(context) { TranslationOfflineStore(context) }
    val localVocabulary = remember(context) { loadOxford5000Vocabulary(context) }

    val arToEn = remember { createTranslator(TranslateLanguage.ARABIC, TranslateLanguage.ENGLISH) }
    val enToAr = remember { createTranslator(TranslateLanguage.ENGLISH, TranslateLanguage.ARABIC) }
    val textRecognizer = remember { TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS) }

    fun runOcr(uris: List<Uri>) {
        if (uris.isEmpty() || ocrBusy) return
        ocrBusy = true
        error = null
        status = null
        val blocks = mutableListOf<String>()

        fun process(index: Int) {
            if (index >= uris.size) {
                val clean = normalizeOcrParagraphs(blocks)
                ocrBusy = false
                if (clean.isBlank()) {
                    error = "لم أجد نصًا واضحًا في الصور. جرّب صورة أوضح وبإضاءة أفضل."
                } else {
                    input = clean.take(20000)
                    output = ""
                    status = "تم استخراج النص وترتيبه إلى فقرات داخل مربع النص. راجعه ثم ترجم أو انسخه."
                }
                return
            }
            val image = runCatching { InputImage.fromFilePath(context, uris[index]) }.getOrElse {
                process(index + 1)
                return
            }
            textRecognizer.process(image)
                .addOnSuccessListener { result ->
                    val current = result.textBlocks.map { it.text }.filter { it.isNotBlank() }
                    if (current.isNotEmpty()) blocks += current
                    process(index + 1)
                }
                .addOnFailureListener { process(index + 1) }
        }
        process(0)
    }

    val imagePicker = rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris ->
        runOcr(uris.take(8))
    }

    DisposableEffect(Unit) {
        onDispose {
            arToEn.close()
            enToAr.close()
            textRecognizer.close()
        }
    }

    LaunchedEffect(error, status) {
        if (error != null || status != null) {
            kotlinx.coroutines.delay(4200)
            error = null
            status = null
        }
    }

    // Download both Arabic/English models once. After this, translation works offline.
    LaunchedEffect(Unit) {
        val conditions = DownloadConditions.Builder().build()
        var completed = 0
        var failed = false
        fun done(ok: Boolean) {
            completed += 1
            if (!ok) failed = true
            if (completed == 2) {
                preparing = false
                modelsReady = !failed
                if (failed) error = "يحتاج تنزيل نموذج الترجمة مرة واحدة عند توفر الإنترنت، وبعدها تعمل الترجمة بدون نت."
            }
        }
        arToEn.downloadModelIfNeeded(conditions).addOnSuccessListener { done(true) }.addOnFailureListener { done(false) }
        enToAr.downloadModelIfNeeded(conditions).addOnSuccessListener { done(true) }.addOnFailureListener { done(false) }
    }

    fun translateOffline(text: String, onDone: (Boolean) -> Unit) {
        val hasArabic = Regex("[\u0600-\u06FF]").containsMatchIn(text)
        val translator = if (hasArabic) arToEn else enToAr
        val conditions = DownloadConditions.Builder().build()
        translator.downloadModelIfNeeded(conditions)
            .addOnSuccessListener {
                modelsReady = true
                translator.translate(text)
                    .addOnSuccessListener { translated ->
                        output = translated.trim()
                        translationCache[text] = output
                        offlineStore.put(text, output)
                        lastTranslationEngine = "Offline • ML Kit"
                        onDone(true)
                    }
                    .addOnFailureListener { onDone(false) }
            }
            .addOnFailureListener { onDone(false) }
    }

    fun translateNow() {
        val text = input.trim()
        if (text.isBlank() || busy) return
        error = null
        status = null
        (translationCache[text] ?: offlineStore.get(text))?.let { cached ->
            output = cached
            lastTranslationEngine = "ذاكرة الجهاز"
            status = "تم عرض ترجمة محفوظة فورًا."
            return
        }
        busy = true

        fun finishOffline() {
            translateOffline(text) { ok ->
                busy = false
                if (!ok) {
                    error = "تعذر تشغيل الترجمة بدون إنترنت. افتح الإنترنت مرة واحدة لتنزيل نموذج العربية والإنجليزية."
                } else {
                    status = "تمت الترجمة بدون إنترنت على الجهاز."
                }
            }
        }

        // Auto is deliberately offline-first: ML Kit returns immediately on-device.
        // The server remains available only for an explicit online mode, so normal
        // translation is not blocked by OpenRouter latency or network quality.
        if (translationMode != "online") {
            finishOffline()
            return
        }

        scope.launch {
            val online = withContext(Dispatchers.IO) { api.callStudentAi(session, "translate", text) }
            online.onSuccess { translated ->
                output = translated.trim()
                translationCache[text] = output
                offlineStore.put(text, output)
                lastTranslationEngine = "Online • Context AI"
                busy = false
                status = "تمت ترجمة النص أونلاين مع مراعاة السياق."
            }.onFailure { throwable ->
                if (translationMode == "online") {
                    busy = false
                    error = throwable.message ?: "تعذر الوصول إلى الترجمة الأونلاين."
                } else {
                    finishOffline()
                }
            }
        }
    }

    val inputHasArabic = Regex("[\\u0600-\\u06FF]").containsMatchIn(input)
    val currentWord = input.substringAfterLast(" ").trim().lowercase()
    val wordSuggestions = remember(currentWord, localVocabulary) {
        if (currentWord.length < 2) emptyList()
        else localVocabulary.asSequence()
            .map { it.word.trim() }
            .filter { it.length > currentWord.length && it.startsWith(currentWord, ignoreCase = true) }
            .distinctBy { it.lowercase() }
            .take(6)
            .toList()
    }
    val englishForSpeech = when {
        output.isBlank() -> if (!inputHasArabic) input.trim() else ""
        inputHasArabic -> output
        else -> input.trim()
    }

    fun requestContext(word: String) {
        val clean = word.trim().lowercase()
        if (clean.length < 2 || contextBusy) return
        selectedContextWord = clean
        contextText = ""
        contextBusy = true
        scope.launch {
            val local = localVocabulary.firstOrNull { it.word.equals(clean, ignoreCase = true) }
            if (hasValidatedNetwork(context)) {
                val prompt = "Give a compact English-learning context card for '$clean': Arabic meaning, 2 synonyms, one American example and one British example. Use short lines."
                withContext(Dispatchers.IO) { api.callStudentAi(session, "ask", prompt) }
                    .onSuccess { contextText = it.trim() }
                    .onFailure { contextText = localContextText(local, clean) }
            } else {
                contextText = localContextText(local, clean)
            }
            contextBusy = false
        }
    }

    val annotatedOutput = remember(output) {
        buildAnnotatedString {
            val tokenPattern = Regex("[A-Za-z]{2,}")
            var cursor = 0
            tokenPattern.findAll(output).forEach { match ->
                append(output.substring(cursor, match.range.first))
                val start = length
                append(match.value)
                addStringAnnotation("word", match.value, start, length)
                cursor = match.range.last + 1
            }
            append(output.substring(cursor))
        }
    }
    val resultTerm = remember(input, output, inputHasArabic) {
        (if (inputHasArabic) output else input)
            .trim()
            .split(Regex("\\s+"))
            .firstOrNull { token -> token.any { character -> character.isLetter() } }
            .orEmpty()
            .lowercase()
    }
    val resultVocabulary = remember(resultTerm, localVocabulary) {
        localVocabulary.firstOrNull { it.word.equals(resultTerm, ignoreCase = true) }
    }
    LaunchedEffect(speechBusy) {
        if (speechBusy) {
            kotlinx.coroutines.delay(450)
            speechBusy = false
        }
    }

    LazyColumn(
        Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).imePadding().navigationBarsPadding(),
        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            Card(Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.medium, colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface, contentColor = MaterialTheme.colorScheme.onSurface), border = BorderStroke(1.dp, StudentBorder)) {
                Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Text("النص الأصلي", fontWeight = FontWeight.Black, modifier = Modifier.weight(1f))
                        Surface(shape = RoundedCornerShape(10.dp), color = StudentSoft) { Text(if (input.isBlank()) "AR / EN" else if (inputHasArabic) "العربية" else "English", color = StudentBlue, fontSize = 11.sp, modifier = Modifier.padding(horizontal = 9.dp, vertical = 5.dp)) }
                        if (input.isNotBlank()) IconButton(onClick = { input = ""; output = "" }) { Icon(Icons.Rounded.Close, "مسح") }
                    }
                    OutlinedTextField(
                        value = input,
                        onValueChange = { input = it.take(20000); output = "" },
                        modifier = Modifier.fillMaxWidth().heightIn(min = 96.dp, max = 190.dp),
                        minLines = 3,
                        maxLines = 8,
                        placeholder = { Text("اكتب أو الصق النص هنا...") },
                        textStyle = LocalTextStyle.current.copy(textDirection = bidiTextDirection(input), textAlign = if (Regex("[\u0600-\u06FF]").containsMatchIn(input.trim().take(24))) TextAlign.Right else TextAlign.Left),
                        shape = RoundedCornerShape(16.dp)
                    )
                    if (wordSuggestions.isNotEmpty()) {
                        Text("اقتراحات سريعة", color = StudentMuted, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(7.dp), contentPadding = PaddingValues(vertical = 2.dp)) {
                            items(wordSuggestions, key = { it }) { suggestion ->
                                Surface(
                                    modifier = Modifier.clickable {
                                        val before = input.dropLast(currentWord.length)
                                        input = "$before$suggestion "
                                    },
                                    shape = RoundedCornerShape(14.dp),
                                    color = StudentSoft,
                                    border = BorderStroke(1.dp, StudentBorder)
                                ) {
                                    Text(suggestion, color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.Bold, fontSize = 13.sp, modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp))
                                }
                            }
                        }
                    }
                }
            }
        }

        item {
            Button(
                onClick = ::translateNow,
                enabled = input.isNotBlank() && !busy,
                modifier = Modifier.fillMaxWidth().height(44.dp),
                colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.tertiary, contentColor = MaterialTheme.colorScheme.onTertiary),
                shape = RoundedCornerShape(16.dp)
            ) {
                if (busy) CircularProgressIndicator(Modifier.size(20.dp), color = MaterialTheme.colorScheme.onTertiary, strokeWidth = 2.dp)
                else { Icon(Icons.Rounded.Translate, null); Spacer(Modifier.width(7.dp)); Text("ترجم", fontWeight = FontWeight.Black) }
            }
        }



        if (output.isNotBlank()) {
            item {
                CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(22.dp),
                        color = MaterialTheme.colorScheme.tertiaryContainer,
                        contentColor = MaterialTheme.colorScheme.onTertiaryContainer,
                        border = BorderStroke(StudentDimens.Hairline, MaterialTheme.colorScheme.outlineVariant)
                    ) {
                        Row(
                            Modifier.fillMaxWidth().padding(10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Column(
                                modifier = Modifier.width(92.dp),
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.spacedBy(10.dp)
                            ) {
                                if (speech.isVisible) IconButton(onClick = { if (speech.requestAccess()) { accent = "american"; speechBusy = true; if (!speech.speak(englishForSpeech, "american", speed)) error = "النطق الأمريكي غير متاح على الجهاز." } }) {
                                    Text("🇺🇸", fontSize = 25.sp)
                                }
                                if (speech.isVisible) IconButton(onClick = { if (speech.requestAccess()) { accent = "british"; speechBusy = true; if (!speech.speak(englishForSpeech, "british", speed)) error = "النطق البريطاني غير متاح على الجهاز." } }) {
                                    Text("🇬🇧", fontSize = 25.sp)
                                }
                                if (speech.isVisible) IconButton(onClick = { if (speech.requestAccess()) { speechBusy = true; if (!speech.speak(englishForSpeech, accent, speed)) error = "اكتب نصًا إنجليزيًا أولًا للنطق." } }) {
                                    if (speechBusy) CircularProgressIndicator(Modifier.size(20.dp), color = StudentTeal, strokeWidth = 2.dp)
                                    else Icon(Icons.Rounded.VolumeUp, "نطق", tint = StudentTeal, modifier = Modifier.size(24.dp))
                                }
                            }
                            Card(
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(18.dp),
                                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                                elevation = CardDefaults.cardElevation(defaultElevation = 1.dp)
                            ) {
                                Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(7.dp)) {
                                    Text(
                                        resultTerm.ifBlank { output.trim() },
                                        modifier = Modifier.fillMaxWidth(),
                                        textAlign = TextAlign.Center,
                                        fontSize = 25.sp,
                                        fontWeight = FontWeight.Black,
                                        color = StudentText
                                    )
                                    ClickableText(
                                        text = annotatedOutput,
                                        style = MaterialTheme.typography.bodyLarge.copy(textDirection = bidiTextDirection(output), textAlign = TextAlign.Right),
                                        onClick = { offset ->
                                            annotatedOutput.getStringAnnotations("word", offset, offset).firstOrNull()?.let { requestContext(it.item) }
                                        }
                                    )
                                    Text("Arabic: ${if (inputHasArabic) input.trim() else output.trim()}", fontSize = 15.sp, color = StudentText)
                                    resultVocabulary?.let { word ->
                                        if (word.meaningAr.isNotBlank()) Text("المعنى: ${word.meaningAr}", fontSize = 14.sp, color = StudentText)
                                        if (word.example.isNotBlank()) Text("American: ${word.example}", fontSize = 14.sp, color = StudentText)
                                        if (word.exampleAr.isNotBlank()) Text("${word.exampleAr}", fontSize = 14.sp, color = StudentMuted)
                                    }
                                    DropdownMenu(
                                        expanded = selectedContextWord != null,
                                        onDismissRequest = { selectedContextWord = null },
                                        modifier = Modifier.widthIn(max = 300.dp)
                                    ) {
                                        Text(selectedContextWord.orEmpty(), fontWeight = FontWeight.Bold, modifier = Modifier.padding(horizontal = 14.dp, vertical = 6.dp))
                                        if (contextBusy) CircularProgressIndicator(Modifier.padding(14.dp).size(18.dp), strokeWidth = 2.dp)
                                        else Text(contextText, modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp), fontSize = 12.sp)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        status?.let { item { Surface(color = MaterialTheme.colorScheme.tertiaryContainer, shape = MaterialTheme.shapes.small, modifier = Modifier.fillMaxWidth()) { Text(it, color = MaterialTheme.colorScheme.onTertiaryContainer, modifier = Modifier.padding(11.dp)) } } }
        error?.let { item { Surface(color = MaterialTheme.colorScheme.errorContainer, shape = MaterialTheme.shapes.small, modifier = Modifier.fillMaxWidth()) { Text(it, color = MaterialTheme.colorScheme.onErrorContainer, modifier = Modifier.padding(11.dp)) } } }
        item { Spacer(Modifier.height(24.dp)) }
    }
}

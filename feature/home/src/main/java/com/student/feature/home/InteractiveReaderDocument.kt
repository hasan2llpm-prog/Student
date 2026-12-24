package com.student.feature.home

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import android.util.Xml
import com.tom_roush.pdfbox.android.PDFBoxResourceLoader
import com.tom_roush.pdfbox.io.MemoryUsageSetting
import com.tom_roush.pdfbox.pdmodel.PDDocument
import com.tom_roush.pdfbox.pdmodel.encryption.InvalidPasswordException
import com.tom_roush.pdfbox.text.PDFTextStripper
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.xmlpull.v1.XmlPullParser
import java.io.*
import java.nio.charset.CodingErrorAction
import java.util.zip.ZipFile
import kotlin.coroutines.CoroutineContext
import kotlin.coroutines.coroutineContext
import kotlin.math.roundToInt

private const val MIB = 1024L * 1024L
private const val PART_CHARS = 4500
private const val MAX_TOTAL_CHARS = 2_000_000
private const val MAX_PDF_PAGES = 2000
private const val MAX_PAGE_CHARS = 48_000
private const val MAX_DOCX_XML_BYTES = 24L * MIB

internal enum class ReaderFileKind(val maxBytes: Long, val extension: String) {
    PDF(50L * MIB, "pdf"), DOCX(20L * MIB, "docx"), TXT(8L * MIB, "txt");

    companion object {
        fun from(name: String, mime: String?): ReaderFileKind? = when {
            name.endsWith(".pdf", true) || mime == "application/pdf" -> PDF
            name.endsWith(".docx", true) ||
                mime == "application/vnd.openxmlformats-officedocument.wordprocessingml.document" -> DOCX
            name.endsWith(".txt", true) || mime == "text/plain" -> TXT
            else -> null
        }
    }
}

internal data class ReaderFileRequest(val uri: Uri? = null, val file: File? = null, val displayName: String? = null)
internal data class ReaderPageContent(val text: String, val limitReached: Boolean = false)

/**
 * One document, one background parser. PDF pages are extracted only when visible;
 * DOCX/TXT are streamed into bounded on-disk text parts (not kept in RAM).
 * The mutex serializes access and lets lifecycle cleanup wait for an active read.
 */
internal class InteractiveReaderDocument private constructor(
    val title: String,
    val kind: ReaderFileKind,
    val pageCount: Int,
    private val source: File,
    private val tempDir: File,
    private val pdf: PDDocument?,
) {
    private val lock = Mutex()
    private var closed = false
    private val pageCache = object : LinkedHashMap<Int, ReaderPageContent>(8, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<Int, ReaderPageContent>?): Boolean =
            size > 6
    }

    suspend fun readPage(index: Int): ReaderPageContent = withContext(Dispatchers.IO) {
        lock.withLock {
            coroutineContext.ensureActive()
            check(!closed && index in 0 until pageCount)
            pageCache[index]?.let { return@withLock it }
            val page = if (pdf != null) {
                val stripper = PDFTextStripper().apply {
                    startPage = index + 1
                    endPage = index + 1
                    sortByPosition = true
                }
                val output = LimitedTextWriter(MAX_PAGE_CHARS, coroutineContext)
                stripper.writeText(pdf, output)
                ReaderPageContent(output.text(), output.limitReached)
            } else {
                ReaderPageContent(File(tempDir, "part_$index.txt").readText(Charsets.UTF_8))
            }
            pageCache[index] = page
            page
        }
    }

    /**
     * Image-only PDFs cannot provide selectable words. Render only the visible
     * scanned page at bounded size, without pretending it has text or OCR.
     */
    suspend fun scannedPreview(index: Int): Bitmap? = withContext(Dispatchers.IO) {
        lock.withLock {
            if (closed || kind != ReaderFileKind.PDF) return@withLock null
            coroutineContext.ensureActive()
            try {
                ParcelFileDescriptor.open(source, ParcelFileDescriptor.MODE_READ_ONLY).use { descriptor ->
                    PdfRenderer(descriptor).use { renderer ->
                        renderer.openPage(index).use { page ->
                            val factor = minOf(1000f / page.width.coerceAtLeast(1), 1400f / page.height.coerceAtLeast(1), 2f)
                            val width = (page.width * factor).roundToInt().coerceAtLeast(1)
                            val height = (page.height * factor).roundToInt().coerceAtLeast(1)
                            val image = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
                            try {
                                image.eraseColor(Color.WHITE)
                                page.render(image, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                                image
                            } catch (e: Exception) {
                                image.recycle()
                                throw e
                            }
                        }
                    }
                }
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (_: Exception) {
                null
            }
        }
    }

    suspend fun close() {
        withContext(NonCancellable + Dispatchers.IO) {
            lock.withLock {
                if (!closed) {
                    closed = true
                    pageCache.clear()
                    try {
                        runCatching { pdf?.close() }
                    } finally {
                        // The external caller's file is never inside tempDir.
                        tempDir.deleteRecursively()
                    }
                }
            }
        }
    }

    companion object {
        /** Caller holds the returned instance until its screen closes. */
        suspend fun open(context: Context, request: ReaderFileRequest): InteractiveReaderDocument {
            val app = context.applicationContext
            val scratchRoot = File(app.cacheDir, "interactive_reader").apply { mkdirs() }
            // Best-effort cleanup after a process crash; never remove active recent readers.
            val cutoff = System.currentTimeMillis() - 48L * 60 * 60 * 1000
            scratchRoot.listFiles()?.filter { it.isDirectory && it.lastModified() < cutoff }
                ?.forEach { runCatching { it.deleteRecursively() } }
            val dir = File(scratchRoot, java.util.UUID.randomUUID().toString())
            check(dir.mkdirs()) { "تعذر إنشاء مساحة القراءة المؤقتة." }
            var openedPdf: PDDocument? = null
            try {
                val displayName = request.displayName?.takeIf { it.isNotBlank() }
                    ?: request.uri?.let { queryName(app, it) }
                    ?: request.file?.name
                    ?: "الملف"
                val mime = request.uri?.let { app.contentResolver.getType(it) }
                val kind = ReaderFileKind.from(displayName, mime)
                    ?: request.file?.name?.let { ReaderFileKind.from(it, null) }
                    ?: error("اختر ملف PDF أو DOCX أو TXT.")
                val source = request.file?.also {
                    require(it.isFile && it.canRead()) { "تعذر قراءة الملف." }
                    require(it.length() in 1..kind.maxBytes) { "الملف فارغ أو أكبر من الحد المسموح." }
                } ?: File(dir, "source." + kind.extension).also { output ->
                    val uri = request.uri ?: error("لم يتم اختيار ملف.")
                    app.contentResolver.openInputStream(uri)?.use { input ->
                        output.outputStream().buffered().use { out ->
                            val buffer = ByteArray(8192)
                            var bytes = 0L
                            while (true) {
                                coroutineContext.ensureActive()
                                val n = input.read(buffer)
                                if (n < 0) break
                                bytes += n
                                require(bytes <= kind.maxBytes) { "الملف أكبر من الحد المسموح." }
                                out.write(buffer, 0, n)
                            }
                            require(bytes > 0L) { "الملف فارغ." }
                        }
                    } ?: error("تعذر قراءة الملف.")
                }
                val pages = when (kind) {
                    ReaderFileKind.PDF -> {
                        PDFBoxResourceLoader.init(app)
                        // Disk-backed PDF parser limits stream scratch storage to 128 MiB.
                        // PDF metadata/text position structures still use ordinary heap.
                        val memory = MemoryUsageSetting.setupTempFileOnly(128L * MIB).setTempDir(dir)
                        val parsed = try {
                            PDDocument.load(source, memory)
                        } catch (_: InvalidPasswordException) {
                            error("هذا PDF محمي بكلمة مرور.")
                        }
                        openedPdf = parsed
                        require(parsed.currentAccessPermission.canExtractContent()) { "لا يسمح الملف باستخراج النص." }
                        require(parsed.numberOfPages in 1..MAX_PDF_PAGES) { "عدد صفحات PDF خارج الحد المدعوم." }
                        parsed.numberOfPages
                    }
                    ReaderFileKind.DOCX, ReaderFileKind.TXT -> {
                        val writer = TextPartWriter(dir, coroutineContext)
                        if (kind == ReaderFileKind.DOCX) streamDocx(source, writer, coroutineContext)
                        else streamTxt(source, writer, coroutineContext)
                        writer.finish()
                    }
                }
                require(pages > 0) { "لم أجد نصًا قابلًا للقراءة في الملف." }
                coroutineContext.ensureActive()
                return InteractiveReaderDocument(displayName.take(150), kind, pages, source, dir, openedPdf)
            } catch (t: Throwable) {
                runCatching { openedPdf?.close() }
                dir.deleteRecursively()
                throw t
            }
        }
    }
}

private fun queryName(context: Context, uri: Uri): String? = runCatching {
    context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
        if (c.moveToFirst()) c.getString(0) else null
    }
}.getOrNull()

/** Cap each PDF page's emitted characters without loading the complete document text. */
private class LimitedTextWriter(private val max: Int, private val coroutine: CoroutineContext) : Writer() {
    private val out = StringBuilder()
    var limitReached = false
        private set
    override fun write(cbuf: CharArray, off: Int, len: Int) {
        coroutine.ensureActive()
        val remaining = max - out.length
        if (remaining < len) limitReached = true
        if (remaining > 0) out.append(cbuf, off, minOf(len, remaining))
    }
    override fun flush() = Unit
    override fun close() = Unit
    fun text(): String = out.toString()
}

/** Text parts are display chunks, not original document pagination. */
private class TextPartWriter(private val dir: File, private val coroutine: CoroutineContext) {
    private val buffer = StringBuilder()
    private var count = 0
    private var characters = 0
    private var nonBlank = false

    fun append(value: String) {
        coroutine.ensureActive()
        characters += value.length
        require(characters <= MAX_TOTAL_CHARS) { "النص أكبر من الحد المدعوم (مليونا حرف)." }
        if (value.any { !it.isWhitespace() }) nonBlank = true
        buffer.append(value)
        while (buffer.length > PART_CHARS * 2) flushPart(cutAt(buffer, PART_CHARS))
    }

    fun finish(): Int {
        while (buffer.length > PART_CHARS * 2) flushPart(cutAt(buffer, PART_CHARS))
        if (buffer.isNotEmpty()) flushPart(buffer.length)
        return if (nonBlank) count else 0
    }

    private fun flushPart(end: Int) {
        coroutine.ensureActive()
        File(dir, "part_$count.txt").writeText(buffer.substring(0, end), Charsets.UTF_8)
        buffer.delete(0, end)
        count++
    }
}

/** Prefer a paragraph or word boundary, and never cut a surrogate pair. */
internal fun cutAt(text: CharSequence, target: Int): Int {
    if (text.length <= target) return text.length
    val floor = (target * 3 / 4).coerceAtLeast(1)
    for (i in target downTo floor) if (text[i - 1] == '\n') return i
    for (i in target downTo floor) if (text[i - 1].isWhitespace()) return i
    return if (Character.isHighSurrogate(text[target - 1])) target - 1 else target
}

/** UTF-8/UTF-16 TXT with BOM support, streamed and decoded strictly. */
private fun streamTxt(source: File, writer: TextPartWriter, coroutine: CoroutineContext) {
    PushbackInputStream(source.inputStream().buffered(), 3).use { bytes ->
        val header = ByteArray(3)
        var n = 0
        while (n < header.size) {
            val read = bytes.read(header, n, header.size - n)
            if (read < 0) break
            n += read
        }
        val utf8 = n >= 3 && (header[0].toInt() and 255) == 0xef &&
            (header[1].toInt() and 255) == 0xbb && (header[2].toInt() and 255) == 0xbf
        val utf16Le = n >= 2 && (header[0].toInt() and 255) == 0xff && (header[1].toInt() and 255) == 0xfe
        val utf16Be = n >= 2 && (header[0].toInt() and 255) == 0xfe && (header[1].toInt() and 255) == 0xff
        val consumed = if (utf8) 3 else if (utf16Le || utf16Be) 2 else 0
        if (n > consumed) bytes.unread(header, consumed, n - consumed)
        val charset = if (utf16Le) Charsets.UTF_16LE else if (utf16Be) Charsets.UTF_16BE else Charsets.UTF_8
        val decoder = charset.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT)
        InputStreamReader(bytes, decoder).use { input ->
            val chunk = CharArray(4096)
            while (true) {
                coroutine.ensureActive()
                val read = input.read(chunk)
                if (read < 0) break
                writer.append(String(chunk, 0, read))
            }
        }
    }
}

/** Read ONLY Word's document.xml. Never follow relationships or external entities. */
private fun streamDocx(source: File, writer: TextPartWriter, coroutine: CoroutineContext) {
    ZipFile(source).use { zip ->
        val entry = zip.getEntry("word/document.xml") ?: error("ملف DOCX غير صالح.")
        require(entry.size < 0 || entry.size <= MAX_DOCX_XML_BYTES) { "محتوى ملف DOCX أكبر من الحد المسموح." }
        zip.getInputStream(entry).use { original ->
            CappedInputStream(original, MAX_DOCX_XML_BYTES).use { bounded ->
                val parser = Xml.newPullParser()
                parser.setFeature(XmlPullParser.FEATURE_PROCESS_NAMESPACES, true)
                parser.setFeature(XmlPullParser.FEATURE_PROCESS_DOCDECL, false)
                parser.setInput(bounded, null)
                var inText = false
                var event = parser.eventType
                while (event != XmlPullParser.END_DOCUMENT) {
                    coroutine.ensureActive()
                    val ns = parser.namespace
                    val isWord = ns == "http://schemas.openxmlformats.org/wordprocessingml/2006/main" ||
                        ns == "http://purl.oclc.org/ooxml/wordprocessingml/main"
                    when (event) {
                        XmlPullParser.DOCDECL -> error("تعريفات XML الخارجية غير مدعومة.")
                        XmlPullParser.START_TAG -> if (isWord) {
                            when (parser.name) {
                                "t" -> inText = true
                                "tab" -> writer.append("\t")
                                "br", "cr" -> writer.append("\n")
                            }
                        }
                        XmlPullParser.TEXT, XmlPullParser.CDSECT -> if (inText) writer.append(parser.text.orEmpty())
                        XmlPullParser.ENTITY_REF -> if (inText) writer.append(parser.text ?: error("مرجع XML غير مدعوم."))
                        XmlPullParser.END_TAG -> if (isWord) {
                            when (parser.name) {
                                "t" -> inText = false
                                "p" -> writer.append("\n\n")
                                "tc" -> writer.append("\t")
                            }
                        }
                    }
                    event = parser.nextToken()
                }
            }
        }
    }
}

private class CappedInputStream(input: InputStream, private val limit: Long) : FilterInputStream(input) {
    private var readSoFar = 0L
    override fun read(): Int {
        val value = super.read()
        if (value >= 0) account(1)
        return value
    }
    override fun read(bytes: ByteArray, offset: Int, length: Int): Int {
        val count = super.read(bytes, offset, length)
        if (count > 0) account(count.toLong())
        return count
    }
    override fun skip(n: Long): Long {
        val skipped = super.skip(n)
        account(skipped)
        return skipped
    }
    private fun account(count: Long) {
        readSoFar += count
        require(readSoFar <= limit) { "محتوى DOCX المضغوط أكبر من الحد المدعوم." }
    }
}

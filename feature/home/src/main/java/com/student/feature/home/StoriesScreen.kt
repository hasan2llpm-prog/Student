package com.student.feature.home

import android.net.Uri
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.media.ExifInterface
import android.media.MediaMetadataRetriever
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.student.core.data.*
import kotlinx.coroutines.*
import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import kotlin.math.ceil

@Composable
fun StoriesScreen(
    api: SupabaseApi,
    session: StudentSession,
    profile: StudentProfile?,
    initialStoryId: String? = null,
    openComposerOnStart: Boolean = false,
    onBack: () -> Unit
) {
    val manager = LocalStudentFeatureManager.current
    if (manager != null && !manager.isVisible(StudentFeature.STORIES)) {
        LaunchedEffect(manager) { onBack() }
        return
    }
    if (manager != null && !manager.isActive(StudentFeature.STORIES)) {
        StudentFeatureGateDialog(manager, StudentFeature.STORIES, onDismiss = onBack, onAvailable = {})
        return
    }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var stories by remember(session.userId) { mutableStateOf<List<StoryItem>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var message by remember { mutableStateOf<String?>(null) }
    var editorUri by remember { mutableStateOf<Uri?>(null) }
    var editorType by remember { mutableStateOf("image") }
    var busy by remember { mutableStateOf(false) }
    var choosingMedia by remember { mutableStateOf(false) }
    var reloadKey by remember { mutableIntStateOf(0) }
    var activeStoryId by remember(initialStoryId) { mutableStateOf(initialStoryId) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri: Uri? ->
        choosingMedia = false
        uri ?: return@rememberLauncherForActivityResult
        val mime = context.contentResolver.getType(uri).orEmpty()
        if (!mime.startsWith("video/") && !mime.startsWith("image/")) {
            message = "اختر صورة أو فيديو."
            return@rememberLauncherForActivityResult
        }
        editorType = if (mime.startsWith("video/")) "video" else "image"
        editorUri = uri
    }

    fun pickMedia() {
        if (!busy && !choosingMedia && manager?.isActive(StudentFeature.STORIES) != false) {
            choosingMedia = true
            picker.launch("*/*")
        }
    }

    LaunchedEffect(session.userId, reloadKey, initialStoryId) {
        loading = true
        val requested = activeStoryId ?: initialStoryId
        val loaded = runInterruptible(Dispatchers.IO) { api.stories(session, limit = 60) }
        loaded.onSuccess { rows ->
            var result = rows
            if (requested != null && rows.none { it.id == requested }) {
                runInterruptible(Dispatchers.IO) { api.storyById(session, requested) }
                    .onSuccess { result = rows + it }
                    .onFailure { message = "القصة غير متاحة أو انتهت مدتها." }
            }
            stories = result.distinctBy { it.id }
        }.onFailure { message = it.message ?: "تعذر تحميل القصص." }
        loading = false
    }

    LaunchedEffect(session.userId, openComposerOnStart) {
        if (openComposerOnStart) pickMedia()
    }
    LaunchedEffect(message, editorUri) {
        if (message != null && editorUri == null) {
            delay(3500L)
            message = null
        }
    }

    fun publishStory(uri: Uri, type: String, draft: StoryEditDraft) {
        if (busy || manager?.isActive(StudentFeature.STORIES) == false) return
        scope.launch {
            busy = true
            message = null
            var temp: File? = null
            try {
                val mime = context.contentResolver.getType(uri).orEmpty()
                val suffix = if (type == "video") when(mime.lowercase()) {
                    "video/webm" -> ".webm"
                    "video/quicktime" -> ".mov"
                    else -> ".mp4"
                } else ".jpg"
                withContext(Dispatchers.IO) {
                    temp = if (type == "image") materializeEditedStoryFile(context, uri, draft)
                    else materializeUriToCacheFile(context, uri, suffix, 80L * 1024L * 1024L)
                }
                val file = temp ?: error("تعذر تجهيز الوسائط.")
                val durationSeconds = if (type == "video") withContext(Dispatchers.IO) {
                    // The existing backend duration field supports 3..15 only;
                    // viewer playback always uses the actual player duration.
                    val retriever = MediaMetadataRetriever()
                    try {
                        retriever.setDataSource(file.absolutePath)
                        val ms = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
                            ?.toLongOrNull()?.takeIf { it > 0 } ?: error("تعذر تحديد مدة الفيديو.")
                        ceil(ms / 1000.0).toInt().coerceIn(3, 15)
                    } finally { retriever.release() }
                } else 5
                val path = "${session.userId}/${UUID.randomUUID()}$suffix"
                withContext(Dispatchers.IO) {
                    val url = api.uploadObjectFile(
                        session, "stories", path, file,
                        if (type == "image") "image/jpeg" else mime.ifBlank { "video/mp4" }
                    ).getOrThrow()
                    api.createStory(session, url, type, draft.caption, durationSeconds = durationSeconds).getOrThrow()
                }
                editorUri = null
                message = "تم إرسال القصة للنشر."
                reloadKey++
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (failure: Exception) {
                message = failure.message ?: "تعذر نشر القصة."
            } finally {
                withContext(NonCancellable + Dispatchers.IO) { temp?.delete() }
                busy = false
            }
        }
    }

    editorUri?.let { uri ->
        // The viewer is not mounted behind the editor. Its player and timer
        // are released; a single preview is allowed to run.
        BackHandler { if (!busy) editorUri = null }
        Box(Modifier.fillMaxSize()) {
            StoryComposerScreen(
                uri = uri,
                mediaType = editorType,
                busy = busy,
                onClose = { if (!busy) editorUri = null },
                onPickAnother = ::pickMedia,
                onPublish = { draft -> publishStory(uri, editorType, draft) }
            )
            message?.let {
                Surface(
                    Modifier.align(Alignment.TopCenter).fillMaxWidth().statusBarsPadding().padding(top = 60.dp),
                    color = Color(0xCC451617)
                ) {
                    Text(it, color = Color.White, modifier = Modifier.padding(10.dp))
                }
            }
        }
        return
    }

    if (loading && stories.isEmpty()) {
        Box(Modifier.fillMaxSize().background(Color.Black), contentAlignment = Alignment.Center) {
            CircularProgressIndicator(color = Color.White)
        }
        return
    }

    if (stories.isEmpty()) {
        BackHandler { onBack() }
        EmptyStories(profile, message, onBack, ::pickMedia)
    } else {
        Box(Modifier.fillMaxSize()) {
            GroupedStoryViewer(
                api = api,
                session = session,
                stories = stories,
                initialStoryId = activeStoryId,
                externallyPaused = choosingMedia || loading,
                onActiveStoryChanged = { activeStoryId = it },
                onClose = onBack,
                onCreate = ::pickMedia,
                onDeleted = { id, fallback ->
                    activeStoryId = fallback
                    stories = stories.filterNot { it.id == id }
                }
            )
            message?.let { text ->
                Surface(Modifier.align(Alignment.TopCenter).statusBarsPadding().padding(top = 72.dp), color = Color(0xC9000000)) {
                    Text(text, color = Color.White, modifier = Modifier.padding(10.dp))
                }
            }
        }
    }
}

/** Decode real image bounds before allocating image editor bitmaps. */
private fun decodeBoundedStoryBitmap(context: android.content.Context, uri: Uri): Bitmap {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    context.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
    require(bounds.outWidth > 0 && bounds.outHeight > 0) { "تعذر قراءة الصورة." }
    var sample = 1
    while (bounds.outWidth / sample > 2048 || bounds.outHeight / sample > 2048) sample *= 2
    val decoded = context.contentResolver.openInputStream(uri)?.use {
        BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample })
    } ?: error("تعذر قراءة الصورة.")
    val orientation = runCatching {
        context.contentResolver.openInputStream(uri)?.use {
            ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
        } ?: ExifInterface.ORIENTATION_NORMAL
    }.getOrDefault(ExifInterface.ORIENTATION_NORMAL)
    val transform = Matrix().apply {
        when (orientation) {
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> postScale(-1f, 1f)
            ExifInterface.ORIENTATION_ROTATE_180 -> postRotate(180f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> postScale(1f, -1f)
            ExifInterface.ORIENTATION_TRANSPOSE -> { postRotate(90f); postScale(-1f, 1f) }
            ExifInterface.ORIENTATION_ROTATE_90 -> postRotate(90f)
            ExifInterface.ORIENTATION_TRANSVERSE -> { postRotate(270f); postScale(-1f, 1f) }
            ExifInterface.ORIENTATION_ROTATE_270 -> postRotate(270f)
        }
    }
    if (transform.isIdentity) return decoded
    return try {
        Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, transform, true).also {
            if (it !== decoded) decoded.recycle()
        }
    } catch (failure: Throwable) {
        decoded.recycle()
        throw failure
    }
}

private fun materializeEditedStoryFile(context: android.content.Context, uri: Uri, draft: StoryEditDraft): File {
    val original = decodeBoundedStoryBitmap(context, uri)
    val source = cropStoryBitmap(original, draft.cropRatio)
    val output = Bitmap.createBitmap(source.width, source.height, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(output)
    val matrix = Matrix().apply {
        postTranslate(-source.width / 2f, -source.height / 2f)
        postScale(draft.scale, draft.scale)
        postRotate(draft.rotation)
        postTranslate(source.width / 2f, source.height / 2f)
    }
    canvas.drawBitmap(source, matrix, Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG))
    if (draft.caption.isNotBlank()) {
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = draft.textColorArgb
            textSize = ((source.width * .065f) * draft.textScale).coerceIn(28f, 140f)
            typeface = android.graphics.Typeface.DEFAULT_BOLD
            setShadowLayer(8f, 2f, 2f, android.graphics.Color.BLACK)
            textAlign = Paint.Align.CENTER
        }
        val maxWidth = source.width * .86f
        val words = draft.caption.split(" ")
        val lines = mutableListOf<String>()
        var line = ""
        words.forEach { word ->
            val candidate = if (line.isBlank()) word else "$line $word"
            if (paint.measureText(candidate) > maxWidth && line.isNotBlank()) { lines += line; line = word } else line = candidate
        }
        if (line.isNotBlank()) lines += line
        val offsetX = if (draft.canvasSize.width > 0f) draft.textOffset.x / draft.canvasSize.width * source.width else 0f
        val offsetY = if (draft.canvasSize.height > 0f) draft.textOffset.y / draft.canvasSize.height * source.height else 0f
        val startY = source.height / 2f + offsetY - (lines.size * paint.textSize * .6f)
        lines.forEachIndexed { index, text -> canvas.drawText(text, source.width / 2f + offsetX, startY + index * paint.textSize * 1.2f, paint) }
    }
    draft.sticker?.let { sticker ->
        val stickerPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = android.graphics.Color.WHITE; textSize = (source.width * .14f).coerceIn(54f, 180f); textAlign = Paint.Align.CENTER }
        canvas.drawText(sticker, source.width / 2f, source.height * .72f, stickerPaint)
    }
    if (draft.strokes.isNotEmpty() && draft.canvasSize.width > 0f && draft.canvasSize.height > 0f) {
        val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = draft.textColorArgb
            style = Paint.Style.STROKE
            strokeWidth = (source.width / draft.canvasSize.width * 8f).coerceIn(4f, 30f)
            strokeCap = Paint.Cap.ROUND
            strokeJoin = Paint.Join.ROUND
            setShadowLayer(4f, 1f, 1f, android.graphics.Color.BLACK)
        }
        draft.strokes.forEach { points ->
            if (points.size >= 2) {
                val path = android.graphics.Path()
                points.forEachIndexed { index, point ->
                    val x = point.x / draft.canvasSize.width * source.width
                    val y = point.y / draft.canvasSize.height * source.height
                    if (index == 0) path.moveTo(x, y) else path.lineTo(x, y)
                }
                canvas.drawPath(path, strokePaint)
            }
        }
    }
    val file = File(context.cacheDir, "story_edited_${System.currentTimeMillis()}.jpg")
    try {
        FileOutputStream(file).use { outputStream ->
            check(output.compress(Bitmap.CompressFormat.JPEG, 88, outputStream)) { "تعذر حفظ الصورة." }
        }
        return file
    } catch (failure: Throwable) {
        file.delete()
        throw failure
    } finally {
        source.recycle()
        if (source !== original) original.recycle()
        output.recycle()
    }
}

private fun cropStoryBitmap(bitmap: Bitmap, ratio: Float): Bitmap {
    if (ratio <= 0f) return bitmap
    val current = bitmap.width.toFloat() / bitmap.height.toFloat()
    if (kotlin.math.abs(current - ratio) < .01f) return bitmap
    val cropWidth: Int
    val cropHeight: Int
    if (current > ratio) {
        cropHeight = bitmap.height
        cropWidth = (cropHeight * ratio).toInt().coerceAtLeast(1)
    } else {
        cropWidth = bitmap.width
        cropHeight = (cropWidth / ratio).toInt().coerceAtLeast(1)
    }
    val left = ((bitmap.width - cropWidth) / 2).coerceAtLeast(0)
    val top = ((bitmap.height - cropHeight) / 2).coerceAtLeast(0)
    return Bitmap.createBitmap(bitmap, left, top, cropWidth.coerceAtMost(bitmap.width - left), cropHeight.coerceAtMost(bitmap.height - top))
}


@Composable
private fun EmptyStories(profile: StudentProfile?, message: String?, onBack: () -> Unit, onCreate: () -> Unit) {
    Box(Modifier.fillMaxSize().background(Color.Black)) {
        Column(Modifier.align(Alignment.Center), horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(14.dp)) {
            val avatarName = profile?.fullName ?: "Student"
            StudentAvatar(avatarName, profile?.avatarUrl, profile?.profileFrameUrl, 90.dp)
            Text("لا توجد قصص بعد", color = Color.White, fontSize = 20.sp, fontWeight = FontWeight.Bold)
            Text("كن أول من يشارك قصة اليوم", color = Color.LightGray)
            Button(onClick = onCreate) {
                Icon(Icons.Rounded.Add, null)
                Spacer(Modifier.width(6.dp))
                Text("إضافة قصة")
            }
            message?.let { Text(it, color = Color(0xFFB9F6CA)) }
        }
        IconButton(onClick = onBack, modifier = Modifier.align(Alignment.TopEnd).statusBarsPadding().padding(8.dp)) {
            Icon(Icons.Rounded.Close, "إغلاق", tint = Color.White)
        }
    }
}

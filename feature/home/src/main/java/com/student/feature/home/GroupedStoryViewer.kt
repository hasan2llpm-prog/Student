package com.student.feature.home

import android.content.Context
import android.net.Uri
import android.os.SystemClock
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.ChatBubbleOutline
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Delete
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.FavoriteBorder
import androidx.compose.material.icons.rounded.Send
import androidx.compose.material.icons.rounded.Visibility
import androidx.compose.material.icons.rounded.VolumeOff
import androidx.compose.material.icons.rounded.VolumeUp
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.datasource.DataSpec
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import coil.compose.AsyncImage
import coil.imageLoader
import coil.request.ImageRequest
import com.student.core.data.*
import kotlinx.coroutines.*
import java.net.URI
import java.text.ParsePosition
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import kotlin.math.abs

private data class StoryAuthorGroup(val userId: String, val stories: List<StoryItem>)

/** Group in feed author order; within an author use true creation timestamps. */
private fun storyAuthorGroups(items: List<StoryItem>): List<StoryAuthorGroup> =
    items.filter { it.id.isNotBlank() && it.userId.isNotBlank() }.distinctBy { it.id }
        .groupBy { it.userId }.map { (author, list) ->
            StoryAuthorGroup(author, list.sortedWith(compareBy<StoryItem> { storyTimestamp(it.createdAt) ?: Long.MAX_VALUE }))
        }

@Composable
internal fun GroupedStoryViewer(
    api: SupabaseApi,
    session: StudentSession,
    stories: List<StoryItem>,
    initialStoryId: String?,
    externallyPaused: Boolean,
    onActiveStoryChanged: (String) -> Unit,
    onClose: () -> Unit,
    onCreate: () -> Unit,
    onDeleted: (String, String?) -> Unit
) {
    val context = LocalContext.current
    val groups = remember(stories) { storyAuthorGroups(stories) }
    val flattened = remember(groups) { groups.flatMap { it.stories } }
    var currentId by remember { mutableStateOf(initialStoryId) }
    var muted by remember { mutableStateOf(false) }
    val requested = flattened.firstOrNull { it.id == currentId }
    val story = requested ?: flattened.firstOrNull { !it.viewed } ?: flattened.firstOrNull()
    if (story == null) {
        LaunchedEffect(Unit) { onClose() }
        return
    }
    LaunchedEffect(initialStoryId, groups) {
        if (initialStoryId != null && flattened.any { it.id == initialStoryId }) currentId = initialStoryId
    }
    LaunchedEffect(story.id) {
        currentId = story.id
        onActiveStoryChanged(story.id)
    }
    val flatIndex = flattened.indexOfFirst { it.id == story.id }
    val groupIndex = groups.indexOfFirst { it.userId == story.userId }
    val group = groups[groupIndex]
    val storyIndex = group.stories.indexOfFirst { it.id == story.id }
    val next = flattened.getOrNull(flatIndex + 1)

    LaunchedEffect(next?.id) {
        val media = next ?: return@LaunchedEffect
        val url = safeStoryUrl(media.mediaUrl) ?: return@LaunchedEffect
        delay(150)
        when (media.mediaType.lowercase(Locale.ROOT)) {
            "image" -> {
                // Coil's suspend execute cancels when the viewer navigates away.
                // Only one actual upcoming image, decoded to screen-sized bounds.
                try { prefetchStoryImage(context, url) } catch (cancel: CancellationException) {
                    throw cancel
                } catch (_: Exception) { }
            }
            "video" -> {
                try { prefetchStoryVideo(context, url) } catch (cancel: CancellationException) {
                    throw cancel
                } catch (_: Exception) { }
            }
        }
    }

    key(story.id) {
        ActiveStoryViewer(
            api = api,
            session = session,
            story = story,
            authorStories = group.stories,
            authorStoryIndex = storyIndex,
            externallyPaused = externallyPaused,
            muted = muted,
            onMute = { muted = !muted },
            onNext = {
                if (next != null) currentId = next.id else onClose()
            },
            onPrevious = {
                val previous = flattened.getOrNull(flatIndex - 1)
                if (previous != null) {
                    currentId = previous.id
                    true
                } else false
            },
            onAuthorSwipe = { forward ->
                val adjacent = groups.getOrNull(groupIndex + if (forward) 1 else -1)
                val first = adjacent?.stories?.firstOrNull { !it.viewed } ?: adjacent?.stories?.firstOrNull()
                if (first != null) currentId = first.id
            },
            onClose = onClose,
            onCreate = onCreate,
            onDeleted = {
                val fallback = next?.id ?: flattened.getOrNull(flatIndex - 1)?.id
                currentId = fallback
                onDeleted(story.id, fallback)
            }
        )
    }
}

/** Lifecycle-aware pause shared with the editor's honest local-video preview. */
@Composable
internal fun rememberStoryForeground(): Boolean {
    val owner = LocalLifecycleOwner.current
    var foreground by remember(owner) {
        mutableStateOf(owner.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED))
    }
    DisposableEffect(owner) {
        val observer = LifecycleEventObserver { source, _ ->
            foreground = source.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)
        }
        owner.lifecycle.addObserver(observer)
        onDispose { owner.lifecycle.removeObserver(observer) }
    }
    return foreground
}

@Composable
private fun ActiveStoryViewer(
    api: SupabaseApi,
    session: StudentSession,
    story: StoryItem,
    authorStories: List<StoryItem>,
    authorStoryIndex: Int,
    externallyPaused: Boolean,
    muted: Boolean,
    onMute: () -> Unit,
    onNext: () -> Unit,
    onPrevious: () -> Boolean,
    onAuthorSwipe: (Boolean) -> Unit,
    onClose: () -> Unit,
    onCreate: () -> Unit,
    onDeleted: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val manager = LocalStudentFeatureManager.current
    val foreground = rememberStoryForeground()
    val own = story.userId == session.userId
    val video = story.mediaType.equals("video", true)
    val chatVisible = manager?.isVisible(StudentFeature.CHATS) != false
    val chatActive = manager?.isActive(StudentFeature.CHATS) != false
    var holding by remember { mutableStateOf(false) }
    var hideChrome by remember { mutableStateOf(false) }
    var drag by remember { mutableStateOf(Offset.Zero) }
    var replyOpen by remember { mutableStateOf(false) }
    var reply by remember { mutableStateOf("") }
    var replyBusy by remember { mutableStateOf(false) }
    var showChatGate by remember { mutableStateOf(false) }
    var reaction by remember { mutableStateOf<String?>(null) }
    var reactionKnown by remember { mutableStateOf(false) }
    var reactionLoading by remember { mutableStateOf(!own) }
    var reactionLoadKey by remember { mutableIntStateOf(0) }
    var reacting by remember { mutableStateOf(false) }
    var viewersOpen by remember { mutableStateOf(false) }
    var viewersBusy by remember { mutableStateOf(false) }
    var viewersError by remember { mutableStateOf<String?>(null) }
    var viewers by remember { mutableStateOf<List<com.student.core.data.StoryViewer>>(emptyList()) }
    var confirmDelete by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    var captionExpanded by remember { mutableStateOf(false) }
    var interactionMessage by remember { mutableStateOf<String?>(null) }
    var progress by remember { mutableFloatStateOf(0f) }
    var elapsed by remember { mutableLongStateOf(0L) }
    var resetKey by remember { mutableIntStateOf(0) }
    var retryKey by remember { mutableIntStateOf(0) }
    var mediaReady by remember { mutableStateOf(false) }
    var viewRecorded by remember { mutableStateOf(story.viewed) }
    var buffering by remember { mutableStateOf(true) }
    var mediaError by remember { mutableStateOf<String?>(null) }
    val ageLabel = remember(story.createdAt) { storyRelativeAge(story.createdAt) }

    // A single active timer/player, paused whenever the user is interacting,
    // entering text, a modal is visible, or the activity isn't foreground.
    val paused = externallyPaused || !foreground || holding || replyOpen || replyBusy ||
        reacting || viewersOpen || confirmDelete || deleting || showChatGate ||
        captionExpanded || mediaError != null

    LaunchedEffect(chatActive, chatVisible) {
        if (!chatActive || !chatVisible) replyOpen = false
        if (!chatVisible) showChatGate = false
    }
    LaunchedEffect(mediaReady, foreground, story.id) {
        if (mediaReady && foreground && !own && !viewRecorded) {
            runInterruptible(Dispatchers.IO) { api.markStoryViewed(session, story.id) }
                .onSuccess { viewRecorded = true }
        }
    }
    LaunchedEffect(reactionLoadKey, story.id) {
        if (!own) {
            reactionLoading = true
            reactionKnown = false
            runInterruptible(Dispatchers.IO) { api.myStoryReaction(session, story.id) }
                .onSuccess { reaction = it; reactionKnown = true }
                .onFailure { interactionMessage = "تعذر تحميل التفاعل. اضغط القلب لإعادة المحاولة." }
            reactionLoading = false
        }
    }
    LaunchedEffect(viewersOpen, story.id) {
        if (viewersOpen) {
            viewersBusy = true
            viewers = emptyList()
            viewersError = null
            runInterruptible(Dispatchers.IO) { api.storyViewers(session, story.id) }
                .onSuccess { viewers = it }.onFailure { viewersError = it.message ?: "تعذر تحميل المشاهدين." }
            viewersBusy = false
        }
    }
    LaunchedEffect(interactionMessage) {
        if (interactionMessage != null) {
            delay(3500)
            interactionMessage = null
        }
    }

    fun resetPlayback() {
        progress = 0f
        elapsed = 0L
        resetKey++
    }
    fun goBackWithinStory() {
        if (elapsed > 2000L || !onPrevious()) resetPlayback()
    }
    fun replyAccess() {
        when {
            !chatVisible -> Unit
            !chatActive -> showChatGate = true
            else -> replyOpen = !replyOpen
        }
    }
    fun toggleReaction() {
        if (reactionLoading || reacting || own) return
        if (!reactionKnown) {
            reactionLoadKey++
            return
        }
        val next = if (reaction == "love") null else "love"
        scope.launch {
            reacting = true
            try {
                withContext(Dispatchers.IO) { api.setStoryReaction(session, story.id, next) }
                    .onSuccess { reaction = next }
                    .onFailure {
                        interactionMessage = "تعذر حفظ التفاعل. جارٍ إعادة التحقق."
                        // If server outcome is uncertain, refresh before allowing
                        // another toggle rather than inventing an optimistic value.
                        reactionKnown = false
                        reactionLoadKey++
                    }
            } finally { reacting = false }
        }
    }
    fun sendReply() {
        if (!chatActive || !chatVisible || replyBusy) return
        val clean = reply.trim()
        if (clean.isBlank()) return
        scope.launch {
            replyBusy = true
            try {
                withContext(Dispatchers.IO) { api.replyToStory(session, story.id, clean) }
                    .onSuccess { reply = ""; replyOpen = false; interactionMessage = "تم إرسال الرد." }
                    .onFailure { interactionMessage = "تعذر إرسال الرد. يمكنك المحاولة مرة أخرى." }
            } finally { replyBusy = false }
        }
    }

    BackHandler {
        when {
            replyOpen -> replyOpen = false
            captionExpanded -> captionExpanded = false
            else -> onClose()
        }
    }

    Box(Modifier.fillMaxSize().background(Color.Black)) {
        Box(
            Modifier.fillMaxSize().graphicsLayer {
                // SurfaceView video is deliberately not 3D-transformed. Its
                // author swipe still works; photographs/text get a small cube-like
                // perspective and shrink only while the finger drags.
                if (!video) {
                    val horizontal = abs(drag.x) > abs(drag.y) * 1.2f
                    val ratio = (if (horizontal) drag.x / size.width.coerceAtLeast(1f) else 0f)
                        .coerceIn(-0.8f, 0.8f)
                    translationX = if (horizontal) drag.x * 0.55f else 0f
                    translationY = if (!horizontal && drag.y > 0) drag.y * 0.55f else 0f
                    rotationY = ratio * -18f
                    cameraDistance = maxOf(size.width, size.height, 1f) * 2f
                    val shrink = 1f - abs(ratio) * 0.10f
                    scaleX = shrink
                    scaleY = shrink
                }
            },
            contentAlignment = Alignment.Center
        ) {
            key(retryKey) {
                ActiveStoryMedia(
                    story = story,
                    paused = paused,
                    muted = muted,
                    resetKey = resetKey,
                    onReady = { mediaReady = true; buffering = false },
                    onBuffering = { buffering = it },
                    onFailure = { mediaError = it; buffering = false },
                    onTime = { ms, f -> elapsed = ms; progress = f },
                    onEnded = onNext
                )
            }
        }

        StoryGestureLayer(
            storyId = story.id,
            onHold = { holding = it },
            onLongHold = { hideChrome = it },
            onDrag = { drag = it },
            onTapLeft = ::goBackWithinStory,
            onTapRight = onNext,
            onSwipeAuthor = onAuthorSwipe,
            onSwipeDown = onClose
        )

        if (buffering && mediaError == null) {
            CircularProgressIndicator(Modifier.align(Alignment.Center).size(34.dp),
                color = Color.White, strokeWidth = 3.dp)
        }
        mediaError?.let { error ->
            Column(Modifier.align(Alignment.Center).padding(18.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(error, color = Color.White)
                Button(onClick = {
                    mediaError = null
                    mediaReady = false
                    buffering = true
                    progress = 0f
                    elapsed = 0L
                    retryKey++
                }) { Text("إعادة المحاولة") }
                TextButton(onClick = onNext) { Text("القصة التالية", color = Color.White) }
            }
        }

        if (!hideChrome) {
            Column(
                Modifier.fillMaxWidth().align(Alignment.TopCenter)
                    .background(Brush.verticalGradient(listOf(Color(0xDD000000), Color.Transparent)))
                    .statusBarsPadding().padding(horizontal = 10.dp, vertical = 8.dp)
            ) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                    authorStories.forEachIndexed { index, item ->
                        key(item.id) {
                            // Read progress in the indicator's lambda so playback ticks
                            // need not recompose the author/header and interaction chrome.
                            LinearProgressIndicator(progress = {
                                when {
                                    index < authorStoryIndex -> 1f
                                    index == authorStoryIndex -> progress.coerceIn(0f, 1f)
                                    else -> 0f
                                }
                            },
                                modifier = Modifier.weight(1f).height(3.dp),
                                color = Color.White, trackColor = Color.White.copy(alpha = 0.30f))
                        }
                    }
                }
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    StudentAvatar(story.authorName, story.authorAvatarUrl, story.authorFrameUrl, 36.dp)
                    Spacer(Modifier.width(6.dp))
                    Column(Modifier.weight(1f)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(story.authorName, color = Color.White, fontWeight = FontWeight.Bold,
                                maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                            VerificationBadge(story.authorVerified, story.authorVerificationColor)
                        }
                        Text(ageLabel, color = Color.White.copy(alpha = .78f), fontSize = 11.sp)
                    }
                    if (video) IconButton(onClick = onMute) {
                        Icon(if (muted) Icons.Rounded.VolumeOff else Icons.Rounded.VolumeUp,
                            if (muted) "تشغيل الصوت" else "كتم الصوت", tint = Color.White)
                    }
                    IconButton(onClick = onCreate) { Icon(Icons.Rounded.Add, "إضافة قصة", tint = Color.White) }
                    IconButton(onClick = onClose) { Icon(Icons.Rounded.Close, "إغلاق", tint = Color.White) }
                }
            }

            Column(
                Modifier.align(Alignment.BottomCenter).fillMaxWidth()
                    .background(Brush.verticalGradient(listOf(Color.Transparent, Color(0xE8000000))))
                    .imePadding().navigationBarsPadding().padding(horizontal = 12.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                if (story.caption.isNotBlank() && !story.mediaType.equals("text", true)) {
                    Box(Modifier.fillMaxWidth().heightIn(max = 130.dp).verticalScroll(rememberScrollState())) {
                        Text(story.caption, color = Color.White, fontSize = 16.sp,
                            maxLines = if (captionExpanded) Int.MAX_VALUE else 3,
                            overflow = if (captionExpanded) TextOverflow.Clip else TextOverflow.Ellipsis,
                            modifier = Modifier.fillMaxWidth().clickable { captionExpanded = !captionExpanded })
                    }
                }

                if (own) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        TextButton(onClick = { viewersOpen = true }) {
                            Icon(Icons.Rounded.Visibility, null, tint = Color.White)
                            Spacer(Modifier.width(5.dp)); Text("المشاهدون", color = Color.White)
                        }
                        TextButton(onClick = { confirmDelete = true }, enabled = !deleting) {
                            Icon(Icons.Rounded.Delete, null, tint = Color.White)
                            Spacer(Modifier.width(5.dp)); Text("حذف", color = Color.White)
                        }
                    }
                } else {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        if (replyOpen && chatVisible && chatActive) {
                            OutlinedTextField(
                                value = reply, onValueChange = { reply = it.take(1000) },
                                placeholder = { Text("اكتب ردًا…", color = Color.LightGray) },
                                singleLine = true, modifier = Modifier.weight(1f),
                                colors = OutlinedTextFieldDefaults.colors(
                                    focusedTextColor = Color.White, unfocusedTextColor = Color.White,
                                    focusedBorderColor = Color.White, unfocusedBorderColor = Color.White.copy(alpha = .65f)
                                ),
                                shape = RoundedCornerShape(24.dp)
                            )
                            IconButton(enabled = reply.isNotBlank() && !replyBusy, onClick = ::sendReply) {
                                Icon(Icons.Rounded.Send, "إرسال رد", tint = Color.White)
                            }
                        } else if (chatVisible) {
                            OutlinedButton(onClick = ::replyAccess,
                                modifier = Modifier.weight(1f),
                                border = androidx.compose.foundation.BorderStroke(1.dp, Color.White.copy(alpha = .65f))) {
                                Icon(Icons.Rounded.ChatBubbleOutline, contentDescription = null, tint = Color.White)
                                Spacer(Modifier.width(7.dp)); Text("إرسال رد", color = Color.White)
                            }
                        } else Spacer(Modifier.weight(1f))
                        IconButton(onClick = ::toggleReaction, enabled = !reactionLoading && !reacting) {
                            Icon(if (reactionKnown && reaction == "love") Icons.Rounded.Favorite else Icons.Rounded.FavoriteBorder,
                                if (!reactionKnown) "إعادة تحميل التفاعل" else if (reaction == "love") "إلغاء الإعجاب" else "أعجبني",
                                tint = if (reactionKnown && reaction == "love") Color(0xFFFF2D55) else Color.White,
                                modifier = Modifier.size(30.dp))
                        }
                    }
                }
                interactionMessage?.let { Text(it, color = Color.White, fontSize = 12.sp) }
            }
        }
    }

    if (showChatGate && manager != null) {
        StudentFeatureGateDialog(manager, StudentFeature.CHATS,
            onDismiss = { showChatGate = false },
            onAvailable = { showChatGate = false; replyOpen = true })
    }
    if (viewersOpen) {
        AlertDialog(
            onDismissRequest = { viewersOpen = false },
            title = { Text("مشاهدو القصة") },
            text = {
                Column(Modifier.heightIn(max = 360.dp)) {
                    if (viewersBusy) LinearProgressIndicator(Modifier.fillMaxWidth())
                    viewersError?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                    if (!viewersBusy && viewersError == null && viewers.isEmpty()) Text("لا توجد مشاهدات.")
                    LazyColumn {
                        items(viewers, key = { it.userId }) { viewer ->
                            ListItem(headlineContent = { Text(viewer.fullName) },
                                supportingContent = { Text("@${viewer.username}") },
                                leadingContent = { StudentAvatar(viewer.fullName, viewer.avatarUrl, viewer.profileFrameUrl, 36.dp) })
                        }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { viewersOpen = false }) { Text("إغلاق") } }
        )
    }
    if (confirmDelete) {
        AlertDialog(
            onDismissRequest = { if (!deleting) confirmDelete = false },
            title = { Text("حذف القصة؟") },
            text = { Text("لن تبقى القصة ظاهرة للمستخدمين.") },
            confirmButton = {
                Button(enabled = !deleting, onClick = {
                    scope.launch {
                        deleting = true
                        try {
                            withContext(Dispatchers.IO) { api.deleteStory(session, story.id) }
                                .onSuccess { confirmDelete = false; onDeleted() }
                                .onFailure { interactionMessage = it.message ?: "تعذر حذف القصة."; confirmDelete = false }
                        } finally { deleting = false }
                    }
                }) { Text(if (deleting) "جارٍ الحذف…" else "حذف") }
            },
            dismissButton = { TextButton(enabled = !deleting, onClick = { confirmDelete = false }) { Text("إلغاء") } }
        )
    }
}

/**
 * Single gesture recognizer: no competing pager/tap detectors. Short physical
 * left/right taps, hold, horizontal author switch, and vertical dismiss all
 * share one pointer lifecycle and cleanup path.
 */
@Composable
private fun StoryGestureLayer(
    storyId: String,
    onHold: (Boolean) -> Unit,
    onLongHold: (Boolean) -> Unit,
    onDrag: (Offset) -> Unit,
    onTapLeft: () -> Unit,
    onTapRight: () -> Unit,
    onSwipeAuthor: (Boolean) -> Unit,
    onSwipeDown: () -> Unit
) {
    val hold by rememberUpdatedState(onHold)
    val longHold by rememberUpdatedState(onLongHold)
    val drag by rememberUpdatedState(onDrag)
    val left by rememberUpdatedState(onTapLeft)
    val right by rememberUpdatedState(onTapRight)
    val author by rememberUpdatedState(onSwipeAuthor)
    val downAction by rememberUpdatedState(onSwipeDown)
    Box(Modifier.fillMaxSize().pointerInput(storyId) {
        awaitEachGesture {
            val start = awaitFirstDown(requireUnconsumed = true)
            start.consume()
            var displacement = Offset.Zero
            var finished = false
            var dragging = false
            var canceled = false
            var longPressed = false
            hold(true)
            try {
                val phase = withTimeoutOrNull(viewConfiguration.longPressTimeoutMillis) {
                    while (!finished && !dragging && !canceled) {
                        val event = awaitPointerEvent()
                        val change = event.changes.firstOrNull { it.id == start.id }
                        if (change == null || event.changes.any { it.id != start.id && it.pressed } || change.isConsumed) {
                            canceled = true
                        } else {
                            displacement = change.position - start.position
                            if (!change.pressed) {
                                dragging = displacement.getDistance() > viewConfiguration.touchSlop
                                finished = true
                                change.consume()
                            } else if (displacement.getDistance() > viewConfiguration.touchSlop) {
                                dragging = true
                                change.consume()
                                drag(displacement)
                            }
                        }
                    }
                    true
                }
                if (phase == null && !finished && !dragging && !canceled) {
                    longPressed = true
                    longHold(true)
                }
                while (!finished && !canceled) {
                    val event = awaitPointerEvent()
                    val change = event.changes.firstOrNull { it.id == start.id }
                    if (change == null || event.changes.any { it.id != start.id && it.pressed } || change.isConsumed) {
                        canceled = true
                        continue
                    }
                    displacement = change.position - start.position
                    if (!change.pressed) finished = true
                    else if (dragging) drag(displacement)
                    change.consume()
                }
                if (!canceled && finished) {
                    val x = displacement.x
                    val y = displacement.y
                    when {
                        dragging && y > size.height * .12f && y > abs(x) * 1.2f -> downAction()
                        dragging && abs(x) > size.width * .18f && abs(x) > abs(y) * 1.2f -> author(x < 0)
                        dragging || longPressed -> Unit
                        start.position.x < size.width / 2f -> left()
                        else -> right()
                    }
                }
            } finally {
                drag(Offset.Zero)
                longHold(false)
                hold(false)
            }
        }
    })
}

@Composable
private fun ActiveStoryMedia(
    story: StoryItem,
    paused: Boolean,
    muted: Boolean,
    resetKey: Int,
    onReady: () -> Unit,
    onBuffering: (Boolean) -> Unit,
    onFailure: (String) -> Unit,
    onTime: (Long, Float) -> Unit,
    onEnded: () -> Unit
) {
    val url = safeStoryUrl(story.mediaUrl)
    val type = story.mediaType.lowercase(Locale.ROOT)
    when {
        type == "video" && url != null -> StoryVideoMedia(url, paused, muted, resetKey,
            onReady, onBuffering, onFailure, onTime, onEnded)
        type == "image" && url != null -> {
            val context = LocalContext.current
            var ready by remember(url) { mutableStateOf(false) }
            AsyncImage(
                model = remember(url) { storyImageRequest(context, url) },
                contentDescription = "صورة القصة",
                modifier = Modifier.fillMaxSize(),
                contentScale = ContentScale.Fit,
                onLoading = { onBuffering(true) },
                onSuccess = { ready = true; onReady() },
                onError = { ready = false; onFailure("تعذر تحميل صورة القصة.") }
            )
            FiveSecondStoryClock(story.id, resetKey, ready, paused, onTime, onEnded)
        }
        type == "text" -> {
            LaunchedEffect(story.id) { onReady() }
            Box(Modifier.fillMaxSize().background(storyBackground(story.backgroundColor)),
                contentAlignment = Alignment.Center) {
                Text(story.caption, color = Color.White,
                    fontSize = (if (story.caption.length > 350) 19 else if (story.caption.length > 180) 23 else 28).sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.padding(28.dp).verticalScroll(rememberScrollState()))
            }
            FiveSecondStoryClock(story.id, resetKey, true, paused, onTime, onEnded)
        }
        else -> LaunchedEffect(story.id) { onFailure("وسائط القصة غير متاحة.") }
    }
}

@Composable
private fun FiveSecondStoryClock(
    storyId: String,
    resetKey: Int,
    ready: Boolean,
    paused: Boolean,
    onTime: (Long, Float) -> Unit,
    onEnded: () -> Unit
) {
    val latestReady by rememberUpdatedState(ready)
    val latestPaused by rememberUpdatedState(paused)
    val report by rememberUpdatedState(onTime)
    val finished by rememberUpdatedState(onEnded)
    LaunchedEffect(storyId, resetKey) {
        var elapsed = 0L
        var last = SystemClock.elapsedRealtime()
        var wasRunning = latestReady && !latestPaused
        report(0L, 0f)
        while (isActive && elapsed < 5000L) {
            delay(if (latestPaused || !latestReady) 100L else 40L)
            val now = SystemClock.elapsedRealtime()
            val running = latestReady && !latestPaused
            if (running && wasRunning) {
                elapsed = (elapsed + (now - last).coerceIn(0L, 250L)).coerceAtMost(5000L)
                report(elapsed, elapsed.toFloat() / 5000f)
            }
            last = now
            wasRunning = running
        }
        if (isActive) finished()
    }
}

@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
@Composable
private fun StoryVideoMedia(
    url: String,
    paused: Boolean,
    muted: Boolean,
    resetKey: Int,
    onReady: () -> Unit,
    onBuffering: (Boolean) -> Unit,
    onFailure: (String) -> Unit,
    onTime: (Long, Float) -> Unit,
    onEnded: () -> Unit
) {
    val context = LocalContext.current
    val player = remember(url) {
        runCatching {
            val builder = ExoPlayer.Builder(context)
            runCatching { StudentMediaPlayback.mediaSourceFactory(context) }.getOrNull()
                ?.let { builder.setMediaSourceFactory(it) }
            builder.build()
        }.getOrNull()
    }
    if (player == null) {
        LaunchedEffect(url) { onFailure("تعذر فتح مشغل الفيديو.") }
        return
    }

    val ready by rememberUpdatedState(onReady)
    val buffer by rememberUpdatedState(onBuffering)
    val failure by rememberUpdatedState(onFailure)
    val time by rememberUpdatedState(onTime)
    val ended by rememberUpdatedState(onEnded)
    val latestPaused by rememberUpdatedState(paused)
    DisposableEffect(player, url) {
        val listener = object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) {
                when (playbackState) {
                    Player.STATE_BUFFERING -> buffer(true)
                    Player.STATE_READY -> { buffer(false); ready() }
                    Player.STATE_ENDED -> buffer(false)
                }
            }
            override fun onPlayerError(error: PlaybackException) {
                buffer(false)
                failure("تعذر تشغيل الفيديو. تأكد من اتصال الإنترنت.")
            }
        }
        player.addListener(listener)
        try {
            player.setMediaItem(MediaItem.fromUri(url))
            player.prepare()
        } catch (_: Exception) {
            failure("تعذر تجهيز الفيديو.")
        }
        onDispose {
            player.removeListener(listener)
            player.release()
        }
    }
    LaunchedEffect(player, paused, muted) {
        player.volume = if (muted) 0f else 1f
        player.playWhenReady = !paused
    }
    LaunchedEffect(player, resetKey) {
        player.seekTo(0L)
        time(0L, 0f)
        while (isActive) {
            // Never fabricate a duration for an unprepared/unknown-length video.
            val duration = player.duration
            val position = player.currentPosition.coerceAtLeast(0L)
            val fraction = if (duration > 0L) (position.toFloat() / duration).coerceIn(0f, 1f) else 0f
            time(position, fraction)
            if (player.playbackState == Player.STATE_ENDED && !latestPaused) {
                time(position, 1f)
                ended()
                return@LaunchedEffect
            }
            delay(if (latestPaused) 120L else 50L)
        }
    }
    AndroidView(
        factory = { ctx -> PlayerView(ctx).apply {
            useController = false
            resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
            this.player = player
        } },
        update = { it.player = player },
        onRelease = { it.player = null },
        modifier = Modifier.fillMaxSize()
    )
}

private fun storyBackground(raw: String) = runCatching {
    Color(android.graphics.Color.parseColor(raw))
}.getOrDefault(Color(0xFF152238))

private fun safeStoryUrl(raw: String?): String? = runCatching {
    val value = raw?.trim().orEmpty()
    val uri = URI(value)
    value.takeIf { uri.scheme.equals("https", true) && !uri.host.isNullOrBlank() && uri.rawUserInfo == null }
}.getOrNull()

private fun storyImageRequest(context: Context, url: String): ImageRequest =
    ImageRequest.Builder(context).data(url).size(1080, 1920)
        .memoryCacheKey(url).diskCacheKey(url).crossfade(false).build()

private suspend fun prefetchStoryImage(context: Context, url: String) {
    context.imageLoader.execute(storyImageRequest(context, url))
}

/** Only a bounded prefix of the next real URL, sharing the player's disk cache. */
@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
private suspend fun prefetchStoryVideo(context: Context, url: String) = withContext(Dispatchers.IO) {
    val bytes = 512L * 1024
    val data = StudentMediaPlayback.dataSourceFactory(context).createDataSource()
    try {
        data.open(DataSpec.Builder().setUri(Uri.parse(url)).setPosition(0).setLength(bytes).build())
        val buffer = ByteArray(32 * 1024)
        var remaining = bytes
        while (remaining > 0) {
            coroutineContext.ensureActive()
            val count = data.read(buffer, 0, minOf(remaining, buffer.size.toLong()).toInt())
            if (count <= 0) break
            remaining -= count
        }
    } finally {
        runCatching { data.close() }
    }
}

/** PostgREST timestamps may have microseconds; normalize to milliseconds. */
private fun storyTimestamp(value: String): Long? {
    val match = Regex("^(\\d{4}-\\d{2}-\\d{2})[T ](\\d{2}:\\d{2}:\\d{2})(?:\\.(\\d+))?(Z|[+-]\\d{2}:?\\d{2})?$")
        .matchEntire(value.trim()) ?: return null
    val ms = match.groupValues[3].take(3).padEnd(3, '0')
    val zone = match.groupValues[4].ifBlank { "Z" }.let {
        if (it.length == 5) it.substring(0, 3) + ":" + it.substring(3) else it
    }
    val iso = "${match.groupValues[1]}T${match.groupValues[2]}.$ms$zone"
    val format = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", Locale.US).apply {
        isLenient = false
        timeZone = TimeZone.getTimeZone("UTC")
    }
    val position = ParsePosition(0)
    val date = format.parse(iso, position) ?: return null
    return date.time.takeIf { position.index == iso.length }
}

private fun storyRelativeAge(value: String): String {
    val date = storyTimestamp(value) ?: return "وقت النشر غير متوفر"
    val minutes = ((System.currentTimeMillis() - date).coerceAtLeast(0L) / 60_000L)
    return when {
        minutes < 1 -> "الآن"
        minutes < 60 -> "منذ $minutes د"
        minutes < 1440 -> "منذ ${minutes / 60} س"
        else -> "منذ ${minutes / 1440} ي"
    }
}

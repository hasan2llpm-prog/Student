@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class, androidx.compose.material3.ExperimentalMaterial3Api::class)

package com.student.feature.home

import android.Manifest
import android.graphics.Bitmap
import android.media.MediaRecorder
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.style.TextOverflow
import kotlinx.coroutines.flow.collect
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import coil.compose.AsyncImage
import com.student.core.data.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

// Chat takes its colors from the app's active Material scheme, including dark mode.
private val ChatAccent: Color @Composable get() = MaterialTheme.colorScheme.primary
private val ChatOnAccent: Color @Composable get() = MaterialTheme.colorScheme.onPrimary
private val ChatSoft: Color @Composable get() = MaterialTheme.colorScheme.primaryContainer
private val ChatOnSoft: Color @Composable get() = MaterialTheme.colorScheme.onPrimaryContainer
private val ChatBg: Color @Composable get() = MaterialTheme.colorScheme.background
private val ChatSurface: Color @Composable get() = MaterialTheme.colorScheme.surface
private val ChatText: Color @Composable get() = MaterialTheme.colorScheme.onSurface
private val ChatMuted: Color @Composable get() = MaterialTheme.colorScheme.onSurfaceVariant
private val ChatBorder: Color @Composable get() = MaterialTheme.colorScheme.outlineVariant
private val ChatSuccess: Color @Composable get() = if(ChatSurface.luminance()<.35f) Color(0xFF86EFAC) else Color(0xFF166534)

private data class ChatBubbleColors(val container:Color,val text:Color,val meta:Color,val read:Color)
@Composable private fun chatBubbleColors(mine:Boolean):ChatBubbleColors {
    val scheme=MaterialTheme.colorScheme
    val dark=scheme.surface.luminance()<.35f
    val bg=if(mine){if(dark)scheme.primaryContainer else scheme.primary}else scheme.surfaceVariant
    val content=if(mine){if(dark)scheme.onPrimaryContainer else scheme.onPrimary}else scheme.onSurfaceVariant
    return ChatBubbleColors(bg,content,content.copy(alpha=.82f),if(mine && !dark)Color(0xFFD9F0FF) else if(mine)Color(0xFF93C5FD)else scheme.primary)
}

private data class PendingAttachmentUi(
    val uri: android.net.Uri? = null,
    val bitmap: Bitmap? = null,
    val name: String,
    val type: String,
    val status: String = "جارٍ الإرسال…"
)

@Composable
fun MessagesScreen(
    api: SupabaseApi,
    session: StudentSession,
    initialConversationId: String? = null,
    onOpenProfile: (String) -> Unit = {},
    onOpenReel: (String) -> Unit = {},
    onConversationStateChanged: (Boolean) -> Unit = {}
) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val uriHandler = LocalUriHandler.current
    val cfg = LocalNativeRemoteConfig.current
    val cache = remember(session.userId) { ChatHistoryCache(context, session.userId) }
    val listState = rememberLazyListState()
    val directHistory = remember(session.userId) { ChatHistory<MessageItem>({ it.id }, { it.createdAt }) }
    val roomHistory = remember(session.userId) { ChatHistory<SocialRoomMessage>({ it.id }, { it.createdAt }) }

    var conversations by remember(session.userId) { mutableStateOf(cache.conversations()) }
    var followers by remember { mutableStateOf<List<MessageContact>>(emptyList()) }
    var deleteConversation by remember { mutableStateOf<ConversationItem?>(null) }
    var current by remember { mutableStateOf<ConversationItem?>(null) }
    var messages by directHistory::items
    var rooms by remember(session.userId) { mutableStateOf(cache.rooms()) }
    var currentRoom by remember { mutableStateOf<SocialRoomItem?>(null) }
    var roomMessages by roomHistory::items
    var tab by remember { mutableIntStateOf(0) }
    var input by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var imagePreview by remember { mutableStateOf<String?>(null) }
    var filePreview by remember { mutableStateOf<ChatAttachment?>(null) }
    var pendingAttachment by remember { mutableStateOf<PendingAttachmentUi?>(null) }
    var replyingMessage by remember { mutableStateOf<MessageItem?>(null) }
    var replyingRoomMessage by remember { mutableStateOf<SocialRoomMessage?>(null) }
    var editingRoomMessage by remember { mutableStateOf<SocialRoomMessage?>(null) }
    var deleteRoomMessage by remember { mutableStateOf<SocialRoomMessage?>(null) }
    var forwardRoomMessage by remember { mutableStateOf<SocialRoomMessage?>(null) }
    var editingMessage by remember { mutableStateOf<MessageItem?>(null) }
    var deleteMessage by remember { mutableStateOf<MessageItem?>(null) }
    var menuMessageId by remember { mutableStateOf<String?>(null) }
    var stickerOpen by remember { mutableStateOf(false) }
    var createRoomOpen by rememberSaveable(session.userId) { mutableStateOf(false) }
    var createRoomBusy by remember { mutableStateOf(false) }
    var createRoomError by remember { mutableStateOf<String?>(null) }
    var attachmentSheetOpen by remember { mutableStateOf(false) }
    var forwardMessage by remember { mutableStateOf<MessageItem?>(null) }
    var recording by remember { mutableStateOf(false) }
    var recorder by remember { mutableStateOf<MediaRecorder?>(null) }
    var recordingFile by remember { mutableStateOf<File?>(null) }
    var addMemberOpen by remember { mutableStateOf(false) }
    var addMemberUsername by remember { mutableStateOf("") }
    var roomManageOpen by remember { mutableStateOf(false) }
    var roomMembers by remember { mutableStateOf<List<SocialRoomMember>>(emptyList()) }
    var typingRows by remember { mutableStateOf<List<ChatTypingUser>>(emptyList()) }
    var typingSupported by remember { mutableStateOf(true) }
    var typingRequestKey by remember { mutableStateOf<String?>(null) }
    var lastTypingRequestAt by remember { mutableLongStateOf(0L) }
    var typingClock by remember { mutableLongStateOf(System.currentTimeMillis()) }
    var lastDraftEdit by remember { mutableLongStateOf(0L) }
    var lastDirectReadId by remember { mutableStateOf<String?>(null) }
    var lastRoomReadId by remember { mutableStateOf<String?>(null) }
    var roomReadsSupported by remember { mutableStateOf(true) }
    var pinnedRoomPreview by remember { mutableStateOf<SocialRoomItem?>(null) }
    val activeKind=if(current!=null)"direct" else if(currentRoom!=null)"room" else null
    val activeId=current?.id ?: currentRoom?.id
    var attachmentReadyThread by remember { mutableStateOf<String?>(null) }
    val attachmentsAvailable=attachmentReadyThread!=null&&attachmentReadyThread=="$activeKind:$activeId"
    LaunchedEffect(activeKind,activeId,session.accessToken){
        attachmentReadyThread=null
        val k=activeKind?:return@LaunchedEffect
        val id=activeId?:return@LaunchedEffect
        while(true){
            val ready=withContext(Dispatchers.IO){api.privateChatReady(session,k,id)}.getOrDefault(false)
            attachmentReadyThread=if(ready)"$k:$id" else null
            delay(if(ready)30_000L else 10_000L)
        }
    }
    val activeTypers=typingRows.filter{(chatTimestampMicros(it.expiresAt)?:0L)>typingClock*1000L}
    fun updateDraft(value:String){input=value;lastDraftEdit=System.currentTimeMillis()}

    LaunchedEffect(error) { if (error != null) { delay(3600); error = null } }

    fun loadConversations(quiet: Boolean = false) {
        scope.launch {
            if (!quiet) busy = true
            val hidden = withContext(Dispatchers.IO) { api.hiddenConversationIds(session).getOrDefault(emptySet()) }
            withContext(Dispatchers.IO) { api.conversations(session) }
                .onSuccess { fresh ->
                    conversations = fresh.filterNot { row -> row.id in hidden }
                    val snapshot=conversations;withContext(Dispatchers.IO){cache.saveConversations(snapshot)}
                    current?.id?.let { id -> conversations.firstOrNull { it.id == id }?.let { current = it } }
                }
                .onFailure { if (!quiet) error = it.message }
            if (!quiet) busy = false
        }
    }
    fun loadFollowers(quiet: Boolean = false) {
        scope.launch {
            withContext(Dispatchers.IO) { api.messageFollowers(session, 80) }
                .onSuccess { followers = it }
                .onFailure { if (!quiet) error = it.message }
        }
    }
    fun loadRooms(quiet: Boolean = false) {
        scope.launch {
            if (!quiet) busy = true
            val result = withContext(Dispatchers.IO) { api.socialRooms(session) }
            result.onSuccess { rooms = it; withContext(Dispatchers.IO){cache.saveRooms(it)} }.onFailure { if (!quiet) error = it.message }
            if (!quiet) busy = false
        }
    }
    fun loadMessages(conv: ConversationItem, quiet: Boolean = false) {
        if (current?.id != conv.id) return
        if (directHistory.threadId != conv.id) directHistory.open(conv.id, cache.direct(conv.id).takeLast(CHAT_PAGE_SIZE))
        val generation = directHistory.generation
        val request = directHistory.latestRequest()
        scope.launch {
            if (!quiet) busy = true
            val result = withContext(Dispatchers.IO) { api.messages(session, conv.id, CHAT_PAGE_SIZE) }
            if (!directHistory.matches(conv.id,generation) || current?.id != conv.id || !directHistory.isLatest(request)) return@launch
            result.onSuccess { rows ->
                val before=messages;directHistory.mergeTail(rows)
                val snapshot=messages
                if(snapshot!=before)withContext(Dispatchers.IO){cache.saveDirect(conv.id,snapshot)}
                conversations = conversations.map { if (it.id == conv.id) it.copy(unreadCount=0) else it }
                val latest=messages.lastOrNull{!it.id.startsWith("local-")}?.id
                if(latest!=null&&latest!=lastDirectReadId){lastDirectReadId=latest;withContext(Dispatchers.IO){api.markConversationRead(session,conv.id)}.onFailure{if(lastDirectReadId==latest)lastDirectReadId=null}}
            }.onFailure { if (!quiet && messages.isEmpty()) error = it.message }
            busy = false
        }
    }
    fun loadOlderDirect() {
        val conv = current ?: return
        val oldest = messages.firstOrNull { !it.id.startsWith("local-") } ?: return
        if (directHistory.loadingOlder || !directHistory.canLoadOlder) return
        val generation = directHistory.generation
        directHistory.loadingOlder = true
        scope.launch {
            val anchor = listState.layoutInfo.visibleItemsInfo.firstOrNull()?.key
            val offset = listState.firstVisibleItemScrollOffset
            val result = withContext(Dispatchers.IO) { api.messages(session,conv.id,CHAT_PAGE_SIZE,oldest.createdAt,oldest.id) }
            if (!directHistory.matches(conv.id,generation) || current?.id != conv.id) return@launch
            val rows = result.getOrElse { cache.direct(conv.id).filter { chatLessThan(it.createdAt,it.id,oldest.createdAt,oldest.id) }.takeLast(CHAT_PAGE_SIZE) }
            if(result.isSuccess || rows.isNotEmpty())directHistory.prepend(rows)
            if(result.isSuccess){val snapshot=messages;withContext(Dispatchers.IO){cache.saveDirect(conv.id,snapshot)}}
            val index = messages.indexOfFirst { it.id == anchor }
            if (index >= 0) runCatching { listState.scrollToItem(index + if(directHistory.canLoadOlder) 1 else 0,offset) }
            directHistory.loadingOlder = false
        }
    }
    fun loadRoomMessages(room: SocialRoomItem, quiet: Boolean = false) {
        if (currentRoom?.id != room.id) return
        if (roomHistory.threadId != room.id) roomHistory.open(room.id, cache.room(room.id).takeLast(CHAT_PAGE_SIZE))
        val generation = roomHistory.generation
        val request = roomHistory.latestRequest()
        scope.launch {
            if (!quiet) busy = true
            val result = withContext(Dispatchers.IO) { api.socialRoomMessages(session,room.id,CHAT_PAGE_SIZE) }
            if (!roomHistory.matches(room.id,generation) || currentRoom?.id != room.id || !roomHistory.isLatest(request)) return@launch
            result.onSuccess {
                val before=roomMessages;roomHistory.mergeTail(it);val snapshot=roomMessages;if(snapshot!=before)withContext(Dispatchers.IO){cache.saveRoom(room.id,snapshot)}
                val latest=roomMessages.lastOrNull{!it.id.startsWith("local-")}?.id
                if(roomReadsSupported && latest!=null && latest!=lastRoomReadId){
                    withContext(Dispatchers.IO){api.markRoomReadBeta(session,room.id,latest)}.onSuccess{
                        if(currentRoom?.id==room.id && roomHistory.matches(room.id,generation)){
                            lastRoomReadId=latest;rooms=rooms.map{r->if(r.id==room.id)r.copy(unreadCount=0)else r}
                        }
                    }.onFailure{if(it.message.orEmpty().contains("Could not find the function",true))roomReadsSupported=false}
                }
            }
                .onFailure { if (!quiet && roomMessages.isEmpty()) error = it.message }
            busy = false
        }
    }
    fun loadOlderRoom() {
        val room = currentRoom ?: return
        val oldest = roomMessages.firstOrNull{!it.id.startsWith("local-")} ?: return
        if (roomHistory.loadingOlder || !roomHistory.canLoadOlder) return
        val generation = roomHistory.generation
        roomHistory.loadingOlder = true
        scope.launch {
            val anchor = listState.layoutInfo.visibleItemsInfo.firstOrNull()?.key
            val offset = listState.firstVisibleItemScrollOffset
            val result = withContext(Dispatchers.IO) { api.socialRoomMessages(session,room.id,CHAT_PAGE_SIZE,oldest.createdAt,oldest.id) }
            if (!roomHistory.matches(room.id,generation) || currentRoom?.id != room.id) return@launch
            val rows = result.getOrElse { cache.room(room.id).filter { chatLessThan(it.createdAt,it.id,oldest.createdAt,oldest.id) }.takeLast(CHAT_PAGE_SIZE) }
            if(result.isSuccess || rows.isNotEmpty())roomHistory.prepend(rows)
            if (result.isSuccess) {val snapshot=roomMessages;withContext(Dispatchers.IO){cache.saveRoom(room.id,snapshot)}}
            val index = roomMessages.indexOfFirst { it.id == anchor }
            if (index >= 0) runCatching { listState.scrollToItem(index + if(roomHistory.canLoadOlder) 1 else 0,offset) }
            roomHistory.loadingOlder = false
        }
    }
    fun openDirect(conv: ConversationItem) {
        currentRoom = null; roomHistory.close()
        current = conv; lastDirectReadId=null;directHistory.open(conv.id,emptyList())
        input = ""; replyingMessage = null; editingMessage = null
        val generation=directHistory.generation
        scope.launch{val saved=withContext(Dispatchers.IO){cache.direct(conv.id).takeLast(CHAT_PAGE_SIZE)};if(directHistory.matches(conv.id,generation)&&current?.id==conv.id){if(messages.isEmpty())messages=saved;loadMessages(conv)}}
    }
    fun openRoom(room: SocialRoomItem) {
        current = null; directHistory.close()
        currentRoom = room; lastRoomReadId=null; roomHistory.open(room.id,emptyList())
        input = ""; replyingRoomMessage = null; editingRoomMessage = null
        val generation=roomHistory.generation
        scope.launch{val saved=withContext(Dispatchers.IO){cache.room(room.id).takeLast(CHAT_PAGE_SIZE)};if(roomHistory.matches(room.id,generation)&&currentRoom?.id==room.id){if(roomMessages.isEmpty())roomMessages=saved;loadRoomMessages(room)}}
    }
    fun closeActiveChat() {
        current = null; currentRoom = null; directHistory.close(); roomHistory.close()
        busy = false; input = ""; replyingMessage = null; replyingRoomMessage = null
        editingMessage = null; editingRoomMessage = null; pendingAttachment = null;typingRows=emptyList();lastDraftEdit=0L;lastRoomReadId=null
        if (recording) { runCatching { recorder?.stop() }; runCatching { recorder?.release() }; recordingFile?.delete(); recorder = null; recordingFile = null; recording = false }
        loadConversations(true); loadRooms(true)
    }

    LaunchedEffect(Unit) {
        loadConversations(); loadFollowers(); loadRooms()
    }
    var consumedInitialId by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(initialConversationId, conversations) {
        val id = initialConversationId?.takeIf { it.isNotBlank() } ?: return@LaunchedEffect
        if (consumedInitialId != id) conversations.firstOrNull { it.id == id }?.let { conv -> consumedInitialId=id;openDirect(conv) }
    }
    LaunchedEffect(current?.id, currentRoom?.id) { onConversationStateChanged(current != null || currentRoom != null) }
    DisposableEffect(Unit) {
        onDispose {
            onConversationStateChanged(false)
            runCatching { recorder?.stop() }
            runCatching { recorder?.release() }
            recorder = null
            runCatching { recordingFile?.delete() }
            recordingFile = null
        }
    }
    DisposableEffect(current?.id, session.accessToken) {
        val conv = current
        var refresh:kotlinx.coroutines.Job?=null
        val obs = if (conv != null) api.observeConversationMessages(session, conv.id) { scope.launch { if(refresh?.isActive!=true)refresh=scope.launch{delay(180);loadMessages(conv,true)} } } else null
        onDispose { refresh?.cancel();obs?.close() }
    }
    fun reloadTyping(kind:String,id:String){
        val key="$kind/$id"
        val now=System.currentTimeMillis()
        if(!typingSupported || typingRequestKey==key || now-lastTypingRequestAt<600L)return
        typingRequestKey=key;lastTypingRequestAt=now
        scope.launch {
            val result=withContext(Dispatchers.IO){api.chatTypingBeta(session,kind,id)}
            if(typingRequestKey==key)typingRequestKey=null
            if((current?.id ?: currentRoom?.id)!=id || (if(current!=null)"direct" else "room")!=kind)return@launch
            result.onSuccess{typingClock=System.currentTimeMillis();typingRows=it}.onFailure{
                if(it.message.orEmpty().contains("Could not find the function",true)){typingSupported=false;typingRows=emptyList()}
            }
        }
    }
    LaunchedEffect(activeKind,activeId){
        typingRows=emptyList();typingSupported=true;lastDraftEdit=0L;typingRequestKey=null;lastTypingRequestAt=0L
        val kind=activeKind ?: return@LaunchedEffect;val id=activeId ?: return@LaunchedEffect
        reloadTyping(kind,id)
        while(true){delay(8000);reloadTyping(kind,id)}
    }
    DisposableEffect(activeKind,activeId,typingSupported,session.accessToken){
        val kind=activeKind;val id=activeId
        val observer=if(kind!=null&&id!=null&&typingSupported)api.observeChatTypingBeta(session,id){scope.launch{reloadTyping(kind,id)}}else null
        onDispose{observer?.close()}
    }
    LaunchedEffect(typingRows){while(typingRows.isNotEmpty()){typingClock=System.currentTimeMillis();delay(1000);if(typingRows.none{(chatTimestampMicros(it.expiresAt)?:0L)>typingClock*1000L}){typingRows=emptyList();break}}}
    LaunchedEffect(activeKind,activeId,typingSupported){
        val kind=activeKind ?: return@LaunchedEffect;val id=activeId ?: return@LaunchedEffect
        if(!typingSupported)return@LaunchedEffect
        var sent=false;var lastSent=0L
        while(true){
            val now=System.currentTimeMillis();val typing=input.isNotBlank()&&now-lastDraftEdit in 0L..4500L
            if(typing!=sent || (typing&&now-lastSent>=3500)){
                val result=withContext(Dispatchers.IO){api.setChatTypingBeta(session,kind,id,typing)}
                if(result.isSuccess){sent=typing;lastSent=now}else if(result.exceptionOrNull()?.message.orEmpty().contains("Could not find the function",true)){typingSupported=false;break}
                else lastSent=now
                if(result.isFailure)delay(3500)
            }
            delay(750)
        }
    }
    DisposableEffect(currentRoom?.id, session.accessToken) {
        val room = currentRoom
        var refresh:kotlinx.coroutines.Job?=null
        val obs = room?.let { api.observeSocialRoomMessages(session,it.id) { scope.launch { if(refresh?.isActive!=true)refresh=scope.launch{delay(180);loadRoomMessages(it,true)} } } }
        onDispose { refresh?.cancel();obs?.close() }
    }
    LaunchedEffect(activeId){if(activeId==null){while(true){delay(15000);loadConversations(true);loadRooms(true)}}}
    LaunchedEffect(current?.id) {
        val id=current?.id ?: return@LaunchedEffect
        while (true) {
            delay(12000)
            if (current?.id != id) break
            current?.let { loadMessages(it,true) }
            loadConversations(true)
        }
    }
    LaunchedEffect(currentRoom?.id) {
        val id = currentRoom?.id ?: return@LaunchedEffect
        while (true) {
            delay(8000)
            val result=withContext(Dispatchers.IO){api.socialRooms(session)}
            result.onSuccess{list->
                rooms=list;withContext(Dispatchers.IO){cache.saveRooms(list)}
                val fresh=list.firstOrNull{it.id==id}
                if(currentRoom?.id==id){
                    if(fresh==null){currentRoom=null;roomHistory.close();roomManageOpen=false;error="لم تعد عضوًا في هذه المحادثة."}
                    else{currentRoom=fresh;loadRoomMessages(fresh,true)}
                }
            }
        }
    }
    // Keep a conversation anchored to the newest message when it is opened, but do not
    // fight the user if they intentionally scroll up to read older messages.
    var lastOpenedConversation by remember { mutableStateOf<String?>(null) }
    var lastOpenedRoom by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(current?.id, messages.size) {
        val convId = current?.id ?: run { lastOpenedConversation=null;return@LaunchedEffect }
        if (messages.isEmpty() || directHistory.loadingOlder) return@LaunchedEffect
        val lastVisible = listState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: -1
        val opening = lastOpenedConversation != convId
        val nearBottom = lastVisible < 0 || lastVisible >= messages.lastIndex - 2
        if (opening || nearBottom) {
            runCatching { listState.scrollToItem(messages.lastIndex + if(directHistory.canLoadOlder) 1 else 0) }
            lastOpenedConversation = convId
        }
    }
    LaunchedEffect(currentRoom?.id, roomMessages.size) {
        val roomId = currentRoom?.id ?: run { lastOpenedRoom=null;return@LaunchedEffect }
        if (roomMessages.isEmpty() || roomHistory.loadingOlder) return@LaunchedEffect
        val lastVisible = listState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: -1
        val opening = lastOpenedRoom != roomId
        val nearBottom = lastVisible < 0 || lastVisible >= roomMessages.lastIndex - 2
        if (opening || nearBottom) {
            runCatching { listState.scrollToItem(roomMessages.lastIndex + if(roomHistory.canLoadOlder) 1 else 0) }
            lastOpenedRoom = roomId
        }
    }

    LaunchedEffect(current?.id,currentRoom?.id) {
        snapshotFlow { listState.isScrollInProgress && listState.firstVisibleItemIndex <= 1 }.collect { atTop ->
            if (atTop) { if (current != null && lastOpenedConversation == current?.id) loadOlderDirect(); else if (currentRoom != null && lastOpenedRoom == currentRoom?.id) loadOlderRoom() }
        }
    }

    fun uploadBytes(
        bytes: ByteArray, mime: String, displayName: String, type: String,
        previewUri: android.net.Uri? = null, previewBitmap: Bitmap? = null,
        onDone: () -> Unit = {}
    ) {
        val directTarget = current
        val roomTarget = currentRoom
        val replyId = replyingRoomMessage?.id
        val directReplyId = replyingMessage?.id
        if (roomTarget != null && !roomTarget.canSend(type)) {
            error = "لا تملك صلاحية إرسال هذا النوع من المرفقات."
            return
        }
        val attachmentThread=directTarget?.id ?: roomTarget?.id
        pendingAttachment = PendingAttachmentUi(previewUri, previewBitmap, displayName, type)
        scope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching {
                    val maxMb=cfg.int("messages.max_upload_mb",20,1,20)
                    require(bytes.isNotEmpty()&&bytes.size.toLong()<=maxMb.toLong()*1024*1024){"الحد الأقصى ${maxMb}MB."}
                    val temporary=File.createTempFile("student_chat_camera_",".tmp",context.cacheDir)
                    try{
                        temporary.writeBytes(bytes)
                        when {
                            directTarget!=null -> api.sendBetaPrivateChatFile(session,"direct",directTarget.id,temporary,displayName,type,mime,directReplyId).getOrThrow()
                            roomTarget!=null -> api.sendBetaPrivateChatFile(session,"room",roomTarget.id,temporary,displayName,type,mime,replyId).getOrThrow()
                            else -> error("لا توجد محادثة مفتوحة.")
                        }
                    }finally{temporary.delete()}
                }
            }
            if((current?.id?:currentRoom?.id)!=attachmentThread)return@launch
            result.onSuccess {
                pendingAttachment = pendingAttachment?.copy(status = "تم الإرسال ✓")
                directTarget?.takeIf{current?.id==it.id}?.let { loadMessages(it,true);replyingMessage=null }
                roomTarget?.takeIf{currentRoom?.id==it.id}?.let { loadRoomMessages(it,true);replyingRoomMessage=null }
                onDone()
                pendingAttachment = null
            }.onFailure {
                pendingAttachment = pendingAttachment?.copy(status = "تعذر الإرسال")
                error = it.message
                pendingAttachment = null
            }
        }
    }

    fun uploadFile(
        file: File,
        mime: String,
        displayName: String,
        type: String,
        previewUri: android.net.Uri? = null,
        deleteAfter: Boolean = true,
        onDone: () -> Unit = {}
    ) {
        val directTarget = current
        val roomTarget = currentRoom
        val replyId = replyingRoomMessage?.id
        val directReplyId = replyingMessage?.id
        if (roomTarget != null && !roomTarget.canSend(type)) {
            error = "لا تملك صلاحية إرسال هذا النوع من المرفقات."
            if (deleteAfter) file.delete()
            return
        }
        val attachmentThread=directTarget?.id ?: roomTarget?.id
        pendingAttachment = PendingAttachmentUi(previewUri, null, displayName, type)
        scope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching {
                    val maxMb=cfg.int("messages.max_upload_mb",20,1,20)
                    require(file.exists()&&file.length()>0L){"تعذر قراءة الملف."}
                    require(file.length()<=maxMb.toLong()*1024*1024){"الحد الأقصى ${maxMb}MB."}
                    when {
                        directTarget!=null -> api.sendBetaPrivateChatFile(session,"direct",directTarget.id,file,displayName,type,mime,directReplyId).getOrThrow()
                        roomTarget!=null -> api.sendBetaPrivateChatFile(session,"room",roomTarget.id,file,displayName,type,mime,replyId).getOrThrow()
                        else -> error("لا توجد محادثة مفتوحة.")
                    }
                }
            }
            if (deleteAfter) runCatching { file.delete() }
            if((current?.id?:currentRoom?.id)!=attachmentThread)return@launch
            result.onSuccess {
                pendingAttachment = pendingAttachment?.copy(status = "تم الإرسال ✓")
                directTarget?.takeIf{current?.id==it.id}?.let { loadMessages(it,true);replyingMessage=null }
                roomTarget?.takeIf{currentRoom?.id==it.id}?.let { loadRoomMessages(it,true);replyingRoomMessage=null }
                onDone()
                pendingAttachment = null
            }.onFailure {
                pendingAttachment = pendingAttachment?.copy(status = "تعذر الإرسال")
                error = it.message
                pendingAttachment = null
            }
        }
    }

    val filePicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { picked ->
        if (picked != null && (current != null || currentRoom != null)) {
            val pickedTarget = current?.id ?: currentRoom?.id
            scope.launch {
                val (mime,displayName)=withContext(Dispatchers.IO){
                    val mime=context.contentResolver.getType(picked) ?: "application/octet-stream"
                    val name=runCatching {
                    context.contentResolver.query(picked, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
                    }.getOrNull()?.takeIf { !it.isNullOrBlank() } ?: "attachment"
                    mime to name
                }
                val type = when { mime.startsWith("image/") -> "image"; mime.startsWith("video/") -> "video"; mime.startsWith("audio/") -> "audio"; else -> "file" }
                pendingAttachment = PendingAttachmentUi(uri = picked, name = displayName, type = type, status = "جارٍ الإرسال…")
                val maxMb = cfg.int("messages.max_upload_mb", 20, 1, 20)
                val suffix = displayName.substringAfterLast('.', "").takeIf { it.isNotBlank() }
                    ?: MimeTypeMap.getSingleton().getExtensionFromMimeType(mime)
                    ?: "bin"
                val temp = withContext(Dispatchers.IO) {
                    runCatching { materializeUriToCacheFile(context, picked, suffix, maxMb.toLong() * 1024L * 1024L) }
                }.getOrElse {
                    pendingAttachment = pendingAttachment?.copy(status = "تعذر الإرسال")
                    error = if (it.message == "حجم الملف أكبر من الحد المسموح.") "الحد الأقصى ${maxMb}MB." else (it.message ?: "تعذر قراءة الملف.")
                    delay(1800)
                    pendingAttachment = null
                    return@launch
                }
                if ((current?.id ?: currentRoom?.id) != pickedTarget) { temp.delete(); pendingAttachment=null; return@launch }
                if(type == "image" && mime != "image/gif") {
                    val compressed = withContext(Dispatchers.IO) { runCatching { optimizeCommunityImage(temp, communityNetworkProfile(context)) }.getOrNull() }
                    if ((current?.id ?: currentRoom?.id) != pickedTarget) { temp.delete();compressed?.delete();pendingAttachment=null;return@launch }
                    if (compressed != null && compressed.length() < temp.length()) {
                        temp.delete(); uploadFile(compressed,"image/jpeg",displayName.substringBeforeLast('.') + ".jpg",type,previewUri=picked)
                    } else { compressed?.delete(); uploadFile(temp,mime,displayName,type,previewUri=picked) }
                } else uploadFile(temp, mime, displayName, type, previewUri = picked)
            }
        }
    }

    val roomAvatarPicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { picked ->
        val room = currentRoom
        if (picked != null && room != null) {
            scope.launch {
                busy = true
                val r = withContext(Dispatchers.IO) {
                    runCatching {
                        val mime = context.contentResolver.getType(picked) ?: "image/jpeg"
                        val ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime) ?: "jpg"
                        val temp = materializeUriToCacheFile(context, picked, ext, 5L * 1024L * 1024L)
                        val path = "${session.userId}/rooms/${room.id}/${System.currentTimeMillis()}.$ext"
                        var committed = false
                        try {
                            val url = api.uploadObjectFile(session, "chat-media", path, temp, mime).getOrThrow()
                            api.updateSocialRoom(session,room.id,room.name,room.username.orEmpty(),room.description,url,room.isPublic).getOrThrow()
                            committed = true
                            url
                        } finally {
                            temp.delete()
                            if (!committed) api.deleteObject(session, "chat-media", path)
                        }
                    }
                }
                busy = false
                r.onSuccess { url -> currentRoom = room.copy(avatarUrl=url); loadRooms(true); error="تم تحديث صورة القناة/المجموعة." }.onFailure { error=it.message }
            }
        }
    }

    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicturePreview()) { bitmap: Bitmap? ->
        if (bitmap != null && (current != null || currentRoom != null)) {
            val target=current?.id?:currentRoom?.id
            scope.launch{
                val bytes=withContext(Dispatchers.IO){val out=ByteArrayOutputStream();bitmap.compress(Bitmap.CompressFormat.JPEG,85,out);out.toByteArray()}
                if((current?.id?:currentRoom?.id)==target)uploadBytes(bytes,"image/jpeg","camera_${System.currentTimeMillis()}.jpg","image",previewBitmap=bitmap)
            }
        }
    }

    fun stopRecordingAndSend() {
        val r = recorder; val f = recordingFile
        recordingFile = null
        runCatching { r?.stop() }; runCatching { r?.release() }
        recorder = null; recording = false
        if (f != null && f.exists() && f.length() > 0) {
            uploadFile(f, "audio/mp4", "voice_${System.currentTimeMillis()}.m4a", "audio", deleteAfter = true)
        }
    }
    fun startRecording() {
        runCatching {
            val f = File(context.cacheDir, "student_voice_${System.currentTimeMillis()}.m4a")
            @Suppress("DEPRECATION")
            val r = MediaRecorder()
            r.setAudioSource(MediaRecorder.AudioSource.MIC)
            r.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            r.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            r.setAudioEncodingBitRate(128000)
            r.setAudioSamplingRate(44100)
            r.setOutputFile(f.absolutePath)
            r.prepare(); r.start()
            recordingFile = f; recorder = r; recording = true
        }.onFailure { error = "تعذر بدء التسجيل الصوتي: ${it.message.orEmpty()}" }
    }
    val micPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted -> if (granted) startRecording() else error = "يجب السماح بالمايكروفون لتسجيل رسالة صوتية." }
    fun toggleRecording() {
        if (recording) stopRecordingAndSend()
        else if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == android.content.pm.PackageManager.PERMISSION_GRANTED) startRecording()
        else micPermission.launch(Manifest.permission.RECORD_AUDIO)
    }

    imagePreview?.let { url -> ChatAttachmentViewer(api,session,ChatAttachment(url,"image",url.substringBefore('?').substringAfterLast('/').ifBlank { "student-image.jpg" }),onClose={imagePreview=null},onExternal={}) }
    filePreview?.let { attachment -> ChatAttachmentViewer(api,session,attachment, onClose={filePreview=null}, onExternal={if(api.isLegacyChatMedia(attachment.url))runCatching{uriHandler.openUri(attachment.url)}}) }

    pinnedRoomPreview?.let { room -> AlertDialog(onDismissRequest={pinnedRoomPreview=null},title={Text("الرسالة المثبتة")},text={Text(room.pinnedBody?.takeIf{it.isNotBlank()} ?: room.pinnedFileName.orEmpty())},confirmButton={TextButton(onClick={pinnedRoomPreview=null}){Text("إغلاق")}}) }
    if (attachmentSheetOpen) {
        val room = currentRoom
        val mediaAllowed = room?.canSend("image") ?: true
        val filesAllowed = room?.canSend("file") ?: true
        ModalBottomSheet(onDismissRequest={attachmentSheetOpen=false}) {
            Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(16.dp),verticalArrangement=Arrangement.spacedBy(8.dp)) {
                Text("إرسال مرفق",fontWeight=FontWeight.Bold,style=MaterialTheme.typography.titleLarge)
                if(mediaAllowed) {
                    ListItem(headlineContent={Text("صورة من المعرض")},leadingContent={Icon(Icons.Rounded.Image,null)},modifier=Modifier.clickable { attachmentSheetOpen=false;filePicker.launch("image/*") })
                    ListItem(headlineContent={Text("فيديو أو محاضرة مسجلة")},leadingContent={Icon(Icons.Rounded.Videocam,null)},modifier=Modifier.clickable { attachmentSheetOpen=false;filePicker.launch("video/*") })
                    ListItem(headlineContent={Text("تسجيل صوتي")},leadingContent={Icon(Icons.Rounded.Mic,null)},modifier=Modifier.clickable { attachmentSheetOpen=false;toggleRecording() })
                }
                if(filesAllowed) ListItem(headlineContent={Text("مستند PDF أو Word أو PPT")},leadingContent={Icon(Icons.Rounded.InsertDriveFile,null)},modifier=Modifier.clickable { attachmentSheetOpen=false;filePicker.launch("*/*") })
            }
        }
    }

    if (createRoomOpen) {
        CreateRoomDialog(createRoomBusy,createRoomError,
            onDismiss = { if(!createRoomBusy) { createRoomOpen=false; createRoomError=null } },
            onCreate = { requestId,kind,name,desc,isPublic ->
                if(!createRoomBusy){
                    createRoomBusy=true;createRoomError=null
                    scope.launch {
                        try {
                            // New endpoint returns the persisted room and owner membership.
                            val result=withContext(Dispatchers.IO){api.createFreeSocialRoomBeta(session,requestId,kind,name,desc,isPublic)}
                            result.onSuccess { room ->
                                rooms=(listOf(room)+rooms.filterNot{it.id==room.id})
                                val snapshot=rooms
                                createRoomOpen=false;tab=1
                                openRoom(room)
                                withContext(Dispatchers.IO){cache.saveRooms(snapshot)}
                                loadRooms(true)
                            }.onFailure { fail ->
                                createRoomError=friendlyRoomError(fail.message)
                            }
                        } finally { createRoomBusy=false }
                    }
                }
            })
    }

    if (addMemberOpen && currentRoom != null) {
        AlertDialog(
            onDismissRequest = { addMemberOpen=false },
            title = { Text("إضافة عضو") },
            text = { OutlinedTextField(addMemberUsername,{addMemberUsername=it.take(40)},label={Text("اسم المستخدم @username")},modifier=Modifier.fillMaxWidth(),singleLine=true) },
            confirmButton = { Button(onClick={ scope.launch { busy=true; val r=withContext(Dispatchers.IO){api.addSocialRoomMember(session,currentRoom!!.id,addMemberUsername.trim())}; busy=false; r.onSuccess{error="تمت إضافة العضو.";addMemberOpen=false;addMemberUsername=""}.onFailure{error=it.message} } },enabled=addMemberUsername.isNotBlank()&&!busy){Text("إضافة")} },
            dismissButton = { TextButton(onClick={addMemberOpen=false}){Text("إلغاء")} }
        )
    }

    if (roomManageOpen && currentRoom != null) {
        val room = currentRoom!!
        RoomManageDialog(
            room=room, members=roomMembers, busy=busy,
            onDismiss={roomManageOpen=false},
            onRefreshMembers={ scope.launch { withContext(Dispatchers.IO){api.socialRoomMembers(session,room.id)}.onSuccess{roomMembers=it}.onFailure{error=it.message} } },
            onPickAvatar={roomAvatarPicker.launch("image/*")},
            onSave={name,user,desc,isPublic -> scope.launch { busy=true; val r=withContext(Dispatchers.IO){api.updateSocialRoom(session,room.id,name,user,desc,room.avatarUrl,isPublic)}; busy=false; r.onSuccess{currentRoom=room.copy(name=name,username=user.ifBlank{null},description=desc,isPublic=isPublic);loadRooms(true);error="تم حفظ معلومات القناة/المجموعة."}.onFailure{error=it.message} } },
            onPermissions={text,media,files -> scope.launch {
                busy=true
                withContext(Dispatchers.IO){api.setSocialRoomPermissions(session,room.id,text,media,files)}
                    .onSuccess { if(currentRoom?.id==room.id) currentRoom=currentRoom?.copy(membersCanText=text,membersCanMedia=media,membersCanFiles=files); loadRooms(true);error="تم حفظ صلاحيات الأعضاء." }
                    .onFailure { error=it.message }
                busy=false
            }},
            onSetRole={username,role -> scope.launch { busy=true; val r=withContext(Dispatchers.IO){api.setSocialRoomMemberRole(session,room.id,username,role)};busy=false;r.onSuccess{withContext(Dispatchers.IO){api.socialRoomMembers(session,room.id)}.onSuccess{roomMembers=it};error="تم تحديث صلاحية العضو."}.onFailure{error=it.message} } },
            onRemove={username -> scope.launch { busy=true;val r=withContext(Dispatchers.IO){api.removeSocialRoomMember(session,room.id,username)};busy=false;r.onSuccess{withContext(Dispatchers.IO){api.socialRoomMembers(session,room.id)}.onSuccess{roomMembers=it};error="تم حذف العضو."}.onFailure{error=it.message} } },
            onTransfer={username -> scope.launch { busy=true;val r=withContext(Dispatchers.IO){api.transferSocialRoomOwnership(session,room.id,username)};busy=false;r.onSuccess{roomManageOpen=false;currentRoom=null;loadRooms();error="تم نقل الملكية."}.onFailure{error=it.message} } }
        )
    }

    forwardMessage?.let { msg ->
        AlertDialog(
            onDismissRequest = { forwardMessage = null },
            title = { Text("إعادة توجيه إلى") },
            text = {
                LazyColumn(Modifier.heightIn(max = 360.dp)) {
                    items(conversations, key = { it.id }) { conv ->
                        ListItem(
                            headlineContent = { StudentName(conv.title, conv.isVerified, conv.verificationColor) },
                            supportingContent = { Text("@${conv.otherUserId?.take(8).orEmpty()} • ${roleLabel(conv.otherRole)}") },
                            leadingContent = { StudentAvatar(conv.title, conv.avatarUrl, conv.profileFrameUrl, 42.dp) },
                            modifier = Modifier.clickable {
                                scope.launch {
                                    busy = true
                                    val r = withContext(Dispatchers.IO) { val ref=msg.mediaUrl;if(ref!=null&&msg.messageType in setOf("image","video","audio","file"))api.forwardBetaChatAttachment(session,"direct",msg.conversationId,"direct",conv.id,ref,msg.messageType,msg.fileName,msg.fileSize,context.cacheDir)else if(ref!=null&&!api.isTrustedChatPreviewMedia(ref))Result.failure<Unit>(IllegalArgumentException("رابط المعاينة غير موثوق."))else api.forwardMessage(session,conv.id,msg) }
                                    busy = false
                                    r.onSuccess { forwardMessage = null; error = "تمت إعادة توجيه الرسالة." }.onFailure { error = it.message }
                                }
                            }
                        )
                    }
                }
            },
            confirmButton = {},
            dismissButton = { TextButton(onClick = { forwardMessage = null }) { Text("إلغاء") } }
        )
    }

    forwardRoomMessage?.let { target ->
        AlertDialog(
            onDismissRequest = { forwardRoomMessage = null },
            title = { Text("إعادة توجيه") },
            text = { LazyColumn(Modifier.heightIn(max = 420.dp)) {
                if (conversations.isNotEmpty()) item { Text("المحادثات", fontWeight = FontWeight.Black, modifier = Modifier.padding(8.dp)) }
                items(conversations, key={"c-"+it.id}) { conv -> ListItem(headlineContent={Text(conv.title)},leadingContent={StudentAvatar(conv.title,conv.avatarUrl,conv.profileFrameUrl,36.dp)},modifier=Modifier.clickable {
                    scope.launch { busy=true; val r=withContext(Dispatchers.IO){ val mediaUrl = target.mediaUrl; if(mediaUrl != null) api.forwardBetaChatAttachment(session,"room",target.roomId,"direct",conv.id,mediaUrl,target.messageType,target.fileName,target.fileSize,context.cacheDir) else api.sendMessage(session,conv.id,target.body) }; busy=false; r.onSuccess{forwardRoomMessage=null;error="تمت إعادة التوجيه."}.onFailure{error=it.message} }
                }) }
                if (rooms.isNotEmpty()) item { Text("القنوات والمجموعات", fontWeight = FontWeight.Black, modifier = Modifier.padding(8.dp)) }
                items(rooms, key={"r-"+it.id}) { room -> ListItem(headlineContent={Text(room.name)},modifier=Modifier.clickable { scope.launch { busy=true; val r=withContext(Dispatchers.IO){target.mediaUrl?.let{ref->api.forwardBetaChatAttachment(session,"room",target.roomId,"room",room.id,ref,target.messageType,target.fileName,target.fileSize,context.cacheDir)} ?: api.forwardSocialRoomMessage(session,room.id,target)}; busy=false; r.onSuccess{forwardRoomMessage=null;error="تمت إعادة التوجيه."; if(currentRoom?.id==room.id)loadRoomMessages(room,true)}.onFailure{error=it.message} } }) }
            } },
            confirmButton = {}, dismissButton = { TextButton(onClick={forwardRoomMessage=null}){Text("إلغاء")} }
        )
    }

    deleteRoomMessage?.let { target ->
        AlertDialog(
            onDismissRequest = { deleteRoomMessage = null },
            title = { Text("حذف الرسالة؟") }, text = { Text("سيتم حذف هذه الرسالة من القناة أو المجموعة.") },
            confirmButton = { Button(onClick = { scope.launch { busy=true; val r=withContext(Dispatchers.IO){api.deleteSocialRoomMessage(session,target.id)}; busy=false; r.onSuccess{deleteRoomMessage=null;currentRoom?.let{loadRoomMessages(it,true)}}.onFailure{error=it.message} } }, colors=ButtonDefaults.buttonColors(containerColor=MaterialTheme.colorScheme.error,contentColor=MaterialTheme.colorScheme.onError)){Text("حذف")} },
            dismissButton = { TextButton(onClick={deleteRoomMessage=null}){Text("إلغاء")} }
        )
    }

    deleteMessage?.let { target ->
        AlertDialog(
            onDismissRequest = { deleteMessage = null },
            title = { Text("حذف الرسالة؟") }, text = { Text("سيتم حذف هذه الرسالة من المحادثة.") },
            confirmButton = { Button(onClick = { scope.launch { busy=true; val r=withContext(Dispatchers.IO){api.deleteMessage(session,target.id)}; busy=false; r.onSuccess{deleteMessage=null;current?.let{loadMessages(it,true)}}.onFailure{error=it.message} } }, colors=ButtonDefaults.buttonColors(containerColor=MaterialTheme.colorScheme.error,contentColor=MaterialTheme.colorScheme.onError)){Text("حذف")} },
            dismissButton = { TextButton(onClick={deleteMessage=null}){Text("إلغاء")} }
        )
    }

    deleteConversation?.let { conv ->
        AlertDialog(
            onDismissRequest = { if (!busy) deleteConversation = null },
            title = { Text("حذف الدردشة؟") },
            text = { Text("ستُحذف هذه المحادثة من قائمتك فقط. لن تُحذف رسائل الطرف الآخر.") },
            confirmButton = {
                Button(
                    enabled = !busy,
                    colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error,contentColor=MaterialTheme.colorScheme.onError),
                    onClick = {
                        scope.launch {
                            busy = true
                            withContext(Dispatchers.IO) { api.hideConversationForMe(session, conv.id) }
                                .onSuccess { conversations = conversations.filterNot { it.id == conv.id }; deleteConversation = null; error = "تم حذف الدردشة من قائمتك." }
                                .onFailure { error = it.message }
                            busy = false
                        }
                    }
                ) { Text("حذف") }
            },
            dismissButton = { TextButton(enabled = !busy, onClick = { deleteConversation = null }) { Text("إلغاء") } }
        )
    }

    BackHandler(enabled = current != null || currentRoom != null) {
        closeActiveChat()
    }

    when {
        current != null -> DirectConversationView(
            api = api, conv = current!!, messages = messages, session = session, input = input, onInput = ::updateDraft, busy = busy, error = error,typing=activeTypers.isNotEmpty(),
            listState = listState, loadingOlder=directHistory.loadingOlder, canLoadOlder=directHistory.canLoadOlder, onLoadOlder=::loadOlderDirect, replying = replyingMessage, editing = editingMessage, recording = recording, pendingAttachment = pendingAttachment,
            onBack = ::closeActiveChat, onProfile = { current!!.otherUserId?.let(onOpenProfile) }, onOpenReel = onOpenReel,
            onOpenImage = { imagePreview = it }, onOpenFile = { filePreview=it },
            onAttach = { if(pendingAttachment!=null)error="انتظر اكتمال المرفق الحالي." else if(attachmentsAvailable) attachmentSheetOpen=true else error="المرفقات تتطلب تفعيل تخزين Beta وتوافق أعضاء المحادثة مع التحديث." }, onCamera = { if(attachmentsAvailable&&pendingAttachment==null) camera.launch(null) else error="المرفقات تتطلب تفعيل تخزين Beta وتوافق أعضاء المحادثة مع التحديث." }, onMic = { if(attachmentsAvailable) toggleRecording() else error="المرفقات تتطلب تفعيل تخزين Beta وتوافق أعضاء المحادثة مع التحديث." },
            onSticker = { stickerOpen = !stickerOpen }, stickerOpen = stickerOpen,
            onStickerPick = { st -> input += st; stickerOpen = false },
            onReply = { replyingMessage = it; editingMessage = null }, onForward = { forwardMessage = it },
            onEdit = { editingMessage = it; replyingMessage = null; input = it.body }, onDelete = { deleteMessage = it },
            onCancelAction = { replyingMessage=null;editingMessage=null;input="" },
            onPin = { msg -> val conv=current; if(conv!=null) scope.launch { withContext(Dispatchers.IO){api.pinChatMessage(session,conv.id,msg.id)}.onSuccess { if(current?.id==conv.id)current=current?.copy(pinnedMessageId=msg.id);loadConversations(true) }.onFailure{error=it.message} } },
            onSend = {
                val body=input.trim(); if(body.isBlank()) return@DirectConversationView
                val reply=replyingMessage; val edit=editingMessage; input="";replyingMessage=null;editingMessage=null
                val targetConversation = current ?: return@DirectConversationView
                val optimisticId = "local-${System.nanoTime()}"
                val optimistic = if (edit == null) MessageItem(optimisticId, targetConversation.id, session.userId, body, "text", null, null, chatNowIso(), null, null, 0, reply?.id, replyBody=reply?.body) else null
                if (optimistic != null) messages = (messages + optimistic).sortedBy { it.createdAt }
                scope.launch {
                    val r=withContext(Dispatchers.IO){if(edit!=null)api.editMessage(session,edit.id,body).map{edit.id} else api.sendDirectTextConfirmed(session,targetConversation.id,body,reply?.id)}
                    r.onSuccess { serverId ->
                        if(current?.id == targetConversation.id) {
                            if(optimistic!=null) {
                                val existing=messages.firstOrNull{it.id==serverId}
                                messages=messages.filterNot{it.id==optimisticId||it.id==serverId}+(existing?:optimistic.copy(id=serverId))
                            }
                            loadMessages(targetConversation,true)
                        }
                    }.onFailure { if(current?.id==targetConversation.id) { messages=messages.filterNot{it.id==optimisticId};if(input.isBlank())input=body;error=it.message?:"تعذر تأكيد الإرسال. راجع المحادثة قبل إعادة المحاولة.";loadMessages(targetConversation,true) } }
                }
            }
        )
        currentRoom != null -> RoomConversationView(
            api=api, room=currentRoom!!, messages=roomMessages, session=session, input=input, onInput=::updateDraft, busy=busy,error=error,typingNames=activeTypers.map{it.fullName}.filter{it.isNotBlank()},listState=listState,loadingOlder=roomHistory.loadingOlder,canLoadOlder=roomHistory.canLoadOlder,onLoadOlder=::loadOlderRoom,
            replying=replyingRoomMessage, editing=editingRoomMessage, recording=recording, pendingAttachment=pendingAttachment,
            onBack=::closeActiveChat,
            onPinned={ val room=currentRoom;if(room!=null){val url=room.pinnedMediaUrl;if(url!=null)filePreview=ChatAttachment(url,room.pinnedMessageType?:"file",room.pinnedFileName.orEmpty(),threadKind="room",threadId=room.id)else pinnedRoomPreview=room} },
            onPin={ message -> val room=currentRoom;if(room!=null)scope.launch{withContext(Dispatchers.IO){api.pinChatMessage(session,room.id,message?.id,"room")}.onSuccess{if(currentRoom?.id==room.id){currentRoom=room.copy(pinnedMessageId=message?.id,pinnedBody=message?.body,pinnedMediaUrl=message?.mediaUrl,pinnedMessageType=message?.messageType,pinnedFileName=message?.fileName);loadRooms(true)}}.onFailure{error=it.message}} },
            onAddMember={addMemberOpen=true},
            onManage={ roomManageOpen=true; scope.launch { withContext(Dispatchers.IO){api.socialRoomMembers(session,currentRoom!!.id)}.onSuccess{roomMembers=it}.onFailure{error=it.message} } },
            onAttach={if(pendingAttachment!=null)error="انتظر اكتمال المرفق الحالي." else if(attachmentsAvailable) attachmentSheetOpen=true else error="المرفقات تتطلب تفعيل تخزين Beta وتوافق أعضاء المحادثة مع التحديث."}, onCamera={if(attachmentsAvailable&&pendingAttachment==null) camera.launch(null) else error="المرفقات تتطلب تفعيل تخزين Beta وتوافق أعضاء المحادثة مع التحديث."},onMic={if(attachmentsAvailable) toggleRecording() else error="المرفقات تتطلب تفعيل تخزين Beta وتوافق أعضاء المحادثة مع التحديث."},
            onSticker={stickerOpen=!stickerOpen},stickerOpen=stickerOpen,onStickerPick={input+=it;stickerOpen=false},
            onReply={replyingRoomMessage=it;editingRoomMessage=null},onEdit={editingRoomMessage=it;replyingRoomMessage=null;input=it.body},onDelete={deleteRoomMessage=it},onForward={forwardRoomMessage=it},onCancelReply={replyingRoomMessage=null;editingRoomMessage=null;input=""},onOpenImage={imagePreview=it},onOpenFile={filePreview=it},
            onSend={
                val body=input.trim();val target=currentRoom
                if(body.isBlank()||target==null||!target.canSend("text"))return@RoomConversationView
                input="";val reply=replyingRoomMessage;val edit=editingRoomMessage;replyingRoomMessage=null;editingRoomMessage=null
                val localId="local-${System.nanoTime()}"
                val optimistic=if(edit==null)SocialRoomMessage(localId,target.id,session.userId,"","student",null,null,false,null,body,"text",null,null,reply?.id,chatNowIso(),replyBody=reply?.body)else null
                if(optimistic!=null) roomMessages=roomMessages+optimistic
                scope.launch{
                    val r=withContext(Dispatchers.IO){if(edit!=null)api.editSocialRoomMessage(session,edit.id,body).map{edit.id} else api.sendSocialRoomMessage(session,target.id,body,"text",replyTo=reply?.id)}
                    r.onSuccess{serverId->
                        if(currentRoom?.id==target.id){
                            if(optimistic!=null){val existing=roomMessages.firstOrNull{it.id==serverId};roomMessages=roomMessages.filterNot{it.id==localId||it.id==serverId}+(existing?:optimistic.copy(id=serverId))}
                            loadRoomMessages(target,true)
                        }
                    }.onFailure{if(currentRoom?.id==target.id){roomMessages=roomMessages.filterNot{it.id==localId};if(input.isBlank())input=body;error=it.message;loadRoomMessages(target,true)}}
                }
            }
        )
        else -> MessagesHomeList(
            tab=tab,onTab={tab=it},userId=session.userId,conversations=conversations,followers=followers,rooms=rooms,busy=busy,error=error,
            onRefresh={loadConversations();loadFollowers();loadRooms()},onCreateRoom={createRoomError=null;createRoomOpen=true},
            onOpenConversation=::openDirect,onDeleteConversation={deleteConversation=it},
            onOpenRoom=::openRoom,onOpenProfile=onOpenProfile
        )
    }
}

@Composable
private fun MessagesHomeList(
    tab:Int,onTab:(Int)->Unit,userId:String,conversations:List<ConversationItem>,followers:List<MessageContact>,rooms:List<SocialRoomItem>,busy:Boolean,error:String?,
    onRefresh:()->Unit,onCreateRoom:()->Unit,onOpenConversation:(ConversationItem)->Unit,onDeleteConversation:(ConversationItem)->Unit,onOpenRoom:(SocialRoomItem)->Unit,onOpenProfile:(String)->Unit
) {
    var query by remember { mutableStateOf("") }
    var swipedConversationId by remember { mutableStateOf<String?>(null) }
    var pinnedIds by remember { mutableStateOf<Set<String>>(emptySet()) }
    var mutedIds by remember { mutableStateOf<Set<String>>(emptySet()) }
    val visibleConversations = conversations.filter { query.isBlank() || it.title.contains(query,true) || it.lastMessage.contains(query,true) }
        .sortedByDescending { it.id in pinnedIds }
    Column(Modifier.fillMaxSize().background(ChatBg)) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("الرسائل", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, color = ChatText)
                Text("تواصل مع زملائك ومجتمعاتك", color = ChatMuted, style=MaterialTheme.typography.bodySmall)
            }
            Surface(shape = CircleShape, color = ChatSoft, contentColor = ChatOnSoft) {
                Icon(Icons.Rounded.MarkUnreadChatAlt, null, tint = ChatOnSoft, modifier = Modifier.padding(10.dp).size(22.dp))
            }
        }
        Surface(color=ChatSurface,shadowElevation=0.dp) {
            Column(Modifier.fillMaxWidth().padding(horizontal=12.dp,vertical=10.dp),verticalArrangement=Arrangement.spacedBy(9.dp)) {
                OutlinedTextField(
                    value=query,
                    onValueChange={query=it.take(80)},
                    leadingIcon={Icon(Icons.Rounded.Search,"بحث")},
                    trailingIcon={IconButton(onClick=onRefresh){Icon(Icons.Rounded.Refresh,"تحديث")}},
                    placeholder={Text(if(tab==0)"بحث في المحادثات" else "بحث في القنوات والمجموعات")},
                    modifier=Modifier.fillMaxWidth(),
                    singleLine=true,
                    shape=RoundedCornerShape(StudentDimens.ControlRadius)
                )
                Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.spacedBy(8.dp)) {
                    FilterChip(selected=tab==0,onClick={onTab(0)},label={Text("المحادثات")},leadingIcon={Icon(Icons.Rounded.Chat,null)},modifier=Modifier.weight(1f))
                    FilterChip(selected=tab==1,onClick={onTab(1)},label={Text("القنوات والمجموعات")},leadingIcon={Icon(Icons.Rounded.Groups,null)},modifier=Modifier.weight(1f))
                }
            }
        }
        if(busy && ((tab==0&&conversations.isEmpty())||(tab==1&&rooms.isEmpty()))) LinearProgressIndicator(Modifier.fillMaxWidth())
        error?.let { Text(it,Modifier.padding(12.dp),color=if(it.startsWith("تم"))ChatSuccess else MaterialTheme.colorScheme.error,fontWeight=FontWeight.Bold,fontSize=12.sp) }
        if(tab==0) {
            Column(Modifier.fillMaxSize()) {
                if (followers.isNotEmpty()) {
                    LazyRow(
                        Modifier.fillMaxWidth().padding(top = 8.dp),
                        contentPadding = PaddingValues(horizontal = 12.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        items(followers, key = { "f_" + it.id }) { user ->
                            Column(Modifier.width(72.dp).clickable { onOpenProfile(user.id) }, horizontalAlignment = Alignment.CenterHorizontally) {
                                Box {
                                    StudentAvatar(user.fullName, user.avatarUrl, user.profileFrameUrl, 52.dp)
                                    if (isUserActive(user.lastActiveAt)) {
                                        Box(Modifier.align(Alignment.BottomEnd).size(14.dp).background(ChatSuccess, CircleShape).border(2.dp, ChatSurface, CircleShape))
                                    }
                                }
                                Text(user.fullName, maxLines = 1, fontSize = 12.sp, fontWeight = FontWeight.Medium, color=ChatText)
                                Text(presenceText(user.lastActiveAt), maxLines = 1, fontSize = 10.sp, color = if (isUserActive(user.lastActiveAt)) ChatSuccess else ChatMuted)
                            }
                        }
                    }
                    HorizontalDivider(color = ChatBorder, modifier = Modifier.padding(top = 8.dp))
                }
            LazyColumn(Modifier.fillMaxSize(),contentPadding=PaddingValues(10.dp),verticalArrangement=Arrangement.spacedBy(8.dp)) {
                items(visibleConversations,key={it.id}) { conv ->
                    Box(Modifier.fillMaxWidth().heightIn(min = 78.dp)) {
                        if (swipedConversationId == conv.id) {
                            Row(Modifier.align(Alignment.CenterEnd), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                FilledTonalButton(onClick = { pinnedIds = if (conv.id in pinnedIds) pinnedIds - conv.id else pinnedIds + conv.id; swipedConversationId = null }, contentPadding = PaddingValues(horizontal = 8.dp)) { Text(if (conv.id in pinnedIds) "إلغاء التثبيت" else "تثبيت", fontSize = 10.sp) }
                                FilledTonalButton(onClick = { mutedIds = if (conv.id in mutedIds) mutedIds - conv.id else mutedIds + conv.id; swipedConversationId = null }, contentPadding = PaddingValues(horizontal = 8.dp)) { Text(if (conv.id in mutedIds) "إلغاء الكتم" else "كتم", fontSize = 10.sp) }
                                FilledTonalButton(onClick = { swipedConversationId = null; onDeleteConversation(conv) }, contentPadding = PaddingValues(horizontal = 8.dp), colors = ButtonDefaults.filledTonalButtonColors(containerColor = MaterialTheme.colorScheme.errorContainer)) { Text("حذف", color = MaterialTheme.colorScheme.onErrorContainer, fontSize = 10.sp) }
                            }
                        }
                        Row(Modifier.fillMaxWidth().offset { IntOffset(if (swipedConversationId == conv.id) -260 else 0, 0) }.pointerInput(conv.id) {
                            detectHorizontalDragGestures { _, dragAmount ->
                                if (dragAmount < -18f) swipedConversationId = conv.id
                                if (dragAmount > 18f) swipedConversationId = null
                            }
                        }.clip(RoundedCornerShape(StudentDimens.CardRadius)).background(ChatSurface).border(.5.dp, ChatBorder, RoundedCornerShape(StudentDimens.CardRadius)).combinedClickable(onClick={ if (swipedConversationId == conv.id) swipedConversationId = null else onOpenConversation(conv) },onLongClick={swipedConversationId=conv.id}).padding(horizontal=12.dp,vertical=12.dp),verticalAlignment=Alignment.CenterVertically) {
                        Box {
                            Box(Modifier.clickable { conv.otherUserId?.let(onOpenProfile) }) { StudentAvatar(conv.title,conv.avatarUrl,conv.profileFrameUrl,54.dp) }
                            if (isUserActive(conv.lastActiveAt)) Box(Modifier.align(Alignment.BottomEnd).size(14.dp).background(ChatSuccess,CircleShape).border(2.dp, ChatSurface, CircleShape))
                        }
                        Spacer(Modifier.width(10.dp))
                        Column(Modifier.weight(1f)) {
                            Row(verticalAlignment=Alignment.CenterVertically) { StudentName(conv.title,conv.isVerified,conv.verificationColor); Spacer(Modifier.width(6.dp)); RolePill(conv.otherRole) }
                            Text(presenceText(conv.lastActiveAt), maxLines=1, color=if(isUserActive(conv.lastActiveAt)) ChatSuccess else ChatMuted, fontSize=10.sp)
                            if(conv.lastMessage.isNotBlank()) Text(conv.lastMessage,maxLines=1,color=ChatMuted,fontSize=12.sp)
                        }
                        Column(horizontalAlignment=Alignment.End) {
                            if (conv.lastMessageAt.isNotBlank()) Text(prettyTime(conv.lastMessageAt),fontSize=11.sp,color=ChatMuted)
                            if (conv.lastSenderId == userId) Icon(if(conv.lastReadCount>0) Icons.Rounded.DoneAll else Icons.Rounded.Done,"حالة القراءة",tint=if(conv.lastReadCount>0) ChatAccent else ChatMuted,modifier=Modifier.size(16.dp))
                            if (conv.id in pinnedIds) Icon(Icons.Rounded.PushPin, "مثبت", tint = ChatAccent, modifier = Modifier.size(14.dp))
                            if(conv.unreadCount>0 && conv.id !in mutedIds) Surface(shape=CircleShape,color=ChatAccent){Text(conv.unreadCount.toString(),Modifier.padding(horizontal=8.dp,vertical=4.dp),color=ChatOnAccent,fontSize=11.sp,fontWeight=FontWeight.Bold)}
                        }
                    }
                    }
                }
                if(conversations.isEmpty()&&!busy) item { EmptyMessageState("لا توجد محادثات بعد","ابحث عن شخص وابدأ المراسلة.") }
            }
            }
        } else {
            Column(Modifier.fillMaxSize()) {
                Button(onClick=onCreateRoom,modifier=Modifier.fillMaxWidth().padding(10.dp),colors=ButtonDefaults.buttonColors(containerColor=ChatAccent,contentColor=ChatOnAccent)) { Icon(Icons.Rounded.Add,null);Spacer(Modifier.width(6.dp));Text("إنشاء مجموعة أو قناة") }
                LazyColumn(Modifier.fillMaxSize(),contentPadding=PaddingValues(10.dp),verticalArrangement=Arrangement.spacedBy(8.dp)) {
                    items(rooms.filter { query.isBlank() || it.name.contains(query,true) || it.description.contains(query,true) || it.username.orEmpty().contains(query,true) },key={it.id}) { room ->
                        Card(Modifier.fillMaxWidth().clickable{onOpenRoom(room)},shape=RoundedCornerShape(StudentDimens.CardRadius),colors=CardDefaults.cardColors(containerColor=ChatSurface),border=BorderStroke(.5.dp,ChatBorder)) {
                            Row(Modifier.padding(12.dp),verticalAlignment=Alignment.CenterVertically) {
                                if(!room.avatarUrl.isNullOrBlank()) AsyncImage(room.avatarUrl,"صورة",Modifier.size(50.dp).clip(CircleShape),contentScale=ContentScale.Crop) else Surface(Modifier.size(50.dp),shape=CircleShape,color=ChatSoft,contentColor=ChatOnSoft){Box(contentAlignment=Alignment.Center){Icon(if(room.kind=="channel")Icons.Rounded.Campaign else Icons.Rounded.Groups,null,tint=ChatOnSoft)}}
                                Spacer(Modifier.width(10.dp));Column(Modifier.weight(1f)){Text(room.name,fontWeight=FontWeight.Bold,maxLines=1,overflow=TextOverflow.Ellipsis,color=ChatText);Text(listOfNotNull(if(room.kind=="channel")"قناة" else "مجموعة",room.username?.let{"@$it"},room.memberRole).joinToString(" • "),color=ChatMuted,fontSize=11.sp);if(room.lastMessage.isNotBlank())Text(room.lastMessage,maxLines=1,color=ChatMuted,fontSize=12.sp)else if(room.description.isNotBlank())Text(room.description,maxLines=1,color=ChatMuted,fontSize=11.sp)}
                                Column(horizontalAlignment=Alignment.End){room.lastMessageAt?.let{Text(prettyTime(it),fontSize=10.sp,color=ChatMuted)};if(room.lastSenderId==userId)Icon(if(room.lastReadCount>0)Icons.Rounded.DoneAll else Icons.Rounded.Done,"حالة القراءة",tint=if(room.lastReadCount>0)ChatAccent else ChatMuted,modifier=Modifier.size(15.dp));if(room.unreadCount>0)Surface(shape=CircleShape,color=ChatAccent){Text(room.unreadCount.toString(),Modifier.padding(horizontal=8.dp,vertical=4.dp),fontSize=11.sp,color=ChatOnAccent)}}
                            }
                        }
                    }
                    if(rooms.isEmpty()&&!busy) item{EmptyMessageState("لا توجد مجموعات أو قنوات","أنشئ مجموعة دراسية أو قناة للمحاضرات.")}
                }
            }
        }
    }
}

@Composable private fun DirectConversationView(
    api:SupabaseApi, conv:ConversationItem,messages:List<MessageItem>,session:StudentSession,input:String,onInput:(String)->Unit,busy:Boolean,error:String?,typing:Boolean,listState:androidx.compose.foundation.lazy.LazyListState,loadingOlder:Boolean,canLoadOlder:Boolean,onLoadOlder:()->Unit,
    replying:MessageItem?,editing:MessageItem?,recording:Boolean,pendingAttachment:PendingAttachmentUi?,onBack:()->Unit,onProfile:()->Unit,onOpenReel:(String)->Unit,onOpenImage:(String)->Unit,onOpenFile:(ChatAttachment)->Unit,
    onAttach:()->Unit,onCamera:()->Unit,onMic:()->Unit,onSticker:()->Unit,stickerOpen:Boolean,onStickerPick:(String)->Unit,
    onReply:(MessageItem)->Unit,onForward:(MessageItem)->Unit,onEdit:(MessageItem)->Unit,onDelete:(MessageItem)->Unit,onCancelAction:()->Unit,onSend:()->Unit,onPin:(MessageItem)->Unit
) {
    val scrollScope = rememberCoroutineScope()
    val roomBg = ChatBg
    val messagesById=remember(messages){messages.associateBy{it.id}}
    Column(Modifier.fillMaxSize().background(roomBg).imePadding().navigationBarsPadding()) {
        ConversationHeader(conv,onBack,onProfile,typing)
        if(busy&&messages.isEmpty())LinearProgressIndicator(Modifier.fillMaxWidth())
        conv.pinnedMessageId?.let { pinnedId ->
            val pinned=messages.firstOrNull { it.id==pinnedId }
            Surface(color=ChatSoft,contentColor=ChatOnSoft,modifier=Modifier.fillMaxWidth().clickable {
                val index=messages.indexOfFirst{it.id==pinnedId}
                if(index>=0)scrollScope.launch{listState.animateScrollToItem(index + if(canLoadOlder)1 else 0)} else onLoadOlder()
            }) { Row(Modifier.padding(10.dp),verticalAlignment=Alignment.CenterVertically){ Icon(Icons.Rounded.PushPin,null,tint=ChatOnSoft);Spacer(Modifier.width(8.dp));Column { Text("الرسالة المثبتة",fontSize=12.sp,fontWeight=FontWeight.Bold,color=ChatOnSoft);Text(pinned?.let{it.body.ifBlank{it.fileName?:"مرفق"}} ?: "تحميل الرسائل الأقدم للوصول إليها",fontSize=11.sp,maxLines=1) } } }
        }
        error?.let{Text(it,Modifier.padding(horizontal=12.dp,vertical=4.dp),color=MaterialTheme.colorScheme.error,fontSize=11.sp)}
        LazyColumn(state=listState,modifier=Modifier.weight(1f),contentPadding=PaddingValues(10.dp),verticalArrangement=Arrangement.spacedBy(7.dp)) {
            if(messages.isNotEmpty() && canLoadOlder) item(key="older-direct") { OlderMessagesControl(loadingOlder,onLoadOlder) }
            itemsIndexed(messages,key={_, it -> it.id}) { index, m ->
                val previous = messages.getOrNull(index - 1)
                if (previous == null || messageDayKey(previous.createdAt) != messageDayKey(m.createdAt)) {
                    MessageDayDivider(m.createdAt)
                }
                val mine=m.senderId==session.userId
                val replied=messagesById[m.replyTo]
                MessageBubble(api,session,m,mine,replied,onOpenReel,onOpenImage,onOpenFile,onReply,onForward,onEdit,onDelete,if(conv.kind=="direct"||conv.myRole in setOf("admin","owner")) onPin else null)
            }
        }
        replying?.let{ActionPreview("رد على رسالة",it.body.ifBlank{it.fileName?:"مرفق"},onCancelAction)}
        editing?.let{ActionPreview("تعديل الرسالة",it.body,onCancelAction)}
        if(stickerOpen) StickerRow(onStickerPick)
        pendingAttachment?.let { PendingAttachmentPreview(it) }
        Composer(input,onInput,onAttach,onCamera,onMic,onSticker,onSend,recording,editing!=null,onFocused={})
    }
}

@Composable private fun RoomConversationView(
    api:SupabaseApi,room:SocialRoomItem,messages:List<SocialRoomMessage>,session:StudentSession,input:String,onInput:(String)->Unit,busy:Boolean,error:String?,typingNames:List<String>,listState:androidx.compose.foundation.lazy.LazyListState,loadingOlder:Boolean,canLoadOlder:Boolean,onLoadOlder:()->Unit,
    replying:SocialRoomMessage?,editing:SocialRoomMessage?,recording:Boolean,pendingAttachment:PendingAttachmentUi?,onBack:()->Unit,onPinned:()->Unit,onPin:(SocialRoomMessage?)->Unit,onAddMember:()->Unit,onManage:()->Unit,onAttach:()->Unit,onCamera:()->Unit,onMic:()->Unit,onSticker:()->Unit,stickerOpen:Boolean,onStickerPick:(String)->Unit,
    onReply:(SocialRoomMessage)->Unit,onEdit:(SocialRoomMessage)->Unit,onDelete:(SocialRoomMessage)->Unit,onForward:(SocialRoomMessage)->Unit,onCancelReply:()->Unit,onOpenImage:(String)->Unit,onOpenFile:(ChatAttachment)->Unit,onSend:()->Unit
) {
    val scrollScope=rememberCoroutineScope()
    val cfg = LocalNativeRemoteConfig.current
    val roomBg = ChatBg
    val messagesById=remember(messages){messages.associateBy{it.id}}
    Column(Modifier.fillMaxSize().background(roomBg).imePadding().navigationBarsPadding()) {
        Surface(color=ChatSurface,shadowElevation=0.dp,border=BorderStroke(.5.dp,ChatBorder)){Row(Modifier.fillMaxWidth().padding(8.dp),verticalAlignment=Alignment.CenterVertically){IconButton(onClick=onBack){Icon(Icons.Rounded.ArrowBack,"رجوع")};if(!room.avatarUrl.isNullOrBlank())AsyncImage(room.avatarUrl,"صورة",Modifier.size(44.dp).clip(CircleShape),contentScale=ContentScale.Crop) else Surface(Modifier.size(44.dp),shape=CircleShape,color=ChatSoft,contentColor=ChatOnSoft){Box(contentAlignment=Alignment.Center){Icon(if(room.kind=="channel")Icons.Rounded.Campaign else Icons.Rounded.Groups,null,tint=ChatOnSoft)}};Spacer(Modifier.width(8.dp));Column(Modifier.weight(1f)){Text(room.name,fontWeight=FontWeight.Bold,maxLines=1,overflow=TextOverflow.Ellipsis,color=ChatText);Text(if(typingNames.isNotEmpty())typingNames.take(2).joinToString("، ")+" يكتب الآن…" else listOfNotNull(if(room.kind=="channel")"قناة" else "مجموعة",room.username?.let{"@$it"}).joinToString(" • "),color=if(typingNames.isNotEmpty())ChatAccent else ChatMuted,fontSize=11.sp)};if(room.memberRole=="owner"||room.memberRole=="admin")IconButton(onClick=onAddMember){Icon(Icons.Rounded.PersonAdd,"إضافة عضو",tint=ChatAccent)};if(room.memberRole=="owner"||room.memberRole=="admin")IconButton(onClick=onManage){Icon(Icons.Rounded.Settings,"إدارة",tint=ChatAccent)}}}
        if(busy&&messages.isEmpty())LinearProgressIndicator(Modifier.fillMaxWidth())
        room.pinnedMessageId?.let { pinnedId ->
            Surface(color=ChatSoft,contentColor=ChatOnSoft,modifier=Modifier.fillMaxWidth()) { Row(Modifier.fillMaxWidth().padding(horizontal=8.dp),verticalAlignment=Alignment.CenterVertically) {
                Icon(Icons.Rounded.PushPin,null,tint=ChatOnSoft)
                Column(Modifier.weight(1f).clickable { val index=messages.indexOfFirst{it.id==pinnedId};if(index>=0)scrollScope.launch{listState.animateScrollToItem(index+if(canLoadOlder)1 else 0)}else onPinned() }.padding(8.dp)) { Text("الرسالة المثبتة",fontWeight=FontWeight.Bold,color=ChatOnSoft,fontSize=12.sp);Text(room.pinnedBody?.takeIf{it.isNotBlank()} ?: room.pinnedFileName ?: "مرفق",maxLines=1,fontSize=11.sp) }
                if(room.canManage)IconButton(onClick={onPin(null)}){Icon(Icons.Rounded.Close,"إلغاء التثبيت")}
            } }
        }
        error?.let{Text(it,Modifier.padding(10.dp),color=if(it.startsWith("تم"))ChatSuccess else MaterialTheme.colorScheme.error,fontSize=11.sp)}
        LazyColumn(state=listState,modifier=Modifier.weight(1f),contentPadding=PaddingValues(10.dp),verticalArrangement=Arrangement.spacedBy(5.dp)){
            if(messages.isNotEmpty() && canLoadOlder) item(key="older-room") { OlderMessagesControl(loadingOlder,onLoadOlder) }
            items(messages,key={it.id}){m->RoomMessageLine(api,session,m,m.senderId==session.userId,room.canManage,messagesById[m.replyTo],onOpenImage,onOpenFile,onReply,onForward,onEdit,onDelete,onPin)}
        }
        replying?.let{ActionPreview("رد على ${it.senderName}",it.body.ifBlank{it.fileName?:"مرفق"},onCancelReply)}
        editing?.let{ActionPreview("تعديل الرسالة",it.body,onCancelReply)}
        if(stickerOpen)StickerRow(onStickerPick)
        pendingAttachment?.let { PendingAttachmentPreview(it) }
        val textAllowed = room.canSend("text")
        val mediaAllowed = room.canSend("image")
        val filesAllowed = room.canSend("file")
        if(textAllowed || mediaAllowed || filesAllowed) Composer(input,onInput,onAttach,onCamera,onMic,onSticker,onSend,recording,editing!=null,onFocused={},textAllowed=textAllowed,mediaAllowed=mediaAllowed,filesAllowed=filesAllowed) else Surface(color=ChatSurface,shadowElevation=0.dp){Text("النشر متاح للمشرفين فقط.",Modifier.fillMaxWidth().padding(13.dp),color=ChatMuted,fontSize=11.sp,textAlign=TextAlign.Center)}
    }
}

@Composable private fun RoomMessageLine(
    api:SupabaseApi,session:StudentSession,m:SocialRoomMessage,mine:Boolean,canModerate:Boolean,replied:SocialRoomMessage?,
    onOpenImage:(String)->Unit,onOpenFile:(ChatAttachment)->Unit,onReply:(SocialRoomMessage)->Unit,
    onForward:(SocialRoomMessage)->Unit,onEdit:(SocialRoomMessage)->Unit,onDelete:(SocialRoomMessage)->Unit,onPin:(SocialRoomMessage?)->Unit
){
    val scope=rememberCoroutineScope()
    val cfg = LocalNativeRemoteConfig.current
    val bubbleColors=chatBubbleColors(mine)
    val bodyColor=bubbleColors.text
    val metaColor=bubbleColors.meta
    val bubbleRadius=StudentDimens.CardRadius
    val bubbleMaxWidth = cfg.int("messages.room_bubble_max_width_dp", 330, 220, 380).dp
    var reaction by remember(m.id,m.myReaction){mutableStateOf(m.myReaction)}
    var reactionCount by remember(m.id,m.reactionCount){mutableIntStateOf(m.reactionCount)}
    var actionsOpen by remember(m.id){mutableStateOf(false)}
    var reportOpen by remember(m.id){mutableStateOf(false)}
    if(reportOpen) StudentContentReportDialog(api,session,"room_message",m.id){reportOpen=false}
    fun reload(){scope.launch{reaction=withContext(Dispatchers.IO){api.myRoomMessageReaction(session,m.id).getOrNull()};reactionCount=withContext(Dispatchers.IO){api.roomMessageReactionCount(session,m.id).getOrDefault(0)}}}
    Row(Modifier.fillMaxWidth(),horizontalArrangement=if(mine)Arrangement.Start else Arrangement.End){
        Box {
            Column(Modifier.widthIn(max=bubbleMaxWidth)){
                if(!mine)Row(Modifier.padding(horizontal=6.dp,vertical=2.dp),verticalAlignment=Alignment.CenterVertically){
                    StudentAvatar(m.senderName,m.senderAvatarUrl,m.senderFrameUrl,25.dp)
                    Spacer(Modifier.width(5.dp));StudentName(m.senderName,m.senderVerified,m.senderVerificationColor)
                    Spacer(Modifier.width(5.dp));RolePill(m.senderRole)
                }
                Surface(
                    modifier=Modifier.swipeToChatReply(m.id) { if(!m.id.startsWith("local-"))onReply(m) }.combinedClickable(enabled=!m.id.startsWith("local-"),onClick={actionsOpen=true},onLongClick={actionsOpen=true}),
                    shape=if(mine)RoundedCornerShape(topStart=bubbleRadius,topEnd=bubbleRadius,bottomStart=4.dp,bottomEnd=bubbleRadius) else RoundedCornerShape(topStart=bubbleRadius,topEnd=bubbleRadius,bottomStart=bubbleRadius,bottomEnd=4.dp),
                    color=bubbleColors.container,
                    contentColor=bubbleColors.text,
                    border=BorderStroke(.5.dp, if(mine)bubbleColors.text.copy(alpha=.13f) else ChatBorder),
                    tonalElevation=0.dp,
                    shadowElevation=0.dp
                ){
                    Column(Modifier.padding(horizontal=11.dp,vertical=8.dp)){
                        (replied?.let{it.body.ifBlank{it.fileName?:"مرفق"}} ?: m.replyBody)?.let{Text("↪ $it",fontSize=11.sp,color=metaColor,maxLines=2)}
                        if(m.body.isNotBlank())Text(m.body,fontSize=cfg.int("messages.room_message_font_sp",15,11,22).sp,color=bodyColor)
                        m.mediaUrl?.let{url->
                            val attachment=ChatAttachment(url,m.messageType,m.fileName.orEmpty(),m.fileSize,"room",m.roomId)
                            if(m.messageType=="image"&&api.isLegacyChatMedia(url)) AsyncImage(url,"صورة",Modifier.widthIn(max=260.dp).heightIn(min=110.dp,max=300.dp).clip(RoundedCornerShape(12.dp)).clickable{onOpenFile(attachment)},contentScale=ContentScale.Crop)
                            else if(api.chatMediaReferenceAllowed(url,"room",m.roomId))ChatAttachmentCard(api,session,attachment,bodyColor,onOpenFile)
                            else Text("مرفق غير موثوق أو غير متاح",color=metaColor,fontSize=12.sp)
                        }
                        Row(verticalAlignment=Alignment.CenterVertically){
                            Text(prettyTime(m.createdAt),fontSize=11.sp,color=metaColor)
                            if(reactionCount>0){Spacer(Modifier.width(5.dp));Text("${reaction?:"♡"} $reactionCount",fontSize=9.sp,color=metaColor)}
                            if(mine&&m.id.startsWith("local-"))Icon(Icons.Rounded.Schedule,"جارٍ الإرسال",tint=metaColor,modifier=Modifier.size(14.dp))
                            m.readCount?.let{count->if(mine&&!m.id.startsWith("local-")){Spacer(Modifier.width(4.dp));Icon(if(count>0)Icons.Rounded.DoneAll else Icons.Rounded.Done,"حالة القراءة",tint=if(count>0)bubbleColors.read else metaColor,modifier=Modifier.size(14.dp))}}
                        }
                    }
                }
            }
            DropdownMenu(expanded=actionsOpen,onDismissRequest={actionsOpen=false}){
                if(!mine&&!m.id.startsWith("local-")) DropdownMenuItem(text={Text("إبلاغ")},onClick={actionsOpen=false;reportOpen=true})
                DropdownMenuItem(text={Text("رد")},leadingIcon={Icon(Icons.Rounded.Reply,null)},onClick={actionsOpen=false;onReply(m)})
                DropdownMenuItem(text={Text(if(reaction=="❤️")"إزالة التفاعل" else "تفاعل")},leadingIcon={Icon(Icons.Rounded.FavoriteBorder,null)},onClick={
                    actionsOpen=false
                    scope.launch{
                        val next=if(reaction=="❤️")null else "❤️"
                        withContext(Dispatchers.IO){api.setRoomMessageReaction(session,m.id,next)}.onSuccess{reaction=next;reload()}
                    }
                })
                DropdownMenuItem(text={Text("مشاركة")},leadingIcon={Icon(Icons.Rounded.Send,null)},onClick={actionsOpen=false;onForward(m)})
                if(canModerate) DropdownMenuItem(text={Text("تثبيت الرسالة")},leadingIcon={Icon(Icons.Rounded.PushPin,null)},onClick={actionsOpen=false;onPin(m)})
                if(mine&&m.messageType=="text") DropdownMenuItem(text={Text("تعديل")},leadingIcon={Icon(Icons.Rounded.Edit,null)},onClick={actionsOpen=false;onEdit(m)})
                if(mine||canModerate) DropdownMenuItem(text={Text("حذف",color=MaterialTheme.colorScheme.error)},leadingIcon={Icon(Icons.Rounded.Delete,null,tint=MaterialTheme.colorScheme.error)},onClick={actionsOpen=false;onDelete(m)})
            }
        }
    }
}

@Composable private fun ConversationHeader(conv:ConversationItem,onBack:()->Unit,onProfile:()->Unit,typing:Boolean){
    Surface(color=ChatSurface,shadowElevation=0.dp,border=BorderStroke(.5.dp,ChatBorder)){
        Row(Modifier.fillMaxWidth().padding(horizontal=8.dp,vertical=6.dp),verticalAlignment=Alignment.CenterVertically){
            IconButton(onClick=onBack){Icon(Icons.Rounded.ArrowBack,"رجوع")}
            Row(Modifier.weight(1f).clip(RoundedCornerShape(StudentDimens.CardRadius)).clickable{onProfile()}.padding(horizontal=6.dp,vertical=4.dp),verticalAlignment=Alignment.CenterVertically){
                StudentAvatar(conv.title,conv.avatarUrl,conv.profileFrameUrl,45.dp); Spacer(Modifier.width(9.dp))
                Column { Row(verticalAlignment=Alignment.CenterVertically){StudentName(conv.title,conv.isVerified,conv.verificationColor);Spacer(Modifier.width(5.dp));RolePill(conv.otherRole)}; Text(if(typing)"يكتب الآن…" else presenceText(conv.lastActiveAt),fontSize=11.sp,color=if(typing || isUserActive(conv.lastActiveAt))ChatAccent else ChatMuted) }
            }
            Icon(Icons.Rounded.MoreVert,null,tint=ChatMuted)
        }
    }
}

@Composable private fun MessageBubble(
    api:SupabaseApi,session:StudentSession,m:MessageItem,mine:Boolean,replied:MessageItem?,
    onOpenReel:(String)->Unit,onOpenImage:(String)->Unit,onOpenFile:(ChatAttachment)->Unit,
    onReply:(MessageItem)->Unit,onForward:(MessageItem)->Unit,onEdit:(MessageItem)->Unit,onDelete:(MessageItem)->Unit,onPin:((MessageItem)->Unit)?
){
    val scope=rememberCoroutineScope()
    val featureManager=LocalStudentFeatureManager.current
    val linkedReelId=messageReelId(m)
    var reelGateOpen by remember(m.id) { mutableStateOf(false) }
    val bubbleColors=chatBubbleColors(mine)
    val bubbleText=bubbleColors.text
    val metaColor=bubbleColors.meta
    var reaction by remember(m.id,m.myReaction){mutableStateOf(m.myReaction)}
    var reactionCount by remember(m.id,m.reactionCount){mutableIntStateOf(m.reactionCount)}
    var actionsOpen by remember(m.id){mutableStateOf(false)}
    var reportOpen by remember(m.id){mutableStateOf(false)}
    if(reportOpen) StudentContentReportDialog(api,session,"direct_message",m.id){reportOpen=false}
    fun reloadReaction(){scope.launch{reaction=withContext(Dispatchers.IO){api.myMessageReaction(session,m.id).getOrNull()};reactionCount=withContext(Dispatchers.IO){api.messageReactionCount(session,m.id).getOrDefault(0)}}}
    if(reelGateOpen&&featureManager!=null)StudentFeatureGateDialog(featureManager,StudentFeature.REELS,onDismiss={reelGateOpen=false},onAvailable={reelGateOpen=false;if(linkedReelId.isNotBlank())onOpenReel(linkedReelId)})

    Row(Modifier.fillMaxWidth(),horizontalArrangement=if(mine)Arrangement.Start else Arrangement.End){
        Box {
            Surface(
                modifier = Modifier.widthIn(max=330.dp).swipeToChatReply(m.id) { if(m.deletedAt==null && !m.id.startsWith("local-"))onReply(m) }.combinedClickable(enabled=m.deletedAt==null && !m.id.startsWith("local-"),onClick={actionsOpen=true},onLongClick={actionsOpen=true}),
                shape = if(mine) RoundedCornerShape(topStart=16.dp,topEnd=16.dp,bottomStart=4.dp,bottomEnd=16.dp) else RoundedCornerShape(topStart=16.dp,topEnd=16.dp,bottomStart=16.dp,bottomEnd=4.dp),
                color = bubbleColors.container,
                contentColor=bubbleColors.text,
                border=BorderStroke(.5.dp,if(mine)bubbleColors.text.copy(alpha=.13f)else ChatBorder),
                tonalElevation = 0.dp,
                shadowElevation = 0.dp
            ) {
            Column(Modifier.padding(horizontal=11.dp,vertical=8.dp)){
                (replied?.let{it.body.ifBlank{it.fileName?:"مرفق"}} ?: m.replyBody)?.let { Text("↪ $it",maxLines=2,fontSize=11.sp,color=metaColor,modifier=Modifier.padding(bottom=3.dp)) }
                if(m.deletedAt!=null) {
                    Text("تم حذف الرسالة",color=metaColor,fontSize=13.sp)
                } else {
                    if(linkedReelId.isNotBlank() && featureManager?.isVisible(StudentFeature.REELS)!=false){
                        val reelId=linkedReelId
                        Surface(
                            modifier=Modifier.widthIn(max=280.dp).clickable(enabled=reelId.isNotBlank()){if(featureManager?.isActive(StudentFeature.REELS)!=false)onOpenReel(reelId)else reelGateOpen=true},
                            shape=RoundedCornerShape(16.dp),
                            color=MaterialTheme.colorScheme.inverseSurface
                        ){
                            Column {
                                if(api.isTrustedChatPreviewMedia(m.mediaUrl.orEmpty())) AsyncImage(
                                    m.mediaUrl,"Reel",
                                    Modifier.fillMaxWidth().height(180.dp),
                                    contentScale=ContentScale.Crop
                                )
                                Row(Modifier.fillMaxWidth().padding(10.dp),verticalAlignment=Alignment.CenterVertically){
                                    Icon(Icons.Rounded.PlayCircle,null,tint=MaterialTheme.colorScheme.inverseOnSurface)
                                    Spacer(Modifier.width(7.dp))
                                    Column(Modifier.weight(1f)){
                                        Text("Reel من Student",color=MaterialTheme.colorScheme.inverseOnSurface,fontWeight=FontWeight.Bold,fontSize=12.sp)
                                        if(m.body.isNotBlank())Text(m.body,color=MaterialTheme.colorScheme.inverseOnSurface.copy(alpha=.82f),maxLines=1,fontSize=10.sp)
                                    }
                                    Icon(Icons.Rounded.ChevronRight,null,tint=MaterialTheme.colorScheme.inverseOnSurface)
                                }
                            }
                        }
                    } else if(linkedReelId.isNotBlank()) {
                        Text("مرفق غير متاح",fontSize=13.sp,color=metaColor)
                    } else {
                        if(m.body.isNotBlank())Text(m.body,fontSize=15.sp,color=bubbleText)
                        m.mediaUrl?.let{url->
                            val attachment=ChatAttachment(url,m.messageType,m.fileName.orEmpty(),m.fileSize,"direct",m.conversationId)
                            if(m.messageType.lowercase()=="image"&&api.isLegacyChatMedia(url))
                                AsyncImage(url,"صورة",Modifier.widthIn(max=270.dp).heightIn(min=100.dp,max=320.dp).clip(RoundedCornerShape(12.dp)).clickable{onOpenFile(attachment)},contentScale=ContentScale.Crop)
                            else if(api.chatMediaReferenceAllowed(url,"direct",m.conversationId))ChatAttachmentCard(api,session,attachment,bubbleText,onOpenFile)
                            else Text("مرفق غير موثوق أو غير متاح",color=metaColor,fontSize=12.sp)
                        }
                    }
                }
                Row(verticalAlignment=Alignment.CenterVertically){
                    Text(prettyTime(m.createdAt)+(if(m.editedAt!=null)" • معدّلة" else ""),fontSize=11.sp,color=metaColor)
                    if(reactionCount>0){Spacer(Modifier.width(5.dp));Text("${reaction?:"♡"} $reactionCount",fontSize=10.sp,color=metaColor)}
                    if(mine){Spacer(Modifier.width(3.dp));Icon(if(m.id.startsWith("local-")) Icons.Rounded.Schedule else if(m.readCount>0)Icons.Rounded.DoneAll else Icons.Rounded.Done,null,tint=if(m.readCount>0)bubbleColors.read else metaColor,modifier=Modifier.size(15.dp))}
                }
            }
            }
            DropdownMenu(expanded=actionsOpen,onDismissRequest={actionsOpen=false}){
                if(!mine&&!m.id.startsWith("local-")) DropdownMenuItem(text={Text("إبلاغ")},onClick={actionsOpen=false;reportOpen=true})
                DropdownMenuItem(text={Text("رد")},leadingIcon={Icon(Icons.Rounded.Reply,null)},onClick={actionsOpen=false;onReply(m)})
                DropdownMenuItem(text={Text(if(reaction=="❤️")"إزالة التفاعل" else "تفاعل")},leadingIcon={Icon(Icons.Rounded.FavoriteBorder,null)},onClick={
                    actionsOpen=false
                    scope.launch{
                        val next=if(reaction=="❤️")null else "❤️"
                        withContext(Dispatchers.IO){api.setMessageReaction(session,m.id,next)}.onSuccess{reaction=next;reloadReaction()}
                    }
                })
                DropdownMenuItem(text={Text("مشاركة")},leadingIcon={Icon(Icons.Rounded.Send,null)},onClick={actionsOpen=false;onForward(m)})
                if(onPin!=null) DropdownMenuItem(text={Text("تثبيت الرسالة")},leadingIcon={Icon(Icons.Rounded.PushPin,null)},onClick={actionsOpen=false;onPin(m)})
                if(mine&&m.messageType=="text") DropdownMenuItem(text={Text("تعديل")},leadingIcon={Icon(Icons.Rounded.Edit,null)},onClick={actionsOpen=false;onEdit(m)})
                if(mine) DropdownMenuItem(text={Text("حذف",color=MaterialTheme.colorScheme.error)},leadingIcon={Icon(Icons.Rounded.Delete,null,tint=MaterialTheme.colorScheme.error)},onClick={actionsOpen=false;onDelete(m)})
            }
        }
    }
}

@Composable
private fun PendingAttachmentPreview(item: PendingAttachmentUi) {
    Surface(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 4.dp),
        shape = RoundedCornerShape(StudentDimens.CardRadius),
        color = ChatSurface, contentColor=ChatText,
        border = BorderStroke(.5.dp, ChatBorder.copy(alpha = .65f)),
        shadowElevation = 0.dp
    ) {
        Row(Modifier.fillMaxWidth().padding(9.dp), verticalAlignment = Alignment.CenterVertically) {
            when {
                item.type == "image" && item.bitmap != null -> Image(
                    bitmap = item.bitmap.asImageBitmap(),
                    contentDescription = "الصورة المرسلة",
                    modifier = Modifier.size(64.dp).clip(RoundedCornerShape(13.dp)),
                    contentScale = ContentScale.Crop
                )
                item.type == "image" && item.uri != null -> AsyncImage(
                    model = item.uri,
                    contentDescription = "الصورة المرسلة",
                    modifier = Modifier.size(64.dp).clip(RoundedCornerShape(13.dp)),
                    contentScale = ContentScale.Crop
                )
                else -> Surface(modifier = Modifier.size(54.dp), shape = RoundedCornerShape(StudentDimens.ControlRadius), color = ChatSoft,contentColor=ChatOnSoft) {
                    Box(contentAlignment = Alignment.Center) {
                        Icon(Icons.Rounded.InsertDriveFile, null, tint = ChatOnSoft, modifier = Modifier.size(28.dp))
                    }
                }
            }
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text(item.name, maxLines = 1, fontWeight = FontWeight.Bold, fontSize = 12.sp)
                Text(
                    item.status,
                    color = if (item.status.startsWith("تم")) ChatSuccess else if (item.status.startsWith("تعذر")) MaterialTheme.colorScheme.error else ChatMuted,
                    fontSize = 11.sp
                )
            }
            if (item.status.startsWith("جار")) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
            else if (item.status.startsWith("تم")) Icon(Icons.Rounded.DoneAll, null, tint = ChatSuccess)
        }
    }
}

@Composable
private fun OlderMessagesControl(loading:Boolean,onLoad:()->Unit) {
    Box(Modifier.fillMaxWidth(),contentAlignment=Alignment.Center) {
        if(loading) CircularProgressIndicator(Modifier.padding(8.dp).size(22.dp),strokeWidth=2.dp)
        else TextButton(onClick=onLoad){ Text("تحميل الرسائل الأقدم",fontSize=12.sp) }
    }
}

private fun messageDayKey(value: String): String = chatTimestampMicros(value)?.let { SimpleDateFormat("yyyy-MM-dd",Locale.US).format(Date(it/1000L)) } ?: value.take(10)
private fun messageDayLabel(value: String): String {
    val key=messageDayKey(value)
    val formatter=SimpleDateFormat("yyyy-MM-dd",Locale.US)
    val today=Calendar.getInstance()
    val todayKey=formatter.format(today.time)
    today.add(Calendar.DATE,-1)
    return when(key){todayKey->"اليوم";formatter.format(today.time)->"الأمس";else->key.ifBlank{"التاريخ"}}
}

@Composable
private fun MessageDayDivider(createdAt: String) {
    Row(Modifier.fillMaxWidth().padding(vertical = 5.dp), verticalAlignment = Alignment.CenterVertically) {
        HorizontalDivider(Modifier.weight(1f), color = ChatBorder)
        Surface(shape = RoundedCornerShape(12.dp), color = ChatSoft, contentColor=ChatOnSoft) {
            Text(messageDayLabel(createdAt), Modifier.padding(horizontal = 10.dp, vertical = 4.dp), color = ChatOnSoft, fontSize = 11.sp, fontWeight = FontWeight.Bold)
        }
        HorizontalDivider(Modifier.weight(1f), color = ChatBorder)
    }
}

@Composable private fun Composer(input:String,onInput:(String)->Unit,onAttach:()->Unit,onCamera:()->Unit,onMic:()->Unit,onSticker:()->Unit,onSend:()->Unit,recording:Boolean,editing:Boolean,onFocused:()->Unit={},textAllowed:Boolean=true,mediaAllowed:Boolean=true,filesAllowed:Boolean=true){
    Surface(color=ChatSurface,shadowElevation=0.dp,modifier=Modifier.navigationBarsPadding()){
        Column {
            HorizontalDivider(color=ChatBorder)
            if(recording) Text("● جارٍ التسجيل... اضغط المايك لإرسال التسجيل",Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.errorContainer).padding(7.dp),color=MaterialTheme.colorScheme.onErrorContainer,fontSize=11.sp,fontWeight=FontWeight.Bold)
            Row(Modifier.fillMaxWidth().padding(horizontal=6.dp,vertical=6.dp),verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(3.dp)) {
                IconButton(onClick=onSticker,enabled=textAllowed){Icon(Icons.Rounded.EmojiEmotions,"ملصقات",tint=ChatAccent)}
                IconButton(onClick=onAttach,enabled=mediaAllowed||filesAllowed){Icon(Icons.Rounded.AttachFile,"ملف",tint=ChatAccent)}
                // Attachments are grouped into the sheet so the composer remains compact.
                OutlinedTextField(input,onInput,enabled=textAllowed&&!recording,placeholder={Text("الرسالة")},modifier=Modifier.weight(1f).onFocusChanged{if(it.isFocused)onFocused()},maxLines=5,shape=RoundedCornerShape(StudentDimens.ControlRadius),
                    colors=OutlinedTextFieldDefaults.colors(focusedContainerColor=ChatSurface,unfocusedContainerColor=ChatBg,focusedBorderColor=ChatAccent,unfocusedBorderColor=ChatBorder))
                if (recording || (input.isBlank() && !editing)) {
                    IconButton(onClick=onMic,enabled=mediaAllowed||recording){Icon(if(recording)Icons.Rounded.StopCircle else Icons.Rounded.Mic,"صوت",tint=if(recording)MaterialTheme.colorScheme.error else ChatAccent)}
                } else {
                    FilledIconButton(onClick=onSend,enabled=textAllowed&&input.isNotBlank(),colors=IconButtonDefaults.filledIconButtonColors(containerColor=ChatAccent,contentColor=ChatOnAccent)){Icon(if(editing)Icons.Rounded.Check else Icons.Rounded.Send,"إرسال",tint=ChatOnAccent)}
                }
            }
        }
    }
}

@Composable private fun StickerRow(onPick:(String)->Unit){val stickers=listOf("😂","❤️","🔥","👍","👏","😍","🥳","💯","🙏","😎","🤝","✨");LazyColumn(Modifier.fillMaxWidth().height(92.dp).background(ChatSurface)){item{Row(Modifier.fillMaxWidth().padding(8.dp),horizontalArrangement=Arrangement.SpaceAround){stickers.take(6).forEach{Text(it,fontSize=27.sp,modifier=Modifier.clickable{onPick(it)})}}};item{Row(Modifier.fillMaxWidth().padding(8.dp),horizontalArrangement=Arrangement.SpaceAround){stickers.drop(6).forEach{Text(it,fontSize=27.sp,modifier=Modifier.clickable{onPick(it)})}}}}
}

@Composable private fun ActionPreview(title:String,body:String,onCancel:()->Unit){Surface(color=ChatSoft,contentColor=ChatOnSoft){Row(Modifier.fillMaxWidth().padding(horizontal=12.dp,vertical=7.dp),verticalAlignment=Alignment.CenterVertically){Box(Modifier.width(3.dp).height(34.dp).background(ChatOnSoft,RoundedCornerShape(2.dp)));Spacer(Modifier.width(7.dp));Column(Modifier.weight(1f)){Text(title,color=ChatOnSoft,fontWeight=FontWeight.Bold,fontSize=12.sp);Text(body,maxLines=1,fontSize=12.sp,color=ChatOnSoft.copy(alpha=.85f))};IconButton(onClick=onCancel){Icon(Icons.Rounded.Close,"إلغاء")}}}}

@Composable private fun RolePill(role:String){val teacher=role.equals("teacher",true);Surface(shape=RoundedCornerShape(999.dp),color=if(teacher)MaterialTheme.colorScheme.secondaryContainer else ChatSoft){Text(if(teacher)"مدرس" else "طالب",Modifier.padding(horizontal=6.dp,vertical=2.dp),fontSize=10.sp,fontWeight=FontWeight.Medium,color=if(teacher)MaterialTheme.colorScheme.onSecondaryContainer else ChatOnSoft)}}

private fun isUserActive(lastActiveAt: String?): Boolean {
    val instant = lastActiveAt?.let(::chatTimestampMicros) ?: return false
    return (System.currentTimeMillis()*1000L-instant)/1000000L in 0L..120L
}
private fun presenceText(lastActiveAt: String?): String {
    val instant = lastActiveAt?.let(::chatTimestampMicros) ?: return "آخر ظهور غير متاح"
    val seconds=((System.currentTimeMillis()*1000L-instant)/1000000L).coerceAtLeast(0)
    return when {
        seconds <= 120 -> "متصل الآن"
        seconds < 3600 -> "آخر ظهور منذ ${seconds/60} د"
        seconds < 86400 -> "آخر ظهور منذ ${seconds/3600} س"
        seconds < 172800 -> "آخر ظهور أمس"
        seconds < 30L*86400 -> "آخر ظهور منذ ${seconds/86400} يوم"
        else -> "منذ زمن طويل"
    }
}

@Composable private fun EmptyMessageState(title:String,sub:String){Box(Modifier.fillMaxWidth().padding(vertical=70.dp),contentAlignment=Alignment.Center){Column(horizontalAlignment=Alignment.CenterHorizontally){Icon(Icons.Rounded.ChatBubbleOutline,null,tint=ChatAccent,modifier=Modifier.size(38.dp));Spacer(Modifier.height(7.dp));Text(title,fontWeight=FontWeight.Bold);Text(sub,color=ChatMuted,fontSize=11.sp)}}}

@Composable private fun CreateRoomDialog(
    busy:Boolean,error:String?,onDismiss:()->Unit,onCreate:(String,String,String,String,Boolean)->Unit
) {
    var kind by rememberSaveable { mutableStateOf("group") }
    var name by rememberSaveable { mutableStateOf("") }
    var desc by rememberSaveable { mutableStateOf("") }
    var isPublic by rememberSaveable { mutableStateOf(true) }
    var submitted by rememberSaveable { mutableStateOf(false) }
    val requestId=rememberSaveable { java.util.UUID.randomUUID().toString() }
    val focus=androidx.compose.ui.platform.LocalFocusManager.current
    val label=if(kind=="group")"المجموعة" else "القناة"
    AlertDialog(onDismissRequest={if(!busy)onDismiss()},title={Text("إنشاء مجموعة أو قناة")},
        text={Column(Modifier.verticalScroll(rememberScrollState()),verticalArrangement=Arrangement.spacedBy(10.dp)){
            Row(horizontalArrangement=Arrangement.spacedBy(8.dp)){
                FilterChip(kind=="group",{kind="group"},{Text("مجموعة")},enabled=!busy&&!submitted)
                FilterChip(kind=="channel",{kind="channel"},{Text("قناة")},enabled=!busy&&!submitted)
            }
            Text("الإنشاء مجاني لجميع الحسابات المؤهلة؛ دون خصم ألماس أو اشتراط التوثيق.",color=MaterialTheme.colorScheme.onSurfaceVariant)
            OutlinedTextField(name,{name=it.take(100)},label={Text("الاسم")},modifier=Modifier.fillMaxWidth(),enabled=!busy&&!submitted,singleLine=true)
            OutlinedTextField(desc,{desc=it.take(1000)},label={Text("الوصف (اختياري)")},modifier=Modifier.fillMaxWidth(),minLines=2,enabled=!busy&&!submitted)
            Row(verticalAlignment=Alignment.CenterVertically){
                Checkbox(checked=isPublic,onCheckedChange={isPublic=it},enabled=!busy&&!submitted)
                Text("عام")
            }
            if(busy)Row(verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(8.dp)){
                CircularProgressIndicator(Modifier.size(18.dp),strokeWidth=2.dp);Text("جارٍ الإنشاء…")
            }
            error?.let { Text(it,color=MaterialTheme.colorScheme.error,style=MaterialTheme.typography.bodyMedium) }
            if(submitted&&!busy&&error!=null)Text("يمكنك إعادة المحاولة بنفس الطلب دون تكرار المجموعة.",style=MaterialTheme.typography.bodySmall)
        }},
        confirmButton={Button(enabled=!busy&&name.trim().length in 2..100,onClick={
            focus.clearFocus(force=true)
            submitted=true
            onCreate(requestId,kind,name.trim(),desc.trim(),isPublic)
        }){Text(if(busy)"جارٍ الإنشاء…" else if(submitted)"إعادة المحاولة" else "إنشاء $label")}},
        dismissButton={TextButton(onClick=onDismiss,enabled=!busy){Text("إلغاء")}})
}
@Composable private fun RoomManageDialog(
    room:SocialRoomItem,members:List<SocialRoomMember>,busy:Boolean,onDismiss:()->Unit,onRefreshMembers:()->Unit,onPickAvatar:()->Unit,
    onSave:(String,String,String,Boolean)->Unit,onPermissions:(Boolean,Boolean,Boolean)->Unit,onSetRole:(String,String)->Unit,onRemove:(String)->Unit,onTransfer:(String)->Unit
){
    var name by remember(room.id){mutableStateOf(room.name)}
    var username by remember(room.id){mutableStateOf(room.username.orEmpty())}
    var desc by remember(room.id){mutableStateOf(room.description)}
    var isPublic by remember(room.id){mutableStateOf(room.isPublic)}
    var canText by remember(room.id){mutableStateOf(room.membersCanText)}
    var canMedia by remember(room.id){mutableStateOf(room.membersCanMedia)}
    var canFiles by remember(room.id){mutableStateOf(room.membersCanFiles)}
    var target by remember{mutableStateOf("")}
    var confirmAction by remember(room.id) { mutableStateOf<String?>(null) }
    var confirmTarget by remember(room.id) { mutableStateOf("") }

    confirmAction?.let { action ->
        val title = when (action) {
            "promote" -> "تعيين مشرف؟"
            "demote" -> "تغيير الصلاحية؟"
            "remove" -> "إزالة العضو؟"
            else -> "نقل الملكية؟"
        }
        val body = when (action) {
            "promote" -> "سيحصل @$confirmTarget على صلاحيات إدارة القناة أو المجموعة."
            "demote" -> "سيتم إرجاع @$confirmTarget إلى عضو عادي."
            "remove" -> "سيتم إخراج @$confirmTarget من القناة أو المجموعة. هل أنت متأكد؟"
            else -> "سيصبح @$confirmTarget مالك القناة أو المجموعة بدلًا منك. هذا إجراء حساس."
        }
        val confirmLabel = when (action) { "remove" -> "إزالة"; "transfer" -> "نقل الملكية"; else -> "تأكيد" }
        val destructive = action == "remove" || action == "transfer"
        AlertDialog(
            onDismissRequest = { if (!busy) confirmAction = null },
            title = { Text(title) },
            text = { Text(body) },
            confirmButton = {
                Button(
                    enabled = !busy,
                    onClick = {
                        val selected = confirmTarget
                        when (action) {
                            "promote" -> onSetRole(selected, "admin")
                            "demote" -> onSetRole(selected, "member")
                            "remove" -> onRemove(selected)
                            "transfer" -> onTransfer(selected)
                        }
                        confirmAction = null
                    },
                    colors = if (destructive) ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error,contentColor=MaterialTheme.colorScheme.onError) else ButtonDefaults.buttonColors()
                ) { Text(confirmLabel) }
            },
            dismissButton = { TextButton(enabled = !busy, onClick = { confirmAction = null }) { Text("إلغاء") } }
        )
    }

    if (confirmAction == null) {
        AlertDialog(
        onDismissRequest=onDismiss,
        modifier=Modifier.imePadding().navigationBarsPadding(),
        title={Text("إدارة ${if(room.kind=="channel")"القناة" else "المجموعة"}")},
        text={LazyColumn(Modifier.heightIn(max=520.dp),verticalArrangement=Arrangement.spacedBy(8.dp)){
            item{Row(verticalAlignment=Alignment.CenterVertically){if(!room.avatarUrl.isNullOrBlank())AsyncImage(room.avatarUrl,"صورة",Modifier.size(58.dp).clip(CircleShape),contentScale=ContentScale.Crop) else Surface(Modifier.size(58.dp),CircleShape,color=ChatSoft,contentColor=ChatOnSoft){Box(contentAlignment=Alignment.Center){Icon(Icons.Rounded.Groups,null,tint=ChatOnSoft)}};Spacer(Modifier.width(9.dp));OutlinedButton(onClick=onPickAvatar){Text("تغيير الصورة")}}}
            item{OutlinedTextField(name,{name=it.take(100)},label={Text("الاسم")},modifier=Modifier.fillMaxWidth(),singleLine=true)}
            item{OutlinedTextField(username,{username=it.lowercase().filter{c->c.isLetterOrDigit()||c=='_'}.take(30)},label={Text("يوزر القناة/المجموعة")},prefix={Text("@")},modifier=Modifier.fillMaxWidth(),singleLine=true)}
            item{OutlinedTextField(desc,{desc=it.take(1000)},label={Text("الوصف")},modifier=Modifier.fillMaxWidth(),minLines=2)}
            item{Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically){Text("ظاهرة للعامة",Modifier.weight(1f));Switch(isPublic,{isPublic=it})}}
            item{Button(onClick={onSave(name.trim(),username.trim(),desc.trim(),isPublic)},enabled=name.isNotBlank()&&!busy,modifier=Modifier.fillMaxWidth(),colors=ButtonDefaults.buttonColors(containerColor=ChatAccent,contentColor=ChatOnAccent)){Text("حفظ التعديلات")}}
            item { HorizontalDivider(); Text("صلاحيات النشر للأعضاء",fontWeight=FontWeight.Black) }
            item { Row(verticalAlignment=Alignment.CenterVertically){Text("إرسال الرسائل النصية",Modifier.weight(1f));Switch(canText,{canText=it},enabled=!busy)} }
            item { Row(verticalAlignment=Alignment.CenterVertically){Text("إرسال الصور والفيديو والصوت",Modifier.weight(1f));Switch(canMedia,{canMedia=it},enabled=!busy)} }
            item { Row(verticalAlignment=Alignment.CenterVertically){Text("إرسال الملفات",Modifier.weight(1f));Switch(canFiles,{canFiles=it},enabled=!busy)} }
            item { Button(onClick={onPermissions(canText,canMedia,canFiles)},enabled=!busy,modifier=Modifier.fillMaxWidth()){Text("حفظ صلاحيات النشر")} }
            item{HorizontalDivider();Text("الأعضاء والصلاحيات",fontWeight=FontWeight.Black);Text("يمكن للمالك تعيين مشرف، إزالة عضو أو نقل الملكية.",color=ChatMuted,fontSize=11.sp)}
            item{OutlinedTextField(target,{target=it.take(40)},label={Text("@username")},modifier=Modifier.fillMaxWidth(),singleLine=true)}
            if(room.memberRole=="owner") item{Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.spacedBy(5.dp)){OutlinedButton(onClick={confirmTarget=target;confirmAction="promote"},enabled=target.isNotBlank()&&!busy,modifier=Modifier.weight(1f)){Text("مشرف")};OutlinedButton(onClick={confirmTarget=target;confirmAction="demote"},enabled=target.isNotBlank()&&!busy,modifier=Modifier.weight(1f)){Text("عضو")}}}
            item{Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.spacedBy(5.dp)){
                OutlinedButton(onClick={confirmTarget=target;confirmAction="remove"},enabled=target.isNotBlank()&&!busy,modifier=Modifier.weight(1f)){Text("إزالة")}
                if(room.memberRole=="owner") Button(onClick={confirmTarget=target;confirmAction="transfer"},enabled=target.isNotBlank()&&!busy,modifier=Modifier.weight(1f),colors=ButtonDefaults.buttonColors(containerColor=MaterialTheme.colorScheme.error,contentColor=MaterialTheme.colorScheme.onError)){Text("نقل الملكية")}
            }}
            item{TextButton(onClick=onRefreshMembers,modifier=Modifier.fillMaxWidth()){Text("تحديث قائمة الأعضاء")}}
            items(members){m->ListItem(modifier=Modifier.clickable{target=m.username},headlineContent={Row{StudentName(m.fullName,m.isVerified,m.verificationColor);Spacer(Modifier.width(5.dp));RolePill(m.role)}},supportingContent={Text("@${m.username} • ${m.memberRole}")},leadingContent={StudentAvatar(m.fullName,m.avatarUrl,m.profileFrameUrl,38.dp)})}
            item{Spacer(Modifier.height(50.dp))}
        }},
        confirmButton={},dismissButton={TextButton(onClick=onDismiss){Text("إغلاق")}}
        )
    }
}

private fun messageReelId(message:MessageItem):String {
    val name=message.fileName
    return when {
        message.messageType.equals("reel",true)->name?.removePrefix("reel:")
        name?.startsWith("reel:")==true->name.removePrefix("reel:")
        else->Regex("student://reel/([^\\s]+)").find(message.body)?.groupValues?.getOrNull(1)
    }.orEmpty()
}

private fun Modifier.swipeToChatReply(key:String,onReply:()->Unit): Modifier = pointerInput(key) {
    var distance=0f
    detectHorizontalDragGestures(onDragStart={distance=0f},onDragEnd={if(distance < -48.dp.toPx())onReply();distance=0f},onDragCancel={distance=0f}) { _,delta -> distance+=delta }
}

private fun roleLabel(role:String)=if(role.equals("teacher",true))"مدرس" else "طالب"
private fun friendlyRoomError(msg:String?):String=when{msg.orEmpty().contains("room_request_conflict",true)->"هذا الطلب مرتبط بمجموعة أخرى. راجع القائمة.";msg.orEmpty().contains("room_creation_rate_limited",true)->"تم بلوغ حد الإنشاء المؤقت. حاول لاحقاً.";msg.orEmpty().contains("room_creation_unavailable",true)->"خدمة إنشاء المجموعات بانتظار تفعيل تحديث الخادم.";msg.orEmpty().contains("chat_feature_disabled",true)->"المراسلات متوقفة من الإدارة.";msg.orEmpty().contains("Could not find the function",true) -> "خدمة إنشاء المجموعات بانتظار تفعيل تحديث السيرفر. لم تُخصم ألماس.";msg.orEmpty().contains("room_price_changed",true) -> "تغيّر السعر؛ تأكد من السعر الجديد قبل الإنشاء. لم يتم الخصم.";msg.orEmpty().contains("room_name_required") -> "يجب إدخال اسم من حرفين إلى 100 حرف.";msg.orEmpty().contains("account_blocked") -> "الحساب غير مسموح له بإنشاء مجموعة.";msg.orEmpty().contains("verification_required") -> "يجب توثيق الحساب أولاً لإنشاء مجموعة أو قناة.";msg.orEmpty().contains("insufficient_diamonds") -> "رصيد الألماس غير كافٍ.";else -> msg?:"تعذر إنشاء المجموعة."}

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
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.ui.graphics.SolidColor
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
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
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

    // Never decode SharedPreferences/JSON during composition.
    var conversations by remember(session.userId) { mutableStateOf<List<ConversationItem>>(emptyList()) }
    var followers by remember { mutableStateOf<List<MessageContact>>(emptyList()) }
    var deleteConversation by remember { mutableStateOf<ConversationItem?>(null) }
    var current by remember { mutableStateOf<ConversationItem?>(null) }
    var messages by directHistory::items
    var rooms by remember(session.userId) { mutableStateOf<List<SocialRoomItem>>(emptyList()) }
    var currentRoom by remember { mutableStateOf<SocialRoomItem?>(null) }
    var roomMessages by roomHistory::items
    var tab by remember { mutableIntStateOf(0) }
    var input by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var cacheHydrating by remember(session.userId) { mutableStateOf(true) }
    var conversationsLoading by remember(session.userId) { mutableStateOf(false) }
    var roomsLoading by remember(session.userId) { mutableStateOf(false) }
    var followersLoading by remember(session.userId) { mutableStateOf(false) }
    var roomsRefreshPending by remember(session.userId) { mutableStateOf(false) }
    var directFlight by remember(session.userId) { mutableStateOf<String?>(null) }
    var roomFlight by remember(session.userId) { mutableStateOf<String?>(null) }
    var directPending by remember(session.userId) { mutableStateOf<String?>(null) }
    var roomPending by remember(session.userId) { mutableStateOf<String?>(null) }
    var directCacheEpoch by remember(session.userId) { mutableLongStateOf(-1L) }
    var roomCacheEpoch by remember(session.userId) { mutableLongStateOf(-1L) }
    var lastDirectReadId by remember(session.userId) { mutableStateOf<String?>(null) }
    var conversationsError by remember(session.userId) { mutableStateOf<String?>(null) }
    var roomsError by remember(session.userId) { mutableStateOf<String?>(null) }
    var directLoadError by remember(session.userId) { mutableStateOf<String?>(null) }
    var roomLoadError by remember(session.userId) { mutableStateOf<String?>(null) }
    var privateCapabilityRegistered by remember(session.userId) { mutableStateOf(false) }
    var privateMediaReady by remember(session.userId) { mutableStateOf<Boolean?>(null) }
    var privateMediaChecking by remember(session.userId) { mutableStateOf(false) }
    var privateMediaRefresh by remember(session.userId) { mutableIntStateOf(0) }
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
    var createRoomOpen by remember { mutableStateOf(false) }
    var newDirectOpen by remember { mutableStateOf(false) }
    var newDirectBusy by remember { mutableStateOf(false) }
    var newDirectError by remember { mutableStateOf<String?>(null) }
    var createRoomBusy by remember { mutableStateOf(false) }
    var createRoomError by remember { mutableStateOf<String?>(null) }
    var createRoomQuote by remember(session.userId) { mutableStateOf<Pair<StudentProfile, SocialRoomSettings>?>(null) }
    var createRoomQuoteLoading by remember { mutableStateOf(false) }
    var createRoomQuoteRefresh by remember { mutableIntStateOf(0) }
    val roomFeatureManager=LocalStudentFeatureManager.current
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
    var lastDraftEdit by remember { mutableLongStateOf(0L) }
    var lastRoomReadId by remember { mutableStateOf<String?>(null) }
    var roomReadsSupported by remember { mutableStateOf(true) }
    var pinnedRoomPreview by remember { mutableStateOf<SocialRoomItem?>(null) }
    val activeKind=if(current!=null)"direct" else if(currentRoom!=null)"room" else null
    val activeId=current?.id ?: currentRoom?.id
    val activeTypers=typingRows
    fun updateDraft(value:String){input=value;lastDraftEdit=System.currentTimeMillis()}

    LaunchedEffect(error) { if (error != null) { delay(3600); error = null } }

    fun loadConversations(quiet: Boolean = false) {
        if (conversationsLoading) return
        conversationsLoading=true
        scope.launch {
            try {
                // The two independent reads can proceed concurrently; do not unhide conversations
                // if the user's hidden-conversation query cannot be verified.
                val result=withContext(Dispatchers.IO) {
                    coroutineScope {
                        val hidden=async { api.hiddenConversationIds(session) }
                        val rows=async { api.conversations(session) }
                        runCatching {
                            val hiddenIds=hidden.await().getOrThrow()
                            rows.await().getOrThrow().filterNot { it.id in hiddenIds }.filter { it.id.isNotBlank() }.distinctBy { it.id }
                        }
                    }
                }
                result.onSuccess { fresh ->
                    val changed=conversations!=fresh
                    conversations=fresh; conversationsError=null
                    current?.id?.let { id -> fresh.firstOrNull { it.id==id }?.let { current=it } }
                    if(changed) withContext(Dispatchers.IO) { runCatching { cache.saveConversations(fresh) } }
                }.onFailure { if(!quiet || conversations.isEmpty()) conversationsError=chatLoadError(it) }
            } finally { conversationsLoading=false }
        }
    }
    fun loadFollowers(quiet: Boolean = false) {
        if(followersLoading) return
        followersLoading=true
        scope.launch {
            try {
                withContext(Dispatchers.IO) { api.messageFollowers(session,80) }
                    .onSuccess { followers=it.filter { contact -> contact.id.isNotBlank() }.distinctBy { contact -> contact.id } }
                    .onFailure { if(!quiet && followers.isEmpty() && conversations.isEmpty()) error=chatLoadError(it) }
            } finally { followersLoading=false }
        }
    }
    fun loadRooms(quiet: Boolean = false, requireFresh: Boolean = false) {
        if(roomsLoading) {
            if(requireFresh) roomsRefreshPending=true
            return
        }
        roomsLoading=true
        scope.launch {
            try {
                do {
                    roomsRefreshPending=false
                    withContext(Dispatchers.IO) { api.socialRooms(session) }.onSuccess { rows ->
                        // Social chat only; never access or change voice/study rooms.
                        val incoming=rows.filter { it.id.isNotBlank() }.distinctBy { it.id }
                        // A list request started before creation may omit the confirmed new room.
                        // Keep the active row only until the explicitly queued fresh request completes.
                        val activeBeforeRefresh=currentRoom
                        val fresh=if(roomsRefreshPending && activeBeforeRefresh!=null && incoming.none{it.id==activeBeforeRefresh.id})
                            listOf(activeBeforeRefresh)+incoming else incoming
                        val changed=rooms!=fresh
                        rooms=fresh; roomsError=null
                        val active=currentRoom
                        if(active!=null) {
                            val membership=fresh.firstOrNull{it.id==active.id}
                            if(membership!=null)currentRoom=membership
                            else{
                                currentRoom=null;roomHistory.close();roomManageOpen=false
                                roomFlight=null;roomPending=null
                                error="لم تعد عضوًا في هذه المحادثة."
                            }
                        }
                        if(changed) withContext(Dispatchers.IO) { runCatching { cache.saveRooms(fresh) } }
                    }.onFailure { if(!quiet || rooms.isEmpty()) roomsError=chatLoadError(it) }
                } while(roomsRefreshPending)
            } finally { roomsLoading=false }
        }
    }
    fun loadMessages(conv: ConversationItem, quiet: Boolean = false) {
        if(current?.id!=conv.id) return
        if(directHistory.threadId!=conv.id) directHistory.open(conv.id,emptyList())
        val generation=directHistory.generation
        val key="${conv.id}/$generation"
        if(directFlight==key){directPending=key;return}
        directFlight=key
        scope.launch {
            try {
                if(directCacheEpoch!=generation){
                    directCacheEpoch=generation
                    val cached=withContext(Dispatchers.IO){cache.direct(conv.id).takeLast(CHAT_PAGE_SIZE)}
                    if(directHistory.matches(conv.id,generation) && current?.id==conv.id)directHistory.restoreCached(cached)
                }
                do {
                    if(!directHistory.matches(conv.id,generation)||current?.id!=conv.id)return@launch
                    if(directPending==key) directPending=null
                    val request=directHistory.latestRequest()
                    val result=withContext(Dispatchers.IO){api.messages(session,conv.id,CHAT_PAGE_SIZE)}
                    if(!directHistory.matches(conv.id,generation)||current?.id!=conv.id||!directHistory.isLatest(request))return@launch
                    result.onSuccess { rows ->
                        val previous=messages
                        directHistory.mergeTail(rows.filter { it.id.isNotBlank() });directLoadError=null
                        val snapshot=messages
                        if(snapshot!=previous) withContext(Dispatchers.IO){runCatching{cache.saveDirect(conv.id,snapshot)}}
                        if(!directHistory.matches(conv.id,generation)||current?.id!=conv.id)return@launch
                        val latest=snapshot.lastOrNull{!it.id.startsWith("local-")}?.id
                        if(latest!=null&&latest!=lastDirectReadId) {
                            withContext(Dispatchers.IO){api.markConversationRead(session,conv.id)}.onSuccess{
                                if(directHistory.matches(conv.id,generation)&&current?.id==conv.id){
                                    lastDirectReadId=latest
                                    conversations=conversations.map{if(it.id==conv.id)it.copy(unreadCount=0)else it}
                                }
                            }
                        }
                    }.onFailure{if(!quiet||messages.isEmpty())directLoadError=chatLoadError(it)}
                } while(directPending==key)
            } finally {
                if(directFlight==key)directFlight=null
                if(directPending==key)directPending=null
            }
        }
    }
    fun loadOlderDirect() {
        val conv=current ?: return
        val oldest=messages.firstOrNull{!it.id.startsWith("local-")} ?: return
        if(directHistory.loadingOlder||!directHistory.canLoadOlder)return
        val generation=directHistory.generation
        directHistory.loadingOlder=true
        scope.launch {
            try {
                val anchor=listState.layoutInfo.visibleItemsInfo.firstOrNull()?.key
                val offset=listState.firstVisibleItemScrollOffset
                val (result,fallback)=withContext(Dispatchers.IO){
                    val fresh=api.messages(session,conv.id,CHAT_PAGE_SIZE,oldest.createdAt,oldest.id)
                    fresh to if(fresh.isFailure)cache.direct(conv.id).filter{chatLessThan(it.createdAt,it.id,oldest.createdAt,oldest.id)}.takeLast(CHAT_PAGE_SIZE)else emptyList()
                }
                if(!directHistory.matches(conv.id,generation)||current?.id!=conv.id)return@launch
                val rows=result.getOrDefault(fallback)
                if(result.isSuccess||rows.isNotEmpty())directHistory.prepend(rows.filter{it.id.isNotBlank()})
                if(result.isSuccess){val snapshot=messages;withContext(Dispatchers.IO){runCatching{cache.saveDirect(conv.id,snapshot)}}}
                if(!directHistory.matches(conv.id,generation)||current?.id!=conv.id)return@launch
                val index=messages.indexOfFirst{it.id==anchor}
                if(index>=0)runCatching{listState.scrollToItem(index+if(directHistory.canLoadOlder)1 else 0,offset)}
            } finally { if(directHistory.matches(conv.id,generation))directHistory.loadingOlder=false }
        }
    }
    fun loadRoomMessages(room: SocialRoomItem, quiet: Boolean = false) {
        if(currentRoom?.id!=room.id)return
        if(roomHistory.threadId!=room.id)roomHistory.open(room.id,emptyList())
        val generation=roomHistory.generation
        val key="${room.id}/$generation"
        if(roomFlight==key){roomPending=key;return}
        roomFlight=key
        scope.launch {
            try{
                if(roomCacheEpoch!=generation){
                    roomCacheEpoch=generation
                    val cached=withContext(Dispatchers.IO){cache.room(room.id).takeLast(CHAT_PAGE_SIZE)}
                    if(roomHistory.matches(room.id,generation)&&currentRoom?.id==room.id)roomHistory.restoreCached(cached)
                }
                do{
                    if(!roomHistory.matches(room.id,generation)||currentRoom?.id!=room.id)return@launch
                    if(roomPending==key)roomPending=null
                    val request=roomHistory.latestRequest()
                    val result=withContext(Dispatchers.IO){api.socialRoomMessages(session,room.id,CHAT_PAGE_SIZE)}
                    if(!roomHistory.matches(room.id,generation)||currentRoom?.id!=room.id||!roomHistory.isLatest(request))return@launch
                    result.onSuccess{rows->
                        val previous=roomMessages
                        roomHistory.mergeTail(rows.filter{it.id.isNotBlank()});roomLoadError=null
                        val snapshot=roomMessages
                        if(snapshot!=previous)withContext(Dispatchers.IO){runCatching{cache.saveRoom(room.id,snapshot)}}
                        if(!roomHistory.matches(room.id,generation)||currentRoom?.id!=room.id)return@launch
                        val latest=snapshot.lastOrNull{!it.id.startsWith("local-")}?.id
                        if(roomReadsSupported&&latest!=null&&latest!=lastRoomReadId){
                            withContext(Dispatchers.IO){api.markRoomReadBeta(session,room.id,latest)}.onSuccess{
                                if(currentRoom?.id==room.id&&roomHistory.matches(room.id,generation)){
                                    lastRoomReadId=latest;rooms=rooms.map{r->if(r.id==room.id)r.copy(unreadCount=0)else r}
                                }
                            }.onFailure{if(it.message.orEmpty().contains("Could not find the function",true))roomReadsSupported=false}
                        }
                    }.onFailure{if(!quiet||roomMessages.isEmpty())roomLoadError=chatLoadError(it)}
                }while(roomPending==key)
            }finally{
                if(roomFlight==key)roomFlight=null
                if(roomPending==key)roomPending=null
            }
        }
    }
    fun loadOlderRoom() {
        val room=currentRoom ?: return
        val oldest=roomMessages.firstOrNull() ?: return
        if(roomHistory.loadingOlder||!roomHistory.canLoadOlder)return
        val generation=roomHistory.generation
        roomHistory.loadingOlder=true
        scope.launch {
            try{
                val anchor=listState.layoutInfo.visibleItemsInfo.firstOrNull()?.key
                val offset=listState.firstVisibleItemScrollOffset
                val (result,fallback)=withContext(Dispatchers.IO){
                    val fresh=api.socialRoomMessages(session,room.id,CHAT_PAGE_SIZE,oldest.createdAt,oldest.id)
                    fresh to if(fresh.isFailure)cache.room(room.id).filter{chatLessThan(it.createdAt,it.id,oldest.createdAt,oldest.id)}.takeLast(CHAT_PAGE_SIZE)else emptyList()
                }
                if(!roomHistory.matches(room.id,generation)||currentRoom?.id!=room.id)return@launch
                val rows=result.getOrDefault(fallback)
                if(result.isSuccess||rows.isNotEmpty())roomHistory.prepend(rows.filter{it.id.isNotBlank()})
                if(result.isSuccess){val snapshot=roomMessages;withContext(Dispatchers.IO){runCatching{cache.saveRoom(room.id,snapshot)}}}
                if(!roomHistory.matches(room.id,generation)||currentRoom?.id!=room.id)return@launch
                val index=roomMessages.indexOfFirst{it.id==anchor}
                if(index>=0)runCatching{listState.scrollToItem(index+if(roomHistory.canLoadOlder)1 else 0,offset)}
            }finally{if(roomHistory.matches(room.id,generation))roomHistory.loadingOlder=false}
        }
    }
    fun openDirect(conv: ConversationItem) {
        currentRoom=null;roomHistory.close();roomFlight=null;roomPending=null;roomsRefreshPending=false
        current=conv;directHistory.open(conv.id,emptyList());lastDirectReadId=null
        directLoadError=null;error=null;privateMediaReady=null
        input="";replyingMessage=null;editingMessage=null
        loadMessages(conv)
    }
    fun openRoom(room: SocialRoomItem) {
        current=null;directHistory.close();directFlight=null;directPending=null
        currentRoom=room;lastRoomReadId=null;roomHistory.open(room.id,emptyList())
        roomLoadError=null;error=null;privateMediaReady=null
        input="";replyingRoomMessage=null;editingRoomMessage=null
        loadRoomMessages(room)
    }
    fun closeActiveChat() {
        current=null;currentRoom=null;directHistory.close();roomHistory.close()
        directFlight=null;roomFlight=null;directPending=null;roomPending=null
        busy=false;input="";replyingMessage=null;replyingRoomMessage=null
        editingMessage=null;editingRoomMessage=null;pendingAttachment=null;typingRows=emptyList();lastDraftEdit=0L;lastRoomReadId=null
        directLoadError=null;roomLoadError=null;lastDirectReadId=null;privateMediaReady=null
        if(recording){runCatching{recorder?.stop()};runCatching{recorder?.release()};recordingFile?.delete();recorder=null;recordingFile=null;recording=false}
        loadConversations(true); loadRooms(true)
    }

    LaunchedEffect(session.userId) {
        val (cachedConversations,cachedRooms)=withContext(Dispatchers.IO){cache.conversations() to cache.rooms()}
        if(conversations.isEmpty()&&!conversationsLoading)conversations=cachedConversations.filter{it.id.isNotBlank()}.distinctBy{it.id}
        if(rooms.isEmpty()&&!roomsLoading)rooms=cachedRooms.filter{it.id.isNotBlank()}.distinctBy{it.id}
        cacheHydrating=false
        loadConversations();loadFollowers();loadRooms()
    }
    LaunchedEffect(session.userId,session.accessToken) {
        privateCapabilityRegistered=false
        while(!privateCapabilityRegistered){
            privateCapabilityRegistered=withContext(Dispatchers.IO){api.registerPrivateChatMedia(session)}.isSuccess
            if(!privateCapabilityRegistered){privateMediaReady=false;delay(30000)}
        }
    }
    LaunchedEffect(activeKind,activeId,privateCapabilityRegistered,privateMediaRefresh) {
        privateMediaReady=null
        val kind=activeKind ?: return@LaunchedEffect
        val id=activeId ?: return@LaunchedEffect
        if(!privateCapabilityRegistered){privateMediaReady=false;return@LaunchedEffect}
        while(true){
            privateMediaChecking=true
            try{privateMediaReady=withContext(Dispatchers.IO){api.privateChatMediaReady(session,kind,id)}.getOrDefault(false)}
            finally{privateMediaChecking=false}
            delay(30000)
        }
    }
    fun privateAttachmentAllowed():Boolean{
        if(privateMediaReady==true)return true
        if(privateCapabilityRegistered&&!privateMediaChecking)privateMediaRefresh++
        error=if(privateMediaReady==null||privateMediaChecking)"جارٍ التحقق من توافق المرفقات الخاصة." else "المرفقات الخاصة تحتاج تحديث التطبيق لدى جميع المشاركين."
        return false
    }
    var consumedInitialId by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(initialConversationId, conversations) {
        val id = initialConversationId?.takeIf { it.isNotBlank() } ?: return@LaunchedEffect
        if (consumedInitialId != id) conversations.firstOrNull { it.id == id }?.let { conv -> consumedInitialId=id;openDirect(conv) }
    }
    LaunchedEffect(current?.id, currentRoom?.id, createRoomOpen) { onConversationStateChanged(current != null || currentRoom != null || createRoomOpen) }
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
        val obs = if (conv != null) api.observeConversationMessages(session, conv.id) { scope.launch { loadMessages(conv, true) } } else null
        onDispose { obs?.close() }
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
            result.onSuccess{rows->typingRows=rows.filter{(chatTimestampMicros(it.expiresAt)?:0L)>System.currentTimeMillis()*1000L}}.onFailure{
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
    LaunchedEffect(typingRows){
        val next=typingRows.mapNotNull{chatTimestampMicros(it.expiresAt)}.minOrNull() ?: return@LaunchedEffect
        delay(((next-System.currentTimeMillis()*1000L)/1000L).coerceIn(1L,10000L))
        val now=System.currentTimeMillis()*1000L
        typingRows=typingRows.filter{(chatTimestampMicros(it.expiresAt)?:0L)>now}
    }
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
        val obs = room?.let { api.observeSocialRoomMessages(session,it.id) { scope.launch { loadRoomMessages(it,true) } } }
        onDispose { obs?.close() }
    }
    LaunchedEffect(activeId,tab,createRoomOpen){
        if(activeId==null && !createRoomOpen){
            while(true){delay(30000);if(tab==0)loadConversations(true)else loadRooms(true)}
        }
    }
    LaunchedEffect(current?.id) {
        val id=current?.id ?: return@LaunchedEffect
        var ticks=0
        while(true){
            delay(12000)
            if(current?.id!=id)break
            current?.let{loadMessages(it,true)}
            if(++ticks%3==0)loadConversations(true)
        }
    }
    LaunchedEffect(currentRoom?.id){
        val id=currentRoom?.id ?: return@LaunchedEffect
        var ticks=0
        while(true){
            delay(12000)
            if(currentRoom?.id!=id)break
            currentRoom?.let{loadRoomMessages(it,true)}
            if(++ticks%2==0)loadRooms(true)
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
        pendingAttachment = PendingAttachmentUi(previewUri, previewBitmap, displayName, type)
        scope.launch {
            busy = true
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
            result.onSuccess {
                pendingAttachment = pendingAttachment?.copy(status = "تم الإرسال ✓")
                directTarget?.takeIf{current?.id==it.id}?.let { loadMessages(it,true);replyingMessage=null }
                roomTarget?.takeIf{currentRoom?.id==it.id}?.let { loadRoomMessages(it,true);replyingRoomMessage=null }
                onDone()
                delay(1000)
                pendingAttachment = null
            }.onFailure {
                pendingAttachment = pendingAttachment?.copy(status = "تعذر الإرسال")
                error = it.message
                delay(1800)
                pendingAttachment = null
            }
            busy = false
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
        pendingAttachment = PendingAttachmentUi(previewUri, null, displayName, type)
        scope.launch {
            busy = true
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
            if(deleteAfter)withContext(Dispatchers.IO){runCatching{file.delete()}}
            result.onSuccess {
                pendingAttachment = pendingAttachment?.copy(status = "تم الإرسال ✓")
                directTarget?.takeIf{current?.id==it.id}?.let { loadMessages(it,true);replyingMessage=null }
                roomTarget?.takeIf{currentRoom?.id==it.id}?.let { loadRoomMessages(it,true);replyingRoomMessage=null }
                onDone()
                delay(1000)
                pendingAttachment = null
            }.onFailure {
                pendingAttachment = pendingAttachment?.copy(status = "تعذر الإرسال")
                error = it.message
                delay(1800)
                pendingAttachment = null
            }
            busy = false
        }
    }

    val filePicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { picked ->
        if (picked != null && (current != null || currentRoom != null)) {
            val pickedTarget = current?.id ?: currentRoom?.id
            scope.launch {
                val (mime,displayName)=withContext(Dispatchers.IO){
                    val type=context.contentResolver.getType(picked) ?: "application/octet-stream"
                    val name=runCatching {
                        context.contentResolver.query(picked,arrayOf(OpenableColumns.DISPLAY_NAME),null,null,null)?.use{c->if(c.moveToFirst())c.getString(0)else null}
                    }.getOrNull()?.takeIf{!it.isNullOrBlank()} ?: "attachment"
                    type to name
                }
                if((current?.id ?: currentRoom?.id)!=pickedTarget)return@launch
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
            val target=current?.id ?: currentRoom?.id
            scope.launch {
                val bytes=withContext(Dispatchers.Default){ByteArrayOutputStream().use{out->bitmap.compress(Bitmap.CompressFormat.JPEG,90,out);out.toByteArray()}}
                if((current?.id ?: currentRoom?.id)==target)uploadBytes(bytes,"image/jpeg","camera_${System.currentTimeMillis()}.jpg","image",previewBitmap=bitmap)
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

    LaunchedEffect(session.userId, session.accessToken, createRoomOpen, createRoomQuoteRefresh) {
        if(!createRoomOpen) return@LaunchedEffect
        createRoomQuote=null
        createRoomQuoteLoading=true
        try {
            val quote=withContext(Dispatchers.IO){api.socialRoomCreationQuote(session)}
            quote.onSuccess{createRoomQuote=it;createRoomError=null}
                .onFailure{createRoomError=if(it.message.orEmpty().contains("مهلة"))it.message else chatLoadError(it)}
        } finally {createRoomQuoteLoading=false}
    }
    fun closeCreateRoom() {
        if(!createRoomBusy){
            createRoomOpen=false;createRoomError=null;createRoomQuote=null;createRoomQuoteLoading=false
        }
    }
    fun submitCreateRoom(kind:String,name:String,desc:String,price:Int) {
        if(createRoomBusy || !createRoomOpen) return
        createRoomBusy=true;createRoomError=null
        scope.launch {
            try {
                val result=withContext(Dispatchers.IO){api.createSocialRoomConfirmed(session,kind,name,desc,price)}
                result.onSuccess{room->
                    // The RPC atomically returned the real row and owner membership.
                    // Open immediately; list/network refresh is not required to navigate.
                    createRoomOpen=false;createRoomQuote=null;tab=1
                    rooms=listOf(room)+rooms.filterNot{it.id==room.id}
                    openRoom(room)
                    loadRooms(requireFresh=true)
                }.onFailure{
                    if(it is java.io.IOException){
                        createRoomOpen=false;createRoomQuote=null;tab=1
                        error="تعذر تأكيد نتيجة الإنشاء. حدّث القائمة للتحقق قبل المحاولة مجددًا."
                        loadRooms(requireFresh=true)
                    }else{
                        createRoomError=friendlyRoomError(it.message)
                        if(it.message.orEmpty().contains("room_price_changed",true)){
                            createRoomQuote=null;createRoomQuoteRefresh++
                        }
                    }
                }
            } finally {createRoomBusy=false}
        }
    }

    if (addMemberOpen && currentRoom != null) {
        val room=currentRoom!!
        BackHandler{if(!busy)addMemberOpen=false}
        Column(Modifier.fillMaxSize().background(ChatBg).imePadding().padding(14.dp),verticalArrangement=Arrangement.spacedBy(12.dp)){
            Row(verticalAlignment=Alignment.CenterVertically){
                IconButton(onClick={addMemberOpen=false},enabled=!busy){Icon(Icons.Rounded.ArrowBack,"رجوع")}
                Text("إضافة عضو",style=MaterialTheme.typography.titleLarge,fontWeight=FontWeight.Bold)
            }
            OutlinedTextField(addMemberUsername,{addMemberUsername=it.take(40)},label={Text("اسم المستخدم @username")},modifier=Modifier.fillMaxWidth(),singleLine=true,enabled=!busy)
            error?.let{Text(it,color=MaterialTheme.colorScheme.error)}
            Button(enabled=addMemberUsername.isNotBlank()&&!busy,onClick={
                scope.launch{
                    busy=true
                    try{withContext(Dispatchers.IO){api.addSocialRoomMember(session,room.id,addMemberUsername.trim())}
                        .onSuccess{error="تمت إضافة العضو.";addMemberOpen=false;addMemberUsername=""}
                        .onFailure{error=it.message}
                    }finally{busy=false}
                }
            },modifier=Modifier.fillMaxWidth()){Text(if(busy)"جارٍ الإضافة..." else "إضافة")}
        }
        return
    }

    if (roomManageOpen && currentRoom != null) {
        val room = currentRoom!!
        RoomManageDialog(
            room=room, members=roomMembers, busy=busy,error=error,
            onDismiss={if(!busy)roomManageOpen=false},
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
        return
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

    BackHandler(enabled = createRoomOpen || newDirectOpen || current != null || currentRoom != null) {
        if(createRoomOpen) closeCreateRoom() else if(newDirectOpen){if(!newDirectBusy)newDirectOpen=false}else closeActiveChat()
    }

    when {
        newDirectOpen -> NewDirectChatScreen(api,session,followers,newDirectBusy,newDirectError,
            onBack={if(!newDirectBusy)newDirectOpen=false},
            onSelect={person->
                if(!newDirectBusy){
                    newDirectBusy=true;newDirectError=null
                    scope.launch{
                        try{
                            withContext(Dispatchers.IO){api.startDirectChat(session,person.id)}.onSuccess{id->
                                val conv=conversations.firstOrNull{it.id==id} ?: ConversationItem(id,person.fullName,"direct",person.id,"","",0,
                                    person.avatarUrl,person.profileFrameUrl,person.isVerified,person.verificationColor,person.role)
                                newDirectOpen=false;tab=0
                                conversations=listOf(conv)+conversations.filterNot{it.id==id}
                                openDirect(conv)
                                loadConversations(true)
                            }.onFailure{newDirectError=chatLoadError(it)}
                        }finally{newDirectBusy=false}
                    }
                }
            })
        createRoomOpen -> CreateRoomScreen(
            busy=createRoomBusy,error=createRoomError,quote=createRoomQuote,quoteLoading=createRoomQuoteLoading,
            diamondsAvailable=roomFeatureManager?.isActive(StudentFeature.DIAMONDS)!=false,
            onRefreshQuote={createRoomError=null;createRoomQuote=null;createRoomQuoteRefresh++},
            onDismiss=::closeCreateRoom,onCreate=::submitCreateRoom
        )
        current != null -> DirectConversationView(
            api = api, conv = current!!, messages = messages, session = session, input = input, onInput = ::updateDraft, busy = busy||directFlight!=null&&messages.isEmpty(), error = error, loadError=directLoadError, onRetry={current?.let{loadMessages(it)}},typing=activeTypers.isNotEmpty(),
            listState = listState, loadingOlder=directHistory.loadingOlder, canLoadOlder=directHistory.canLoadOlder, onLoadOlder=::loadOlderDirect, replying = replyingMessage, editing = editingMessage, recording = recording, pendingAttachment = pendingAttachment,
            onBack = ::closeActiveChat, onProfile = { current!!.otherUserId?.let(onOpenProfile) }, onOpenReel = onOpenReel,
            onOpenImage = { imagePreview = it }, onOpenFile = { filePreview=it },
            onAttach = { if(privateAttachmentAllowed()) attachmentSheetOpen=true }, onCamera = { if(privateAttachmentAllowed()) camera.launch(null) }, onMic = { if(privateAttachmentAllowed()) toggleRecording() },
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
                val optimistic = if (edit == null) MessageItem(optimisticId,targetConversation.id,session.userId,body,"text",null,null,chatNowIso(),null,null,0,reply?.id,replyBody=reply?.body) else null
                if (optimistic != null) messages = (messages + optimistic).sortedBy { it.createdAt }
                scope.launch {
                    val r=withContext(Dispatchers.IO){if(edit!=null)api.editMessage(session,edit.id,body).map{edit.id}else api.sendTextConfirmed(session,targetConversation.id,body,reply?.id)}
                    r.onSuccess { confirmedId -> if(current?.id==targetConversation.id){
                        val withoutLocal=messages.filterNot{it.id==optimisticId}
                        messages=if(optimistic!=null&&withoutLocal.none{it.id==confirmedId}) (withoutLocal+optimistic.copy(id=confirmedId)).sortedBy{it.createdAt} else withoutLocal
                        loadMessages(targetConversation,true)
                    } }
                        .onFailure { if(current?.id==targetConversation.id){
                            messages=messages.filterNot{it.id==optimisticId}
                            if(it is java.io.IOException){error="تعذر تأكيد وصول الرسالة. تحقق من المحادثة قبل إعادة الإرسال.";loadMessages(targetConversation,true)}
                            else {if(input.isBlank())input=body;error=it.message}
                        } }
                }
            }
        )
        currentRoom != null -> RoomConversationView(
            api=api, room=currentRoom!!, messages=roomMessages, session=session, input=input, onInput=::updateDraft, busy=busy||roomFlight!=null&&roomMessages.isEmpty(),error=error,loadError=roomLoadError,onRetry={currentRoom?.let{loadRoomMessages(it)}},typingNames=activeTypers.map{it.fullName}.filter{it.isNotBlank()},listState=listState,loadingOlder=roomHistory.loadingOlder,canLoadOlder=roomHistory.canLoadOlder,onLoadOlder=::loadOlderRoom,
            replying=replyingRoomMessage, editing=editingRoomMessage, recording=recording, pendingAttachment=pendingAttachment,
            onBack=::closeActiveChat,
            onPinned={ val room=currentRoom;if(room!=null){val url=room.pinnedMediaUrl;if(url!=null)filePreview=ChatAttachment(url,room.pinnedMessageType?:"file",room.pinnedFileName.orEmpty(),threadKind="room",threadId=room.id)else pinnedRoomPreview=room} },
            onPin={ message -> val room=currentRoom;if(room!=null)scope.launch{withContext(Dispatchers.IO){api.pinChatMessage(session,room.id,message?.id,"room")}.onSuccess{if(currentRoom?.id==room.id){currentRoom=room.copy(pinnedMessageId=message?.id,pinnedBody=message?.body,pinnedMediaUrl=message?.mediaUrl,pinnedMessageType=message?.messageType,pinnedFileName=message?.fileName);loadRooms(true)}}.onFailure{error=it.message}} },
            onAddMember={addMemberOpen=true},
            onManage={ roomManageOpen=true; scope.launch { withContext(Dispatchers.IO){api.socialRoomMembers(session,currentRoom!!.id)}.onSuccess{roomMembers=it}.onFailure{error=it.message} } },
            onAttach={if(privateAttachmentAllowed()) attachmentSheetOpen=true}, onCamera={if(privateAttachmentAllowed()) camera.launch(null)},onMic={if(privateAttachmentAllowed()) toggleRecording()},
            onSticker={stickerOpen=!stickerOpen},stickerOpen=stickerOpen,onStickerPick={input+=it;stickerOpen=false},
            onReply={replyingRoomMessage=it;editingRoomMessage=null},onEdit={editingRoomMessage=it;replyingRoomMessage=null;input=it.body},onDelete={deleteRoomMessage=it},onForward={forwardRoomMessage=it},onCancelReply={replyingRoomMessage=null;editingRoomMessage=null;input=""},onOpenImage={imagePreview=it},onOpenFile={filePreview=it},
            onSend={
                val body=input.trim();val target=currentRoom
                if(body.isBlank()||target==null||!target.canSend("text"))return@RoomConversationView
                input="";val reply=replyingRoomMessage;val edit=editingRoomMessage;replyingRoomMessage=null;editingRoomMessage=null
                val localId="local-"+System.nanoTime()
                val optimistic=if(edit==null)SocialRoomMessage(localId,target.id,session.userId,"","student",null,null,false,null,body,"text",null,null,reply?.id,chatNowIso(),replyBody=reply?.body)else null
                if(optimistic!=null)roomMessages=(roomMessages+optimistic).sortedBy{it.createdAt}
                scope.launch{
                    val r=withContext(Dispatchers.IO){if(edit!=null)api.editSocialRoomMessage(session,edit.id,body).map{edit.id} else api.sendSocialRoomMessage(session,target.id,body,"text",replyTo=reply?.id)}
                    r.onSuccess{confirmedId->if(currentRoom?.id==target.id){
                        val withoutLocal=roomMessages.filterNot{it.id==localId}
                        roomMessages=if(optimistic!=null&&withoutLocal.none{it.id==confirmedId})(withoutLocal+optimistic.copy(id=confirmedId)).sortedBy{it.createdAt}else withoutLocal
                        loadRoomMessages(target,true)
                    }}.onFailure{if(currentRoom?.id==target.id){
                        roomMessages=roomMessages.filterNot{it.id==localId}
                        if(it is java.io.IOException){error="تعذر تأكيد وصول الرسالة. تحقق قبل إعادة الإرسال.";loadRoomMessages(target,true)}
                        else{if(input.isBlank())input=body;error=it.message}
                    }}
                }
            }
        )
        else -> MessagesHomeList(
            tab=tab,onTab={tab=it},userId=session.userId,conversations=conversations,followers=followers,rooms=rooms,busy=cacheHydrating||(if(tab==0)conversationsLoading else roomsLoading),error=error ?: (if(tab==0)conversationsError else roomsError),
            onRefresh={if(tab==0){loadConversations();loadFollowers()}else loadRooms(requireFresh=true)},onNewDirect={newDirectError=null;newDirectOpen=true},onCreateRoom={createRoomError=null;createRoomQuote=null;createRoomQuoteLoading=true;createRoomOpen=true},
            onOpenConversation=::openDirect,onDeleteConversation={deleteConversation=it},
            onOpenRoom=::openRoom,onOpenProfile=onOpenProfile
        )
    }
}

@Composable
private fun CompactChatSearch(value:String,onValueChange:(String)->Unit,hint:String,modifier:Modifier=Modifier){
    Surface(modifier.fillMaxWidth().height(44.dp),shape=RoundedCornerShape(14.dp),color=ChatSoft){
        Row(Modifier.fillMaxSize().padding(horizontal=12.dp),verticalAlignment=Alignment.CenterVertically){
            Icon(Icons.Rounded.Search,"بحث",modifier=Modifier.size(19.dp),tint=ChatMuted)
            Spacer(Modifier.width(8.dp))
            BasicTextField(value=value,onValueChange=onValueChange,singleLine=true,
                modifier=Modifier.weight(1f),textStyle=MaterialTheme.typography.bodyMedium.copy(color=ChatOnSoft),
                cursorBrush=SolidColor(ChatAccent),decorationBox={inner->
                    Box{if(value.isEmpty())Text(hint,style=MaterialTheme.typography.bodyMedium,color=ChatMuted);inner()}
                })
            if(value.isNotEmpty())IconButton(onClick={onValueChange("")},modifier=Modifier.size(40.dp)){Icon(Icons.Rounded.Close,"مسح",modifier=Modifier.size(18.dp))}
        }
    }
}

@Composable
private fun NewDirectChatScreen(api:SupabaseApi,session:StudentSession,followers:List<MessageContact>,busy:Boolean,error:String?,onBack:()->Unit,onSelect:(ProfileSearchItem)->Unit){
    var query by remember { mutableStateOf("") }
    var rows by remember { mutableStateOf<List<ProfileSearchItem>>(emptyList()) }
    var searching by remember { mutableStateOf(false) }
    var searchError by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(session.userId,query){
        rows=emptyList();searchError=null
        if(query.trim().length<2){searching=false;return@LaunchedEffect}
        searching=true
        try{
            delay(300)
            withContext(Dispatchers.IO){api.searchProfiles(session,query.trim())}
                .onSuccess{rows=it.filter{p->p.id.isNotBlank()&&p.id!=session.userId}.distinctBy{p->p.id}}
                .onFailure{searchError=chatLoadError(it)}
        }finally{searching=false}
    }
    val visible=if(query.isBlank())followers.filter{it.id!=session.userId}.map{ProfileSearchItem(it.id,it.fullName,it.username,"student",it.avatarUrl,it.isVerified,it.verificationColor,it.profileFrameUrl)} else rows
    Column(Modifier.fillMaxSize().background(ChatBg).imePadding()){
        Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically){
            IconButton(onClick=onBack,enabled=!busy){Icon(Icons.Rounded.ArrowBack,"رجوع")}
            Text("محادثة جديدة",Modifier.weight(1f),style=MaterialTheme.typography.titleLarge,fontWeight=FontWeight.Bold)
        }
        CompactChatSearch(query,{query=it.take(80)},"ابحث عن اسم أو اسم مستخدم",Modifier.padding(12.dp))
        if(searching||busy)LinearProgressIndicator(Modifier.fillMaxWidth())
        (error?:searchError)?.let{Text(it,Modifier.padding(12.dp),color=MaterialTheme.colorScheme.error)}
        LazyColumn(Modifier.weight(1f)){
            items(visible,key={it.id}){person->
                ListItem(modifier=Modifier.clickable(enabled=!busy){onSelect(person)},
                    headlineContent={StudentName(person.fullName,person.isVerified,person.verificationColor)},
                    supportingContent={Text("@"+person.username)},
                    leadingContent={StudentAvatar(person.fullName,person.avatarUrl,person.profileFrameUrl,44.dp)})
                HorizontalDivider(color=ChatBorder)
            }
            if(!searching&&!busy&&visible.isEmpty()&&query.length>=2&&searchError==null)item{Text("لا توجد نتائج.",Modifier.padding(12.dp),color=ChatMuted)}
        }
    }
}

@Composable
private fun MessagesHomeList(
    tab:Int,onTab:(Int)->Unit,userId:String,conversations:List<ConversationItem>,followers:List<MessageContact>,rooms:List<SocialRoomItem>,busy:Boolean,error:String?,
    onRefresh:()->Unit,onNewDirect:()->Unit,onCreateRoom:()->Unit,onOpenConversation:(ConversationItem)->Unit,onDeleteConversation:(ConversationItem)->Unit,onOpenRoom:(SocialRoomItem)->Unit,onOpenProfile:(String)->Unit
) {
    var query by remember { mutableStateOf("") }
    var swipedConversationId by remember { mutableStateOf<String?>(null) }
    var pinnedIds by remember { mutableStateOf<Set<String>>(emptySet()) }
    var mutedIds by remember { mutableStateOf<Set<String>>(emptySet()) }
    val visibleConversations=remember(conversations,query,pinnedIds){
        conversations.filter{query.isBlank()||it.title.contains(query,true)||it.lastMessage.contains(query,true)}.sortedByDescending{it.id in pinnedIds}
    }
    val visibleRooms=remember(rooms,query){rooms.filter{query.isBlank()||it.name.contains(query,true)||it.description.contains(query,true)||it.username.orEmpty().contains(query,true)}}
    Column(Modifier.fillMaxSize().background(ChatBg)) {
        Row(Modifier.fillMaxWidth().padding(horizontal=10.dp,vertical=3.dp),verticalAlignment=Alignment.CenterVertically){
            Text("الرسائل",Modifier.weight(1f),style=MaterialTheme.typography.titleLarge,fontWeight=FontWeight.Bold,color=ChatText)
            IconButton(onClick=onRefresh){Icon(Icons.Rounded.Refresh,"تحديث")}
            IconButton(onClick={if(tab==0)onNewDirect()else onCreateRoom()}){Icon(Icons.Rounded.Add,if(tab==0)"محادثة جديدة" else "إنشاء مجموعة أو قناة",tint=ChatAccent)}
        }
        CompactChatSearch(query,{query=it.take(80)},if(tab==0)"بحث في المحادثات" else "بحث في القنوات والمجموعات",Modifier.padding(horizontal=12.dp))
        Row(Modifier.fillMaxWidth().padding(horizontal=12.dp),horizontalArrangement=Arrangement.spacedBy(8.dp)){
            TextButton(onClick={onTab(0)},modifier=Modifier.weight(1f)){Text("المحادثات",color=if(tab==0)ChatAccent else ChatMuted,fontWeight=if(tab==0)FontWeight.Bold else FontWeight.Normal)}
            TextButton(onClick={onTab(1)},modifier=Modifier.weight(1f)){Text("القنوات والمجموعات",color=if(tab==1)ChatAccent else ChatMuted,fontWeight=if(tab==1)FontWeight.Bold else FontWeight.Normal)}
        }
        HorizontalDivider(color=ChatBorder)
        if(busy && ((tab==0&&conversations.isEmpty())||(tab==1&&rooms.isEmpty()))) LinearProgressIndicator(Modifier.fillMaxWidth())
        error?.let { Text(it,Modifier.padding(12.dp),color=if(it.startsWith("تم"))ChatSuccess else MaterialTheme.colorScheme.error,fontWeight=FontWeight.Bold,fontSize=12.sp) }
        if(tab==0) {
            Column(Modifier.fillMaxSize()) {
            LazyColumn(Modifier.fillMaxSize(),contentPadding=PaddingValues(horizontal=8.dp,vertical=4.dp),verticalArrangement=Arrangement.spacedBy(0.dp)) {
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
                        }.background(ChatSurface).combinedClickable(onClick={ if (swipedConversationId == conv.id) swipedConversationId = null else onOpenConversation(conv) },onLongClick={swipedConversationId=conv.id}).padding(horizontal=12.dp,vertical=12.dp),verticalAlignment=Alignment.CenterVertically) {
                        Box {
                            Box(Modifier.clickable { conv.otherUserId?.let(onOpenProfile) }) { StudentAvatar(conv.title,conv.avatarUrl,conv.profileFrameUrl,54.dp) }
                            if (isUserActive(conv.lastActiveAt)) Box(Modifier.align(Alignment.BottomEnd).size(14.dp).background(ChatSuccess,CircleShape).border(2.dp, ChatSurface, CircleShape))
                        }
                        Spacer(Modifier.width(10.dp))
                        Column(Modifier.weight(1f)) {
                            StudentName(conv.title,conv.isVerified,conv.verificationColor)
                            if(conv.lastMessage.isNotBlank()) Text(conv.lastMessage,maxLines=1,color=ChatMuted,fontSize=12.sp)
                        }
                        Column(horizontalAlignment=Alignment.End) {
                            if (conv.lastMessageAt.isNotBlank()) Text(remember(conv.lastMessageAt){prettyTime(conv.lastMessageAt)},fontSize=11.sp,color=ChatMuted)
                            if (conv.lastSenderId == userId) Icon(if(conv.lastReadCount>0) Icons.Rounded.DoneAll else Icons.Rounded.Done,"حالة القراءة",tint=if(conv.lastReadCount>0) ChatAccent else ChatMuted,modifier=Modifier.size(16.dp))
                            if (conv.id in pinnedIds) Icon(Icons.Rounded.PushPin, "مثبت", tint = ChatAccent, modifier = Modifier.size(14.dp))
                            if(conv.unreadCount>0 && conv.id !in mutedIds) Surface(shape=CircleShape,color=ChatAccent){Text(conv.unreadCount.toString(),Modifier.padding(horizontal=8.dp,vertical=4.dp),color=ChatOnAccent,fontSize=11.sp,fontWeight=FontWeight.Bold)}
                        }
                    }
                    }
                }
                if(conversations.isEmpty()&&!busy) item { TextButton(onClick=onNewDirect,modifier=Modifier.fillMaxWidth()){Text("ابدأ محادثة جديدة")} }
            }
            }
        } else {
            Column(Modifier.fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize(),contentPadding=PaddingValues(10.dp),verticalArrangement=Arrangement.spacedBy(8.dp)) {
                    items(visibleRooms,key={it.id}) { room ->
                        Surface(Modifier.fillMaxWidth().clickable{onOpenRoom(room)},color=ChatSurface) {
                            Row(Modifier.padding(12.dp),verticalAlignment=Alignment.CenterVertically) {
                                if(!room.avatarUrl.isNullOrBlank()) AsyncImage(room.avatarUrl,"صورة",Modifier.size(50.dp).clip(CircleShape),contentScale=ContentScale.Crop) else Surface(Modifier.size(50.dp),shape=CircleShape,color=ChatSoft,contentColor=ChatOnSoft){Box(contentAlignment=Alignment.Center){Icon(if(room.kind=="channel")Icons.Rounded.Campaign else Icons.Rounded.Groups,null,tint=ChatOnSoft)}}
                                Spacer(Modifier.width(10.dp));Column(Modifier.weight(1f)){Text(room.name,fontWeight=FontWeight.Bold,maxLines=1,overflow=TextOverflow.Ellipsis,color=ChatText);Text(listOfNotNull(if(room.kind=="channel")"قناة" else "مجموعة",room.username?.let{"@$it"},room.memberRole).joinToString(" • "),color=ChatMuted,fontSize=11.sp);if(room.lastMessage.isNotBlank())Text(room.lastMessage,maxLines=1,color=ChatMuted,fontSize=12.sp)else if(room.description.isNotBlank())Text(room.description,maxLines=1,color=ChatMuted,fontSize=11.sp)}
                                Column(horizontalAlignment=Alignment.End){room.lastMessageAt?.let{Text(prettyTime(it),fontSize=10.sp,color=ChatMuted)};if(room.lastSenderId==userId)Icon(if(room.lastReadCount>0)Icons.Rounded.DoneAll else Icons.Rounded.Done,"حالة القراءة",tint=if(room.lastReadCount>0)ChatAccent else ChatMuted,modifier=Modifier.size(15.dp));if(room.unreadCount>0)Surface(shape=CircleShape,color=ChatAccent){Text(room.unreadCount.toString(),Modifier.padding(horizontal=8.dp,vertical=4.dp),fontSize=11.sp,color=ChatOnAccent)}}
                            }
                        }
                    }
                    if(rooms.isEmpty()&&!busy) item{TextButton(onClick=onCreateRoom,modifier=Modifier.fillMaxWidth()){Text("إنشاء مجموعة أو قناة")}}
                }
            }
        }
    }
}

/** Screen-scoped reaction cache; scrolling/recomposition never fans out per-message GETs. */
private class ChatReactionController(
    private val api:SupabaseApi,private val session:StudentSession,private val kind:String,private val threadId:String
){
    val summaries=mutableStateMapOf<String,ChatReactionSummary>()
    private val pending=mutableSetOf<String>()
    var error by mutableStateOf<String?>(null)
        private set

    suspend fun loadMissing(ids:List<String>){
        ids.filter{!it.startsWith("local-")&&it !in summaries}.distinct().chunked(40).forEach{batch->
            val result=withContext(Dispatchers.IO){api.chatReactionSummaries(session,kind,threadId,batch)}
            result.onSuccess{rows->rows.forEach{(id,row)->if(id !in pending&&id !in summaries)summaries[id]=row}}
        }
    }

    suspend fun toggle(id:String){
        if(id.startsWith("local-")||!pending.add(id))return
        try{
            val before=summaries[id] ?: withContext(Dispatchers.IO){
                api.chatReactionSummaries(session,kind,threadId,listOf(id)).getOrThrow()[id]
            } ?: kotlin.error("التفاعل غير متاح لهذه الرسالة.")
            val next=if(before.mine=="❤️")null else "❤️"
            withContext(Dispatchers.IO){
                if(kind=="direct")api.setMessageReaction(session,id,next).getOrThrow()
                else api.setRoomMessageReaction(session,id,next).getOrThrow()
            }
            val count=(before.count+if(next==null)-1 else if(before.mine==null)1 else 0).coerceAtLeast(0)
            summaries[id]=ChatReactionSummary(next,count)
            error=null
            val fresh=withContext(Dispatchers.IO){api.chatReactionSummaries(session,kind,threadId,listOf(id))}
            fresh.getOrNull()?.get(id)?.let{summaries[id]=it}
        }catch(cancel:kotlinx.coroutines.CancellationException){throw cancel}
        catch(failure:Exception){error="تعذر تحديث التفاعل. أعد المحاولة."}
        finally{pending.remove(id)}
    }
}

@Composable private fun rememberChatReactions(api:SupabaseApi,session:StudentSession,kind:String,id:String,ids:List<String>):ChatReactionController{
    val state=remember(api,session.userId,session.accessToken,kind,id){ChatReactionController(api,session,kind,id)}
    LaunchedEffect(state,ids){state.loadMissing(ids)}
    return state
}

@Composable private fun DirectConversationView(
    api:SupabaseApi, conv:ConversationItem,messages:List<MessageItem>,session:StudentSession,input:String,onInput:(String)->Unit,busy:Boolean,error:String?,loadError:String?,onRetry:()->Unit,typing:Boolean,listState:androidx.compose.foundation.lazy.LazyListState,loadingOlder:Boolean,canLoadOlder:Boolean,onLoadOlder:()->Unit,
    replying:MessageItem?,editing:MessageItem?,recording:Boolean,pendingAttachment:PendingAttachmentUi?,onBack:()->Unit,onProfile:()->Unit,onOpenReel:(String)->Unit,onOpenImage:(String)->Unit,onOpenFile:(ChatAttachment)->Unit,
    onAttach:()->Unit,onCamera:()->Unit,onMic:()->Unit,onSticker:()->Unit,stickerOpen:Boolean,onStickerPick:(String)->Unit,
    onReply:(MessageItem)->Unit,onForward:(MessageItem)->Unit,onEdit:(MessageItem)->Unit,onDelete:(MessageItem)->Unit,onCancelAction:()->Unit,onSend:()->Unit,onPin:(MessageItem)->Unit
) {
    val scrollScope=rememberCoroutineScope()
    val ids=remember(messages){messages.filterNot{it.id.startsWith("local-")}.map{it.id}}
    val reactions=rememberChatReactions(api,session,"direct",conv.id,ids)
    val messageById=remember(messages){messages.associateBy{it.id}}
    val roomBg=ChatBg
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
        loadError?.let{ChatRetryBanner(it,onRetry)}
        reactions.error?.let{Text(it,Modifier.padding(horizontal=12.dp),color=MaterialTheme.colorScheme.error,fontSize=11.sp)}
        LazyColumn(state=listState,modifier=Modifier.weight(1f),contentPadding=PaddingValues(10.dp),verticalArrangement=Arrangement.spacedBy(7.dp)) {
            if(messages.isNotEmpty() && canLoadOlder) item(key="older-direct") { OlderMessagesControl(loadingOlder,onLoadOlder) }
            itemsIndexed(messages,key={_, it -> it.id}) { index, m ->
                val previous = messages.getOrNull(index - 1)
                val showDay=remember(previous?.createdAt,m.createdAt){previous==null||messageDayKey(previous.createdAt)!=messageDayKey(m.createdAt)}
                if(showDay){
                    MessageDayDivider(m.createdAt)
                }
                val mine=m.senderId==session.userId
                val replied=m.replyTo?.let{messageById[it]}
                MessageBubble(api,session,m,mine,replied,reactions.summaries[m.id],{scrollScope.launch{reactions.toggle(m.id)}},
                    onOpenReel,onOpenImage,onOpenFile,onReply,onForward,onEdit,onDelete,if(conv.kind=="direct"||conv.myRole in setOf("admin","owner")) onPin else null)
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
    api:SupabaseApi,room:SocialRoomItem,messages:List<SocialRoomMessage>,session:StudentSession,input:String,onInput:(String)->Unit,busy:Boolean,error:String?,loadError:String?,onRetry:()->Unit,typingNames:List<String>,listState:androidx.compose.foundation.lazy.LazyListState,loadingOlder:Boolean,canLoadOlder:Boolean,onLoadOlder:()->Unit,
    replying:SocialRoomMessage?,editing:SocialRoomMessage?,recording:Boolean,pendingAttachment:PendingAttachmentUi?,onBack:()->Unit,onPinned:()->Unit,onPin:(SocialRoomMessage?)->Unit,onAddMember:()->Unit,onManage:()->Unit,onAttach:()->Unit,onCamera:()->Unit,onMic:()->Unit,onSticker:()->Unit,stickerOpen:Boolean,onStickerPick:(String)->Unit,
    onReply:(SocialRoomMessage)->Unit,onEdit:(SocialRoomMessage)->Unit,onDelete:(SocialRoomMessage)->Unit,onForward:(SocialRoomMessage)->Unit,onCancelReply:()->Unit,onOpenImage:(String)->Unit,onOpenFile:(ChatAttachment)->Unit,onSend:()->Unit
) {
    val scrollScope=rememberCoroutineScope()
    val ids=remember(messages){messages.filterNot{it.id.startsWith("local-")}.map{it.id}}
    val reactions=rememberChatReactions(api,session,"room",room.id,ids)
    val messageById=remember(messages){messages.associateBy{it.id}}
    val cfg = LocalNativeRemoteConfig.current
    val roomBg = ChatBg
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
        loadError?.let{ChatRetryBanner(it,onRetry)}
        reactions.error?.let{Text(it,Modifier.padding(horizontal=12.dp),color=MaterialTheme.colorScheme.error,fontSize=11.sp)}
        LazyColumn(state=listState,modifier=Modifier.weight(1f),contentPadding=PaddingValues(10.dp),verticalArrangement=Arrangement.spacedBy(5.dp)){
            if(messages.isNotEmpty() && canLoadOlder) item(key="older-room") { OlderMessagesControl(loadingOlder,onLoadOlder) }
            items(messages,key={it.id}){m->RoomMessageLine(api,session,m,m.senderId==session.userId,room.canManage,m.replyTo?.let{messageById[it]},reactions.summaries[m.id],{scrollScope.launch{reactions.toggle(m.id)}},onOpenImage,onOpenFile,onReply,onForward,onEdit,onDelete,onPin)}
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
    summary:ChatReactionSummary?,onToggleReaction:()->Unit,onOpenImage:(String)->Unit,onOpenFile:(ChatAttachment)->Unit,onReply:(SocialRoomMessage)->Unit,
    onForward:(SocialRoomMessage)->Unit,onEdit:(SocialRoomMessage)->Unit,onDelete:(SocialRoomMessage)->Unit,onPin:(SocialRoomMessage?)->Unit
){
    val cfg = LocalNativeRemoteConfig.current
    val bubbleColors=chatBubbleColors(mine)
    val bodyColor=bubbleColors.text
    val metaColor=bubbleColors.meta
    val bubbleRadius=StudentDimens.CardRadius
    val bubbleMaxWidth = cfg.int("messages.room_bubble_max_width_dp", 330, 220, 380).dp
    val reaction=summary?.mine
    val reactionCount=summary?.count ?: 0
    var actionsOpen by remember(m.id){mutableStateOf(false)}
    var reportOpen by remember(m.id){mutableStateOf(false)}
    if(reportOpen) StudentContentReportDialog(api,session,"group_message",m.id){reportOpen=false}
    Row(Modifier.fillMaxWidth(),horizontalArrangement=if(mine)Arrangement.Start else Arrangement.End){
        Column(Modifier.widthIn(max=330.dp),horizontalAlignment=if(mine)Alignment.Start else Alignment.End){
            Column(Modifier.widthIn(max=bubbleMaxWidth)){
                if(!mine)Row(Modifier.padding(horizontal=6.dp,vertical=2.dp),verticalAlignment=Alignment.CenterVertically){
                    StudentAvatar(m.senderName,m.senderAvatarUrl,m.senderFrameUrl,25.dp)
                    Spacer(Modifier.width(5.dp));StudentName(m.senderName,m.senderVerified,m.senderVerificationColor)
                    Spacer(Modifier.width(5.dp));RolePill(m.senderRole)
                }
                Surface(
                    modifier=Modifier.swipeToChatReply(m.id) { if(!m.id.startsWith("local-"))onReply(m) }.combinedClickable(enabled=!m.id.startsWith("local-"),onClick={actionsOpen=!actionsOpen},onLongClick={actionsOpen=!actionsOpen}),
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
                            Text(remember(m.createdAt){prettyTime(m.createdAt)},fontSize=11.sp,color=metaColor)
                            if(reactionCount>0){Spacer(Modifier.width(5.dp));Text("${reaction?:"♡"} $reactionCount",fontSize=9.sp,color=metaColor)}
                            m.readCount?.let{count->if(mine){Spacer(Modifier.width(4.dp));Icon(if(count>0)Icons.Rounded.DoneAll else Icons.Rounded.Done,"حالة القراءة",tint=if(count>0)bubbleColors.read else metaColor,modifier=Modifier.size(14.dp))}}
                        }
                    }
                }
            }
            if(actionsOpen&&!m.id.startsWith("local-"))Column(Modifier.widthIn(max=260.dp).background(ChatSurface,MaterialTheme.shapes.medium)){
                DropdownMenuItem(text={Text("رد")},leadingIcon={Icon(Icons.Rounded.Reply,null)},onClick={actionsOpen=false;onReply(m)})
                DropdownMenuItem(text={Text(if(reaction=="❤️")"إزالة التفاعل" else "تفاعل")},leadingIcon={Icon(Icons.Rounded.FavoriteBorder,null)},onClick={
                    actionsOpen=false
                    onToggleReaction()
                })
                DropdownMenuItem(text={Text("مشاركة")},leadingIcon={Icon(Icons.Rounded.Send,null)},onClick={actionsOpen=false;onForward(m)})
                if(canModerate) DropdownMenuItem(text={Text("تثبيت الرسالة")},leadingIcon={Icon(Icons.Rounded.PushPin,null)},onClick={actionsOpen=false;onPin(m)})
                if(mine&&m.messageType=="text") DropdownMenuItem(text={Text("تعديل")},leadingIcon={Icon(Icons.Rounded.Edit,null)},onClick={actionsOpen=false;onEdit(m)})
                if(!mine) DropdownMenuItem(text={Text("إبلاغ")},leadingIcon={Icon(Icons.Rounded.Flag,null)},onClick={actionsOpen=false;reportOpen=true})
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
        }
    }
}

@Composable private fun MessageBubble(
    api:SupabaseApi,session:StudentSession,m:MessageItem,mine:Boolean,replied:MessageItem?,
    summary:ChatReactionSummary?,onToggleReaction:()->Unit,onOpenReel:(String)->Unit,onOpenImage:(String)->Unit,onOpenFile:(ChatAttachment)->Unit,
    onReply:(MessageItem)->Unit,onForward:(MessageItem)->Unit,onEdit:(MessageItem)->Unit,onDelete:(MessageItem)->Unit,onPin:((MessageItem)->Unit)?
){
    val featureManager=LocalStudentFeatureManager.current
    val linkedReelId=remember(m.messageType,m.fileName,m.body){messageReelId(m)}
    var reelGateOpen by remember(m.id) { mutableStateOf(false) }
    val bubbleColors=chatBubbleColors(mine)
    val bubbleText=bubbleColors.text
    val metaColor=bubbleColors.meta
    val reaction=summary?.mine
    val reactionCount=summary?.count ?: 0
    var actionsOpen by remember(m.id){mutableStateOf(false)}
    var reportOpen by remember(m.id){mutableStateOf(false)}
    if(reportOpen) StudentContentReportDialog(api,session,"direct_message",m.id){reportOpen=false}
    if(reelGateOpen&&featureManager!=null)StudentFeatureGateDialog(featureManager,StudentFeature.REELS,onDismiss={reelGateOpen=false},onAvailable={reelGateOpen=false;if(linkedReelId.isNotBlank())onOpenReel(linkedReelId)})

    Row(Modifier.fillMaxWidth(),horizontalArrangement=if(mine)Arrangement.Start else Arrangement.End){
        Column(Modifier.widthIn(max=330.dp),horizontalAlignment=if(mine)Alignment.Start else Alignment.End){
            Surface(
                modifier = Modifier.widthIn(max=330.dp).swipeToChatReply(m.id) { if(m.deletedAt==null && !m.id.startsWith("local-"))onReply(m) }.combinedClickable(enabled=m.deletedAt==null && !m.id.startsWith("local-"),onClick={actionsOpen=!actionsOpen},onLongClick={actionsOpen=!actionsOpen}),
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
                    Text(remember(m.createdAt){prettyTime(m.createdAt)}+(if(m.editedAt!=null)" • معدّلة" else ""),fontSize=11.sp,color=metaColor)
                    if(reactionCount>0){Spacer(Modifier.width(5.dp));Text("${reaction?:"♡"} $reactionCount",fontSize=10.sp,color=metaColor)}
                    if(mine){Spacer(Modifier.width(3.dp));Icon(if(m.id.startsWith("local-")) Icons.Rounded.Schedule else if(m.readCount>0)Icons.Rounded.DoneAll else Icons.Rounded.Done,null,tint=if(m.readCount>0)bubbleColors.read else metaColor,modifier=Modifier.size(15.dp))}
                }
            }
            }
            if(actionsOpen&&!m.id.startsWith("local-"))Column(Modifier.widthIn(max=260.dp).background(ChatSurface,MaterialTheme.shapes.medium)){
                DropdownMenuItem(text={Text("رد")},leadingIcon={Icon(Icons.Rounded.Reply,null)},onClick={actionsOpen=false;onReply(m)})
                DropdownMenuItem(text={Text(if(reaction=="❤️")"إزالة التفاعل" else "تفاعل")},leadingIcon={Icon(Icons.Rounded.FavoriteBorder,null)},onClick={
                    actionsOpen=false
                    onToggleReaction()
                })
                DropdownMenuItem(text={Text("مشاركة")},leadingIcon={Icon(Icons.Rounded.Send,null)},onClick={actionsOpen=false;onForward(m)})
                if(onPin!=null) DropdownMenuItem(text={Text("تثبيت الرسالة")},leadingIcon={Icon(Icons.Rounded.PushPin,null)},onClick={actionsOpen=false;onPin(m)})
                if(mine&&m.messageType=="text") DropdownMenuItem(text={Text("تعديل")},leadingIcon={Icon(Icons.Rounded.Edit,null)},onClick={actionsOpen=false;onEdit(m)})
                if(!mine && m.deletedAt==null && !m.id.startsWith("local-")) DropdownMenuItem(text={Text("إبلاغ")},leadingIcon={Icon(Icons.Rounded.Flag,null)},onClick={actionsOpen=false;reportOpen=true})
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

/** A normal page, not a dialog/window: avoids competing IME and dialog measurement on mobile. */
@Composable private fun CreateRoomScreen(
    busy:Boolean,error:String?,quote:Pair<StudentProfile,SocialRoomSettings>?,quoteLoading:Boolean,
    diamondsAvailable:Boolean,onRefreshQuote:()->Unit,onDismiss:()->Unit,onCreate:(String,String,String,Int)->Unit
) {
    var kind by remember { mutableStateOf("group") }
    var name by remember { mutableStateOf("") }
    var desc by remember { mutableStateOf("") }
    var confirmedPrice by remember { mutableStateOf<Int?>(null) }
    val own=quote?.first
    val settings=quote?.second
    val admin=own?.role?.equals("admin",ignoreCase=true)==true
    val price=settings?.let{if(admin)0 else if(kind=="group")it.groupPriceDiamonds else it.channelPriceDiamonds}
    val eligible=own!=null&&canCreateSocialChat(price,own.isVerified,admin,diamondsAvailable)
    val label=if(kind=="group")"المجموعة" else "القناة"
    val canSubmit=!busy&&!quoteLoading&&eligible&&price!=null&&name.trim().length in 2..100
    val confirming=price!=null&&price>0&&confirmedPrice==price
    LaunchedEffect(quoteLoading,price) { if(quoteLoading||confirmedPrice!=price)confirmedPrice=null }
    Column(Modifier.fillMaxSize().background(ChatBg).imePadding()) {
        Row(Modifier.fillMaxWidth().padding(horizontal=8.dp,vertical=8.dp),verticalAlignment=Alignment.CenterVertically) {
            IconButton(onClick=onDismiss,enabled=!busy){Icon(Icons.Rounded.ArrowBack,"رجوع")}
            Text("إنشاء مجموعة أو قناة",Modifier.weight(1f),style=MaterialTheme.typography.titleLarge,fontWeight=FontWeight.Bold)
        }
        HorizontalDivider(color=ChatBorder)
        LazyColumn(Modifier.weight(1f).fillMaxWidth(),contentPadding=PaddingValues(16.dp),verticalArrangement=Arrangement.spacedBy(14.dp)) {
            item {
                Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.spacedBy(8.dp)){
                    FilterChip(selected=kind=="group",onClick={kind="group";confirmedPrice=null},label={Text("مجموعة")},enabled=!busy,modifier=Modifier.weight(1f))
                    FilterChip(selected=kind=="channel",onClick={kind="channel";confirmedPrice=null},label={Text("قناة")},enabled=!busy,modifier=Modifier.weight(1f))
                }
            }
            item { OutlinedTextField(name,{name=it.take(100);confirmedPrice=null},label={Text("الاسم")},modifier=Modifier.fillMaxWidth(),enabled=!busy,singleLine=true) }
            item { OutlinedTextField(desc,{desc=it.take(1000);confirmedPrice=null},label={Text("الوصف (اختياري)")},modifier=Modifier.fillMaxWidth(),minLines=2,maxLines=5,enabled=!busy) }
            item {
                when {
                    quoteLoading -> Row(verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(8.dp)){CircularProgressIndicator(Modifier.size(16.dp),strokeWidth=2.dp);Text("جارٍ التحقق من السعر…")}
                    quote==null -> TextButton(onClick=onRefreshQuote,enabled=!busy){Text("إعادة تحميل السعر")}
                    price==0 -> Text("الإنشاء مجاني.",color=ChatMuted)
                    own?.isVerified!=true&&!admin -> Text("التوثيق مطلوب للإنشاء المدفوع.",color=MaterialTheme.colorScheme.error)
                    !diamondsAvailable -> Text("الإنشاء المدفوع غير متاح حاليًا.",color=ChatMuted)
                    !eligible -> Text("تعذر التحقق من صلاحية الإنشاء.",color=MaterialTheme.colorScheme.error)
                    else -> Text("السعر: $price ألماسة.",color=ChatMuted)
                }
            }
            error?.let { reason -> item { Text(reason,color=MaterialTheme.colorScheme.error,fontSize=13.sp) } }
            if(confirming) item {
                Text("سيُخصم $price ألماسة لإنشاء $label. أكّد فقط إذا وافقت على السعر.",color=MaterialTheme.colorScheme.error)
                TextButton(onClick={confirmedPrice=null},enabled=!busy){Text("مراجعة")}
            }
            item {
                Button(
                    onClick={
                        if(canSubmit && price!=null){
                            if(price>0&&!confirming)confirmedPrice=price
                            else {confirmedPrice=null;onCreate(kind,name.trim(),desc.trim(),price)}
                        }
                    },enabled=canSubmit,modifier=Modifier.fillMaxWidth()
                ){
                    if(busy){CircularProgressIndicator(Modifier.size(18.dp),strokeWidth=2.dp);Spacer(Modifier.width(8.dp));Text("جارٍ الإنشاء…")}
                    else Text(if(confirming)"تأكيد خصم $price ألماسة" else if(price!=null&&price>0)"متابعة" else "إنشاء $label")
                }
            }
        }
    }
}
@Composable private fun RoomManageDialog(
    room:SocialRoomItem,members:List<SocialRoomMember>,busy:Boolean,error:String?,onDismiss:()->Unit,onRefreshMembers:()->Unit,onPickAvatar:()->Unit,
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
        BackHandler { if(!busy)confirmAction=null }
        Column(Modifier.fillMaxSize().background(ChatBg).padding(18.dp),verticalArrangement=Arrangement.spacedBy(14.dp)){
            Text(title,style=MaterialTheme.typography.titleLarge,fontWeight=FontWeight.Bold)
            Text(body)
            Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.spacedBy(8.dp)){
                OutlinedButton(onClick={confirmAction=null},enabled=!busy,modifier=Modifier.weight(1f)){Text("إلغاء")}
                Button(enabled=!busy,modifier=Modifier.weight(1f),onClick={
                    val selected=confirmTarget
                    confirmAction=null
                    when(action){"promote"->onSetRole(selected,"admin");"demote"->onSetRole(selected,"member");"remove"->onRemove(selected);else->onTransfer(selected)}
                },colors=if(destructive)ButtonDefaults.buttonColors(containerColor=MaterialTheme.colorScheme.error,contentColor=MaterialTheme.colorScheme.onError) else ButtonDefaults.buttonColors()){Text(confirmLabel)}
            }
        }
        return
    }

    BackHandler { if(!busy)onDismiss() }
    Column(Modifier.fillMaxSize().background(ChatBg).imePadding()){
        Row(Modifier.fillMaxWidth().padding(6.dp),verticalAlignment=Alignment.CenterVertically){
            IconButton(onClick=onDismiss,enabled=!busy){Icon(Icons.Rounded.ArrowBack,"رجوع")}
            Text("إدارة "+if(room.kind=="channel")"القناة" else "المجموعة",Modifier.weight(1f),fontWeight=FontWeight.Bold,style=MaterialTheme.typography.titleLarge)
        }
        HorizontalDivider(color=ChatBorder)
        error?.let{Text(it,Modifier.padding(horizontal=12.dp),color=if(it.startsWith("تم"))ChatSuccess else MaterialTheme.colorScheme.error)}
        LazyColumn(Modifier.weight(1f).fillMaxWidth(),contentPadding=PaddingValues(14.dp),verticalArrangement=Arrangement.spacedBy(8.dp)){
            item{Row(verticalAlignment=Alignment.CenterVertically){if(!room.avatarUrl.isNullOrBlank())AsyncImage(room.avatarUrl,"صورة",Modifier.size(58.dp).clip(CircleShape),contentScale=ContentScale.Crop) else Surface(Modifier.size(58.dp),CircleShape,color=ChatSoft,contentColor=ChatOnSoft){Box(contentAlignment=Alignment.Center){Icon(Icons.Rounded.Groups,null,tint=ChatOnSoft)}};Spacer(Modifier.width(9.dp));OutlinedButton(onClick=onPickAvatar){Text("تغيير الصورة")}}}
            item{OutlinedTextField(name,{name=it.take(100)},label={Text("الاسم")},modifier=Modifier.fillMaxWidth(),singleLine=true)}
            item{OutlinedTextField(username,{username=it.lowercase().filter{c->c.isLetterOrDigit()||c=='_'}.take(30)},label={Text("يوزر القناة/المجموعة")},prefix={Text("@")},modifier=Modifier.fillMaxWidth(),singleLine=true)}
            item{OutlinedTextField(desc,{desc=it.take(1000)},label={Text("الوصف")},modifier=Modifier.fillMaxWidth(),minLines=2)}
            item{Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically){Text("ظاهرة للعامة",Modifier.weight(1f));Switch(isPublic,{isPublic=it})}}
            item{Button(onClick={onSave(name.trim(),username.trim(),desc.trim(),isPublic)},enabled=name.isNotBlank()&&!busy,modifier=Modifier.fillMaxWidth(),colors=ButtonDefaults.buttonColors(containerColor=ChatAccent,contentColor=ChatOnAccent)){Text("حفظ التعديلات")}}
            item { HorizontalDivider(); Text("صلاحيات النشر",fontWeight=FontWeight.Bold) }
            if(room.kind=="channel"){
                item{Text("النشر للمشرفين فقط.",color=ChatMuted)}
            }else{
                item{Row(verticalAlignment=Alignment.CenterVertically){Text("الرسائل النصية",Modifier.weight(1f));Switch(canText,{canText=it},enabled=!busy)}}
                item{Row(verticalAlignment=Alignment.CenterVertically){Text("الصور والفيديو والصوت",Modifier.weight(1f));Switch(canMedia,{canMedia=it},enabled=!busy)}}
                item{Row(verticalAlignment=Alignment.CenterVertically){Text("الملفات",Modifier.weight(1f));Switch(canFiles,{canFiles=it},enabled=!busy)}}
                item{Button(onClick={onPermissions(canText,canMedia,canFiles)},enabled=!busy,modifier=Modifier.fillMaxWidth()){Text("حفظ صلاحيات النشر")}}
            }
            item{HorizontalDivider();Text("الأعضاء والصلاحيات",fontWeight=FontWeight.Black);}
            item{OutlinedTextField(target,{target=it.take(40)},label={Text("@username")},modifier=Modifier.fillMaxWidth(),singleLine=true)}
            if(room.memberRole=="owner") item{Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.spacedBy(5.dp)){OutlinedButton(onClick={confirmTarget=target;confirmAction="promote"},enabled=target.isNotBlank()&&!busy,modifier=Modifier.weight(1f)){Text("مشرف")};OutlinedButton(onClick={confirmTarget=target;confirmAction="demote"},enabled=target.isNotBlank()&&!busy,modifier=Modifier.weight(1f)){Text("عضو")}}}
            item{Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.spacedBy(5.dp)){
                OutlinedButton(onClick={confirmTarget=target;confirmAction="remove"},enabled=target.isNotBlank()&&!busy,modifier=Modifier.weight(1f)){Text("إزالة")}
                if(room.memberRole=="owner") Button(onClick={confirmTarget=target;confirmAction="transfer"},enabled=target.isNotBlank()&&!busy,modifier=Modifier.weight(1f),colors=ButtonDefaults.buttonColors(containerColor=MaterialTheme.colorScheme.error,contentColor=MaterialTheme.colorScheme.onError)){Text("نقل الملكية")}
            }}
            item{TextButton(onClick=onRefreshMembers,modifier=Modifier.fillMaxWidth()){Text("تحديث قائمة الأعضاء")}}
            items(members){m->ListItem(modifier=Modifier.clickable{target=m.username},headlineContent={Row{StudentName(m.fullName,m.isVerified,m.verificationColor);Spacer(Modifier.width(5.dp));RolePill(m.role)}},supportingContent={Text("@${m.username} • ${m.memberRole}")},leadingContent={StudentAvatar(m.fullName,m.avatarUrl,m.profileFrameUrl,38.dp)})}
            item{Spacer(Modifier.height(50.dp))}
        }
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

@Composable private fun ChatRetryBanner(text:String,onRetry:()->Unit){
    Row(Modifier.fillMaxWidth().padding(horizontal=12.dp),verticalAlignment=Alignment.CenterVertically){
        Text(text,Modifier.weight(1f),color=MaterialTheme.colorScheme.error,fontSize=12.sp)
        TextButton(onClick=onRetry){Text("إعادة المحاولة")}
    }
}
private fun chatLoadError(error:Throwable):String=when{
    error is java.io.IOException || error.message.orEmpty().contains("timeout",true) -> "الاتصال بطيء أو غير متاح."
    error.message.orEmpty().contains("permission",true)||error.message.orEmpty().contains("forbidden",true)||error.message.orEmpty().contains("unauthorized",true)->"لا تملك صلاحية الوصول."
    else->"تعذر تحميل البيانات. أعد المحاولة."
}
private fun roleLabel(role:String)=if(role.equals("teacher",true))"مدرس" else "طالب"
private fun friendlyRoomError(msg:String?):String=when{msg.orEmpty().contains("Could not find the function",true) -> "خدمة إنشاء المجموعات بانتظار تفعيل تحديث السيرفر. لم تُخصم ألماس.";msg.orEmpty().contains("room_price_changed",true) -> "تغيّر السعر؛ تأكد من السعر الجديد قبل الإنشاء. لم يتم الخصم.";msg.orEmpty().contains("room_name_required") -> "يجب إدخال اسم من حرفين إلى 100 حرف.";msg.orEmpty().contains("account_blocked") -> "الحساب غير مسموح له بإنشاء مجموعة.";msg.orEmpty().contains("verification_required") -> "يجب توثيق الحساب أولاً لإنشاء مجموعة أو قناة.";msg.orEmpty().contains("insufficient_diamonds") -> "رصيد الألماس غير كافٍ.";else -> msg?:"تعذر إنشاء المجموعة."}

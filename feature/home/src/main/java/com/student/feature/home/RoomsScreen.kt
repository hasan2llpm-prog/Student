package com.student.feature.home

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.*
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.input.PasswordVisualTransformation
import android.provider.OpenableColumns
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import coil.compose.AsyncImage
import com.student.core.data.*
import io.livekit.android.LiveKit
import io.livekit.android.events.RoomEvent
import io.livekit.android.events.collect
import io.livekit.android.room.Room
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun RoomsScreen(
    api: SupabaseApi,
    session: StudentSession,
    onBack: () -> Unit,
    onOpenProfile: (String) -> Unit
) {
    var selected by remember { mutableStateOf<VoiceRoomItem?>(null) }
    var password by remember { mutableStateOf<String?>(null) }
    val active = selected
    if (active != null) {
        key(active.id) {
            VoiceRoomDetailScreen(api, session, active, password, onPasswordUsed={password=null},
                onBack = { selected = null; password = null }, onOpenProfile = onOpenProfile)
        }
    } else {
        VoiceRoomsDiscovery(api, session, onBack = onBack, onOpenRoom = { room, secret -> selected = room; password = secret })
    }
}

@Composable
private fun VoiceRoomsDiscovery(api: SupabaseApi, session: StudentSession, onBack: () -> Unit, onOpenRoom: (VoiceRoomItem,String?) -> Unit) {
    val scope = rememberCoroutineScope()
    var rooms by remember { mutableStateOf<List<VoiceRoomItem>>(emptyList()) }
    var query by remember { mutableStateOf("") }
    var loading by remember { mutableStateOf(true) }
    var showCreate by remember { mutableStateOf(false) }
    var tab by remember { mutableStateOf("discover") }
    var error by remember { mutableStateOf<String?>(null) }
    var invalidation by remember { mutableIntStateOf(0) }
    var lockedRoom by remember { mutableStateOf<VoiceRoomItem?>(null) }
    var password by remember { mutableStateOf("") }

    DisposableEffect(session.userId) {
        val connection=api.observeStudyRooms(session) { scope.launch { invalidation++ } }
        onDispose { connection.close() }
    }
    LaunchedEffect(session.userId) { while(true){delay(8000);invalidation++} }
    LaunchedEffect(query,invalidation) {
        delay(250)
        loading=rooms.isEmpty()
        withContext(Dispatchers.IO){api.voiceRooms(session,query)}
            .onSuccess{rooms=it;error=null}.onFailure{error=friendlyRoomError(it.message)}
        loading=false
    }

    Column(Modifier.fillMaxSize().background(Color(0xFFF8F9FC)).imePadding()) {
        Row(Modifier.fillMaxWidth().padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onBack) { Icon(Icons.Rounded.ArrowBack, "رجوع") }
            Text("غرف الدراسة المباشرة", fontSize = 21.sp, fontWeight = FontWeight.Black, modifier = Modifier.weight(1f))
            FilledTonalIconButton(onClick = { showCreate = true }) { Icon(Icons.Rounded.Add, "إنشاء غرفة") }
        }
        OutlinedTextField(
            value = query, onValueChange = { query = it.take(80) },
            leadingIcon = { Icon(Icons.Rounded.Search, null) },
            placeholder = { Text("بحث") }, singleLine = true,
            modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp)
        )
        Row(Modifier.fillMaxWidth().padding(horizontal=14.dp,vertical=8.dp),horizontalArrangement=Arrangement.spacedBy(7.dp)) {
            FilterChip(selected=tab=="discover",onClick={tab="discover"},label={Text("اكتشاف")})
            FilterChip(selected=tab=="popular",onClick={tab="popular"},label={Text("شائعة")})
            FilterChip(selected=tab=="saved",onClick={tab="saved"},label={Text("غرفي")})
        }
        if (loading) LinearProgressIndicator(Modifier.fillMaxWidth())
        error?.let { Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(14.dp)); TextButton(onClick={invalidation++}){Text("إعادة المحاولة")} }
        val visibleRooms = when(tab){
            "saved" -> rooms.filter{it.isSaved}
            "popular" -> rooms.sortedByDescending{it.memberCount}
            else -> rooms
        }
        LazyColumn(contentPadding = PaddingValues(14.dp, 10.dp, 14.dp, 30.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            items(visibleRooms, key = { it.id }) { room ->
                Card(
                    Modifier.fillMaxWidth().heightIn(min = 100.dp).clickable {
                        if(room.isLocked && room.ownerId!=session.userId){lockedRoom=room;password=""}
                        else onOpenRoom(room,null)
                    },
                    shape = RoundedCornerShape(18.dp), colors = CardDefaults.cardColors(containerColor = Color.White)
                ) {
                    Box(Modifier.fillMaxWidth()) {
                        room.backgroundUrl?.let { AsyncImage(it, null, Modifier.matchParentSize(), contentScale = ContentScale.Crop) }
                        if (room.backgroundUrl != null) Box(Modifier.matchParentSize().background(Color.Black.copy(alpha = .42f)))
                        Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                            StudentAvatar(room.ownerName,room.ownerAvatarUrl,null,52.dp)
                            Spacer(Modifier.width(12.dp))
                            Column(Modifier.weight(1f)) {
                                Text(room.title, fontWeight = FontWeight.Black, fontSize = 18.sp, color = if(room.backgroundUrl==null) StudentText else Color.White)
                                if (room.description.isNotBlank()) Text(room.description, color = if(room.backgroundUrl==null) StudentMuted else Color.White.copy(.82f), maxLines = 1)
                                Text("مباشر • ${room.memberCount}/${room.capacity} • ${if(room.isLocked) "محمية" else "عامة"}", color = if(room.backgroundUrl==null) StudentBlue else Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                            }
                            Icon(if(room.isLocked) Icons.Rounded.Lock else Icons.Rounded.GraphicEq, null, tint = if(room.backgroundUrl==null) StudentBlue else Color.White)
                        }
                    }
                }
            }
            if (!loading && visibleRooms.isEmpty()) item { Text(if(tab=="saved") "لم تحفظ أي غرفة بعد." else "لا توجد غرف.", color = StudentMuted, modifier = Modifier.padding(20.dp)) }
        }
    }
    lockedRoom?.let { room ->
        AlertDialog(modifier=Modifier.imePadding(),onDismissRequest={lockedRoom=null;password=""},title={Text("غرفة محمية")},
            text={OutlinedTextField(password,{password=it.take(64)},label={Text("كلمة مرور الغرفة")},singleLine=true,visualTransformation=PasswordVisualTransformation())},
            confirmButton={Button(enabled=password.isNotEmpty(),onClick={val secret=password;password="";lockedRoom=null;onOpenRoom(room,secret)}){Text("انضمام")}},
            dismissButton={TextButton(onClick={lockedRoom=null;password=""}){Text("إلغاء")}})
    }
    if (showCreate) CreateRoomDialog(api, session, onDismiss = { showCreate = false }, onCreated = { id ->
        showCreate=false
        scope.launch {
            withContext(Dispatchers.IO){api.voiceRooms(session,"")}.onSuccess{
                rooms=it
                val created=it.firstOrNull{room->room.id==id}
                if(created!=null)onOpenRoom(created,null) else {error="تم إنشاء الغرفة، أعد تحميل القائمة.";invalidation++}
            }.onFailure{error="تم إنشاء الغرفة، أعد تحميل القائمة.";invalidation++}
        }
    })
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun CreateRoomDialog(api: SupabaseApi, session: StudentSession, onDismiss: () -> Unit, onCreated: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    var title by remember { mutableStateOf("") }
    var topic by remember { mutableStateOf("") }
    var privateRoom by remember { mutableStateOf(false) }
    var password by remember { mutableStateOf("") }
    var confirm by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    var price by remember { mutableStateOf<Int?>(null) }
    val featureManager=LocalStudentFeatureManager.current
    var showDiamondGate by remember { mutableStateOf(false) }
    LaunchedEffect(session.userId) {
        val result=withContext(Dispatchers.IO) { runCatching {
            val settings=api.voiceRoomSettings(session).getOrThrow()
            val profile=api.profile(session).getOrThrow()
            if(profile.role.lowercase() in setOf("admin","teacher")) 0 else settings.creationPriceDiamonds
        } }
        result.onSuccess{price=it}.onFailure{message=friendlyRoomError(it.message)}
    }
    ModalBottomSheet(onDismissRequest={if(!busy)onDismiss()}) {
        Column(Modifier.fillMaxWidth().imePadding().verticalScroll(rememberScrollState()).padding(horizontal=20.dp,vertical=12.dp),verticalArrangement=Arrangement.spacedBy(12.dp)) {
            Text("إنشاء غرفة دراسة",style=MaterialTheme.typography.headlineSmall,fontWeight=FontWeight.Bold)
            if(confirm) {
                Text("الغرفة تُغلق بعد 4 ساعات كحد أقصى أو عند مغادرة آخر عضو.")
                Text(if(price==0)"الإنشاء مجاني." else "تكلفة الإنشاء: $price ألماسة.")
            } else {
                OutlinedTextField(title,{title=it.take(60)},label={Text("عنوان الغرفة")},singleLine=true,modifier=Modifier.fillMaxWidth())
                OutlinedTextField(topic,{topic=it.take(240)},label={Text("الموضوع الدراسي")},minLines=2,modifier=Modifier.fillMaxWidth())
                Row(horizontalArrangement=Arrangement.spacedBy(8.dp)){
                    FilterChip(!privateRoom,{privateRoom=false;password=""},{Text("عامة")})
                    FilterChip(privateRoom,{privateRoom=true},{Text("محمية بكلمة مرور")})
                }
                if(privateRoom)OutlinedTextField(password,{password=it.take(64)},label={Text("كلمة المرور (8 أحرف على الأقل)")},
                    singleLine=true,visualTransformation=PasswordVisualTransformation(),modifier=Modifier.fillMaxWidth())
                Text(price?.let{if(it==0)"الإنشاء مجاني" else if(featureManager?.isVisible(StudentFeature.DIAMONDS)==false)"إنشاء غرفة مدفوعة غير متاح حاليًا." else "تكلفة الإنشاء: $it ألماسة"} ?: "جارٍ تحميل تكلفة الإنشاء...")
            }
            message?.let{Text(it,color=MaterialTheme.colorScheme.error)}
            Button(enabled=!busy&&price!=null,onClick={
                if(!confirm){
                    if(title.trim().length<3||topic.isBlank())message="اكتب عنوانًا وموضوعًا للغرفة."
                    else if(privateRoom&&(password.length<8||password.toByteArray(Charsets.UTF_8).size>64))message="استخدم كلمة مرور من 8 أحرف على الأقل و64 بايت كحد أقصى."
                    else if((price ?: 0)>0 && featureManager?.isActive(StudentFeature.DIAMONDS)==false){
                        if(featureManager?.isVisible(StudentFeature.DIAMONDS)!=false)showDiamondGate=true else message="إنشاء غرفة مدفوعة غير متاح حاليًا."
                    }else {confirm=true;message=null}
                }else if((price ?: 0)>0 && featureManager?.isActive(StudentFeature.DIAMONDS)==false){confirm=false;message="إنشاء غرفة مدفوعة غير متاح حاليًا."}
                else scope.launch {
                    busy=true
                    withContext(Dispatchers.IO){api.createStudyRoom(session,title,topic,if(privateRoom)password else null,price ?: error("السعر غير متاح."))}
                        .onSuccess{password="";onCreated(it)}.onFailure{message=friendlyRoomError(it.message);confirm=false}
                    busy=false
                }
            },modifier=Modifier.fillMaxWidth()){Text(if(busy)"جارٍ الإنشاء..." else if(confirm)"تأكيد الإنشاء" else "متابعة")}
            TextButton(onClick={if(confirm)confirm=false else onDismiss()},enabled=!busy,modifier=Modifier.fillMaxWidth()){Text("إلغاء")}
            Spacer(Modifier.height(10.dp))
        }
    }
    if(showDiamondGate && featureManager!=null) StudentFeatureGateDialog(featureManager,StudentFeature.DIAMONDS,onDismiss={showDiamondGate=false},onAvailable={showDiamondGate=false})
}

@Composable
private fun VoiceRoomDetailScreen(api: SupabaseApi, session: StudentSession, roomInfo: VoiceRoomItem, password: String?, onPasswordUsed:()->Unit, onBack: () -> Unit, onOpenProfile: (String)->Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val feedState = rememberLazyListState()
    var members by remember { mutableStateOf<List<VoiceRoomMember>>(emptyList()) }
    var gifts by remember { mutableStateOf<List<VoiceRoomGiftPack>>(emptyList()) }
    var feed by remember { mutableStateOf<List<VoiceRoomFeedItem>>(emptyList()) }
    var backgrounds by remember { mutableStateOf<List<VoiceRoomBackground>>(emptyList()) }
    var connected by remember { mutableStateOf(false) }
    var micOn by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    var showGifts by remember { mutableStateOf(false) }
    var showSettings by remember { mutableStateOf(false) }
    var unlockConfirm by remember { mutableStateOf(false) }
    var manageMember by remember { mutableStateOf<VoiceRoomMember?>(null) }
    var pendingMemberAction by remember { mutableStateOf<String?>(null) }
    var unlockedMics by remember(roomInfo.id) { mutableIntStateOf(roomInfo.unlockedMics.coerceIn(5,10)) }
    var saved by remember(roomInfo.id) { mutableStateOf(roomInfo.isSaved) }
    var backgroundUrl by remember(roomInfo.id) { mutableStateOf(roomInfo.backgroundUrl) }
    var chatText by remember { mutableStateOf("") }
    var replyTarget by remember { mutableStateOf<VoiceRoomFeedItem?>(null) }
    var voiceRoom by remember { mutableStateOf<Room?>(null) }
    var liveKitEventsJob by remember { mutableStateOf<Job?>(null) }
    var speakingUserIds by remember { mutableStateOf<Set<String>>(emptySet()) }
    var sessionFeedStart by remember(roomInfo.id) { mutableStateOf("") }
    var diamonds by remember { mutableIntStateOf(0) }
    var joined by remember { mutableStateOf(false) }
    var joining by remember { mutableStateOf(true) }
    var leaving by remember { mutableStateOf(false) }
    var ownerId by remember { mutableStateOf(roomInfo.ownerId) }
    var status by remember { mutableStateOf<StudyRoomStatus?>(null) }
    var refreshNonce by remember { mutableIntStateOf(0) }
    var publishGranted by remember { mutableStateOf(false) }
    var connecting by remember { mutableStateOf(false) }
    var confirmExit by remember { mutableStateOf(false) }
    var confirmEnd by remember { mutableStateOf(false) }
    var showFiles by remember { mutableStateOf(false) }
    var sharedFiles by remember { mutableStateOf<List<StudyRoomFile>>(emptyList()) }
    var fileBusy by remember { mutableStateOf(false) }
    var reader by remember { mutableStateOf<Pair<StudyRoomFile,File>?>(null) }
    val featureManager=LocalStudentFeatureManager.current
    val diamondsVisible=featureManager?.isVisible(StudentFeature.DIAMONDS)!=false
    val diamondsActive=diamondsVisible && featureManager?.isActive(StudentFeature.DIAMONDS)!=false
    val readerVisible=featureManager?.isVisible(StudentFeature.FILE_READER)!=false
    val readerActive=readerVisible && featureManager?.isActive(StudentFeature.FILE_READER)!=false
    var gatedFeature by remember{mutableStateOf<StudentFeature?>(null)}
    var gatedAction by remember{mutableStateOf<(() -> Unit)?>(null)}
    fun gate(feature:StudentFeature,action:()->Unit){
        if(featureManager?.isVisible(feature)==false)return
        if(featureManager?.isActive(feature)==false){gatedFeature=feature;gatedAction=action}
        else action()
    }
    val me = members.firstOrNull { it.userId == session.userId }
    val canManage = joined && me?.roomRole in setOf("owner","moderator")
    val canSpeak = joined && (me?.micState == "speaker" || me?.roomRole in setOf("owner","moderator"))
    val isOwner = joined && ownerId == session.userId

    fun refreshMembers() { refreshNonce++ }
    fun refreshFeed() { refreshNonce++ }
    fun refreshBackgrounds(){ scope.launch { withContext(Dispatchers.IO){api.voiceRoomBackgrounds(session)}.onSuccess{backgrounds=it} } }
    fun refreshWallet(){ if(!diamondsVisible)return;scope.launch { withContext(Dispatchers.IO){api.walletSummary(session)}.onSuccess{diamonds=it.diamonds} } }

    fun disconnectAudio() {
        speakingUserIds=emptySet();micOn=false;connected=false;publishGranted=false
        liveKitEventsJob?.cancel();liveKitEventsJob=null
        voiceRoom?.let { runCatching { it.disconnect() } };voiceRoom=null
    }

    suspend fun connectVoice() {
        if (connected || connecting || !joined) return
        connecting=true
        withContext(Dispatchers.IO){ api.voiceRoomToken(session,roomInfo.id,roomInfo.isStudyRoom) }.onSuccess { token ->
            val lk = LiveKit.create(context.applicationContext)
            try {
                liveKitEventsJob?.cancel()
                liveKitEventsJob = scope.launch {
                    lk.events.collect { event ->
                        if (event is RoomEvent.ActiveSpeakersChanged) {
                            // LiveKit issues pseudonymous u_ + compact UUID identities.
                            speakingUserIds = event.speakers.mapNotNull { speaker ->
                                speaker.identity?.value?.let { raw ->
                                    val value=raw.removePrefix("u_")
                                    if(value.length==32) value.substring(0,8)+"-"+value.substring(8,12)+"-"+value.substring(12,16)+"-"+value.substring(16,20)+"-"+value.substring(20) else value
                                }
                            }.toSet()
                        }
                        if(event is RoomEvent.Disconnected && voiceRoom===lk){connected=false;micOn=false;speakingUserIds=emptySet();voiceRoom=null}
                    }
                }
                voiceRoom=lk
                lk.connect(token.url,token.token)
                connected=true;publishGranted=token.canPublish
            } catch(t:Throwable) {
                runCatching{lk.disconnect()}
                if(voiceRoom===lk)voiceRoom=null
                connected=false;message=friendlyRoomError(t.message)
            }
        }.onFailure { message=friendlyRoomError(it.message) }
        connecting=false
    }

    fun leaveRoomImmediately() {
        if(leaving)return
        leaving=true
        scope.launch {
            if(joined){withContext(Dispatchers.IO){api.leaveStudyRoom(session,roomInfo.id)}}
            joined=false;disconnectAudio();reader?.second?.delete();reader=null;onBack()
        }
    }
    fun requestExit(){if(isOwner&&roomInfo.isStudyRoom)confirmExit=true else leaveRoomImmediately()}
    BackHandler(enabled=reader==null){requestExit()}

    LaunchedEffect(roomInfo.id) {
        joining=true
        val result=withContext(Dispatchers.IO){api.joinStudyRoom(session,roomInfo.id,password)}
        onPasswordUsed()
        joining=false
        if(result.isFailure){message=friendlyRoomError(result.exceptionOrNull()?.message);return@LaunchedEffect}
        joined=true
        withContext(Dispatchers.IO){api.voiceRoomMembers(session,roomInfo.id)}.onSuccess{
            members=it
            sessionFeedStart=it.firstOrNull{member->member.userId==session.userId}?.joinedAt.orEmpty()
        }
        connectVoice();refreshFeed();refreshBackgrounds();refreshWallet()
        if(diamondsVisible)withContext(Dispatchers.IO){api.voiceRoomGiftPacks(session)}.onSuccess{gifts=it}
    }
    DisposableEffect(roomInfo.id,joined) {
        val subscription=if(joined)api.observeStudyRoom(session,roomInfo.id){scope.launch{refreshNonce++}}else null
        onDispose{subscription?.close()}
    }
    LaunchedEffect(joined,refreshNonce) {
        if(!joined)return@LaunchedEffect
        delay(150)
        withContext(Dispatchers.IO){api.voiceRoomMembers(session,roomInfo.id)}.onSuccess{rows->
            members=rows
            rows.firstOrNull{it.roomRole=="owner"}?.let{ownerId=it.userId}
            if(rows.none{it.userId==session.userId}){
                joined=false;disconnectAudio();reader?.second?.delete();reader=null;message="انتهت الغرفة أو لم تعد عضوًا فيها."
            }
        }.onFailure{message=friendlyRoomError(it.message)}
        if(joined){
            withContext(Dispatchers.IO){api.voiceRoomFeed(session,roomInfo.id)}.onSuccess{feed=it}
            if(roomInfo.isStudyRoom)withContext(Dispatchers.IO){api.studyRoomFiles(session,roomInfo.id)}.onSuccess{sharedFiles=it}
        }
    }
    LaunchedEffect(joined) {
        if(!joined)return@LaunchedEffect
        while(joined){
            withContext(Dispatchers.IO){api.studyRoomStatus(session,roomInfo.id)}.onSuccess{fresh->
                status=fresh
                if(!fresh.active){
                    joined=false;disconnectAudio();message="انتهت الغرفة أو غادرتها.";reader?.second?.delete();reader=null
                }else{ownerId=fresh.ownerId;refreshNonce++}
            }.onFailure{message=friendlyRoomError(it.message)}
            delay(10000)
        }
    }
    // Reissue a server-authorized LiveKit token when speaker permissions change.
    LaunchedEffect(canSpeak) {
        if(joined && connected && canSpeak!=publishGranted){
            runCatching{voiceRoom?.localParticipant?.setMicrophoneEnabled(false)}
            disconnectAudio();connectVoice()
        }
    }
    LaunchedEffect(feed.size) {
        if(feed.isNotEmpty()) runCatching { feedState.animateScrollToItem((minOf(35,feed.count{sessionFeedStart.isBlank()||it.createdAt>=sessionFeedStart})-1).coerceAtLeast(0)) }
    }
    // Scope-independent best-effort leave on navigation/disposal; server heartbeat timeout
    // handles process death. Do not leave on ON_STOP while gallery/file reader is open.
    DisposableEffect(roomInfo.id) {
        onDispose {
            val wasJoined=joined
            disconnectAudio();reader?.second?.delete();reader=null
            if(wasJoined){
                val cleanup=CoroutineScope(SupervisorJob()+Dispatchers.IO)
                cleanup.launch { try{api.leaveStudyRoom(session,roomInfo.id)}finally{cleanup.cancel()} }
            }
        }
    }

    val permissionLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) scope.launch {
            if (canSpeak && connected) runCatching { voiceRoom?.localParticipant?.setMicrophoneEnabled(true) }
                .onSuccess { micOn=true }.onFailure{message=friendlyRoomError(it.message)}
        }
    }
    val filePicker=rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()){uri->
        if(uri!=null && joined && roomInfo.isStudyRoom && !fileBusy){
            fileBusy=true
            scope.launch {
                val result=withContext(Dispatchers.IO){runCatching{
                    val rawName=context.contentResolver.query(uri,arrayOf(OpenableColumns.DISPLAY_NAME),null,null,null)?.use{cursor->
                        if(cursor.moveToFirst())cursor.getString(0) else null
                    }?:error("تعذر معرفة اسم الملف.")
                    val ext=rawName.substringAfterLast('.', "").lowercase()
                    val mime=when(ext){"pdf"->"application/pdf";"docx"->"application/vnd.openxmlformats-officedocument.wordprocessingml.document";"txt"->"text/plain";else->error("اختر PDF أو DOCX أو TXT.")}
                    val limit=when(ext){"pdf"->50L;"docx"->20L;else->8L}*1024L*1024L
                    val name=rawName.substringBeforeLast('.').take(140)+"."+ext
                    val temp=File.createTempFile("study_upload_",".$ext",context.cacheDir)
                    try{
                        context.contentResolver.openInputStream(uri)?.use{input->temp.outputStream().use{output->
                            val buffer=ByteArray(32768);var bytes=0L
                            while(true){val n=input.read(buffer);if(n<0)break;bytes+=n;require(bytes<=limit){"الملف أكبر من الحد المسموح."};output.write(buffer,0,n)}
                        }}?:error("تعذر قراءة الملف.")
                        api.shareStudyRoomFile(session,roomInfo.id,temp,name,mime).getOrThrow()
                    }finally{temp.delete()}
                }}
                result.onSuccess{refreshNonce++;message="تمت مشاركة الملف."}.onFailure{message=it.message}
                fileBusy=false
            }
        }
    }

    fun openSharedFile(item:StudyRoomFile){
        if(fileBusy||!joined)return
        fileBusy=true
        scope.launch {
            val result=withContext(Dispatchers.IO){runCatching{
                val ext=item.fileName.substringAfterLast('.',"").lowercase()
                require(ext in setOf("pdf","docx","txt"))
                val temp=File.createTempFile("study_read_",".$ext",context.cacheDir)
                try{api.downloadStudyRoomFile(session,item,temp).getOrThrow();temp}catch(t:Throwable){temp.delete();throw t}
            }}
            result.onSuccess{temp->if(joined){showFiles=false;reader=item to temp}else temp.delete()}.onFailure{message=it.message}
            fileBusy=false
        }
    }

    if(!joined){
        Column(Modifier.fillMaxSize().padding(24.dp),verticalArrangement=Arrangement.Center,horizontalAlignment=Alignment.CenterHorizontally){
            if(joining)CircularProgressIndicator() else Text(message ?: "تعذر دخول الغرفة.")
            TextButton(onClick=onBack){Text("رجوع إلى الغرف")}
        }
        return
    }
    val keyboardVisible = WindowInsets.ime.getBottom(LocalDensity.current) > 0
    Box(Modifier.fillMaxSize().background(Color(0xFF11131A)).imePadding().navigationBarsPadding()) {
        backgroundUrl?.let { AsyncImage(it,null,Modifier.matchParentSize(),contentScale=ContentScale.Crop) }
        Box(Modifier.matchParentSize().background(Color.Black.copy(alpha=if(backgroundUrl==null).05f else .48f)))
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
            Row(Modifier.fillMaxWidth().padding(horizontal=8.dp,vertical=6.dp), verticalAlignment=Alignment.CenterVertically) {
                IconButton(onClick={requestExit()}){Icon(Icons.Rounded.ArrowBack,"مغادرة الغرفة",tint=Color.White)}
                Column(Modifier.weight(1f)){ Text(roomInfo.title,color=Color.White,fontWeight=FontWeight.Black,fontSize=18.sp); Text("مباشر • ${status?.memberCount ?: members.size}/${roomInfo.capacity}",color=Color.White.copy(.72f),fontSize=11.sp) }
                if(diamondsVisible) Row(verticalAlignment=Alignment.CenterVertically){
                    Icon(Icons.Rounded.Diamond,null,tint=StudentBlue,modifier=Modifier.size(17.dp)); Spacer(Modifier.width(3.dp)); Text("$diamonds",color=Color.White,fontSize=12.sp,fontWeight=FontWeight.Bold)
                }
                Spacer(Modifier.width(6.dp))
                OutlinedButton(
                    onClick={ scope.launch { val next=!saved; withContext(Dispatchers.IO){api.toggleSavedVoiceRoom(session,roomInfo.id,next)}.onSuccess{saved=next}.onFailure{message=friendlyRoomError(it.message)} } },
                    colors=ButtonDefaults.outlinedButtonColors(contentColor=Color.White), contentPadding=PaddingValues(horizontal=10.dp,vertical=4.dp)
                ){Text(if(saved)"محفوظة" else "حفظ",fontSize=10.sp)}
                if(isOwner) TextButton(onClick={showSettings=true},contentPadding=PaddingValues(horizontal=7.dp,vertical=3.dp)){
                    Icon(Icons.Rounded.Settings,"إعدادات",tint=Color.White,modifier=Modifier.size(16.dp)); Spacer(Modifier.width(3.dp)); Text("إعدادات",color=Color.White,fontSize=10.sp)
                }
            }
            if(!keyboardVisible) Row(Modifier.fillMaxWidth().padding(horizontal=12.dp),horizontalArrangement=Arrangement.spacedBy(6.dp)) {
                if(roomInfo.isStudyRoom) OutlinedButton(onClick={showFiles=true},modifier=Modifier.weight(1f)){Text("الملفات (${sharedFiles.size})",color=Color.White,fontSize=12.sp)}
                if(isOwner&&roomInfo.isStudyRoom) Button(onClick={confirmEnd=true},colors=ButtonDefaults.buttonColors(containerColor=Color(0xFFB3261E)),modifier=Modifier.weight(1f)){Text("إنهاء الغرفة",fontSize=12.sp)}
                if(!canSpeak) OutlinedButton(onClick={
                    val slot=(1..unlockedMics).firstOrNull{n->members.none{it.micSlot==n&&it.micState in setOf("speaker","requested")}}
                    if(slot==null)message="لا توجد مقاعد متاحة الآن."
                    else scope.launch{withContext(Dispatchers.IO){api.requestVoiceMic(session,roomInfo.id,slot)}.onSuccess{message="تم إرسال طلب التحدث.";refreshMembers()}.onFailure{message=friendlyRoomError(it.message)}}
                },enabled=me?.micState!="requested",modifier=Modifier.weight(1f)){Text(if(me?.micState=="requested")"الطلب قيد المراجعة" else "رفع اليد",color=Color.White,fontSize=12.sp)}
            }
            message?.let { Text(it,color=Color(0xFFFFD0CC),modifier=Modifier.padding(horizontal=14.dp,vertical=2.dp),fontSize=11.sp) }

            CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
                Row(Modifier.weight(1f).fillMaxWidth()) {
                    if (!keyboardVisible) MembersSidebar(members=members.filter{it.micState!="speaker"&&it.roomRole!="owner"},session=session,onOpenProfile=onOpenProfile,onFollow={member->
                        scope.launch { val next=!member.isFollowing; withContext(Dispatchers.IO){api.setFollowing(session,member.userId,next)}.onSuccess{refreshMembers()}.onFailure{message=friendlyRoomError(it.message)} }
                    })
                    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
                        Column(Modifier.weight(1f).fillMaxHeight()) {
                            if (!keyboardVisible) MicSeats(
                                members=members, unlockedMics=unlockedMics, isOwner=isOwner, speakingUserIds=speakingUserIds,
                                onSeatClick={slot,occupant,locked->
                                    when {
                                        locked && isOwner && diamondsVisible -> gate(StudentFeature.DIAMONDS){unlockConfirm=true}
                                        locked -> message="هذا المايك مقفل."
                                        occupant==null -> scope.launch { withContext(Dispatchers.IO){api.requestVoiceMic(session,roomInfo.id,slot)}.onSuccess{message="تم إرسال طلب المايك.";refreshMembers()}.onFailure{message=friendlyRoomError(it.message)} }
                                        occupant.userId==session.userId && occupant.micState=="speaker" -> Unit
                                        canManage && occupant.userId != session.userId -> manageMember = occupant
                                        else -> onOpenProfile(occupant.userId)
                                    }
                                },
                                onAccept={member-> scope.launch { withContext(Dispatchers.IO){api.setVoiceMemberMic(session,roomInfo.id,member.userId,true)}.onSuccess{refreshMembers()}.onFailure{message=friendlyRoomError(it.message)} } },
                                canManage=canManage
                            )

                            val visibleFeed = feed
                                .filter { sessionFeedStart.isBlank() || it.createdAt >= sessionFeedStart }
                                .takeLast(35)
                            LazyColumn(
                                state=feedState,
                                modifier=Modifier.weight(1f).fillMaxWidth(),
                                contentPadding=PaddingValues(horizontal=10.dp,vertical=6.dp),
                                verticalArrangement=Arrangement.spacedBy(5.dp)
                            ) {
                                items(visibleFeed,key={it.id}){item->
                                    RoomFeedRow(
                                        item=item,
                                        onReply={ if(item.kind=="message") replyTarget=item },
                                        onReact={reaction-> if(item.kind=="message") scope.launch { withContext(Dispatchers.IO){api.reactVoiceRoomMessage(session,roomInfo.id,item.id,reaction)}.onSuccess{refreshFeed()}.onFailure{message=friendlyRoomError(it.message)} } }
                                    )
                                }
                            }

                            replyTarget?.let { target ->
                                Surface(color=Color.Black.copy(.35f),modifier=Modifier.fillMaxWidth()){
                                    Row(Modifier.padding(horizontal=10.dp,vertical=4.dp),verticalAlignment=Alignment.CenterVertically){
                                        Icon(Icons.Rounded.Reply,null,tint=Color.White.copy(.8f),modifier=Modifier.size(15.dp)); Spacer(Modifier.width(5.dp)); Text("رد على ${target.userName}: ${target.message}",color=Color.White.copy(.8f),fontSize=10.sp,maxLines=1,modifier=Modifier.weight(1f)); IconButton(onClick={replyTarget=null},modifier=Modifier.size(28.dp)){Icon(Icons.Rounded.Close,"إلغاء الرد",tint=Color.White,modifier=Modifier.size(16.dp))}
                                    }
                                }
                            }

                            Row(
                                Modifier.fillMaxWidth().padding(horizontal=8.dp,vertical=6.dp),
                                verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(6.dp)
                            ){
                                OutlinedTextField(
                                    value=chatText,onValueChange={chatText=it.take(500)},placeholder={Text("اكتب رسالة",color=Color.White.copy(.65f))},singleLine=true,
                                    textStyle=LocalTextStyle.current.copy(color=Color.White),
                                    colors=OutlinedTextFieldDefaults.colors(focusedBorderColor=Color.White.copy(.5f),unfocusedBorderColor=Color.White.copy(.25f)),
                                    modifier=Modifier.weight(1f),trailingIcon={IconButton(enabled=chatText.isNotBlank()&&!busy,onClick={ val text=chatText.trim(); val replyId=replyTarget?.id;busy=true;scope.launch{withContext(Dispatchers.IO){api.sendVoiceRoomMessage(session,roomInfo.id,text,replyId)}.onSuccess{if(chatText.trim()==text){chatText="";replyTarget=null};refreshFeed()}.onFailure{message=friendlyRoomError(it.message)};busy=false}}){Icon(Icons.Rounded.Send,"إرسال",tint=Color.White)}}
                                )
                                if(diamondsVisible)FilledTonalIconButton(onClick={gate(StudentFeature.DIAMONDS){showGifts=true}}){Icon(Icons.Rounded.CardGiftcard,"هدايا")}
                                FilledTonalIconButton(onClick={ scope.launch { if(!connected) connectVoice() else disconnectAudio() } }){Icon(if(connected)Icons.Rounded.WifiOff else Icons.Rounded.GraphicEq,"الصوت")}
                                FilledIconButton(enabled=canSpeak,onClick={
                                    if(ContextCompat.checkSelfPermission(context,Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED) permissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                                    else scope.launch { val next=!micOn; if(next&&!connected)connectVoice();runCatching{check(connected&&voiceRoom!=null);voiceRoom!!.localParticipant.setMicrophoneEnabled(next)}.onSuccess{micOn=next}.onFailure{message=friendlyRoomError(it.message)} }
                                }){Icon(if(micOn)Icons.Rounded.Mic else Icons.Rounded.MicOff,"مايك")}
                            }
                        }
                    }
                }
            }
        }
    }

    if(confirmExit) AlertDialog(onDismissRequest={confirmExit=false},title={Text("مغادرة الغرفة")},
        text={Text("إذا غادرت الآن تنتقل الاستضافة إلى عضو متصل، أو تُغلق الغرفة إن لم يبق أحد.")},
        confirmButton={Button(onClick={confirmExit=false;leaveRoomImmediately()}){Text("مغادرة")}},
        dismissButton={TextButton(onClick={confirmExit=false}){Text("إلغاء")}})
    if(confirmEnd) AlertDialog(onDismissRequest={if(!leaving)confirmEnd=false},title={Text("إنهاء الغرفة للجميع؟")},
        text={Text("سيُغلق الوصول إلى الغرفة والصوت والملفات. لن تُحذف سجلات الدراسة في هذه العملية.")},
        confirmButton={Button(enabled=!leaving,onClick={leaving=true;scope.launch{
            val result=withContext(Dispatchers.IO){api.endStudyRoom(session,roomInfo.id)}
            result.onSuccess{audioClosed->
                joined=false;disconnectAudio();reader?.second?.delete();reader=null;confirmEnd=false
                if(audioClosed)onBack() else {message="أُغلقت الغرفة في الخادم. لم يتأكد إيقاف الصوت لكل المشاركين.";leaving=false}
            }.onFailure{message=friendlyRoomError(it.message);leaving=false;confirmEnd=false}
        }},colors=ButtonDefaults.buttonColors(containerColor=Color(0xFFB3261E))){Text("تأكيد الإنهاء")}},
        dismissButton={TextButton(onClick={confirmEnd=false},enabled=!leaving){Text("إلغاء")}})
    var downloadTarget by remember{mutableStateOf<StudyRoomFile?>(null)}
    val destinationPicker=rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")){uri->
        val item=downloadTarget;downloadTarget=null
        if(uri!=null && item!=null && joined && !fileBusy){fileBusy=true;scope.launch{
            val result=withContext(Dispatchers.IO){runCatching{
                val temp=File.createTempFile("study_download_",".tmp",context.cacheDir)
                try{api.downloadStudyRoomFile(session,item,temp).getOrThrow(); context.contentResolver.openOutputStream(uri)?.use{out->temp.inputStream().use{it.copyTo(out)}}?:error("تعذر حفظ الملف.")}
                finally{temp.delete()}
            }}
            result.onSuccess{message="تم تنزيل الملف."}.onFailure{message=it.message?: "تعذر حفظ الملف."};fileBusy=false
        }}
    }
    if(showFiles) StudyRoomFilesSheet(sharedFiles,fileBusy,readerVisible,onDismiss={showFiles=false},
        onShare={filePicker.launch(arrayOf("application/pdf","application/vnd.openxmlformats-officedocument.wordprocessingml.document","text/plain"))},
        onOpen={file->gate(StudentFeature.FILE_READER){openSharedFile(file)}},
        onDownload={item->downloadTarget=item;destinationPicker.launch(item.fileName)})
    LaunchedEffect(readerActive){if(!readerActive){reader?.second?.delete();reader=null}}
    reader?.takeIf{readerActive}?.let { (attachment,file) ->
        Surface(Modifier.fillMaxSize(),color=MaterialTheme.colorScheme.background) {
            InteractiveFileReaderScreen(api,session,onBack={reader=null;file.delete()},initialFile=file,initialFileName=attachment.fileName)
        }
    }

    gatedFeature?.let{feature->if(featureManager!=null)StudentFeatureGateDialog(featureManager,feature,onDismiss={gatedFeature=null;gatedAction=null},onAvailable={val action=gatedAction;gatedFeature=null;gatedAction=null;action?.invoke()})}
    if(showGifts && diamondsActive) GiftSheet(api,session,roomInfo.id,gifts,members,diamonds,onDismiss={showGifts=false},onSent={showGifts=false;refreshFeed();refreshWallet()})
    manageMember?.let { member ->
        if (pendingMemberAction == null) {
            AlertDialog(
                onDismissRequest = { manageMember = null },
                title = { Text(member.fullName, fontWeight = FontWeight.Black) },
                text = {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        if (member.micState == "speaker" || member.micState == "requested") {
                            OutlinedButton(onClick = { pendingMemberAction = "remove_mic" }, modifier = Modifier.fillMaxWidth()) { Text("إزالة من المايك") }
                        }
                        OutlinedButton(onClick = { onOpenProfile(member.userId); manageMember = null }, modifier = Modifier.fillMaxWidth()) { Text("فتح الملف الشخصي") }
                        OutlinedButton(onClick = { pendingMemberAction = "kick" }, modifier = Modifier.fillMaxWidth()) { Text("طرد من الغرفة", color = Color(0xFFC62828)) }
                        if (isOwner) OutlinedButton(onClick = { pendingMemberAction = "ban" }, modifier = Modifier.fillMaxWidth()) { Text("حظر من الغرفة", color = Color(0xFFC62828)) }
                    }
                },
                confirmButton = {},
                dismissButton = { TextButton(onClick = { manageMember = null }) { Text("إغلاق") } }
            )
        }
    }

    val memberAction = pendingMemberAction
    if (memberAction != null && manageMember != null) {
        val target = manageMember!!
        val label = when (memberAction) {
            "remove_mic" -> "إزالة ${target.fullName} من المايك؟"
            "kick" -> "طرد ${target.fullName} من الغرفة؟"
            else -> "حظر ${target.fullName} من الغرفة؟"
        }
        AlertDialog(
            onDismissRequest = { pendingMemberAction = null },
            title = { Text("تأكيد الإجراء") },
            text = { Text(label) },
            confirmButton = {
                Button(
                    onClick = {
                        scope.launch {
                            busy = true
                            val r = withContext(Dispatchers.IO) { api.manageVoiceRoomMember(session, roomInfo.id, target.userId, memberAction) }
                            busy = false
                            r.onSuccess {
                                message = when (memberAction) {
                                    "remove_mic" -> "تمت إزالة المستخدم من المايك."
                                    "kick" -> "تم طرد المستخدم."
                                    else -> "تم حظر المستخدم من الغرفة."
                                }
                                pendingMemberAction = null
                                manageMember = null
                                refreshMembers()
                            }.onFailure { message = friendlyRoomError(it.message); pendingMemberAction = null }
                        }
                    },
                    enabled = !busy,
                    colors = ButtonDefaults.buttonColors(containerColor = if (memberAction == "remove_mic") StudentBlue else Color(0xFFC62828))
                ) { Text("تأكيد") }
            },
            dismissButton = { TextButton(onClick = { pendingMemberAction = null }) { Text("إلغاء") } }
        )
    }

    if(showSettings) RoomOwnerSettingsSheet(api,session,roomInfo.id,backgrounds,onDismiss={showSettings=false},onApplied={url->backgroundUrl=url;showSettings=false;refreshBackgrounds()})
    if(unlockConfirm && diamondsActive) AlertDialog(onDismissRequest={unlockConfirm=false},title={Text("فتح مايك إضافي؟")},text={Text("سيتم خصم السعر المحدد من الإدارة من رصيد الألماس.")},confirmButton={Button(onClick={unlockConfirm=false;scope.launch{withContext(Dispatchers.IO){api.unlockVoiceMic(session,roomInfo.id)}.onSuccess{unlockedMics=it;message="تم فتح المايك.";refreshWallet()}.onFailure{message=friendlyRoomError(it.message)}}}){Text("تأكيد الشراء")}},dismissButton={TextButton(onClick={unlockConfirm=false}){Text("إلغاء")}})
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun StudyRoomFilesSheet(files:List<StudyRoomFile>,busy:Boolean,readerVisible:Boolean,onDismiss:()->Unit,onShare:()->Unit,onOpen:(StudyRoomFile)->Unit,onDownload:(StudyRoomFile)->Unit) {
    ModalBottomSheet(onDismissRequest=onDismiss){
        Column(Modifier.fillMaxWidth().padding(horizontal=18.dp),verticalArrangement=Arrangement.spacedBy(8.dp)){
            Text("ملفات الدراسة",style=MaterialTheme.typography.headlineSmall,fontWeight=FontWeight.Bold)
            Text("ملفات خاصة بالأعضاء المتصلين: PDF وDOCX وTXT.")
            Button(onClick=onShare,enabled=!busy,modifier=Modifier.fillMaxWidth()){Text("مشاركة ملف")}
            if(busy)LinearProgressIndicator(Modifier.fillMaxWidth())
            LazyColumn(Modifier.heightIn(max=360.dp),verticalArrangement=Arrangement.spacedBy(6.dp)){
                items(files,key={it.id}){file->
                    Row(Modifier.fillMaxWidth().padding(vertical=10.dp),verticalAlignment=Alignment.CenterVertically){
                        Icon(Icons.Rounded.Description,"ملف")
                        Spacer(Modifier.width(8.dp))
                        Column(Modifier.weight(1f)){Text(file.fileName,fontWeight=FontWeight.SemiBold);Text("${file.fileSize/1024} KB",fontSize=11.sp)}
                        if(readerVisible)TextButton(onClick={onOpen(file)},enabled=!busy){Text("قراءة")}
                        IconButton(onClick={onDownload(file)},enabled=!busy){Icon(Icons.Rounded.FileDownload,"تنزيل الملف")}
                    }
                }
                if(files.isEmpty())item{Text("لم يشارك أحد ملفًا بعد.",modifier=Modifier.padding(vertical=12.dp))}
            }
            Spacer(Modifier.height(18.dp))
        }
    }
}

@Composable
private fun MembersSidebar(members:List<VoiceRoomMember>,session:StudentSession,onOpenProfile:(String)->Unit,onFollow:(VoiceRoomMember)->Unit){
    Surface(color=Color.Black.copy(.28f),modifier=Modifier.width(78.dp).fillMaxHeight()){
        LazyColumn(contentPadding=PaddingValues(vertical=8.dp),verticalArrangement=Arrangement.spacedBy(8.dp),horizontalAlignment=Alignment.CenterHorizontally){
            item{Text("المستمعون",color=Color.White,fontSize=10.sp,fontWeight=FontWeight.Bold)}
            items(members,key={it.userId}){m->
                Column(horizontalAlignment=Alignment.CenterHorizontally,modifier=Modifier.width(72.dp)){
                    Box(Modifier.clickable{onOpenProfile(m.userId)}){StudentAvatar(m.fullName,m.avatarUrl,null,42.dp)}
                    Text(m.fullName,color=Color.White,fontSize=9.sp,maxLines=1,textAlign=TextAlign.Center)
                    if(m.userId!=session.userId) TextButton(onClick={onFollow(m)},contentPadding=PaddingValues(0.dp),modifier=Modifier.height(24.dp)){Text(if(m.isFollowing)"متابَع" else "متابعة",fontSize=8.sp,color=if(m.isFollowing)Color.LightGray else Color(0xFFB7A5FF))}
                }
            }
        }
    }
}

@Composable
private fun RoomFeedRow(item:VoiceRoomFeedItem,onReply:()->Unit,onReact:(String)->Unit){
    when(item.kind){
        "gift" -> Surface(color=Color(0x55251700),shape=RoundedCornerShape(10.dp)){
            Text("${item.userName} أرسل ${item.giftEmoji ?: "🎁"} ${if(item.targetUserId==null)"للجميع" else "إلى ${item.targetName}"}",color=Color(0xFFFFD76A),fontSize=12.sp,fontWeight=FontWeight.Bold,modifier=Modifier.padding(horizontal=9.dp,vertical=6.dp))
        }
        "message" -> Surface(color=Color.Black.copy(.22f),shape=RoundedCornerShape(10.dp)){
            Column(Modifier.padding(horizontal=9.dp,vertical=6.dp)){
                item.replyToMessage?.let{ Text("↪ ${item.replyToName ?: "مستخدم"}: $it",color=Color.White.copy(.62f),fontSize=9.sp,maxLines=1) }
                Text("${item.userName}: ${item.message}",color=Color.White,fontSize=12.sp)
                Row(verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(3.dp)){
                    TextButton(onClick=onReply,contentPadding=PaddingValues(horizontal=2.dp,vertical=0.dp),modifier=Modifier.height(24.dp)){Icon(Icons.Rounded.Reply,null,modifier=Modifier.size(13.dp));Spacer(Modifier.width(2.dp));Text("رد",fontSize=9.sp)}
                    listOf("❤️","👍","😂").forEach{r-> TextButton(onClick={onReact(r)},contentPadding=PaddingValues(horizontal=2.dp,vertical=0.dp),modifier=Modifier.height(24.dp)){Text(r,fontSize=11.sp);item.reactions[r]?.takeIf{it>0}?.let{Text(" $it",fontSize=8.sp)}} }
                }
            }
        }
        else -> Text(item.message,color=Color.White.copy(.68f),fontSize=10.sp)
    }
}

@Composable
private fun MicSeats(members:List<VoiceRoomMember>,unlockedMics:Int,isOwner:Boolean,speakingUserIds:Set<String>,onSeatClick:(Int,VoiceRoomMember?,Boolean)->Unit,onAccept:(VoiceRoomMember)->Unit,canManage:Boolean){
    val transition = rememberInfiniteTransition(label = "speakerPulse")
    val pulse by transition.animateFloat(
        initialValue = 0.35f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(620, easing = FastOutSlowInEasing), RepeatMode.Reverse),
        label = "speakerPulseAlpha"
    )
    Column(Modifier.fillMaxWidth().padding(horizontal=8.dp,vertical=6.dp),verticalArrangement=Arrangement.spacedBy(6.dp)){
        Text("المتحدثون",color=Color.White,fontSize=12.sp,fontWeight=FontWeight.Bold)
        repeat(2){row->
            Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceEvenly){
                repeat(5){col->
                    val slot=row*5+col+1;val locked=slot>unlockedMics;val occupant=members.firstOrNull{it.micSlot==slot&&it.micState in setOf("requested","speaker")}
                    val speaking = occupant?.userId?.let { uid ->
                        uid in speakingUserIds || ("u_" + uid.replace("-", "")) in speakingUserIds
                    } == true
                    Column(horizontalAlignment=Alignment.CenterHorizontally,modifier=Modifier.weight(1f).clickable{onSeatClick(slot,occupant,locked)}){
                        Surface(
                            Modifier.size(40.dp).then(if(speaking) Modifier.border(3.dp,Color(0xFF6FE38A).copy(alpha=pulse),CircleShape) else Modifier),
                            shape=CircleShape,
                            color=when{locked->Color.Black.copy(.38f);occupant?.micState=="speaker"->Color(0xFF315C42);occupant?.micState=="requested"->Color(0xFF604B26);else->Color.White.copy(.16f)}
                        ){
                            Box(contentAlignment=Alignment.Center){
                                when{locked->Icon(Icons.Rounded.Lock,"مقفل",tint=Color.White.copy(.72f));occupant!=null->StudentAvatar(occupant.fullName,occupant.avatarUrl,null,40.dp);else->Icon(Icons.Rounded.MicNone,"مايك $slot",tint=Color.White)}
                            }
                        }
                        Text(if(locked)"مقفل" else occupant?.fullName ?: "مايك $slot",color=Color.White,fontSize=8.sp,maxLines=1,textAlign=TextAlign.Center)
                        if(canManage&&occupant?.micState=="requested") TextButton(onClick={onAccept(occupant)},contentPadding=PaddingValues(0.dp),modifier=Modifier.height(22.dp)){Text("قبول",fontSize=8.sp,color=Color(0xFF6FE38A))}
                    }
                }
            }
        }
        if(isOwner&&unlockedMics<10) Spacer(Modifier.height(1.dp))
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun GiftSheet(api:SupabaseApi,session:StudentSession,roomId:String,gifts:List<VoiceRoomGiftPack>,members:List<VoiceRoomMember>,diamondBalance:Int,onDismiss:()->Unit,onSent:()->Unit){
    val scope=rememberCoroutineScope();var selected by remember{mutableStateOf<VoiceRoomGiftPack?>(null)};var recipient by remember{mutableStateOf<String?>(null)};var confirm by remember{mutableStateOf(false)};var msg by remember{mutableStateOf<String?>(null)};var busy by remember{mutableStateOf(false)}
    ModalBottomSheet(onDismissRequest=onDismiss){
        Column(Modifier.fillMaxWidth().padding(16.dp).navigationBarsPadding(),verticalArrangement=Arrangement.spacedBy(10.dp)){
            Row(verticalAlignment=Alignment.CenterVertically){Text("الهدايا",fontWeight=FontWeight.Black,fontSize=19.sp,modifier=Modifier.weight(1f));Icon(Icons.Rounded.Diamond,null,tint=StudentBlue,modifier=Modifier.size(18.dp));Spacer(Modifier.width(4.dp));Text("$diamondBalance",fontWeight=FontWeight.Bold)}
            LazyRow(horizontalArrangement=Arrangement.spacedBy(8.dp)){items(gifts,key={it.id}){g->
                FilterChip(selected=selected?.id==g.id,onClick={selected=g;confirm=false},label={Column(horizontalAlignment=Alignment.CenterHorizontally){Text(g.iconKey.ifBlank{"🎁"},fontSize=28.sp);Row(verticalAlignment=Alignment.CenterVertically){Icon(Icons.Rounded.Diamond,null,tint=StudentBlue,modifier=Modifier.size(12.dp));Spacer(Modifier.width(2.dp));Text("${g.diamonds}",fontSize=10.sp)}}})
            }}
            Row(horizontalArrangement=Arrangement.spacedBy(6.dp)){FilterChip(selected=recipient==null,onClick={recipient=null},label={Text("الجميع")})}
            LazyRow(horizontalArrangement=Arrangement.spacedBy(6.dp)){items(members.filter{it.userId!=session.userId},key={it.userId}){m->FilterChip(selected=recipient==m.userId,onClick={recipient=m.userId},label={Text(m.fullName)})}}
            msg?.let{Text(it,color=MaterialTheme.colorScheme.error)}
            Button(enabled=selected!=null&&!busy,onClick={
                if(!confirm){confirm=true;msg="تأكيد إرسال ${selected?.iconKey ?: "🎁"} مقابل ${selected?.diamonds ?: 0} ألماسة؟"}
                else scope.launch{busy=true;withContext(Dispatchers.IO){api.sendVoiceRoomGift(session,roomId,selected!!.id,recipient)}.onSuccess{onSent()}.onFailure{msg=friendlyRoomError(it.message);confirm=false};busy=false}
            },modifier=Modifier.fillMaxWidth()){Text(if(confirm)"تأكيد الخصم والإرسال" else "إرسال")}
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun RoomOwnerSettingsSheet(api:SupabaseApi,session:StudentSession,roomId:String,backgrounds:List<VoiceRoomBackground>,onDismiss:()->Unit,onApplied:(String?)->Unit){
    val scope=rememberCoroutineScope();val context=LocalContext.current
    val featureManager=LocalStudentFeatureManager.current
    val diamondVisible=featureManager?.isVisible(StudentFeature.DIAMONDS)!=false
    val diamondActive=diamondVisible && featureManager?.isActive(StudentFeature.DIAMONDS)!=false
    var diamondGate by remember{mutableStateOf(false)}
    var pendingBuy by remember{mutableStateOf<VoiceRoomBackground?>(null)};var msg by remember{mutableStateOf<String?>(null)};var uploadBusy by remember{mutableStateOf(false)}
    val picker=rememberLauncherForActivityResult(ActivityResultContracts.GetContent()){picked->
        if(picked!=null) scope.launch{
            uploadBusy=true
            val r=withContext(Dispatchers.IO){runCatching{
                val mime=context.contentResolver.getType(picked)?:"image/jpeg"
                val ext=when{mime.contains("png")->"png";mime.contains("webp")->"webp";else->"jpg"}
                val temp=materializeUriToCacheFile(context,picked,ext,8L*1024L*1024L)
                val path="room-custom/${session.userId}/${System.currentTimeMillis()}.$ext"
                var committed=false
                try {
                    val url=api.uploadObjectFile(session,"home-ads",path,temp,mime).getOrThrow()
                    api.applyCustomVoiceRoomBackground(session,roomId,url).getOrThrow()
                    committed=true
                    url
                } finally {
                    temp.delete()
                    if(!committed) api.deleteObject(session,"home-ads",path)
                }
            }}
            uploadBusy=false
            r.onSuccess{onApplied(it)}.onFailure{msg=friendlyRoomError(it.message)}
        }
    }
    ModalBottomSheet(onDismissRequest=onDismiss){
        Column(Modifier.fillMaxWidth().padding(16.dp).navigationBarsPadding(),verticalArrangement=Arrangement.spacedBy(10.dp)){
            Text("إعدادات الغرفة",fontWeight=FontWeight.Black,fontSize=20.sp)
            Text("الخلفية",fontWeight=FontWeight.Bold)
            OutlinedButton(onClick={picker.launch("image/*")},enabled=!uploadBusy,modifier=Modifier.fillMaxWidth()){
                Icon(Icons.Rounded.PhotoLibrary,null);Spacer(Modifier.width(6.dp));Text(if(uploadBusy)"جارٍ الرفع..." else "اختيار من الاستوديو")
            }
            OutlinedButton(onClick={scope.launch{withContext(Dispatchers.IO){api.applyCustomVoiceRoomBackground(session,roomId,null)}.onSuccess{withContext(Dispatchers.IO){api.applyVoiceRoomBackground(session,roomId,null)};onApplied(null)}.onFailure{msg=friendlyRoomError(it.message)}}},modifier=Modifier.fillMaxWidth()){Text("إزالة الخلفية")}
            Text("من المتجر",fontWeight=FontWeight.Bold)
            LazyRow(horizontalArrangement=Arrangement.spacedBy(10.dp)){items(backgrounds.filter{it.isOwned||it.diamonds==0||diamondVisible},key={it.id}){bg->
                Card(Modifier.width(130.dp).clickable{
                    if(bg.isOwned) scope.launch{withContext(Dispatchers.IO){api.applyVoiceRoomBackground(session,roomId,bg.id)}.onSuccess{onApplied(bg.imageUrl)}.onFailure{msg=friendlyRoomError(it.message)}} else if(bg.diamonds==0||diamondActive)pendingBuy=bg else diamondGate=true
                },shape=RoundedCornerShape(14.dp)){
                    Column{AsyncImage(bg.imageUrl,bg.name,Modifier.fillMaxWidth().height(105.dp),contentScale=ContentScale.Crop);Text(bg.name,Modifier.padding(7.dp),fontWeight=FontWeight.Bold,fontSize=11.sp);Row(Modifier.padding(horizontal=7.dp),verticalAlignment=Alignment.CenterVertically){if(bg.isOwned)Text("استخدام",fontSize=10.sp,color=Color(0xFF16803C))else{Icon(Icons.Rounded.Diamond,null,tint=StudentBlue,modifier=Modifier.size(12.dp));Spacer(Modifier.width(2.dp));Text("${bg.diamonds}",fontSize=10.sp,color=StudentBlue)}};Spacer(Modifier.height(7.dp))}
                }
            }}
            msg?.let{Text(it,color=MaterialTheme.colorScheme.error)}
        }
    }
    if(diamondGate&&featureManager!=null) StudentFeatureGateDialog(featureManager,StudentFeature.DIAMONDS,onDismiss={diamondGate=false},onAvailable={diamondGate=false})
    pendingBuy?.takeIf{it.diamonds==0||diamondActive}?.let{bg->AlertDialog(onDismissRequest={pendingBuy=null},title={Text("شراء الخلفية؟")},text={Text("${bg.name} مقابل ${bg.diamonds} ألماسة.")},confirmButton={Button(onClick={pendingBuy=null;scope.launch{withContext(Dispatchers.IO){api.purchaseVoiceRoomBackground(session,bg.id)}.onSuccess{withContext(Dispatchers.IO){api.applyVoiceRoomBackground(session,roomId,bg.id)};onApplied(bg.imageUrl)}.onFailure{msg=friendlyRoomError(it.message)}}}){Text("تأكيد الشراء")}},dismissButton={TextButton(onClick={pendingBuy=null}){Text("إلغاء")}})}
}

private fun friendlyRoomError(raw:String?):String{
    val s=raw.orEmpty().lowercase()
    return when{
        "duplicate key" in s || "follows_pkey" in s -> "تم تحديث المتابعة."
        "insufficient_diamonds" in s -> "رصيد الألماس غير كافٍ."
        "mic_locked" in s -> "هذا المايك مقفل."
        "mic_occupied" in s -> "هذا المايك مستخدم حاليًا."
        "speaker_limit" in s -> "اكتمل عدد المايكات المتاحة."
        "manager_required" in s -> "ليس لديك صلاحية إدارة هذا المستخدم."
        "cannot_manage_owner" in s -> "لا يمكن تنفيذ هذا الإجراء على مالك الغرفة."
        "owner_required" in s -> "هذا الإجراء متاح لمالك الغرفة فقط."
        "room_password_rate_limit" in s -> "محاولات كثيرة. انتظر خمس دقائق."
        "room_password_invalid" in s -> "كلمة مرور الغرفة غير صحيحة."
        "invalid_room_password" in s -> "كلمة المرور غير صالحة."
        "room_not_found" in s -> "انتهت الغرفة أو لم تعد متاحة."
        "not_room_member" in s -> "لم تعد عضوًا في الغرفة."
        "room_price_changed" in s -> "تغيرت تكلفة الإنشاء. أغلق النموذج وأعد فتحه للتحقق من السعر."
        "room_full" in s -> "الغرفة ممتلئة."
        "room_banned" in s -> "لا يمكنك دخول هذه الغرفة."
        "slow_down" in s -> "انتظر قليلًا قبل إرسال رسالة أخرى."
        "unable to resolve host" in s || "unknownhost" in s || "failed to connect" in s -> "تعذر الاتصال بالخادم. تحقق من الإنترنت وحاول مرة أخرى."
        "timeout" in s -> "الاتصال بطيء. حاول مرة أخرى."
        else -> "تعذر تنفيذ العملية الآن. حاول مرة أخرى."
    }
}

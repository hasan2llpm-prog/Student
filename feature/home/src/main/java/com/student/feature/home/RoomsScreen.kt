package com.student.feature.home

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.*
import androidx.compose.foundation.BorderStroke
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
import androidx.compose.ui.text.style.TextOverflow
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

// Immersive stage contrast is intentionally independent from light/dark app surfaces.
private val RoomStageBackground = Color(0xFF101827)
private val RoomStagePanel = Color(0xFF1C2940)
private val RoomStageInk = Color(0xFFF2F6FF)
private val RoomStageMuted = Color(0xFFD1DBEA)
private val RoomStageAccent = Color(0xFFA6BBFF)
private val RoomStageLine = Color(0xFF526581)
private val RoomStagePositive = Color(0xFF76E0A6)
private val RoomStageWarning = Color(0xFFFFD5D2)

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
    var backendReady by remember { mutableStateOf(false) }
    var backendMissing by remember { mutableStateOf(false) }
    var audioReady by remember { mutableStateOf(false) }
    var audioError by remember { mutableStateOf<String?>(null) }
    var audioRetry by remember { mutableIntStateOf(0) }
    LaunchedEffect(session.userId,backendReady,audioRetry){
        audioReady=false;audioError=null
        if(backendReady){
            withContext(Dispatchers.IO){api.studyRoomAudioReady(session)}.onSuccess{audioReady=it}.onFailure{audioError=friendlyRoomError(it.message)}
        }
    }
    var lockedRoom by remember { mutableStateOf<VoiceRoomItem?>(null) }
    var password by remember { mutableStateOf("") }

    DisposableEffect(session.userId,backendReady) {
        val connection=if(backendReady)api.observeStudyRooms(session) { scope.launch { invalidation++ } } else null
        onDispose { connection?.close() }
    }
    LaunchedEffect(session.userId,backendMissing) { if(!backendMissing)while(true){delay(15000);invalidation++} }
    LaunchedEffect(query,invalidation) {
        delay(250)
        loading=rooms.isEmpty()
        withContext(Dispatchers.IO){api.voiceRooms(session,query)}
            .onSuccess{rooms=it;error=null;backendReady=true;backendMissing=false}.onFailure{backendReady=false;backendMissing=it.message.orEmpty().contains("study_backend_unavailable");error=friendlyRoomError(it.message)}
        loading=false
    }

    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).imePadding()) {
        Row(Modifier.fillMaxWidth().padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onBack) { Icon(Icons.Rounded.ArrowBack, "رجوع") }
            Text("غرف الدراسة المباشرة", style=MaterialTheme.typography.titleLarge, fontWeight=FontWeight.Bold, color=MaterialTheme.colorScheme.onBackground, modifier=Modifier.weight(1f))
            FilledTonalIconButton(enabled=backendReady&&audioReady,onClick = { showCreate = true }) { Icon(Icons.Rounded.Add, "إنشاء غرفة") }
        }
        OutlinedTextField(
            value = query, onValueChange = { query = it.take(80) },
            leadingIcon = { Icon(Icons.Rounded.Search, null) },
            placeholder = { Text("بحث") }, singleLine = true,
            shape=RoundedCornerShape(16.dp), modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp)
        )
        Row(Modifier.fillMaxWidth().padding(horizontal=14.dp,vertical=8.dp),horizontalArrangement=Arrangement.spacedBy(7.dp)) {
            FilterChip(selected=tab=="discover",onClick={tab="discover"},label={Text("اكتشاف")},modifier=Modifier.heightIn(min=48.dp),shape=RoundedCornerShape(14.dp))
            FilterChip(selected=tab=="popular",onClick={tab="popular"},label={Text("شائعة")},modifier=Modifier.heightIn(min=48.dp),shape=RoundedCornerShape(14.dp))
            FilterChip(selected=tab=="saved",onClick={tab="saved"},label={Text("غرفي")},modifier=Modifier.heightIn(min=48.dp),shape=RoundedCornerShape(14.dp))
        }
        if (loading) LinearProgressIndicator(Modifier.fillMaxWidth())
        audioError?.let{Text(it,Modifier.padding(12.dp),color=MaterialTheme.colorScheme.error);TextButton(onClick={audioRetry++}){Text("إعادة فحص خدمة الصوت")}}
        error?.let { Surface(Modifier.fillMaxWidth().padding(horizontal=14.dp,vertical=6.dp),color=MaterialTheme.colorScheme.errorContainer,contentColor=MaterialTheme.colorScheme.onErrorContainer,shape=RoundedCornerShape(16.dp)){Column(Modifier.padding(12.dp)){Text(it,style=MaterialTheme.typography.bodyMedium);TextButton(onClick={invalidation++},modifier=Modifier.heightIn(min=48.dp)){Text("إعادة المحاولة",color=MaterialTheme.colorScheme.onErrorContainer)}}} }
        val visibleRooms = when(tab){
            "saved" -> rooms.filter{it.isSaved}
            "popular" -> rooms.sortedByDescending{it.memberCount}
            else -> rooms
        }
        LazyColumn(contentPadding = PaddingValues(14.dp, 10.dp, 14.dp, 30.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            items(visibleRooms, key = { it.id }) { room ->
                Card(
                    Modifier.fillMaxWidth().heightIn(min = 100.dp).clickable(enabled=backendReady&&audioReady) {
                        if(room.isLocked && room.ownerId!=session.userId){lockedRoom=room;password=""}
                        else onOpenRoom(room,null)
                    },
                    shape = RoundedCornerShape(16.dp), colors = CardDefaults.cardColors(containerColor=MaterialTheme.colorScheme.surface),border=BorderStroke(1.dp,MaterialTheme.colorScheme.outlineVariant),elevation=CardDefaults.cardElevation(defaultElevation=0.dp)
                ) {
                    Box(Modifier.fillMaxWidth()) {
                        room.backgroundUrl?.let { AsyncImage(it, null, Modifier.matchParentSize(), contentScale = ContentScale.Crop) }
                        if (room.backgroundUrl != null) Box(Modifier.matchParentSize().background(Color(0xFF101827).copy(alpha = .66f)))
                        Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                            StudentAvatar(room.ownerName,room.ownerAvatarUrl,null,52.dp)
                            Spacer(Modifier.width(12.dp))
                            Column(Modifier.weight(1f)) {
                                Text(room.title, style=MaterialTheme.typography.titleMedium, fontWeight=FontWeight.Bold, color=if(room.backgroundUrl==null) MaterialTheme.colorScheme.onSurface else RoomStageInk,maxLines=2,overflow=TextOverflow.Ellipsis)
                                if (room.description.isNotBlank()) Text(room.description, style=MaterialTheme.typography.bodyMedium,color=if(room.backgroundUrl==null)MaterialTheme.colorScheme.onSurfaceVariant else RoomStageMuted,maxLines=1,overflow=TextOverflow.Ellipsis)
                                Surface(shape=RoundedCornerShape(14.dp),color=if(room.backgroundUrl==null)MaterialTheme.colorScheme.primaryContainer else RoomStagePanel,contentColor=if(room.backgroundUrl==null)MaterialTheme.colorScheme.onPrimaryContainer else RoomStageInk){Text("مباشر • ${room.memberCount}/${room.capacity} • ${if(room.isLocked) "محمية" else "عامة"}",style=MaterialTheme.typography.labelMedium,fontWeight=FontWeight.SemiBold,modifier=Modifier.padding(horizontal=8.dp,vertical=5.dp))}
                            }
                            Surface(shape=RoundedCornerShape(14.dp),color=if(room.backgroundUrl==null) MaterialTheme.colorScheme.surfaceVariant else RoomStagePanel){Box(Modifier.size(44.dp),contentAlignment=Alignment.Center){Icon(if(room.isLocked)Icons.Rounded.Lock else Icons.Rounded.GraphicEq,if(room.isLocked)"غرفة محمية" else "غرفة صوتية",tint=if(room.backgroundUrl==null)MaterialTheme.colorScheme.primary else RoomStageAccent)}}
                        }
                    }
                }
            }
            if (!loading && error==null && visibleRooms.isEmpty()) item { Text(if(tab=="saved") "لم تحفظ أي غرفة بعد." else "لا توجد غرف.", color=MaterialTheme.colorScheme.onSurfaceVariant,style=MaterialTheme.typography.bodyLarge,modifier=Modifier.padding(20.dp)) }
        }
    }
    lockedRoom?.let { room ->
        AlertDialog(shape=RoundedCornerShape(16.dp),modifier=Modifier.imePadding(),onDismissRequest={lockedRoom=null;password=""},title={Text("غرفة محمية")},
            text={OutlinedTextField(password,{password=it.take(64)},label={Text("كلمة مرور الغرفة")},singleLine=true,visualTransformation=PasswordVisualTransformation(),shape=RoundedCornerShape(16.dp),leadingIcon={Icon(Icons.Rounded.Lock,null)})},
            confirmButton={Button(enabled=password.isNotEmpty(),onClick={val secret=password;password="";lockedRoom=null;onOpenRoom(room,secret)}){Text("انضمام")}},
            dismissButton={TextButton(onClick={lockedRoom=null;password=""}){Text("إلغاء")}})
    }
    if (showCreate && backendReady && audioReady) CreateRoomDialog(api, session, onDismiss = { showCreate = false }, onCreated = { id ->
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
    ModalBottomSheet(onDismissRequest={if(!busy)onDismiss()},shape=RoundedCornerShape(topStart=16.dp,topEnd=16.dp),containerColor=MaterialTheme.colorScheme.surface) {
        Column(Modifier.fillMaxWidth().imePadding().verticalScroll(rememberScrollState()).padding(horizontal=20.dp,vertical=12.dp),verticalArrangement=Arrangement.spacedBy(12.dp)) {
            Row(verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(12.dp)){Surface(shape=RoundedCornerShape(14.dp),color=MaterialTheme.colorScheme.primaryContainer){Box(Modifier.size(48.dp),contentAlignment=Alignment.Center){Icon(Icons.Rounded.GraphicEq,null,tint=MaterialTheme.colorScheme.onPrimaryContainer)}};Text("إنشاء غرفة دراسة",style=MaterialTheme.typography.headlineSmall,fontWeight=FontWeight.Bold)}
            if(confirm) {
                Text("الغرفة تُغلق بعد 4 ساعات كحد أقصى أو عند مغادرة آخر عضو.")
                Text(if(price==0)"الإنشاء مجاني." else "تكلفة الإنشاء: $price ألماسة.")
            } else {
                OutlinedTextField(title,{title=it.take(60)},label={Text("عنوان الغرفة")},singleLine=true,modifier=Modifier.fillMaxWidth(),shape=RoundedCornerShape(16.dp))
                OutlinedTextField(topic,{topic=it.take(240)},label={Text("الموضوع الدراسي")},minLines=2,modifier=Modifier.fillMaxWidth(),shape=RoundedCornerShape(16.dp))
                Row(horizontalArrangement=Arrangement.spacedBy(8.dp)){
                    FilterChip(!privateRoom,{privateRoom=false;password=""},{Text("عامة")},modifier=Modifier.heightIn(min=48.dp),shape=RoundedCornerShape(14.dp))
                    FilterChip(privateRoom,{privateRoom=true},{Text("محمية بكلمة مرور")},modifier=Modifier.heightIn(min=48.dp),shape=RoundedCornerShape(14.dp))
                }
                if(privateRoom)OutlinedTextField(password,{password=it.take(64)},label={Text("كلمة المرور (8 أحرف على الأقل)")},
                    singleLine=true,visualTransformation=PasswordVisualTransformation(),modifier=Modifier.fillMaxWidth(),shape=RoundedCornerShape(16.dp),leadingIcon={Icon(Icons.Rounded.Lock,null)})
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
                    withContext(Dispatchers.IO){api.studyRoomAudioReady(session).getOrElse{return@withContext Result.failure<String>(it)};api.createStudyRoom(session,title,topic,if(privateRoom)password else null,price ?: error("السعر غير متاح."))}
                        .onSuccess{password="";onCreated(it)}.onFailure{message=if(it is java.io.IOException)"تعذر تأكيد نتيجة الإنشاء. راجع قائمة الغرف ورصيدك قبل إعادة المحاولة." else friendlyRoomError(it.message);confirm=false}
                    busy=false
                }
            },modifier=Modifier.fillMaxWidth().heightIn(min=52.dp),shape=RoundedCornerShape(16.dp)){Text(if(busy)"جارٍ الإنشاء..." else if(confirm)"تأكيد الإنشاء" else "متابعة")}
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
    var joinRetry by remember { mutableIntStateOf(0) }
    var leaving by remember { mutableStateOf(false) }
    var ownerId by remember { mutableStateOf(roomInfo.ownerId) }
    var status by remember { mutableStateOf<StudyRoomStatus?>(null) }
    var refreshNonce by remember { mutableIntStateOf(0) }
    var publishGranted by remember { mutableStateOf(false) }
    var stageSyncRequested by remember { mutableStateOf<Boolean?>(null) }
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
    val canSpeak = joined && if (roomInfo.isStudyRoom) {
        me?.micState == "speaker" && me?.micSlot?.let { it in 1..unlockedMics } == true && status?.active != false
    } else (me?.micState == "speaker" || me?.roomRole in setOf("owner","moderator"))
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
            if (!joined) { connecting=false; return@onSuccess }
            val lk = LiveKit.create(context.applicationContext)
            try {
                liveKitEventsJob?.cancel()
                liveKitEventsJob = scope.launch {
                    lk.events.collect { event ->
                        if (event is RoomEvent.ActiveSpeakersChanged) {
                            // LiveKit issues pseudonymous u_ + compact UUID identities.
                            speakingUserIds = event.speakers.mapNotNull { speaker ->
                                speaker.identity?.value?.let { raw ->
                                    val value=raw.removePrefix("u_").substringBefore("_s_")
                                    if(value.length==32) value.substring(0,8)+"-"+value.substring(8,12)+"-"+value.substring(12,16)+"-"+value.substring(16,20)+"-"+value.substring(20) else value
                                }
                            }.toSet()
                        }
                        if(event is RoomEvent.Disconnected && voiceRoom===lk){connected=false;micOn=false;speakingUserIds=emptySet();voiceRoom=null}
                    }
                }
                voiceRoom=lk
                lk.connect(token.url,token.token)
                if (!joined) {
                    runCatching { lk.disconnect() }
                    if (voiceRoom===lk) voiceRoom=null
                    connected=false;publishGranted=false
                } else {
                    connected=true;publishGranted=token.canPublish
                }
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

    LaunchedEffect(roomInfo.id,joinRetry) {
        joining=true;message=null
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
                }else{
                    ownerId=fresh.ownerId
                    if (fresh.unlockedMics in 5..10) unlockedMics=fresh.unlockedMics
                    refreshNonce++
                }
            }.onFailure{message=friendlyRoomError(it.message)}
            delay(10000)
        }
    }
    // Reissue a server-authorized LiveKit token when speaker permissions change.
    LaunchedEffect(canSpeak, connected) {
        if (connected && canSpeak==publishGranted) stageSyncRequested=null
        if(joined && connected && canSpeak!=publishGranted && stageSyncRequested!=canSpeak){
            stageSyncRequested=canSpeak
            // The reconnect itself must survive this effect's connected-state
            // key change. Screen disposal still cancels the remembered scope.
            scope.launch {
                runCatching{voiceRoom?.localParticipant?.setMicrophoneEnabled(false)}
                disconnectAudio();connectVoice()
            }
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
            if (canSpeak && connected && publishGranted) runCatching { voiceRoom?.localParticipant?.setMicrophoneEnabled(true) }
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
            if(joining)CircularProgressIndicator() else {Text(message ?: "تعذر دخول الغرفة.");if(!roomInfo.isLocked||roomInfo.ownerId==session.userId)TextButton(onClick={joinRetry++}){Text("إعادة المحاولة")}}
            TextButton(onClick=onBack){Text("رجوع إلى الغرف")}
        }
        return
    }
    val keyboardVisible = WindowInsets.ime.getBottom(LocalDensity.current) > 0
    Box(Modifier.fillMaxSize().background(RoomStageBackground).imePadding().navigationBarsPadding()) {
        backgroundUrl?.let { AsyncImage(it,null,Modifier.matchParentSize(),contentScale=ContentScale.Crop) }
        Box(Modifier.matchParentSize().background(RoomStageBackground.copy(alpha=if(backgroundUrl==null).05f else .72f)))
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
            Row(Modifier.fillMaxWidth().padding(horizontal=8.dp,vertical=6.dp).background(RoomStagePanel.copy(alpha=.94f),RoundedCornerShape(16.dp)).padding(horizontal=4.dp,vertical=4.dp), verticalAlignment=Alignment.CenterVertically) {
                IconButton(onClick={requestExit()}){Icon(Icons.Rounded.ArrowBack,"مغادرة الغرفة",tint=Color.White)}
                Column(Modifier.weight(1f)){ Text(roomInfo.title,color=RoomStageInk,fontWeight=FontWeight.Bold,style=MaterialTheme.typography.titleMedium,maxLines=1,overflow=TextOverflow.Ellipsis); Text("مباشر • ${status?.memberCount ?: members.size}/${roomInfo.capacity}",color=RoomStageMuted,style=MaterialTheme.typography.labelMedium) }
                if(diamondsVisible) Row(verticalAlignment=Alignment.CenterVertically){
                    Icon(Icons.Rounded.Diamond,"الألماس",tint=RoomStageAccent,modifier=Modifier.size(18.dp)); Spacer(Modifier.width(3.dp)); Text("$diamonds",color=RoomStageInk,fontSize=12.sp,fontWeight=FontWeight.Bold)
                }
                Spacer(Modifier.width(6.dp))
                IconButton(
                    onClick={ scope.launch { val next=!saved; withContext(Dispatchers.IO){api.toggleSavedVoiceRoom(session,roomInfo.id,next)}.onSuccess{saved=next}.onFailure{message=friendlyRoomError(it.message)} } }
                ){Icon(if(saved)Icons.Rounded.Bookmark else Icons.Rounded.BookmarkBorder,if(saved)"إزالة من المحفوظات" else "حفظ الغرفة",tint=RoomStageAccent)}
                if(isOwner)IconButton(onClick={showSettings=true}){Icon(Icons.Rounded.Settings,"إعدادات الغرفة",tint=RoomStageInk)}
            }
            if(!keyboardVisible) Row(Modifier.fillMaxWidth().padding(horizontal=12.dp),horizontalArrangement=Arrangement.spacedBy(6.dp)) {
                if(roomInfo.isStudyRoom) OutlinedButton(onClick={showFiles=true},modifier=Modifier.weight(1f).heightIn(min=48.dp),shape=RoundedCornerShape(14.dp),border=BorderStroke(1.dp,RoomStageLine),colors=ButtonDefaults.outlinedButtonColors(contentColor=RoomStageInk),contentPadding=PaddingValues(horizontal=6.dp,vertical=8.dp)){Icon(Icons.Rounded.Description,null,modifier=Modifier.size(16.dp));Spacer(Modifier.width(4.dp));Text("الملفات (${sharedFiles.size})",style=MaterialTheme.typography.labelMedium)}
                if(isOwner&&roomInfo.isStudyRoom) Button(onClick={confirmEnd=true},colors=ButtonDefaults.buttonColors(containerColor=Color(0xFFFFB4AB),contentColor=Color(0xFF690005)),modifier=Modifier.weight(1f).heightIn(min=48.dp),shape=RoundedCornerShape(14.dp),contentPadding=PaddingValues(horizontal=6.dp,vertical=8.dp)){Text("إنهاء الغرفة",style=MaterialTheme.typography.labelMedium)}
                if(!canSpeak) OutlinedButton(onClick={
                    val slot=(1..unlockedMics).firstOrNull{n->members.none{it.micSlot==n&&it.micState in setOf("speaker","requested")}}
                    if(slot==null)message="لا توجد مقاعد متاحة الآن."
                    else scope.launch{withContext(Dispatchers.IO){api.requestVoiceMic(session,roomInfo.id,slot)}.onSuccess{message="تم إرسال طلب التحدث.";refreshMembers()}.onFailure{message=friendlyRoomError(it.message)}}
                },enabled=me?.micState!="requested",modifier=Modifier.weight(1f).heightIn(min=48.dp),shape=RoundedCornerShape(14.dp),border=BorderStroke(1.dp,RoomStageLine),colors=ButtonDefaults.outlinedButtonColors(contentColor=RoomStageInk,disabledContentColor=RoomStageMuted),contentPadding=PaddingValues(horizontal=6.dp,vertical=8.dp)){Text(if(me?.micState=="requested")"الطلب قيد المراجعة" else "رفع اليد",style=MaterialTheme.typography.labelMedium)}
            }
            message?.let { Surface(Modifier.fillMaxWidth().padding(horizontal=12.dp,vertical=4.dp),shape=RoundedCornerShape(14.dp),color=RoomStagePanel,border=BorderStroke(1.dp,RoomStageLine)){Text(it,color=RoomStageWarning,modifier=Modifier.padding(10.dp),style=MaterialTheme.typography.bodySmall)} }

            CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
                Row(Modifier.weight(1f).fillMaxWidth()) {
                    if (!keyboardVisible) MembersSidebar(members=members.filter{it.micState!="speaker"&&(roomInfo.isStudyRoom||it.roomRole!="owner")},session=session,onOpenProfile=onOpenProfile,onFollow={member->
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
                                Surface(color=RoomStagePanel,shape=RoundedCornerShape(14.dp),border=BorderStroke(1.dp,RoomStageLine),modifier=Modifier.fillMaxWidth().padding(horizontal=8.dp,vertical=2.dp)){
                                    Row(Modifier.padding(horizontal=10.dp,vertical=4.dp),verticalAlignment=Alignment.CenterVertically){
                                        Icon(Icons.Rounded.Reply,null,tint=RoomStageAccent,modifier=Modifier.size(18.dp)); Spacer(Modifier.width(5.dp)); Text("رد على ${target.userName}: ${target.message}",color=RoomStageMuted,style=MaterialTheme.typography.bodySmall,maxLines=1,overflow=TextOverflow.Ellipsis,modifier=Modifier.weight(1f)); IconButton(onClick={replyTarget=null}){Icon(Icons.Rounded.Close,"إلغاء الرد",tint=RoomStageInk,modifier=Modifier.size(20.dp))}
                                    }
                                }
                            }

                            Row(
                                Modifier.fillMaxWidth().padding(horizontal=8.dp,vertical=6.dp),
                                verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(6.dp)
                            ){
                                OutlinedTextField(
                                    value=chatText,onValueChange={chatText=it.take(500)},placeholder={Text("اكتب رسالة",color=RoomStageMuted)},singleLine=true,shape=RoundedCornerShape(16.dp),
                                    textStyle=MaterialTheme.typography.bodyMedium.copy(color=RoomStageInk),
                                    colors=OutlinedTextFieldDefaults.colors(focusedTextColor=RoomStageInk,unfocusedTextColor=RoomStageInk,cursorColor=RoomStageAccent,focusedBorderColor=RoomStageAccent,unfocusedBorderColor=RoomStageLine,focusedContainerColor=RoomStagePanel,unfocusedContainerColor=RoomStagePanel),
                                    modifier=Modifier.weight(1f),trailingIcon={IconButton(enabled=chatText.isNotBlank()&&!busy,onClick={ val text=chatText.trim(); val replyId=replyTarget?.id;busy=true;scope.launch{withContext(Dispatchers.IO){api.sendVoiceRoomMessage(session,roomInfo.id,text,replyId)}.onSuccess{if(chatText.trim()==text){chatText="";replyTarget=null};refreshFeed()}.onFailure{message=friendlyRoomError(it.message)};busy=false}}){Icon(Icons.Rounded.Send,"إرسال",tint=RoomStageAccent)}}
                                )
                            }
                            Row(Modifier.fillMaxWidth().padding(horizontal=8.dp,vertical=4.dp),verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(10.dp,Alignment.CenterHorizontally)){
                                if(diamondsVisible)FilledTonalIconButton(onClick={gate(StudentFeature.DIAMONDS){showGifts=true}},colors=IconButtonDefaults.filledTonalIconButtonColors(containerColor=RoomStagePanel,contentColor=RoomStageAccent),modifier=Modifier.size(48.dp)){Icon(Icons.Rounded.CardGiftcard,"هدايا")}
                                FilledTonalIconButton(onClick={ scope.launch { if(!connected) connectVoice() else disconnectAudio() } },colors=IconButtonDefaults.filledTonalIconButtonColors(containerColor=RoomStagePanel,contentColor=RoomStageInk),modifier=Modifier.size(48.dp)){Icon(if(connected)Icons.Rounded.WifiOff else Icons.Rounded.GraphicEq,if(connected)"قطع الصوت" else "الاتصال بالصوت")}
                                FilledIconButton(enabled=canSpeak&&(!connected||publishGranted),colors=IconButtonDefaults.filledIconButtonColors(containerColor=RoomStageAccent,contentColor=RoomStageBackground),modifier=Modifier.size(48.dp),onClick={
                                    if(ContextCompat.checkSelfPermission(context,Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED) permissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                                    else scope.launch { val next=!micOn; if(next&&!connected)connectVoice();runCatching{check(connected&&voiceRoom!=null&&(!next||(canSpeak&&publishGranted)));voiceRoom!!.localParticipant.setMicrophoneEnabled(next)}.onSuccess{micOn=next}.onFailure{message=friendlyRoomError(it.message)} }
                                }){Icon(if(micOn)Icons.Rounded.Mic else Icons.Rounded.MicOff,if(micOn)"كتم المايك" else "تشغيل المايك")}
                            }
                        }
                    }
                }
            }
        }
    }

    if(confirmExit) AlertDialog(shape=RoundedCornerShape(16.dp),onDismissRequest={confirmExit=false},title={Text("مغادرة الغرفة")},
        text={Text("إذا غادرت الآن تنتقل الاستضافة إلى عضو متصل، أو تُغلق الغرفة إن لم يبق أحد.")},
        confirmButton={Button(onClick={confirmExit=false;leaveRoomImmediately()}){Text("مغادرة")}},
        dismissButton={TextButton(onClick={confirmExit=false}){Text("إلغاء")}})
    if(confirmEnd) AlertDialog(shape=RoundedCornerShape(16.dp),onDismissRequest={if(!leaving)confirmEnd=false},title={Text("إنهاء الغرفة للجميع؟")},
        text={Text("سيُغلق الوصول إلى الغرفة والصوت والملفات. لن تُحذف سجلات الدراسة في هذه العملية.")},
        confirmButton={Button(enabled=!leaving,onClick={leaving=true;scope.launch{
            val result=withContext(Dispatchers.IO){api.endStudyRoom(session,roomInfo.id)}
            result.onSuccess{audioClosed->
                joined=false;disconnectAudio();reader?.second?.delete();reader=null;confirmEnd=false
                if(audioClosed)onBack() else {message="أُغلقت الغرفة في الخادم. لم يتأكد إيقاف الصوت لكل المشاركين.";leaving=false}
            }.onFailure{message=friendlyRoomError(it.message);leaving=false;confirmEnd=false}
        }},colors=ButtonDefaults.buttonColors(containerColor=MaterialTheme.colorScheme.error,contentColor=MaterialTheme.colorScheme.onError)){Text("تأكيد الإنهاء")}},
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
                        OutlinedButton(onClick = { pendingMemberAction = "kick" }, modifier = Modifier.fillMaxWidth()) { Text("طرد من الغرفة", color = MaterialTheme.colorScheme.error) }
                        if (isOwner) OutlinedButton(onClick = { pendingMemberAction = "ban" }, modifier = Modifier.fillMaxWidth()) { Text("حظر من الغرفة", color = MaterialTheme.colorScheme.error) }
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
                    colors = ButtonDefaults.buttonColors(containerColor=if(memberAction=="remove_mic")MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.error,contentColor=if(memberAction=="remove_mic")MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onError)
                ) { Text("تأكيد") }
            },
            dismissButton = { TextButton(onClick = { pendingMemberAction = null }) { Text("إلغاء") } }
        )
    }

    if(showSettings) RoomOwnerSettingsSheet(api,session,roomInfo.id,backgrounds,onDismiss={showSettings=false},onApplied={url->backgroundUrl=url;showSettings=false;refreshBackgrounds()})
    if(unlockConfirm && diamondsActive) AlertDialog(shape=RoundedCornerShape(16.dp),onDismissRequest={unlockConfirm=false},title={Text("فتح مايك إضافي؟")},text={Text("سيتم خصم السعر المحدد من الإدارة من رصيد الألماس.")},confirmButton={Button(onClick={unlockConfirm=false;scope.launch{withContext(Dispatchers.IO){api.unlockVoiceMic(session,roomInfo.id)}.onSuccess{unlockedMics=it;message="تم فتح المايك.";refreshWallet()}.onFailure{message=friendlyRoomError(it.message)}}}){Text("تأكيد الشراء")}},dismissButton={TextButton(onClick={unlockConfirm=false}){Text("إلغاء")}})
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun StudyRoomFilesSheet(files:List<StudyRoomFile>,busy:Boolean,readerVisible:Boolean,onDismiss:()->Unit,onShare:()->Unit,onOpen:(StudyRoomFile)->Unit,onDownload:(StudyRoomFile)->Unit) {
    ModalBottomSheet(onDismissRequest=onDismiss,shape=RoundedCornerShape(topStart=16.dp,topEnd=16.dp),containerColor=MaterialTheme.colorScheme.surface){
        Column(Modifier.fillMaxWidth().padding(horizontal=18.dp),verticalArrangement=Arrangement.spacedBy(8.dp)){
            Text("ملفات الدراسة",style=MaterialTheme.typography.headlineSmall,fontWeight=FontWeight.Bold)
            Text("ملفات خاصة بالأعضاء المتصلين: PDF وDOCX وTXT.",style=MaterialTheme.typography.bodyMedium,color=MaterialTheme.colorScheme.onSurfaceVariant)
            Button(onClick=onShare,enabled=!busy,modifier=Modifier.fillMaxWidth().heightIn(min=52.dp),shape=RoundedCornerShape(16.dp)){Icon(Icons.Rounded.Add,null);Spacer(Modifier.width(6.dp));Text("مشاركة ملف")}
            if(busy)LinearProgressIndicator(Modifier.fillMaxWidth())
            LazyColumn(Modifier.heightIn(max=360.dp),verticalArrangement=Arrangement.spacedBy(6.dp)){
                items(files,key={it.id}){file->
                    Surface(Modifier.fillMaxWidth(),shape=RoundedCornerShape(16.dp),color=MaterialTheme.colorScheme.surface,border=BorderStroke(1.dp,MaterialTheme.colorScheme.outlineVariant)){
                        Row(Modifier.padding(horizontal=10.dp,vertical=8.dp),verticalAlignment=Alignment.CenterVertically){
                            Surface(shape=RoundedCornerShape(14.dp),color=MaterialTheme.colorScheme.primaryContainer){Box(Modifier.size(44.dp),contentAlignment=Alignment.Center){Icon(Icons.Rounded.Description,"ملف",tint=MaterialTheme.colorScheme.onPrimaryContainer)}}
                            Spacer(Modifier.width(10.dp))
                            Column(Modifier.weight(1f)){Text(file.fileName,fontWeight=FontWeight.SemiBold,style=MaterialTheme.typography.bodyMedium,maxLines=2,overflow=TextOverflow.Ellipsis);Text("${file.fileSize/1024} KB",style=MaterialTheme.typography.labelMedium,color=MaterialTheme.colorScheme.onSurfaceVariant)}
                            if(readerVisible)TextButton(onClick={onOpen(file)},enabled=!busy,modifier=Modifier.heightIn(min=48.dp)){Text("قراءة")}
                            IconButton(onClick={onDownload(file)},enabled=!busy){Icon(Icons.Rounded.FileDownload,"تنزيل الملف",tint=MaterialTheme.colorScheme.primary)}
                        }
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
    Surface(color=RoomStagePanel.copy(alpha=.94f),shape=RoundedCornerShape(topStart=16.dp,topEnd=16.dp),border=BorderStroke(1.dp,RoomStageLine.copy(alpha=.65f)),modifier=Modifier.width(78.dp).fillMaxHeight()){
        LazyColumn(contentPadding=PaddingValues(vertical=8.dp),verticalArrangement=Arrangement.spacedBy(8.dp),horizontalAlignment=Alignment.CenterHorizontally){
            item{Text("المستمعون",color=RoomStageMuted,style=MaterialTheme.typography.labelMedium,fontWeight=FontWeight.Bold)}
            items(members,key={it.userId}){m->
                Column(horizontalAlignment=Alignment.CenterHorizontally,modifier=Modifier.width(72.dp)){
                    Box(Modifier.size(48.dp).clickable{onOpenProfile(m.userId)},contentAlignment=Alignment.Center){StudentAvatar(m.fullName,m.avatarUrl,null,42.dp)}
                    Text(m.fullName,color=RoomStageInk,style=MaterialTheme.typography.labelMedium,maxLines=1,textAlign=TextAlign.Center,overflow=TextOverflow.Ellipsis)
                    if(m.userId!=session.userId) TextButton(onClick={onFollow(m)},contentPadding=PaddingValues(0.dp),modifier=Modifier.heightIn(min=48.dp)){Text(if(m.isFollowing)"متابَع" else "متابعة",style=MaterialTheme.typography.labelSmall,color=if(m.isFollowing)RoomStageMuted else RoomStageAccent)}
                }
            }
        }
    }
}

@Composable
private fun RoomFeedRow(item:VoiceRoomFeedItem,onReply:()->Unit,onReact:(String)->Unit){
    when(item.kind){
        "gift" -> Surface(color=RoomStagePanel,shape=RoundedCornerShape(14.dp),border=BorderStroke(1.dp,Color(0xFFDAB86A))){
            Text("${item.userName} أرسل ${item.giftEmoji ?: "🎁"} ${if(item.targetUserId==null)"للجميع" else "إلى ${item.targetName}"}",color=Color(0xFFFFDD95),style=MaterialTheme.typography.bodyMedium,fontWeight=FontWeight.Bold,modifier=Modifier.padding(horizontal=12.dp,vertical=10.dp))
        }
        "message" -> Surface(color=RoomStagePanel.copy(alpha=.95f),shape=RoundedCornerShape(14.dp),border=BorderStroke(1.dp,RoomStageLine.copy(alpha=.7f))){
            Column(Modifier.padding(horizontal=10.dp,vertical=8.dp),verticalArrangement=Arrangement.spacedBy(4.dp)){
                item.replyToMessage?.let{ Text("↪ ${item.replyToName ?: "مستخدم"}: $it",color=RoomStageMuted,style=MaterialTheme.typography.labelMedium,maxLines=1,overflow=TextOverflow.Ellipsis) }
                Text("${item.userName}: ${item.message}",color=RoomStageInk,style=MaterialTheme.typography.bodyMedium)
                Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(2.dp)){
                    TextButton(onClick=onReply,colors=ButtonDefaults.textButtonColors(contentColor=RoomStageAccent),contentPadding=PaddingValues(0.dp),modifier=Modifier.weight(1f).heightIn(min=48.dp)){Icon(Icons.Rounded.Reply,"رد",modifier=Modifier.size(20.dp))}
                    listOf("❤️","👍","😂").forEach{r-> TextButton(onClick={onReact(r)},colors=ButtonDefaults.textButtonColors(contentColor=RoomStageInk),contentPadding=PaddingValues(0.dp),modifier=Modifier.weight(1f).heightIn(min=48.dp)){Text(r,fontSize=15.sp);item.reactions[r]?.takeIf{it>0}?.let{Text(" $it",style=MaterialTheme.typography.labelSmall)}} }
                }
            }
        }
        else -> Text(item.message,color=RoomStageMuted,style=MaterialTheme.typography.bodySmall)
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
        Text("المتحدثون",color=RoomStageInk,style=MaterialTheme.typography.titleSmall,fontWeight=FontWeight.Bold)
        repeat(2){row->
            Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceEvenly){
                repeat(5){col->
                    val slot=row*5+col+1;val locked=slot>unlockedMics;val occupant=members.firstOrNull{it.micSlot==slot&&it.micState in setOf("requested","speaker")}
                    val speaking = occupant?.userId?.let { uid ->
                        uid in speakingUserIds || ("u_" + uid.replace("-", "")) in speakingUserIds
                    } == true
                    Column(horizontalAlignment=Alignment.CenterHorizontally,modifier=Modifier.weight(1f).heightIn(min=60.dp).clickable{onSeatClick(slot,occupant,locked)}){
                        Surface(
                            Modifier.size(40.dp).then(if(speaking) Modifier.border(3.dp,RoomStagePositive.copy(alpha=pulse),CircleShape) else Modifier.border(1.dp,RoomStageLine,CircleShape)),
                            shape=CircleShape,
                            color=when{locked->RoomStageBackground;occupant?.micState=="speaker"->Color(0xFF235341);occupant?.micState=="requested"->Color(0xFF68502F);else->RoomStagePanel}
                        ){
                            Box(contentAlignment=Alignment.Center){
                                when{locked->Icon(Icons.Rounded.Lock,"مقفل",tint=RoomStageMuted);occupant!=null->StudentAvatar(occupant.fullName,occupant.avatarUrl,null,40.dp);else->Icon(Icons.Rounded.MicNone,"مايك $slot",tint=Color.White)}
                            }
                        }
                        Text(if(locked)"مقفل" else occupant?.fullName ?: "مايك $slot",color=RoomStageInk,style=MaterialTheme.typography.labelSmall,maxLines=1,textAlign=TextAlign.Center,overflow=TextOverflow.Ellipsis)
                        if(canManage&&occupant?.micState=="requested") TextButton(onClick={onAccept(occupant)},contentPadding=PaddingValues(0.dp),modifier=Modifier.heightIn(min=48.dp)){Text("قبول",style=MaterialTheme.typography.labelMedium,color=RoomStagePositive)}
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
    ModalBottomSheet(onDismissRequest=onDismiss,shape=RoundedCornerShape(topStart=16.dp,topEnd=16.dp),containerColor=MaterialTheme.colorScheme.surface){
        Column(Modifier.fillMaxWidth().padding(16.dp).navigationBarsPadding(),verticalArrangement=Arrangement.spacedBy(10.dp)){
            Row(verticalAlignment=Alignment.CenterVertically){Text("الهدايا",fontWeight=FontWeight.Bold,style=MaterialTheme.typography.headlineSmall,modifier=Modifier.weight(1f));Icon(Icons.Rounded.Diamond,null,tint=MaterialTheme.colorScheme.primary,modifier=Modifier.size(18.dp));Spacer(Modifier.width(4.dp));Text("$diamondBalance",fontWeight=FontWeight.Bold)}
            LazyRow(horizontalArrangement=Arrangement.spacedBy(8.dp)){items(gifts,key={it.id}){g->
                FilterChip(selected=selected?.id==g.id,onClick={selected=g;confirm=false},label={Column(horizontalAlignment=Alignment.CenterHorizontally){Text(g.iconKey.ifBlank{"🎁"},fontSize=28.sp);Row(verticalAlignment=Alignment.CenterVertically){Icon(Icons.Rounded.Diamond,null,tint=MaterialTheme.colorScheme.primary,modifier=Modifier.size(12.dp));Spacer(Modifier.width(2.dp));Text("${g.diamonds}",fontSize=10.sp)}}})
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
    ModalBottomSheet(onDismissRequest=onDismiss,shape=RoundedCornerShape(topStart=16.dp,topEnd=16.dp),containerColor=MaterialTheme.colorScheme.surface){
        Column(Modifier.fillMaxWidth().padding(16.dp).navigationBarsPadding(),verticalArrangement=Arrangement.spacedBy(10.dp)){
            Text("إعدادات الغرفة",fontWeight=FontWeight.Bold,style=MaterialTheme.typography.headlineSmall)
            Text("الخلفية",fontWeight=FontWeight.Bold)
            OutlinedButton(onClick={picker.launch("image/*")},enabled=!uploadBusy,modifier=Modifier.fillMaxWidth()){
                Icon(Icons.Rounded.PhotoLibrary,null);Spacer(Modifier.width(6.dp));Text(if(uploadBusy)"جارٍ الرفع..." else "اختيار من الاستوديو")
            }
            OutlinedButton(onClick={scope.launch{withContext(Dispatchers.IO){api.applyCustomVoiceRoomBackground(session,roomId,null)}.onSuccess{withContext(Dispatchers.IO){api.applyVoiceRoomBackground(session,roomId,null)};onApplied(null)}.onFailure{msg=friendlyRoomError(it.message)}}},modifier=Modifier.fillMaxWidth()){Text("إزالة الخلفية")}
            Text("من المتجر",fontWeight=FontWeight.Bold)
            LazyRow(horizontalArrangement=Arrangement.spacedBy(10.dp)){items(backgrounds.filter{it.isOwned||it.diamonds==0||diamondVisible},key={it.id}){bg->
                Card(Modifier.width(130.dp).clickable{
                    if(bg.isOwned) scope.launch{withContext(Dispatchers.IO){api.applyVoiceRoomBackground(session,roomId,bg.id)}.onSuccess{onApplied(bg.imageUrl)}.onFailure{msg=friendlyRoomError(it.message)}} else if(bg.diamonds==0||diamondActive)pendingBuy=bg else diamondGate=true
                },shape=RoundedCornerShape(16.dp),colors=CardDefaults.cardColors(containerColor=MaterialTheme.colorScheme.surface),border=BorderStroke(1.dp,MaterialTheme.colorScheme.outlineVariant)){
                    Column{AsyncImage(bg.imageUrl,bg.name,Modifier.fillMaxWidth().height(105.dp),contentScale=ContentScale.Crop);Text(bg.name,Modifier.padding(7.dp),fontWeight=FontWeight.Bold,fontSize=11.sp);Row(Modifier.padding(horizontal=7.dp),verticalAlignment=Alignment.CenterVertically){if(bg.isOwned)Text("استخدام",fontSize=10.sp,color=MaterialTheme.colorScheme.primary)else{Icon(Icons.Rounded.Diamond,null,tint=MaterialTheme.colorScheme.primary,modifier=Modifier.size(12.dp));Spacer(Modifier.width(2.dp));Text("${bg.diamonds}",fontSize=10.sp,color=MaterialTheme.colorScheme.primary)}};Spacer(Modifier.height(7.dp))}
                }
            }}
            msg?.let{Text(it,color=MaterialTheme.colorScheme.error)}
        }
    }
    if(diamondGate&&featureManager!=null) StudentFeatureGateDialog(featureManager,StudentFeature.DIAMONDS,onDismiss={diamondGate=false},onAvailable={diamondGate=false})
    pendingBuy?.takeIf{it.diamonds==0||diamondActive}?.let{bg->AlertDialog(shape=RoundedCornerShape(16.dp),onDismissRequest={pendingBuy=null},title={Text("شراء الخلفية؟")},text={Text("${bg.name} مقابل ${bg.diamonds} ألماسة.")},confirmButton={Button(onClick={pendingBuy=null;scope.launch{withContext(Dispatchers.IO){api.purchaseVoiceRoomBackground(session,bg.id)}.onSuccess{withContext(Dispatchers.IO){api.applyVoiceRoomBackground(session,roomId,bg.id)};onApplied(bg.imageUrl)}.onFailure{msg=friendlyRoomError(it.message)}}}){Text("تأكيد الشراء")}},dismissButton={TextButton(onClick={pendingBuy=null}){Text("إلغاء")}})}
}

private fun friendlyRoomError(raw:String?):String{
    val s=raw.orEmpty().lowercase()
    return when{
        "study_backend_unavailable" in s || ("could not find the function" in s && "student_study" in s) -> "خادم غرف الدراسة غير مفعّل لهذا الإصدار. لن يبدأ إنشاء أو خصم رصيد قبل جاهزيته."
        "study_livekit_not_configured" in s || "study_livekit_must_be_isolated" in s || "study_livekit_insecure_url" in s -> "خدمة الصوت الخاصة بغرف الدراسة غير مربوطة بخادم Beta."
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

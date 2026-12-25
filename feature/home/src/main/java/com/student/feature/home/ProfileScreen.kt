package com.student.feature.home

import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.student.core.data.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun ProfileScreen(
    api: SupabaseApi,
    session: StudentSession,
    profile: StudentProfile?,
    loadingProfile: Boolean,
    onProfileChanged: (StudentProfile) -> Unit,
    onRefreshProfile: () -> Unit,
    onOpenSupport: () -> Unit = {},
    onCreatePost: () -> Unit = {},
    onOpenVerificationPurchase: () -> Unit = {},
    onOpenProfile: (String) -> Unit = {}
) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var editor by remember { mutableStateOf<ProfileEditorState?>(null) }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    var stats by remember(session.userId) { mutableStateOf<ProfileStats?>(null) }
    var avatarPreview by remember { mutableStateOf<String?>(null) }
    var selectedPost by remember { mutableStateOf<PostItem?>(null) }
    var selectedReel by remember { mutableStateOf<ReelItem?>(null) }
    var tab by remember { mutableIntStateOf(0) }
    var shortUsernameAllowed by remember { mutableStateOf(false) }
    var usernameAvailable by remember { mutableStateOf<Boolean?>(null) }
    var usernameCheckFailed by remember { mutableStateOf(false) }
    var confirmLock by remember { mutableStateOf(false) }
    var activeChoice by remember { mutableStateOf<String?>(null) }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    val featureManager = LocalStudentFeatureManager.current
    val postsVisible = featureManager?.isVisible(StudentFeature.POSTS) != false
    val reelsVisible = featureManager?.isVisible(StudentFeature.REELS) != false
    val postsActive = postsVisible && featureManager?.isActive(StudentFeature.POSTS) != false
    val reelsActive = reelsVisible && featureManager?.isActive(StudentFeature.REELS) != false
    val visibleTab = when {
        tab == 0 && postsVisible -> 0
        tab == 1 && reelsVisible -> 1
        postsVisible -> 0
        reelsVisible -> 1
        else -> -1
    }
    var blockedFeature by remember { mutableStateOf<StudentFeature?>(null) }
    val media = remember(session, api, postsActive, reelsActive) { ProfileMediaState(api, session, session.userId) }

    fun enterFeature(feature: StudentFeature, onActive: () -> Unit) {
        if (featureManager?.isVisible(feature) == false) return
        if (featureManager?.isActive(feature) == false) blockedFeature = feature else onActive()
    }
    LaunchedEffect(visibleTab) { if (visibleTab >= 0) tab = visibleTab }
    LaunchedEffect(postsActive, reelsActive, postsVisible, reelsVisible) {
        if (!postsActive && selectedPost != null) {
            selectedPost = null
            if (postsVisible) blockedFeature = StudentFeature.POSTS
        }
        if (!reelsActive && selectedReel != null) {
            selectedReel = null
            if (reelsVisible) blockedFeature = StudentFeature.REELS
        }
        blockedFeature?.let { if (featureManager?.isVisible(it) == false) blockedFeature = null }
    }
    blockedFeature?.let { feature ->
        if (featureManager != null && featureManager.isVisible(feature)) {
            StudentFeatureGateDialog(featureManager, feature, onDismiss = { blockedFeature = null },
                onAvailable = { blockedFeature = null; tab = if (feature == StudentFeature.POSTS) 0 else 1 })
        }
    }

    LaunchedEffect(session, profile?.id, profile?.username) {
        if (profile != null) {
            withContext(Dispatchers.IO) { api.profileStats(session, profile.id) }
                .onSuccess { stats = it }
                .onFailure { message = "تعذر تحميل إحصاءات الملف." }
        }
    }
    LaunchedEffect(media, visibleTab, profile?.id, postsActive, reelsActive) {
        if (profile != null) {
            if (visibleTab == 0 && postsActive && media.posts.isEmpty()) media.loadPosts()
            if (visibleTab == 1 && reelsActive && media.reels.isEmpty()) media.loadReels()
        }
    }
    LaunchedEffect(profile?.identityLockedUntil) {
        while (profile != null && profile.identityLockRemainingMillis() > 0L) {
            now = System.currentTimeMillis()
            delay(1000)
        }
        now = System.currentTimeMillis()
    }
    LaunchedEffect(editor) {
        if (editor != null) {
            shortUsernameAllowed = withContext(Dispatchers.IO) {
                api.shortUsernameEntitled(session).getOrDefault(false)
            }
        }
    }
    LaunchedEffect(editor?.cleanUsername, profile?.username, shortUsernameAllowed) {
        usernameAvailable = null
        usernameCheckFailed = false
        val editing = editor ?: return@LaunchedEffect
        val p = profile ?: return@LaunchedEffect
        val candidate = editing.cleanUsername
        if (!editing.changedUsername(p)) { usernameAvailable = true; return@LaunchedEffect }
        if (!candidate.matches(Regex("[A-Za-z0-9_]{3,30}")) ||
            candidate.length == 3 && !shortUsernameAllowed) return@LaunchedEffect
        delay(400)
        val checked = withContext(Dispatchers.IO) { api.usernameAvailable(session, candidate) }
        if (editor === editing && editing.cleanUsername == candidate) {
            checked.onSuccess { usernameAvailable = it }.onFailure { usernameCheckFailed = true }
        }
    }
    LaunchedEffect(message) { if (message != null) { delay(4500); message = null } }

    BackHandler(enabled = editor != null || selectedReel != null || selectedPost != null) {
        if (busy) return@BackHandler
        if(confirmLock){confirmLock=false;return@BackHandler}
        if(activeChoice!=null){activeChoice=null;return@BackHandler}
        if (selectedReel != null) selectedReel = null else if (selectedPost != null) selectedPost = null else {
            editor = null
            message = null
        }
    }

    // Defer upload until Save, so all basic fields are committed atomically and the server
    // can apply one new lock to the complete change rather than locking mid-edit.
    val avatarPicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { picked ->
        if (picked != null && profile?.identityLockRemainingMillis() == 0L) editor?.avatarUri = picked
    }

    avatarPreview?.let { url -> StudentImageViewer(url, "profile-${session.userId}.jpg", { avatarPreview = null }) }
    selectedPost?.takeIf { postsActive }?.let { post ->
        PostDetailScreen(api, session, post, onBack = { selectedPost = null }, onOpenProfile = { selectedPost = null; onOpenProfile(it) })
        return
    }
    selectedReel?.takeIf { reelsActive }?.let { reel ->
        ReelsScreen(api, session, initialReelId = reel.id,
            onBack = { selectedReel = null }, onOpenProfile = { selectedReel = null; onOpenProfile(it) },
            profileUserId = session.userId)
        return
    }

    if (loadingProfile && profile == null) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
        return
    }
    if (profile == null) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("تعذر تحميل الملف الشخصي.")
                TextButton(onClick = onRefreshProfile) { Text("إعادة المحاولة") }
            }
        }
        return
    }

    val remaining = profile.identityLockRemainingMillis(now)
    val locked = remaining > 0L

    fun saveProfile() {
        val editing = editor ?: return
        val stillLocked = profile.identityLockRemainingMillis() > 0L
        val changed = !stillLocked && editing.basicChanged(profile)
        if (changed) {
            editing.validationError(profile, shortUsernameAllowed)?.let { message = it; return }
            if (editing.changedUsername(profile) && usernameAvailable != true) {
                message = "تحقق من توفر اسم المستخدم أولاً."
                return
            }
        }
        // Snapshot editor fields before IO. Locked fields always use the original values.
        val name = if (changed) editing.fullName.trim() else profile.fullName
        val username = if (changed) editing.cleanUsername else profile.username
        val governorate = if (changed) editing.governorate else profile.governorate
        val gender = editing.gender.takeIf { changed && it.isNotBlank() }
        val role = editing.requestedRole.takeIf { changed }
        val avatar = editing.avatarUri.takeIf { changed }
        val bio = editing.bio.trim()
        val status = editing.status
        val school = editing.schoolName.trim()
        val university = editing.universityName.trim()
        scope.launch {
            busy = true
            val outcome = withContext(Dispatchers.IO) {
                runCatching {
                    val avatarUrl = avatar?.let { uri ->
                        val file = StudentProfileIdentity.compressAvatar(context, uri)
                        val path = "${session.userId}/${java.util.UUID.randomUUID()}.jpg"
                        try {
                            api.uploadObjectFile(session, "avatars", path, file, "image/jpeg").getOrThrow()
                        } finally { file.delete() }
                    }
                    // The RPC can commit even if its response is lost; do not delete a possibly referenced avatar.
                    api.updateProfile(session, name, username, bio, status, governorate, school, university,
                        gender = gender, requestedRole = role, avatarUrl = avatarUrl).getOrThrow()
                    api.profile(session).getOrNull()
                }
            }
            busy = false
            outcome.onSuccess { updated ->
                if (updated != null) onProfileChanged(updated) else onRefreshProfile()
                editor = null
                message = "تم حفظ الملف الشخصي."
            }.onFailure { message = it.message ?: "تعذر حفظ الملف الشخصي." }
        }
    }

    if (confirmLock) {
        Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).padding(18.dp),
            verticalArrangement=Arrangement.spacedBy(16.dp)){
            Text("تثبيت بيانات الملف الشخصي",style=MaterialTheme.typography.titleLarge,fontWeight=FontWeight.Bold)
            Text("ستُثبّت البيانات الأساسية لمدة 30 يومًا. هل تؤكد الحفظ؟")
            Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.spacedBy(8.dp)){
                OutlinedButton(onClick={confirmLock=false},modifier=Modifier.weight(1f)){Text("إلغاء")}
                Button(onClick={confirmLock=false;saveProfile()},modifier=Modifier.weight(1f)){Text("تأكيد الحفظ")}
            }
        }
        return
    }

    val editing = editor
    if (editing != null) {
        LazyColumn(
            Modifier.fillMaxSize().imePadding().navigationBarsPadding(),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            item {
                Text("تعديل الملف الشخصي", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                if (locked) Text("إتاحة تعديل البيانات الأساسية بعد: " + profileLockTime(remaining),
                    color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(top = 8.dp))
            }
            message?.let { statusText -> item { Text(statusText, color = MaterialTheme.colorScheme.error) } }
            item {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (editing.avatarUri != null) {
                        AsyncImage(editing.avatarUri, "الصورة المختارة",
                            Modifier.size(72.dp).clip(CircleShape), contentScale = ContentScale.Crop)
                    } else StudentAvatar(profile.fullName, profile.avatarUrl, profile.profileFrameUrl, 72.dp)
                    OutlinedButton(enabled = !locked && !busy, onClick = { avatarPicker.launch("image/*") }) {
                        Text(if (profile.avatarUrl.isNullOrBlank()) "اختيار صورة" else "تغيير الصورة")
                    }
                }
                if (profile.avatarUrl.isNullOrBlank() && editing.avatarUri == null && !locked) {
                    Text("أضف صورة شخصية عند إكمال البيانات الأساسية؛ يمكنك تعديل النبذة وحدها دون ذلك.",
                        color=StudentMuted,fontSize=12.sp)
                }
            }
            item { ProfileField(editing.fullName, { editing.fullName = it.take(100) }, "الاسم الكامل", !locked && !busy) }
            item {
                Column {
                    ProfileField(editing.username, { editing.username = it.filterNot(Char::isWhitespace).take(30) },
                        "اسم المستخدم", !locked && !busy)
                    if (!locked && editing.changedUsername(profile)) {
                        val checkText = when {
                            usernameCheckFailed -> "تعذر التحقق الآن، أعد كتابة الاسم."
                            usernameAvailable == true -> "اسم المستخدم متاح"
                            usernameAvailable == false -> "اسم المستخدم غير متاح"
                            else -> "يجب التحقق من توفر اسم المستخدم"
                        }
                        Text(checkText, color = if (usernameAvailable == true) MaterialTheme.colorScheme.tertiary else StudentMuted, fontSize = 12.sp)
                    }
                }
            }
            item { ProfileChoice("المحافظة", editing.governorate, StudentProfileIdentity.governorates.map { it to it }, !locked && !busy, activeChoice=="المحافظة", { activeChoice=if(activeChoice=="المحافظة")null else "المحافظة" }) { editing.governorate = it; activeChoice=null } }
            item { ProfileChoice("الجنس", editing.gender, listOf("male" to "ذكر", "female" to "أنثى"), !locked && !busy, activeChoice=="الجنس", { activeChoice=if(activeChoice=="الجنس")null else "الجنس" }) { editing.gender = it; activeChoice=null } }
            item {
                ProfileChoice("نوع الحساب", editing.requestedRole, listOf("student" to "طالب", "teacher" to "مدرس"), !locked && !busy, activeChoice=="نوع الحساب", { activeChoice=if(activeChoice=="نوع الحساب")null else "نوع الحساب" }) { editing.requestedRole = it; activeChoice=null }
                if (editing.requestedRole == "teacher" && profile.role != "teacher")
                    Text("يخضع حساب المدرس لموافقة الإدارة قبل الحصول على صلاحياته.", color = StudentMuted, fontSize = 12.sp)
            }
            item { ProfileField(editing.bio, { editing.bio = it.take(500) }, "النبذة", !busy, multiline = true) }
            item { ProfileField(editing.schoolName, { editing.schoolName = it.take(140) }, "المدرسة (اختياري)", !busy) }
            item { ProfileField(editing.universityName, { editing.universityName = it.take(140) }, "الجامعة (اختياري)", !busy) }
            item {
                Text("خصوصية الحساب", fontWeight = FontWeight.Bold)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(editing.status == "public", { editing.status = "public" }, { Text("عام") }, enabled = !busy)
                    FilterChip(editing.status == "private", { editing.status = "private" }, { Text("خاص") }, enabled = !busy)
                }
            }
            item {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(enabled = !busy, onClick = { editor = null; message = null }, modifier = Modifier.weight(1f)) { Text("إلغاء") }
                    Button(enabled = !busy, onClick = {
                        if (!locked && editing.basicChanged(profile)) {
                            val error = editing.validationError(profile, shortUsernameAllowed)
                            if (error != null) { message = error; return@Button }
                            if (editing.changedUsername(profile) && usernameAvailable != true) {
                                message = "تحقق من توفر اسم المستخدم أولاً."
                                return@Button
                            }
                            activeChoice=null; confirmLock = true
                        } else saveProfile()
                    }, modifier = Modifier.weight(1f)) { Text(if (busy) "جارٍ الحفظ..." else "حفظ") }
                }
            }
        }
        return
    }

    LazyColumn(
        Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background),
        contentPadding = PaddingValues(bottom = 20.dp)
    ) {
        item {
            StudentOutlinedCard(Modifier.fillMaxWidth().padding(horizontal = StudentDimens.ScreenPadding, vertical = 10.dp)) {
            Column(Modifier.fillMaxWidth().padding(StudentDimens.ScreenPadding), verticalArrangement = Arrangement.spacedBy(StudentDimens.ContentGap)) {
                ProfileHeader(profile, stats, showPostsStat = postsVisible) { profile.avatarUrl?.let { avatarPreview = it } }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = { editor = ProfileEditorState(profile); activeChoice=null; message = null }, modifier = Modifier.weight(1f)) {
                        Text("تعديل الملف الشخصي", fontSize = 12.sp)
                    }
                    OutlinedButton(onClick = {
                        runCatching {
                            val share = Intent(Intent.ACTION_SEND).apply {
                                type = "text/plain"
                                putExtra(Intent.EXTRA_TEXT, "ملفي على Student: @${profile.username}\nstudent://profile/${profile.id}")
                            }
                            context.startActivity(Intent.createChooser(share, "مشاركة الملف الشخصي"))
                        }.onFailure { message = "تعذرت مشاركة الملف الشخصي." }
                    }, modifier = Modifier.weight(1f)) { Text("مشاركة الملف", fontSize = 12.sp) }
                }
                if (locked) Text("تعديل البيانات الأساسية بعد: " + profileLockTime(remaining), color = StudentMuted, fontSize = 11.sp)
                message?.let { Text(it, color = StudentMuted) }
            }
            }
        }
        if (visibleTab >= 0) {
            item {
                ProfileTabStrip(visibleTab, postsVisible, reelsVisible) { selected ->
                    enterFeature(if (selected == 0) StudentFeature.POSTS else StudentFeature.REELS) { tab = selected }
                }
            }
            if (visibleTab == 0 && postsActive || visibleTab == 1 && reelsActive) {
                profileMediaGrid(visibleTab, media,
                    onPost = { post -> enterFeature(StudentFeature.POSTS) { selectedPost = post } },
                    onReel = { reel -> enterFeature(StudentFeature.REELS) { selectedReel = reel } },
                    loadMore = {
                        scope.launch {
                            if (visibleTab == 0 && featureManager?.isActive(StudentFeature.POSTS) != false) media.loadPosts()
                            if (visibleTab == 1 && featureManager?.isActive(StudentFeature.REELS) != false) media.loadReels()
                        }
                    },
                    emptyMessage = if (visibleTab == 0) "لا توجد منشورات بعد." else "لا توجد ريلز بعد.")
            } else if (featureManager != null) item {
                Box(Modifier.fillMaxWidth().heightIn(min = 180.dp, max = 320.dp)) {
                    StudentFeatureUnavailableContent(featureManager, if (visibleTab == 0) StudentFeature.POSTS else StudentFeature.REELS)
                }
            }
        }
    }
}

@Composable
internal fun ProfileHeader(profile: StudentProfile, stats: ProfileStats?, showPostsStat: Boolean = true, onAvatar: () -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.clickable(enabled = !profile.avatarUrl.isNullOrBlank(), onClick = onAvatar)) {
            StudentAvatar(profile.fullName, profile.avatarUrl, profile.profileFrameUrl, 86.dp)
        }
        Spacer(Modifier.width(16.dp))
        Row(Modifier.weight(1f), horizontalArrangement = Arrangement.SpaceEvenly) {
            if (showPostsStat) ProfileStat(stats?.posts, "المنشورات")
            ProfileStat(stats?.followers, "المتابعون")
            ProfileStat(stats?.following, "يتابع")
        }
    }
    StudentName(profile.fullName, profile.isVerified, profile.verificationColor, style = MaterialTheme.typography.titleLarge)
    Text("@${profile.username}", color = StudentMuted, fontSize = 13.sp)
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        val roleLabel = when {
            profile.role.equals("teacher", true) -> "مدرس"
            profile.role.equals("admin", true) -> "إدارة"
            profile.requestedRole == "teacher" -> "طلب مدرس"
            else -> "طالب"
        }
        Surface(shape = RoundedCornerShape(20.dp), color = MaterialTheme.colorScheme.secondaryContainer) {
            Text(roleLabel, Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                color = MaterialTheme.colorScheme.onSecondaryContainer, fontSize = 12.sp, fontWeight = FontWeight.Medium)
        }
        if (profile.governorate.isNotBlank()) {
            Icon(Icons.Rounded.LocationOn, null, Modifier.size(15.dp), tint = StudentMuted)
            Text(profile.governorate, color = StudentMuted, fontSize = 12.sp)
        }
    }
    if (profile.bio.isNotBlank()) Text(profile.bio, lineHeight = 20.sp)
}

@Composable
private fun ProfileStat(value: Int?, label: String) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Text(value?.toString() ?: "—", fontWeight = FontWeight.Bold, fontSize = 18.sp)
        Text(label, color = StudentMuted, fontSize = 11.sp)
    }
}

@Composable
internal fun ProfileTabStrip(tab: Int, postsVisible: Boolean, reelsVisible: Boolean, onSelect: (Int) -> Unit) {
    val tabs = listOfNotNull(0.takeIf { postsVisible }, 1.takeIf { reelsVisible })
    if (tabs.isEmpty()) return
    TabRow(selectedTabIndex = tabs.indexOf(tab).coerceAtLeast(0), containerColor = MaterialTheme.colorScheme.surface, contentColor = MaterialTheme.colorScheme.primary) {
        tabs.forEach { key ->
            Tab(selected = tab == key, onClick = { onSelect(key) },
                icon = { Icon(if (key == 0) Icons.Rounded.GridOn else Icons.Rounded.SmartDisplay, null) },
                text = { Text(if (key == 0) "المنشورات" else "الريلز") })
        }
    }
}

/** Only actual records become tiles; the final row never contains fake grey cells. */
internal fun LazyListScope.profileMediaGrid(
    tab: Int, media: ProfileMediaState, onPost: (PostItem) -> Unit, onReel: (ReelItem) -> Unit,
    loadMore: () -> Unit, emptyMessage: String
) {
    if (tab == 0) {
        items(media.posts.chunked(3), key = { row -> "posts-" + row.first().id }) { row ->
            ProfileGridRow {
                row.forEach { post ->
                    val isVideo = post.postType.equals("video", true) || post.mediaMime?.startsWith("video/") == true
                    ProfileTile(Modifier.width(tileWidth), post.mediaUrl.takeUnless { isVideo }, post.content,
                        isVideo, onClick = { onPost(post) })
                }
            }
        }
    } else {
        items(media.reels.chunked(3), key = { row -> "reels-" + row.first().id }) { row ->
            ProfileGridRow {
                row.forEach { reel ->
                    ProfileTile(Modifier.width(tileWidth), reel.thumbnailUrl, reel.caption,
                        video = true, onClick = { onReel(reel) })
                }
            }
        }
    }
    val loading = if (tab == 0) media.loadingPosts else media.loadingReels
    val error = if (tab == 0) media.postsError else media.reelsError
    val empty = if (tab == 0) media.posts.isEmpty() else media.reels.isEmpty()
    val more = if (tab == 0) media.morePosts else media.moreReels
    item {
        Column(Modifier.fillMaxWidth().padding(16.dp), horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp)) {
            when {
                loading -> CircularProgressIndicator(Modifier.size(24.dp))
                error != null -> {
                    Text(error, color = MaterialTheme.colorScheme.error)
                    TextButton(onClick = loadMore) { Text("إعادة المحاولة") }
                }
                empty && !more -> Text(emptyMessage, color = StudentMuted)
                more && !empty -> TextButton(onClick = loadMore) { Text("تحميل المزيد") }
            }
        }
    }
}

private data class ProfileGridRowScope(val tileWidth: androidx.compose.ui.unit.Dp)

@Composable
private fun ProfileGridRow(content: @Composable ProfileGridRowScope.() -> Unit) {
    BoxWithConstraints(Modifier.fillMaxWidth().padding(top = 2.dp)) {
        val width = (maxWidth - 4.dp) / 3
        Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) { ProfileGridRowScope(width).content() }
    }
}

@Composable
private fun ProfileTile(modifier: Modifier, image: String?, caption: String, video: Boolean, onClick: () -> Unit) {
    val showImage = !image.isNullOrBlank() && (!video || !image.substringBefore('?').endsWith(".mp4", true))
    Surface(modifier.aspectRatio(1f).clickable(onClick = onClick),
        color = MaterialTheme.colorScheme.secondaryContainer) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            var imageFailed by remember(image) { mutableStateOf(false) }
            if (showImage && !imageFailed) {
                AsyncImage(image, if (video) "مصغّر الريل" else "صورة المنشور", Modifier.fillMaxSize(),
                    contentScale = ContentScale.Crop, onError = { imageFailed = true })
            } else if (video) {
                Column(Modifier.padding(8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Icon(Icons.Rounded.PlayCircle, "تشغيل الفيديو", Modifier.size(34.dp))
                    Text(caption.ifBlank { "تشغيل الفيديو" }, fontSize = 11.sp, maxLines = 2)
                }
            } else {
                Text(caption.ifBlank { if (imageFailed) "تعذر تحميل الصورة — اضغط لفتح المنشور" else "فتح المنشور" }, Modifier.padding(10.dp), fontSize = 12.sp, maxLines = 5)
            }
            if (video && showImage && !imageFailed) Icon(Icons.Rounded.SmartDisplay, "تشغيل الفيديو",
                Modifier.align(Alignment.TopEnd).padding(7.dp).size(20.dp), tint = Color.White)
        }
    }
}

@Composable
private fun ProfileField(value: String, change: (String) -> Unit, label: String, enabled: Boolean, multiline: Boolean = false) {
    OutlinedTextField(value, change, label = { Text(label) }, enabled = enabled,
        modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(14.dp),
        singleLine = !multiline, minLines = if (multiline) 3 else 1)
}

@Composable
private fun ProfileChoice(title:String,value:String,options:List<Pair<String,String>>,enabled:Boolean,expanded:Boolean,onToggle:()->Unit,onSelect:(String)->Unit){
    Column(Modifier.fillMaxWidth()){
        Text(title,fontSize=12.sp,color=StudentMuted,modifier=Modifier.padding(bottom=4.dp))
        OutlinedButton(onClick=onToggle,enabled=enabled,modifier=Modifier.fillMaxWidth()){
            Text(options.firstOrNull{it.first==value}?.second ?: value.ifBlank{"اختر"},Modifier.weight(1f))
            Icon(if(expanded)Icons.Rounded.KeyboardArrowUp else Icons.Rounded.ArrowDropDown,null)
        }
        if(expanded&&enabled){
            Surface(Modifier.fillMaxWidth(),shape=MaterialTheme.shapes.medium,color=MaterialTheme.colorScheme.surfaceVariant){
                Column(Modifier.fillMaxWidth()){
                    options.forEach{(key,label)->
                        TextButton(onClick={onSelect(key)},modifier=Modifier.fillMaxWidth()){
                            Text(label,Modifier.weight(1f))
                            if(key==value)Icon(Icons.Rounded.Check,"مختار")
                        }
                    }
                }
            }
        }
    }
}

private fun profileLockTime(remainingMillis: Long): String {
    val seconds = ((remainingMillis + 999L) / 1000L).coerceAtLeast(0)
    return "${seconds / 86400} يوم، ${seconds / 3600 % 24} ساعة، ${seconds / 60 % 60} دقيقة، ${seconds % 60} ثانية"
}

@Composable
fun ProfilePostMiniCard(post: PostItem) {
    StudentOutlinedCard(Modifier.fillMaxWidth()) {
        Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (post.content.isNotBlank()) Text(post.content, fontSize = 14.sp)
            post.mediaUrl?.takeIf { it.isNotBlank() }?.let { url ->
                if (post.postType.equals("video", true) || post.mediaMime?.startsWith("video/") == true) {
                    CommunityVideoPlayer(post)
                } else {
                    AsyncImage(
                        model = url,
                        contentDescription = "صورة المنشور",
                        modifier = Modifier.fillMaxWidth().heightIn(min = 160.dp, max = 420.dp),
                        contentScale = ContentScale.Crop
                    )
                }
            }
            Text(prettyTime(post.createdAt), color = StudentMuted, fontSize = 11.sp)
        }
    }
}

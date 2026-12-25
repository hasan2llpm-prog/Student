package com.student.feature.home

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.background
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import com.student.core.data.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun PublicProfileScreen(api: SupabaseApi, session: StudentSession, userId: String, onMessage: (String) -> Unit, onOpenProfile: (String) -> Unit = {}) {
    val scope = rememberCoroutineScope()
    var item by remember(userId) { mutableStateOf<StudentProfile?>(null) }
    var stats by remember(userId) { mutableStateOf<ProfileStats?>(null) }
    var following by remember(userId) { mutableStateOf(false) }
    var pending by remember(userId){mutableStateOf(false)}
    var busy by remember { mutableStateOf(true) }
    var message by remember { mutableStateOf<String?>(null) }
    var avatarPreview by remember { mutableStateOf<String?>(null) }
    var blockConfirm by remember { mutableStateOf(false) }
    var reportOpen by remember { mutableStateOf(false) }
    var reportReason by remember { mutableStateOf("") }
    var selectedReel by remember(userId) { mutableStateOf<ReelItem?>(null) }
    var tab by remember(userId) { mutableIntStateOf(0) }
    var selectedPost by remember(userId) { mutableStateOf<PostItem?>(null) }
    var privateAccount by remember(userId) { mutableStateOf(false) }
    var mutualAccess by remember(userId) { mutableStateOf(false) }
    val featureManager = LocalStudentFeatureManager.current
    val postsVisible = featureManager?.isVisible(StudentFeature.POSTS) != false
    val reelsVisible = featureManager?.isVisible(StudentFeature.REELS) != false
    val chatsVisible = featureManager?.isVisible(StudentFeature.CHATS) != false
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
    val media = remember(userId, mutualAccess, session, api, postsActive, reelsActive) { ProfileMediaState(api, session, userId) }
    fun enterFeature(feature: StudentFeature, action: () -> Unit) {
        if (featureManager?.isVisible(feature) == false) return
        if (featureManager?.isActive(feature) == false) blockedFeature = feature else action()
    }
    LaunchedEffect(visibleTab) { if (visibleTab >= 0) tab = visibleTab }
    LaunchedEffect(postsActive, reelsActive, postsVisible, reelsVisible, chatsVisible) {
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
                onAvailable = {
                    blockedFeature = null
                    if (feature == StudentFeature.POSTS) tab = 0
                    if (feature == StudentFeature.REELS) tab = 1
                })
        }
    }
    LaunchedEffect(media, visibleTab, mutualAccess, postsActive, reelsActive) {
        if (mutualAccess) {
            if (visibleTab == 0 && postsActive && media.posts.isEmpty()) media.loadPosts()
            if (visibleTab == 1 && reelsActive && media.reels.isEmpty()) media.loadReels()
        }
    }
    BackHandler(enabled = selectedReel != null || selectedPost != null || blockConfirm || reportOpen) {
        if(busy)return@BackHandler
        when { blockConfirm -> blockConfirm=false;reportOpen -> reportOpen=false;selectedReel!=null -> selectedReel=null;else -> selectedPost=null }
    }

    LaunchedEffect(userId, session) {
        busy = true
        val exact = withContext(Dispatchers.IO) { api.profileById(session, userId) }
        exact.onSuccess { p ->
            stats = withContext(Dispatchers.IO) { api.profileStats(session, p.id).getOrNull() }
            following = withContext(Dispatchers.IO) { api.isFollowing(session, p.id).getOrDefault(false) }
            pending=withContext(Dispatchers.IO){api.pendingFollowRequest(session,p.id).getOrDefault(false)}
            privateAccount = p.accountStatus.equals("private", true)
            mutualAccess = !privateAccount || p.id == session.userId || withContext(Dispatchers.IO) { api.isMutualFollow(session, p.id).getOrDefault(false) }
            item = p
        }.onFailure { message = it.message ?: "تعذر تحميل الحساب." }
        busy = false
    }
    LaunchedEffect(message) { if (message != null) { kotlinx.coroutines.delay(2600); message = null } }

    avatarPreview?.let { url ->
        StudentImageViewer(url = url, fileName = "profile-$userId.jpg", onDismiss = { avatarPreview = null })
    }
    selectedPost?.takeIf { postsActive && mutualAccess }?.let { post ->
        PostDetailScreen(api, session, post, onBack = { selectedPost = null }, onOpenProfile = { selectedPost = null; onOpenProfile(it) })
        return
    }

    selectedReel?.takeIf { reelsActive && mutualAccess }?.let { reel ->
        ReelsScreen(api, session, initialReelId = reel.id, onBack = { selectedReel = null }, onOpenProfile = { selectedReel = null; onOpenProfile(it) }, profileUserId = userId)
        return
    }

    if (busy && item == null) { Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }; return }
    val p = item
    if (p == null) { Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Text(message ?: "الحساب غير متاح") }; return }


    if (blockConfirm) {
        AlertDialog(
            onDismissRequest = { if (!busy) blockConfirm = false },
            title = { Text("حظر هذا الحساب؟") },
            text = { Text("لن يتمكن هذا الحساب من متابعتك أو مراسلتك. يمكنك إلغاء الحظر لاحقاً.") },
            confirmButton = { Button(enabled = !busy, onClick = { scope.launch { busy = true; withContext(Dispatchers.IO) { api.blockUser(session, userId) }.onSuccess { message = "تم حظر الحساب."; blockConfirm = false }.onFailure { message = it.message }; busy = false } }) { Text("تأكيد الحظر") } },
            dismissButton = { TextButton(enabled = !busy, onClick = { blockConfirm = false }) { Text("إلغاء") } }
        )
        return
    }
    if (reportOpen) {
        AlertDialog(
            modifier = Modifier.imePadding(),
            onDismissRequest = { if (!busy) reportOpen = false },
            title = { Text("الإبلاغ عن الحساب") },
            text = { OutlinedTextField(reportReason, { reportReason = it.take(1000) }, label = { Text("سبب البلاغ") }, modifier = Modifier.fillMaxWidth(), minLines = 3) },
            confirmButton = { Button(enabled = !busy && reportReason.trim().length >= 3, onClick = { scope.launch { busy = true; withContext(Dispatchers.IO) { api.reportUser(session, userId, reportReason) }.onSuccess { message = "تم إرسال البلاغ للإدارة."; reportReason = ""; reportOpen = false }.onFailure { message = it.message }; busy = false } }) { Text("إرسال البلاغ") } },
            dismissButton = { TextButton(enabled = !busy, onClick = { reportOpen = false }) { Text("إلغاء") } }
        )
        return
    }

    LazyColumn(
        Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background),
        contentPadding = PaddingValues(bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        item {
            StudentOutlinedCard(Modifier.fillMaxWidth().padding(horizontal = StudentDimens.ScreenPadding, vertical = 10.dp)) {
            Column(Modifier.fillMaxWidth().padding(StudentDimens.ScreenPadding), verticalArrangement = Arrangement.spacedBy(StudentDimens.ContentGap)) {
                ProfileHeader(p, stats, showPostsStat = postsVisible) { p.avatarUrl?.let { avatarPreview = it } }
                if (p.id != session.userId) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(
                            onClick = {
                                scope.launch {
                                    busy = true
                                    val r = withContext(Dispatchers.IO) { api.setFollowing(session, p.id, !following&&!pending) }
                                    r.onSuccess {
                                        following=withContext(Dispatchers.IO){api.isFollowing(session,p.id).getOrDefault(false)}
                                        pending=withContext(Dispatchers.IO){api.pendingFollowRequest(session,p.id).getOrDefault(false)}
                                        mutualAccess = !privateAccount || withContext(Dispatchers.IO) { api.isMutualFollow(session, p.id).getOrDefault(false) }
                                        stats = withContext(Dispatchers.IO) { api.profileStats(session, p.id).getOrNull() }
                                        message = if(pending)"تم إرسال طلب المتابعة." else if (following) "تمت المتابعة." else "تم إلغاء المتابعة أو الطلب."
                                    }.onFailure { message = it.message }
                                    busy = false
                                }
                            },
                            modifier = Modifier.weight(1f), enabled = !busy,
                            colors = ButtonDefaults.buttonColors(containerColor = StudentBlue)
                        ) { Text(if(pending)"إلغاء الطلب" else if(following)"إلغاء المتابعة" else if(privateAccount)"طلب متابعة" else "متابعة") }
                        if (chatsVisible) OutlinedButton(
                            onClick = {
                                enterFeature(StudentFeature.CHATS) {
                                    scope.launch {
                                        if (featureManager?.isActive(StudentFeature.CHATS) == false) return@launch
                                        busy = true
                                        val r = withContext(Dispatchers.IO) { api.startDirectChat(session, p.id) }
                                        busy = false
                                        r.onSuccess { conversation ->
                                            enterFeature(StudentFeature.CHATS) { onMessage(conversation) }
                                        }.onFailure { message = it.message }
                                    }
                                }
                            }, modifier = Modifier.weight(1f), enabled = !busy
                        ) { Text("مراسلة") }
                    }
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        TextButton(onClick = { reportOpen = true }, modifier = Modifier.weight(1f)) { Text("إبلاغ") }
                        TextButton(onClick = { blockConfirm = true }, modifier = Modifier.weight(1f), colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error)) { Text("حظر") }
                    }
                }
            }
            }
        }
        if (visibleTab >= 0) {
            item {
                ProfileTabStrip(visibleTab, postsVisible, reelsVisible) { selected ->
                    enterFeature(if (selected == 0) StudentFeature.POSTS else StudentFeature.REELS) { tab = selected }
                }
            }
            if (!mutualAccess) item {
                Text("هذا الحساب خاص. المحتوى يظهر فقط عند وجود متابعة متبادلة.",
                    color = StudentMuted, modifier = Modifier.fillMaxWidth().padding(24.dp))
            } else if (visibleTab == 0 && postsActive || visibleTab == 1 && reelsActive) {
                profileMediaGrid(visibleTab, media,
                    onPost = { post -> enterFeature(StudentFeature.POSTS) { selectedPost = post } },
                    onReel = { reel -> enterFeature(StudentFeature.REELS) { selectedReel = reel } },
                    loadMore = { scope.launch {
                        if (visibleTab == 0 && featureManager?.isActive(StudentFeature.POSTS) != false) media.loadPosts()
                        if (visibleTab == 1 && featureManager?.isActive(StudentFeature.REELS) != false) media.loadReels()
                    } },
                    emptyMessage = if (visibleTab == 0) "لا توجد منشورات لهذا الحساب." else "لا توجد ريلز لهذا الحساب.")
            } else if (featureManager != null) item {
                Box(Modifier.fillMaxWidth().heightIn(min = 180.dp, max = 320.dp)) {
                    StudentFeatureUnavailableContent(featureManager, if (visibleTab == 0) StudentFeature.POSTS else StudentFeature.REELS)
                }
            }
        }
        message?.let { item { Text(it, color = StudentMuted, modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp)) } }
    }
}

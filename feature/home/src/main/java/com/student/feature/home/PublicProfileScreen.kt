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
fun PublicProfileScreen(api: SupabaseApi, session: StudentSession, userId: String, onMessage: (String) -> Unit) {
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
    val media = remember(userId, mutualAccess, session, api) { ProfileMediaState(api, session, userId) }
    LaunchedEffect(media, tab, mutualAccess) {
        if (mutualAccess) {
            if (tab == 0 && media.posts.isEmpty()) media.loadPosts()
            if (tab == 1 && media.reels.isEmpty()) media.loadReels()
        }
    }
    BackHandler(enabled = selectedReel != null || selectedPost != null) {
        if (selectedReel != null) selectedReel = null else selectedPost = null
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
    selectedPost?.let { post ->
        PostDetailScreen(api, session, post, onBack = { selectedPost = null })
        return
    }

    selectedReel?.let { reel ->
        ReelsScreen(api, session, initialReelId = reel.id, onBack = { selectedReel = null }, onOpenProfile = { selectedReel = null }, profileUserId = userId)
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
    }

    LazyColumn(
        Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface),
        contentPadding = PaddingValues(bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        item {
            Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                ProfileHeader(p, stats) { p.avatarUrl?.let { avatarPreview = it } }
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
                        OutlinedButton(
                            onClick = {
                                scope.launch {
                                    busy = true
                                    val r = withContext(Dispatchers.IO) { api.startDirectChat(session, p.id) }
                                    busy = false
                                    r.onSuccess { onMessage(it) }.onFailure { message = it.message }
                                }
                            }, modifier = Modifier.weight(1f), enabled = !busy
                        ) { Text("مراسلة") }
                    }
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        TextButton(onClick = { reportOpen = true }, modifier = Modifier.weight(1f)) { Text("إبلاغ") }
                        TextButton(onClick = { blockConfirm = true }, modifier = Modifier.weight(1f), colors = ButtonDefaults.textButtonColors(contentColor = Color(0xFFC62828))) { Text("حظر") }
                    }
                }
            }
        }
        item { ProfileTabStrip(tab) { tab = it } }
        if (mutualAccess) {
            profileMediaGrid(tab, media, onPost = { selectedPost = it }, onReel = { selectedReel = it },
                loadMore = { scope.launch { if (tab == 0) media.loadPosts() else media.loadReels() } },
                emptyMessage = if (tab == 0) "لا توجد منشورات لهذا الحساب." else "لا توجد ريلز لهذا الحساب.")
        } else item {
            Text("هذا الحساب خاص. المنشورات والريلز تظهر فقط عند وجود متابعة متبادلة.",
                color = StudentMuted, modifier = Modifier.fillMaxWidth().padding(24.dp))
        }
        message?.let { item { Text(it, color = StudentMuted, modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp)) } }
    }
}

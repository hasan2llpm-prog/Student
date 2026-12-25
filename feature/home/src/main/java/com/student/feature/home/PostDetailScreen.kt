package com.student.feature.home

import android.content.Intent
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.student.core.data.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
internal fun PostDetailScreen(
    api: SupabaseApi,
    session: StudentSession,
    post: PostItem,
    onBack: () -> Unit,
    onOpenProfile: (String) -> Unit = {}
) {
    val featureManager = LocalStudentFeatureManager.current
    if (featureManager != null && !featureManager.isActive(StudentFeature.POSTS)) {
        StudentFeatureUnavailableContent(featureManager, StudentFeature.POSTS)
        return
    }
    val scope = rememberCoroutineScope()
    var liked by remember(post.id) { mutableStateOf(false) }
    var likeCount by remember(post.id) { mutableIntStateOf(0) }
    var likeCountKnown by remember(post.id){mutableStateOf(false)}
    var likeBusy by remember(post.id){mutableStateOf(false)}
    var likeError by remember(post.id){mutableStateOf<String?>(null)}
    var commentCount by remember(post.id) { mutableIntStateOf(0) }
    var showComments by remember(post.id) { mutableStateOf(false) }
    var showLikes by remember(post.id) { mutableStateOf(false) }
    var showShare by remember(post.id) { mutableStateOf(false) }
    var imageOpen by remember(post.id) { mutableStateOf(false) }

    fun refresh() {
        scope.launch {
            liked = withContext(Dispatchers.IO) { api.isPostLiked(session, post.id).getOrDefault(false) }
            withContext(Dispatchers.IO){api.postLikeCount(session,post.id)}.onSuccess{likeCount=it;likeCountKnown=true}
            commentCount = withContext(Dispatchers.IO) { api.comments(session, post.id).getOrDefault(emptyList()).size }
        }
    }
    LaunchedEffect(post.id) { refresh() }

    val postMediaUrl = post.mediaUrl
    if (imageOpen && !post.postType.equals("video", true) && !postMediaUrl.isNullOrBlank()) {
        StudentImageViewer(postMediaUrl, "student-post-${post.id}.jpg") { imageOpen = false }
    }
    if (showComments) {
        CommunityComments(api,session,post.id,null,onOpenProfile=onOpenProfile){showComments=false;refresh()}
        return
    }
    if (showLikes) {
        PostLikesPage(api,session,post.id,likeCount.takeIf{likeCountKnown},onDismiss={showLikes=false},onOpenProfile=onOpenProfile,inContent=true)
        return
    }
    if (showShare) {
        PostShareSheet(api, session, post, onDismiss = { showShare = false })
    }

    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(bottom = 28.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        item {
            Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 5.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onBack) { Icon(Icons.Rounded.ArrowBack, "رجوع") }
                Text("المنشور", fontWeight = FontWeight.Black, fontSize = 19.sp, modifier = Modifier.weight(1f))
                IconButton(onClick = { showShare = true }) { Icon(Icons.Rounded.Share, "مشاركة") }
            }
            HorizontalDivider()
        }
        item {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 14.dp).clickable { onOpenProfile(post.userId) },
                verticalAlignment = Alignment.CenterVertically
            ) {
                StudentAvatar(post.authorName, post.authorAvatarUrl, post.authorFrameUrl, 45.dp)
                Spacer(Modifier.width(9.dp))
                Column(Modifier.weight(1f)) {
                    StudentName(post.authorName, post.authorVerified, post.authorVerificationColor)
                    Text("@${post.authorUsername} • ${prettyTime(post.createdAt)}", color = StudentMuted, fontSize = 11.sp)
                }
            }
        }
        if (post.content.isNotBlank()) item {
            Text(post.content, Modifier.fillMaxWidth().padding(horizontal = 14.dp), fontSize = 16.sp, lineHeight = 24.sp)
        }
        post.mediaUrl?.takeIf { it.isNotBlank() }?.let { url ->
            item {
                if (post.postType.equals("video", true) || post.mediaMime?.startsWith("video/") == true) {
                    CommunityVideoPlayer(post, Modifier.padding(horizontal = 12.dp))
                } else {
                    AsyncImage(
                        model = url,
                        contentDescription = "صورة المنشور",
                        modifier = Modifier.fillMaxWidth().heightIn(min = 260.dp, max = 680.dp).clickable { imageOpen = true },
                        contentScale = ContentScale.Crop
                    )
                }
            }
        }
        item {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                FilledTonalButton(enabled=!likeBusy,onClick={
                    if(!likeBusy){
                        likeBusy=true;likeError=null
                        val next=!liked
                        scope.launch{
                            try{
                                withContext(Dispatchers.IO){api.setPostLiked(session,post.id,next)}
                                    .onSuccess{
                                        liked=next
                                        if(likeCountKnown)likeCount=(likeCount+if(next)1 else -1).coerceAtLeast(0)
                                        else withContext(Dispatchers.IO){api.postLikeCount(session,post.id)}.onSuccess{likeCount=it;likeCountKnown=true}
                                    }.onFailure{likeError="تعذر تحديث الإعجاب."}
                            }finally{likeBusy=false}
                        }
                    }
                }){
                    Icon(if(liked)Icons.Rounded.Favorite else Icons.Rounded.FavoriteBorder,if(liked)"إلغاء الإعجاب" else "إعجاب")
                }
                OutlinedButton(onClick = { showComments = true },modifier=Modifier.weight(1f)) {
                    Icon(Icons.Rounded.ChatBubbleOutline, null); Spacer(Modifier.width(4.dp)); Text("تعليق")
                }
                IconButton(onClick = { showShare = true }) { Icon(Icons.Rounded.Share, "مشاركة") }
            }
            Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically){
                TextButton(onClick={showLikes=true},modifier=Modifier.weight(1f)){Text(if(likeCountKnown)"$likeCount إعجاب" else "الإعجابات")}
                TextButton(onClick={showComments=true},modifier=Modifier.weight(1f)){Text("تعليقات $commentCount")}
            }
        }
        likeError?.let{error->item{Text(error,Modifier.padding(horizontal=14.dp),color=MaterialTheme.colorScheme.error,fontSize=12.sp)}}
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PostShareSheet(api: SupabaseApi, session: StudentSession, post: PostItem, onDismiss: () -> Unit) {
    val featureManager=LocalStudentFeatureManager.current
    if(featureManager!=null&&!featureManager.isActive(StudentFeature.POSTS))return
    val chatsVisible=featureManager?.isVisible(StudentFeature.CHATS)!=false
    val chatsActive=chatsVisible&&featureManager?.isActive(StudentFeature.CHATS)!=false
    var chatsBlocked by remember{mutableStateOf(false)}
    LaunchedEffect(chatsVisible){if(!chatsVisible)chatsBlocked=false}
    if(chatsBlocked&&featureManager!=null&&chatsVisible){
        StudentFeatureGateDialog(featureManager,StudentFeature.CHATS,
            onDismiss={chatsBlocked=false},onAvailable={chatsBlocked=false})
    }
    val scope=rememberCoroutineScope()
    val context=LocalContext.current
    val clipboard=LocalClipboardManager.current
    val link="student://post/${post.id}"
    // For other people's posts, forward only the link so the receiver's post
    // authorization is still checked instead of copying potentially private text.
    val shareText=if(post.userId==session.userId&&post.content.isNotBlank())"${post.content.take(180)}\n$link" else link
    var conversations by remember(session.userId,post.id){mutableStateOf<List<ConversationItem>>(emptyList())}
    var query by remember(session.userId,post.id){mutableStateOf("")}
    var loading by remember(session.userId,post.id){mutableStateOf(chatsActive)}
    var loadError by remember(session.userId,post.id){mutableStateOf<String?>(null)}
    var refreshRevision by remember(session.userId,post.id){mutableIntStateOf(0)}
    var message by remember(session.userId,post.id){mutableStateOf<String?>(null)}
    var sending by remember(session.userId,post.id){mutableStateOf<String?>(null)}
    var sentIds by remember(session.userId,post.id){mutableStateOf<Set<String>>(emptySet())}
    var uncertainIds by remember(session.userId,post.id){mutableStateOf<Set<String>>(emptySet())}
    LaunchedEffect(session.userId,session.accessToken,post.id,chatsActive,refreshRevision){
        conversations=emptyList();loadError=null
        if(!chatsActive){loading=false;return@LaunchedEffect}
        loading=true
        try{
            val result=withContext(Dispatchers.IO){
                coroutineScope{
                    val hidden=async{api.hiddenConversationIds(session)}
                    val list=async{api.conversations(session)}
                    runCatching{
                        val hiddenIds=hidden.await().getOrThrow()
                        list.await().getOrThrow().filter{
                            it.id.isNotBlank()&&it.id !in hiddenIds&&(it.kind!="channel"||it.myRole in setOf("owner","admin"))
                        }.distinctBy{it.id}
                    }
                }
            }
            result.onSuccess{conversations=it}.onFailure{loadError="تعذر تحميل المحادثات."}
        }finally{loading=false}
    }
    val matching=remember(conversations,query){conversations.filter{query.isBlank()||it.title.contains(query.trim(),ignoreCase=true)}}

    fun sendTo(conv:ConversationItem){
        if(sending!=null||conv.id in sentIds||conv.id in uncertainIds)return
        if(featureManager?.isActive(StudentFeature.POSTS)==false)return
        if(featureManager?.isActive(StudentFeature.CHATS)==false){chatsBlocked=featureManager?.isVisible(StudentFeature.CHATS)==true;return}
        if(!chatsActive)return
        sending=conv.id;message=null
        scope.launch{
            try{
                if(featureManager?.isActive(StudentFeature.POSTS)==false||featureManager?.isActive(StudentFeature.CHATS)==false)return@launch
                withContext(Dispatchers.IO){api.sendMessage(session,conv.id,shareText)}.onSuccess{
                    sentIds=sentIds+conv.id;message="تم الإرسال إلى ${conv.title}."
                }.onFailure{
                    if(it is java.io.IOException){
                        uncertainIds=uncertainIds+conv.id
                        message="تعذر تأكيد الإرسال؛ راجع المحادثة قبل إعادة المحاولة."
                    }else message="تعذر إرسال المنشور."
                }
            }finally{sending=null}
        }
    }

    ModalBottomSheet(onDismissRequest=onDismiss){
        Column(Modifier.fillMaxWidth().imePadding().navigationBarsPadding().padding(horizontal=16.dp,vertical=8.dp),
            verticalArrangement=Arrangement.spacedBy(9.dp)){
            Text("مشاركة المنشور",fontWeight=FontWeight.Bold,fontSize=21.sp)
            Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.spacedBy(8.dp)){
                OutlinedButton(onClick={clipboard.setText(AnnotatedString(link));message="تم نسخ الرابط."},modifier=Modifier.weight(1f)){
                    Icon(Icons.Rounded.ContentCopy,null);Spacer(Modifier.width(5.dp));Text("نسخ الرابط")
                }
                OutlinedButton(onClick={
                    val intent=Intent(Intent.ACTION_SEND).apply{type="text/plain";putExtra(Intent.EXTRA_TEXT,shareText)}
                    context.startActivity(Intent.createChooser(intent,"مشاركة المنشور"))
                },modifier=Modifier.weight(1f)){
                    Icon(Icons.Rounded.Share,null);Spacer(Modifier.width(5.dp));Text("تطبيق آخر")
                }
            }
            if(chatsVisible&&!chatsActive)TextButton(onClick={chatsBlocked=true}){Text("إرسال داخل Student")}
            if(chatsActive){
                OutlinedTextField(query,{query=it.take(80)},modifier=Modifier.fillMaxWidth(),singleLine=true,
                    leadingIcon={Icon(Icons.Rounded.Search,"بحث")},placeholder={Text("بحث في المحادثات")})
                when{
                    loading->Box(Modifier.fillMaxWidth().height(80.dp),contentAlignment=Alignment.Center){CircularProgressIndicator(Modifier.size(26.dp))}
                    loadError!=null->Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically){
                        Text(loadError.orEmpty(),Modifier.weight(1f),color=MaterialTheme.colorScheme.error,fontSize=12.sp)
                        TextButton(onClick={refreshRevision++}){Text("إعادة المحاولة")}
                    }
                    conversations.isEmpty()->Text("لا توجد محادثات للإرسال.",color=MaterialTheme.colorScheme.onSurfaceVariant,modifier=Modifier.padding(vertical=12.dp))
                    matching.isEmpty()->Text("لا توجد نتائج.",color=MaterialTheme.colorScheme.onSurfaceVariant,modifier=Modifier.padding(vertical=12.dp))
                    else->LazyColumn(Modifier.fillMaxWidth().heightIn(max=340.dp)){
                        items(matching,key={it.id}){conv->
                            ListItem(
                                headlineContent={Text(conv.title,maxLines=1,overflow=TextOverflow.Ellipsis)},
                                leadingContent={StudentAvatar(conv.title,conv.avatarUrl,conv.profileFrameUrl,42.dp)},
                                trailingContent={
                                    when{
                                        sending==conv.id->CircularProgressIndicator(Modifier.size(22.dp),strokeWidth=2.dp)
                                        conv.id in sentIds->Icon(Icons.Rounded.Check,"تم الإرسال",tint=MaterialTheme.colorScheme.primary)
                                        conv.id in uncertainIds->Text("تحقّق من المحادثة",fontSize=11.sp,color=MaterialTheme.colorScheme.onSurfaceVariant)
                                        else->IconButton(enabled=sending==null,onClick={sendTo(conv)}){
                                            Icon(Icons.Rounded.Send,"إرسال إلى ${conv.title}",tint=MaterialTheme.colorScheme.primary)
                                        }
                                    }
                                }
                            )
                        }
                    }
                }
            }
            message?.let{Text(it,color=if(it.startsWith("تم"))MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.error,fontSize=12.sp)}
        }
    }
}

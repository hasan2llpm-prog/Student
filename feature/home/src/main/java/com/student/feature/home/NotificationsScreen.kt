package com.student.feature.home

import androidx.compose.foundation.clickable
import androidx.compose.foundation.background
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.ui.Alignment
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import coil.compose.AsyncImage
import coil.request.ImageRequest
import java.time.Instant
import kotlinx.coroutines.delay
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.unit.dp
import com.student.core.data.*

@Composable
fun NotificationsScreen(
    api: SupabaseApi,
    session: StudentSession,
    isAdmin: Boolean = false,
    onOpenTarget: (String) -> Unit = {},
    onUnreadChanged: (Int) -> Unit = {}
) {
    val cfg = LocalNativeRemoteConfig.current
    // Rollout stays opt-in until the matching SQL migration passes beta tests.
    if (!cfg.bool("notifications.smart_feed_enabled", false)) {
        LegacyNotificationsScreen(api,session,isAdmin,onOpenTarget,onUnreadChanged)
        return
    }
    val context = LocalContext.current
    val uriHandler = LocalUriHandler.current
    val scope = rememberCoroutineScope()
    val controller = remember(session.userId, api) { SmartNotificationController(context,api,session,scope) }
    val state = controller.state
    val loading = state.loading
    val requests = state.requests
    val listState = rememberLazyListState()
    var decision by remember { mutableStateOf<Pair<FollowRequestItem,Boolean>?>(null) }
    var broadcastOpen by remember { mutableStateOf(false) }
    var broadcastConfirm by remember { mutableStateOf(false) }
    var broadcastTitle by remember { mutableStateOf("") }
    var broadcastBody by remember { mutableStateOf("") }
    var broadcastLink by remember { mutableStateOf("") }
    var now by remember { mutableStateOf(Instant.now()) }

    LaunchedEffect(controller) {
        controller.refresh()
        // Only outstanding offline receipts trigger a retry; no polling of the full feed.
        while (true) { delay(30_000); controller.retryPendingReads() }
    }
    LaunchedEffect(state.unread) { onUnreadChanged(state.unread) }
    LaunchedEffect(Unit) { while(true) { delay(60_000); now=Instant.now() } }
    val nearEnd by remember { derivedStateOf {
        val layout=listState.layoutInfo
        layout.totalItemsCount>0 && (layout.visibleItemsInfo.lastOrNull()?.index ?: -1)>=layout.totalItemsCount-4
    } }
    LaunchedEffect(nearEnd,state.more,loading,state.pageError,state.refreshError) {
        if(nearEnd && state.more && !loading && !state.pageError && !state.refreshError) controller.loadMore()
    }
    fun refresh() = controller.refresh()
    decision?.let { (req,accept) ->
        AlertDialog(onDismissRequest={decision=null},title={Text(if(accept)"قبول طلب المتابعة؟" else "رفض طلب المتابعة؟")},
            text={Text("@${req.sender.username}")},
            confirmButton={Button(onClick={decision=null;controller.decide(req,accept)}){Text("تأكيد")}},
            dismissButton={TextButton(onClick={decision=null}){Text("إلغاء")}})
    }
    if (broadcastOpen) {
        AlertDialog(
            onDismissRequest = { if (!loading) broadcastOpen = false },
            title = { Text("بث إشعار للجميع") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedTextField(
                        value = broadcastTitle,
                        onValueChange = { broadcastTitle = it.take(120) },
                        label = { Text("العنوان") },
                        modifier = Modifier.fillMaxWidth(),
                        singleLine = true
                    )
                    OutlinedTextField(
                        value = broadcastBody,
                        onValueChange = { broadcastBody = it.take(900) },
                        label = { Text("نص الإشعار") },
                        modifier = Modifier.fillMaxWidth(),
                        minLines = 4
                    )
                    OutlinedTextField(
                        value = broadcastLink,
                        onValueChange = { broadcastLink = it.take(500) },
                        label = { Text("رابط اختياري") },
                        supportingText = { Text("رابط تحديث أو صفحة ويب أو وجهة داخل Student") },
                        modifier = Modifier.fillMaxWidth(),
                        singleLine = true
                    )
                }
            },
            confirmButton = {
                Button(
                    enabled = broadcastTitle.isNotBlank() && broadcastBody.isNotBlank() && !loading,
                    onClick = { broadcastOpen = false; broadcastConfirm = true }
                ) { Text("متابعة") }
            },
            dismissButton = { TextButton(onClick = { broadcastOpen = false }) { Text("إلغاء") } }
        )
    }

    if (broadcastConfirm) {
        AlertDialog(
            onDismissRequest = { if (!loading) broadcastConfirm = false },
            title = { Text("تأكيد البث") },
            text = { Text("سيصل هذا الإشعار إلى جميع مستخدمي Student. هل تريد الإرسال؟") },
            confirmButton = {
                Button(
                    enabled = !loading,
                    onClick = {
                        controller.broadcast(broadcastTitle.trim(),broadcastBody.trim(),
                            broadcastLink.trim().ifBlank { null }) { success ->
                            broadcastConfirm=false
                            if(success) { broadcastTitle=""; broadcastBody=""; broadcastLink="" }
                        }
                    }
                ) { Text("إرسال للجميع") }
            },
            dismissButton = { TextButton(enabled = !loading, onClick = { broadcastConfirm = false }) { Text("إلغاء") } }
        )
    }

    Column(Modifier.fillMaxSize()) {
        if (cfg.bool("notifications.show_header", true)) {
            Column(Modifier.fillMaxWidth().padding(cfg.int("notifications.header_padding_dp", 12, 4, 24).dp)) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(cfg.string("notifications.header_title", "الإشعارات"), style = MaterialTheme.typography.headlineSmall)
                    if (cfg.bool("notifications.show_refresh", true)) {
                        TextButton(onClick = { refresh() }, enabled = !loading) { Text("تحديث") }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(
                        onClick = { controller.mark() },
                        enabled = !loading && (state.unread > 0 || state.rows.any { !it.isRead })
                    ) { Text("تحديد الكل كمقروء") }
                    if (isAdmin) {
                        Button(onClick = { broadcastOpen = true }, enabled = !loading) {
                            Text("بث إشعار للجميع")
                        }
                    }
                }
            }
        }

        state.message?.let { Text(it, Modifier.padding(horizontal = 12.dp), color = MaterialTheme.colorScheme.onSurfaceVariant) }

        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            state = listState,
            contentPadding = PaddingValues(cfg.int("notifications.list_padding_dp", 12, 4, 24).dp),
            verticalArrangement = Arrangement.spacedBy(cfg.int("notifications.card_spacing_dp", 8, 2, 20).dp)
        ) {
            if(requests.isNotEmpty()) item { Text("طلبات المتابعة",style=MaterialTheme.typography.titleMedium) }
            items(requests,key={"request-"+it.id}){req->
                ElevatedCard(Modifier.fillMaxWidth()){
                    Column(Modifier.padding(12.dp)){
                        Row(Modifier.clickable{onOpenTarget("profile/${req.sender.id}")},verticalAlignment=androidx.compose.ui.Alignment.CenterVertically){
                            StudentAvatar(req.sender.fullName,req.sender.avatarUrl,req.sender.profileFrameUrl,42.dp)
                            Spacer(Modifier.width(10.dp));Text(req.sender.fullName,style=MaterialTheme.typography.titleMedium)
                        }
                        Row(horizontalArrangement=Arrangement.spacedBy(8.dp)){
                            Button(onClick={decision=req to true},enabled=!loading){Text("قبول")}
                            OutlinedButton(onClick={decision=req to false},enabled=!loading){Text("رفض")}
                        }
                    }
                }
            }
            val sections = state.rows.groupBy { smartSection(it.createdAt,now) }
            sections.forEach { (section,rows) ->
                item(key="section-$section") {
                    Text(section,Modifier.padding(vertical=10.dp),style=MaterialTheme.typography.titleMedium,fontWeight=FontWeight.Bold)
                }
                items(rows,key={it.groupKey}) { n ->
                    SmartNotificationRow(n,now) {
                        controller.mark(n)
                        // Story is disabled in Beta; old notifications can still be marked read.
                        n.destination?.takeUnless { n.targetType == "story" }?.let { target ->
                            if(target.startsWith("https://",true) || target.startsWith("http://",true))
                                runCatching { uriHandler.openUri(target) }
                            else onOpenTarget(target)
                        }
                    }
                }
            }
            if(state.pageError) item(key="retry-page") { TextButton(onClick={controller.loadMore()}) { Text("إعادة المحاولة") } }
            if(state.refreshError) item(key="retry-refresh") { TextButton(onClick={controller.refresh()}) { Text("إعادة جلب الإشعارات") } }
            if(loading) item { Box(Modifier.fillMaxWidth().padding(12.dp),contentAlignment=Alignment.Center) { CircularProgressIndicator(Modifier.size(24.dp)) } }
            if(state.rows.isEmpty() && requests.isEmpty() && !loading && !state.refreshError && state.message==null)
                item { Text("لا توجد إشعارات.",Modifier.padding(16.dp)) }
        }
    }
}

@Composable
private fun SmartNotificationRow(n: SmartNotification, now: Instant, onClick: ()->Unit) {
    val context=LocalContext.current
    val actor=n.actors.firstOrNull { it.name?.isNotBlank() == true || it.avatar?.isNotBlank() == true }
    val name=n.actorText()
    val color=MaterialTheme.colorScheme
    val icon=n.icon()
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp))
            .background(if(n.isRead) color.surface else color.primary.copy(alpha=0.07f))
            .clickable(onClick=onClick).padding(12.dp),
        verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(10.dp)
    ) {
        Box(Modifier.size(52.dp)) {
            if(actor?.name!=null || actor?.avatar!=null)
                StudentAvatar(actor?.name.orEmpty(),actor?.avatar,null,48.dp)
            else Box(Modifier.size(48.dp).clip(CircleShape).background(color.secondaryContainer),contentAlignment=Alignment.Center) { Text(icon) }
            if(actor!=null) Box(Modifier.align(Alignment.BottomEnd).size(22.dp).clip(CircleShape).background(color.surface),contentAlignment=Alignment.Center) {
                Text(icon,color=if(icon=="♥") Color(0xFFE34D66) else color.primary,style=MaterialTheme.typography.labelMedium)
            }
        }
        Column(Modifier.weight(1f),verticalArrangement=Arrangement.spacedBy(4.dp)) {
            Text(buildAnnotatedString {
                if(name.isNotBlank()) {
                    withStyle(SpanStyle(fontWeight=FontWeight.Bold)) { append(name) }
                    append(" ")
                }
                append(n.actionText())
            },style=MaterialTheme.typography.bodyMedium,maxLines=4,overflow=TextOverflow.Ellipsis)
            Text(smartTime(n.createdAt,now),color=color.onSurfaceVariant,style=MaterialTheme.typography.labelSmall)
            if (n.targetAvailable == false)
                Text("المحتوى لم يعد متاحًا", color = color.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
        }
        if(!n.isRead) Box(Modifier.size(8.dp).clip(CircleShape).background(Color(0xFF2176F3)))
        n.thumbnail?.takeIf { it.startsWith("https://",true) }?.let { url ->
            AsyncImage(model=ImageRequest.Builder(context).data(url).size(128).crossfade(false).build(),
                contentDescription="معاينة المحتوى",modifier=Modifier.size(50.dp).clip(RoundedCornerShape(8.dp)),contentScale=ContentScale.Crop)
        }
    }
}

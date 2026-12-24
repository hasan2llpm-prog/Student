package com.student.feature.home

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.background
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.ui.Alignment
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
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

    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        if (cfg.bool("notifications.show_header", true)) {
            Surface(
                modifier = Modifier.fillMaxWidth().padding(cfg.int("notifications.header_padding_dp", 12, 4, 24).dp),
                shape = RoundedCornerShape(16.dp),
                color = MaterialTheme.colorScheme.surface,
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant)
            ) {
                Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Rounded.NotificationsNone, null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(27.dp))
                        Spacer(Modifier.width(8.dp))
                        Text(cfg.string("notifications.header_title", "الإشعارات"),
                            style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold,
                            modifier = Modifier.weight(1f), color = MaterialTheme.colorScheme.onSurface)
                        if (cfg.bool("notifications.show_refresh", true)) {
                            TextButton(onClick = { refresh() }, enabled = !loading) {
                                Icon(Icons.Rounded.Refresh, null, Modifier.size(18.dp)); Spacer(Modifier.width(4.dp)); Text("تحديث")
                            }
                        }
                    }
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(
                            onClick = { controller.mark() },
                            enabled = !loading && (state.unread > 0 || state.rows.any { !it.isRead }),
                            modifier = Modifier.weight(1f), shape = RoundedCornerShape(14.dp),
                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 8.dp)
                        ) {
                            Icon(Icons.Rounded.DoneAll, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp))
                            Text("تحديد الكل كمقروء")
                        }
                        if (isAdmin) {
                            Button(onClick = { broadcastOpen = true }, enabled = !loading,
                                modifier = Modifier.weight(1f), shape = RoundedCornerShape(14.dp),
                                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 8.dp)) {
                                Icon(Icons.Rounded.Campaign, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp))
                                Text("بث إشعار للجميع")
                            }
                        }
                    }
                }
            }
        }

        state.message?.let { NotificationStatusBanner(it) }

        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            state = listState,
            contentPadding = PaddingValues(cfg.int("notifications.list_padding_dp", 12, 4, 24).dp),
            verticalArrangement = Arrangement.spacedBy(cfg.int("notifications.card_spacing_dp", 8, 2, 20).dp)
        ) {
            if(requests.isNotEmpty()) item { NotificationSectionTitle("طلبات المتابعة") }
            items(requests,key={"request-"+it.id}){req->
                Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp),
                    color = MaterialTheme.colorScheme.surface,
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant)) {
                    Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Row(Modifier.fillMaxWidth().clickable{onOpenTarget("profile/${req.sender.id}")},verticalAlignment=Alignment.CenterVertically) {
                            StudentAvatar(req.sender.fullName,req.sender.avatarUrl,req.sender.profileFrameUrl,44.dp)
                            Spacer(Modifier.width(10.dp))
                            Column {
                                Text(req.sender.fullName, style=MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                                Text("@${req.sender.username}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                        Row(Modifier.fillMaxWidth(), horizontalArrangement=Arrangement.spacedBy(8.dp)) {
                            Button(onClick={decision=req to true},enabled=!loading, modifier = Modifier.weight(1f), shape = RoundedCornerShape(14.dp)){Text("قبول")}
                            OutlinedButton(onClick={decision=req to false},enabled=!loading, modifier = Modifier.weight(1f), shape = RoundedCornerShape(14.dp)){Text("رفض")}
                        }
                    }
                }
            }
            val sections = state.rows.groupBy { smartSection(it.createdAt,now) }
            sections.forEach { (section,rows) ->
                item(key="section-$section") {
                    NotificationSectionTitle(section)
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
                item { NotificationEmptyState() }
        }
    }
}

@Composable
internal fun NotificationStatusBanner(message: String) {
    val color = MaterialTheme.colorScheme
    Surface(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp),
        shape = RoundedCornerShape(14.dp), color = color.surfaceVariant,
        border = BorderStroke(1.dp, color.outlineVariant)
    ) {
        Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(Icons.Rounded.Info, null, Modifier.size(18.dp), tint = color.primary)
            Text(message, style = MaterialTheme.typography.bodySmall, color = color.onSurfaceVariant)
        }
    }
}

@Composable
internal fun NotificationSectionTitle(title: String) {
    Text(title, modifier = Modifier.padding(start = 4.dp, top = 8.dp, bottom = 4.dp),
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
}

@Composable
internal fun NotificationEmptyState() {
    Column(Modifier.fillMaxWidth().padding(vertical = 40.dp), horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Icon(Icons.Rounded.NotificationsNone, null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(42.dp))
        Text("لا توجد إشعارات.", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

internal fun notificationEventVector(kind: String): ImageVector = when {
    kind.contains("diamond", true) || kind == "wallet" -> Icons.Rounded.Diamond
    kind.contains("like", true) || kind.contains("reaction", true) -> Icons.Rounded.Favorite
    kind.contains("comment", true) || kind.contains("reply", true) || kind.contains("message", true) -> Icons.Rounded.ChatBubbleOutline
    kind.contains("follow", true) || kind.contains("friend", true) -> Icons.Rounded.PersonAdd
    else -> Icons.Rounded.NotificationsNone
}

@Composable
internal fun notificationRowColor(isRead: Boolean): androidx.compose.ui.graphics.Color {
    val color = MaterialTheme.colorScheme
    return if (isRead) color.surface else lerp(color.surface, color.primaryContainer, .50f)
}

@Composable
internal fun NotificationEventAvatar(kind: String, modifier: Modifier = Modifier, size: androidx.compose.ui.unit.Dp = 44.dp) {
    val color = MaterialTheme.colorScheme
    val icon = notificationEventVector(kind)
    Surface(modifier = modifier.size(size), shape = CircleShape, color = color.primaryContainer) {
        Box(contentAlignment = Alignment.Center) {
            Icon(icon, null, tint = color.onPrimaryContainer, modifier = Modifier.size(size * .48f))
        }
    }
}

@Composable
private fun SmartNotificationRow(n: SmartNotification, now: Instant, onClick: ()->Unit) {
    val context=LocalContext.current
    val actor=n.actors.firstOrNull { it.name?.isNotBlank() == true || it.avatar?.isNotBlank() == true }
    val name=n.actorText()
    val color=MaterialTheme.colorScheme
    val kind = if (n.targetType == "wallet") "wallet" else n.kind
    Surface(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        color = notificationRowColor(n.isRead),
        border = BorderStroke(1.dp, if (n.isRead) color.outlineVariant else color.primary.copy(alpha = .42f))
    ) {
        Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(Modifier.size(52.dp)) {
                if(actor?.name!=null || actor?.avatar!=null)
                    StudentAvatar(actor?.name.orEmpty(),actor?.avatar,null,48.dp)
                else NotificationEventAvatar(kind, size = 48.dp)
                if(actor!=null) Surface(Modifier.align(Alignment.BottomEnd).size(22.dp),
                    shape = CircleShape, color = color.primaryContainer,
                    border = BorderStroke(1.dp, color.surface)) {
                    Box(contentAlignment=Alignment.Center) {
                        Icon(notificationEventVector(kind), null, tint = color.onPrimaryContainer, modifier = Modifier.size(13.dp))
                    }
                }
            }
            Column(Modifier.weight(1f),verticalArrangement=Arrangement.spacedBy(5.dp)) {
                Text(buildAnnotatedString {
                    if(name.isNotBlank()) {
                        withStyle(SpanStyle(fontWeight=FontWeight.Bold)) { append(name) }
                        append(" ")
                    }
                    append(n.actionText())
                }, style=MaterialTheme.typography.bodyMedium, color = color.onSurface, maxLines=4,overflow=TextOverflow.Ellipsis)
                Text(smartTime(n.createdAt,now),color=color.onSurfaceVariant,style=MaterialTheme.typography.labelSmall)
                if (n.targetAvailable == false)
                    Text("المحتوى لم يعد متاحًا", color = color.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
            }
            if(!n.isRead) Box(Modifier.size(8.dp).clip(CircleShape).background(color.primary))
            n.thumbnail?.takeIf { it.startsWith("https://",true) }?.let { url ->
                AsyncImage(model=ImageRequest.Builder(context).data(url).size(128).crossfade(false).build(),
                    contentDescription="معاينة المحتوى",modifier=Modifier.size(50.dp).clip(RoundedCornerShape(10.dp)),contentScale=ContentScale.Crop)
            }
        }
    }
}

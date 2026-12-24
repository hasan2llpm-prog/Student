package com.student.feature.home

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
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
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private fun isAdminOnlyNotification(n: StudentNotification): Boolean {
    val k = n.kind.lowercase()
    return k.startsWith("admin_") || k in setOf("verification_request","verified_support","recharge_request","teacher_request","store_order_admin")
}

@Composable
internal fun LegacyNotificationsScreen(
    api: SupabaseApi,
    session: StudentSession,
    isAdmin: Boolean = false,
    onOpenTarget: (String) -> Unit = {},
    onUnreadChanged: (Int) -> Unit = {}
) {
    val cfg = LocalNativeRemoteConfig.current
    val context = LocalContext.current
    val uriHandler = LocalUriHandler.current
    val offline = remember { OfflineStore(context) }
    val scope = rememberCoroutineScope()
    var items by remember { mutableStateOf(offline.loadNotifications().filter { isAdmin || !isAdminOnlyNotification(it) }) }
    var loading by remember { mutableStateOf(false) }
    var requests by remember(session.userId){mutableStateOf<List<FollowRequestItem>>(emptyList())}
    var decision by remember {mutableStateOf<Pair<FollowRequestItem,Boolean>?>(null)}
    var message by remember { mutableStateOf<String?>(null) }
    var broadcastOpen by remember { mutableStateOf(false) }
    var broadcastConfirm by remember { mutableStateOf(false) }
    var broadcastTitle by remember { mutableStateOf("") }
    var broadcastBody by remember { mutableStateOf("") }
    var broadcastLink by remember { mutableStateOf("") }

    fun refresh() {
        scope.launch {
            loading = true
            val r = withContext(Dispatchers.IO) {
                api.notifications(session, cfg.int("notifications.limit", 60, 10, 200))
            }
            r.onSuccess { fresh ->
                val visible = fresh.filter { isAdmin || !isAdminOnlyNotification(it) }
                items = visible
                offline.saveNotifications(visible)
                message = null
                onUnreadChanged(visible.count { !it.isRead })
            }.onFailure {
                message = if (items.isEmpty()) it.message else "Offline: آخر إشعارات محفوظة"
            }
            withContext(Dispatchers.IO){api.incomingFollowRequests(session)}.onSuccess{requests=it}
            loading = false
        }
    }

    fun markAllRead() {
        scope.launch {
            loading = true
            // Mark through the newest event already shown; arrivals after it stay unread.
            val cutoff = items.firstOrNull()?.createdAt
            val r = withContext(Dispatchers.IO) { api.markAllNotificationsRead(session, cutoff) }
            loading = false
            r.onSuccess {
                items = items.map { it.copy(isRead = true) }
                offline.saveNotifications(items)
                onUnreadChanged(0)
                message = "تم تحديد كل الإشعارات كمقروءة."
            }.onFailure { message = it.message ?: "تعذر تحديث الإشعارات." }
        }
    }

    LaunchedEffect(Unit) { refresh() }
    LaunchedEffect(message) {
        if (message != null) {
            kotlinx.coroutines.delay(cfg.long("notifications.status_duration_ms", 2600L, 500L, 10000L))
            message = null
        }
    }

    decision?.let{(req,accept)->
        AlertDialog(onDismissRequest={decision=null},title={Text(if(accept)"قبول طلب المتابعة؟" else "رفض طلب المتابعة؟")},
            text={Text("@${req.sender.username}")},
            confirmButton={Button(onClick={decision=null;scope.launch{loading=true;withContext(Dispatchers.IO){api.decideFollowRequest(session,req.id,accept)}
              .onSuccess{requests=requests.filterNot{it.id==req.id};message="تم تحديث الطلب."}.onFailure{message=it.message};loading=false}},enabled=!loading){Text("تأكيد")}},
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
                        scope.launch {
                            loading = true
                            val r = withContext(Dispatchers.IO) {
                                api.adminBroadcast(session, broadcastTitle.trim(), broadcastBody.trim(), broadcastLink.trim().ifBlank { null })
                            }
                            loading = false
                            r.onSuccess {
                                broadcastConfirm = false
                                broadcastTitle = ""
                                broadcastBody = ""
                                broadcastLink = ""
                                message = "تم إرسال الإشعار للجميع."
                                refresh()
                            }.onFailure {
                                broadcastConfirm = false
                                message = it.message ?: "تعذر بث الإشعار."
                            }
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
                        if (items.any { !it.isRead }) {
                            OutlinedButton(onClick = ::markAllRead, enabled = !loading,
                                modifier = Modifier.weight(1f), shape = RoundedCornerShape(14.dp),
                                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 8.dp)) {
                                Icon(Icons.Rounded.DoneAll, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp))
                                Text("تحديد الكل كمقروء")
                            }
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

        message?.let { NotificationStatusBanner(it) }

        LazyColumn(
            modifier = Modifier.fillMaxSize(),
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
            items(items, key = { it.id }) { n ->
                Surface(
                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).clickable {
                        if (!n.isRead) {
                            // The user's tap may immediately leave this screen. Start the
                            // receipt request before navigation and finish that bounded write.
                            // Update the visible/cache read state only after server success.
                            scope.launch(start = CoroutineStart.UNDISPATCHED) {
                                withContext(Dispatchers.IO + NonCancellable) { api.markNotificationRead(session, n.id) }
                                    .onSuccess {
                                        items = items.map { if (it.id == n.id) it.copy(isRead = true) else it }
                                        offline.saveNotifications(items)
                                        onUnreadChanged(items.count { !it.isRead })
                                    }
                                    .onFailure { message = "تعذر حفظ حالة القراءة. حاول مجدداً." }
                            }
                        }
                        val target = if(n.kind in setOf("follow_request","friend_request","follow") && !n.actorId.isNullOrBlank()) "profile/${n.actorId}"
                        else n.link?.takeIf{it.isNotBlank()} ?: if(!n.targetType.isNullOrBlank() && !n.targetId.isNullOrBlank()) "${n.targetType}/${n.targetId}" else notificationTarget(n)
                        if (target.startsWith("http://", true) || target.startsWith("https://", true)) {
                            runCatching { uriHandler.openUri(target) }
                        } else {
                            onOpenTarget(target)
                        }
                    },
                    shape = RoundedCornerShape(16.dp),
                    color = notificationRowColor(n.isRead),
                    border = BorderStroke(1.dp, if (n.isRead) MaterialTheme.colorScheme.outlineVariant else MaterialTheme.colorScheme.primary.copy(alpha = .42f))
                ) {
                    Row(Modifier.padding(cfg.int("notifications.card_padding_dp", 14, 8, 24).dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        NotificationEventAvatar(n.kind)
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text(n.title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold,
                                    color = MaterialTheme.colorScheme.onSurface, modifier = Modifier.weight(1f))
                                if (cfg.bool("notifications.show_new_badge", true) && !n.isRead) {
                                    Badge(containerColor = MaterialTheme.colorScheme.primaryContainer,
                                        contentColor = MaterialTheme.colorScheme.onPrimaryContainer) {
                                        Text(cfg.string("notifications.new_badge_text", "جديد"))
                                    }
                                }
                            }
                            if (cfg.bool("notifications.show_body", true) && n.body.isNotBlank()) {
                                Text(n.body, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurface)
                            }
                            if (cfg.bool("notifications.show_time", true)) {
                                Text(prettyTime(n.createdAt), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                    }
                }
            }
            if (items.isEmpty() && requests.isEmpty() && !loading) item { NotificationEmptyState() }
        }
    }
}

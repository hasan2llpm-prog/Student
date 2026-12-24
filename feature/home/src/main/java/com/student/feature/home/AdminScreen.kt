package com.student.feature.home

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.rememberScrollState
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
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.student.core.data.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun AdminScreen(api: SupabaseApi, session: StudentSession, profile: StudentProfile?, onBack: () -> Unit = {}) {
    val scope = rememberCoroutineScope()
    val cfg = LocalNativeRemoteConfig.current
    var allowed by remember { mutableStateOf(false) }
    var checked by remember { mutableStateOf(false) }
    var users by remember { mutableStateOf<List<AdminRecentUser>>(emptyList()) }
    var userQuery by remember { mutableStateOf("") }
    var activeUserQuery by remember { mutableStateOf("") }
    var hasMoreUsers by remember { mutableStateOf(true) }
    var flags by remember { mutableStateOf<List<FeatureFlag>>(emptyList()) }
    var aiAlerts by remember { mutableStateOf<List<StudentNotification>>(emptyList()) }
    var tabKey by remember { mutableStateOf("dashboard") }
    var operationsSection by remember { mutableIntStateOf(0) }
    var loading by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    var selected by remember { mutableStateOf<AdminRecentUser?>(null) }
    var bulkGiftOpen by remember {mutableStateOf(false)}
    var bulkAmount by remember {mutableStateOf("")}
    var bulkId by remember {mutableStateOf(java.util.UUID.randomUUID().toString())}
    var bulkConfirm by remember {mutableStateOf(false)}
    var broadcastTitle by remember { mutableStateOf("") }
    var broadcastBody by remember { mutableStateOf("") }

    BackHandler {
        if (tabKey != "dashboard") tabKey = "dashboard" else onBack()
    }

    fun refresh() {
        scope.launch {
            loading = true
            val adminResult = withContext(Dispatchers.IO) { api.isAdmin(session) }
            allowed = adminResult.getOrDefault(false)
            checked = true
            if (allowed) {
                val query = userQuery.trim()
                val usersResult = withContext(Dispatchers.IO) { api.adminRecentUsers(session,0,query) }
                val flagsResult = withContext(Dispatchers.IO) { api.featureFlags(session) }
                val notificationsResult = withContext(Dispatchers.IO) { api.notifications(session, 100) }
                usersResult.onSuccess { users = it; activeUserQuery=query; hasMoreUsers = it.size == 100 }.onFailure { message = it.message }
                flagsResult.onSuccess { flags = it }.onFailure { if (message == null) message = it.message }
                notificationsResult.onSuccess { rows -> aiAlerts = rows.filter { it.kind == "admin_student_ai_error" } }
                    .onFailure { if (message == null) message = it.message }
            }
            loading = false
        }
    }

    LaunchedEffect(Unit) { refresh() }
    LaunchedEffect(message) { if (message != null) { kotlinx.coroutines.delay(cfg.long("admin.status_duration_ms", 3000L, 500L, 10000L)); message = null } }

    if(allowed && bulkGiftOpen) {
        AlertDialog(onDismissRequest={if(!loading)bulkGiftOpen=false},
            title={Text(if(bulkConfirm)"تأكيد الهدية العامة" else "إهداء ألماس للجميع")},
            text={Column(verticalArrangement=Arrangement.spacedBy(10.dp)){
                if(bulkConfirm) Text("سيتم إضافة $bulkAmount ألماسة لكل حساب غير محظور. هذا إجراء مالي جماعي لا يمكن التراجع عنه تلقائيًا.")
                else OutlinedTextField(bulkAmount,{bulkAmount=it.filter(Char::isDigit).take(5)},label={Text("ألماس لكل حساب (1–10000)")},singleLine=true)
            }},
            confirmButton={Button(enabled=!loading && (bulkAmount.toIntOrNull()?:0) in 1..10000,onClick={
                if(!bulkConfirm) bulkConfirm=true else scope.launch{
                    loading=true
                    withContext(Dispatchers.IO){api.adminGiftDiamondsToAll(session,bulkId,bulkAmount.toInt())}
                    .onSuccess{message="تم إهداء $it حساب.";bulkGiftOpen=false;bulkConfirm=false;bulkAmount="";bulkId=java.util.UUID.randomUUID().toString()}
                    .onFailure{message=it.message?:"تعذر إهداء الألماس؛ أعد المحاولة بنفس العملية."}
                    loading=false
                }
            }){Text(if(bulkConfirm)"منح الجميع" else "متابعة")}},
            dismissButton={TextButton(enabled=!loading,onClick={bulkGiftOpen=false;bulkConfirm=false}){Text("إلغاء")}})
    }
    if(allowed) selected?.let { user ->
        AdminGiftDialog(
            user = user,
            loading = loading,
            onDismiss = { if (!loading) selected = null },
            onGiftVerification = { color ->
                scope.launch {
                    loading = true
                    val r = withContext(Dispatchers.IO) { api.grantVerification(session, user.id, color) }
                    loading = false
                    r.onSuccess {
                        message = "تم إرسال التوثيق كهدية للمستخدم."
                        selected = null
                        refresh()
                    }.onFailure { message = it.message }
                }
            },
            onGiftFrame = { frameKey, days ->
                scope.launch {
                    loading = true
                    val r = withContext(Dispatchers.IO) { api.grantProfileFrame(session, user.id, frameKey, days) }
                    loading = false
                    r.onSuccess {
                        message = "تم إرسال الإطار كهدية للمستخدم."
                        selected = null
                        refresh()
                    }.onFailure { message = it.message }
                }
            },
            onAdjustDiamonds = { amount ->
                scope.launch {
                    loading=true
                    withContext(Dispatchers.IO){api.adminAdjustDiamonds(session,user.username,amount,"Admin gift")}
                        .onSuccess { message="تم تحديث رصيد الألماس."; selected=null;refresh() }.onFailure{message=it.message}
                    loading=false
                }
            },
            onAccountBan = { ban ->
                scope.launch {
                    loading=true
                    withContext(Dispatchers.IO){api.adminSetAccountBan(session,user.id,ban)}
                        .onSuccess{message=if(ban)"تم حظر تسجيل دخول الحساب." else "تم رفع الحظر.";selected=null;refresh()}.onFailure{message=it.message}
                    loading=false
                }
            },
            onGiftCustomBadge = { label, color ->
                scope.launch {
                    loading = true
                    val r = withContext(Dispatchers.IO) { api.grantCustomBadge(session, user.id, label, color) }
                    loading = false
                    r.onSuccess {
                        message = "تم إرسال العلامة كهدية للمستخدم."
                        selected = null
                        refresh()
                    }.onFailure { message = it.message }
                }
            }
        )
    }

    val defaultTabs = listOf("dashboard", "users", "features", "broadcast", "ai", "v14", "operations", "rooms", "update")
    val allowedTabs = (listOf("dashboard") + cfg.strings("admin.tab_order", defaultTabs) + listOf("v14", "ai")).map { it.lowercase() }.distinct().filter { key ->
        when (key) {
            "dashboard" -> true
            "users" -> cfg.bool("admin.show_users_tab", true)
            "features" -> cfg.bool("admin.show_features_tab", true)
            "broadcast" -> cfg.bool("admin.show_broadcast_tab", true)
            "ai" -> true
            "v14" -> true
            "operations" -> cfg.bool("admin.show_operations_tab", true)
            "rooms" -> true
            "update" -> true
            else -> false
        }
    }.ifEmpty { listOf("dashboard") }
    LaunchedEffect(allowedTabs) { if (tabKey !in allowedTabs) tabKey = allowedTabs.first() }

    Column(Modifier.fillMaxSize().padding(horizontal = cfg.int("admin.horizontal_padding_dp", 10, 4, 24).dp)) {

        if (checked && !allowed) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                StudentOutlinedCard(Modifier.fillMaxWidth()) {
                    Text(
                        "هذه الصفحة متاحة لحساب الأدمن فقط.",
                        Modifier.padding(20.dp),
                        color = MaterialTheme.colorScheme.error
                    )
                }
            }
            return@Column
        }

        Surface(
            modifier = Modifier.fillMaxWidth().padding(vertical = 10.dp, horizontal = 2.dp),
            shape = MaterialTheme.shapes.large,
            color = MaterialTheme.colorScheme.primary,
            shadowElevation = StudentDimens.SoftElevation
        ) {
            Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Column {
                        Text("STUDENT ADMIN", color = MaterialTheme.colorScheme.onPrimary.copy(alpha = .72f), fontSize = 10.sp, fontWeight = FontWeight.Bold)
                        Text(cfg.string("admin.header_title", "لوحة الإدارة"), fontWeight = FontWeight.Black, fontSize = 24.sp, color = MaterialTheme.colorScheme.onPrimary)
                        Text("إدارة واضحة ومقسمة لكل أجزاء التطبيق", color = MaterialTheme.colorScheme.onPrimary.copy(alpha = .72f), fontSize = 11.sp)
                    }
                    if (cfg.bool("admin.show_refresh", true)) {
                        FilledTonalButton(onClick = { refresh() }, enabled = !loading) { Text("تحديث") }
                    }
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    AdminMetricChip("المستخدمون", users.size.toString(), Modifier.weight(1f))
                    AdminMetricChip("الميزات", flags.size.toString(), Modifier.weight(1f))
                    AdminMetricChip("الحالة", if (loading) "تحديث" else "Live", Modifier.weight(1f))
                }
            }
        }

        message?.let {
                Surface(
                color = MaterialTheme.colorScheme.primaryContainer,
                shape = MaterialTheme.shapes.small,
                modifier = Modifier.fillMaxWidth().padding(bottom = 7.dp)
            ) {
                Text(it, Modifier.padding(10.dp), color = MaterialTheme.colorScheme.onPrimaryContainer, fontSize = 12.sp)
            }
        }

        if (tabKey != "dashboard") {
            Row(
                Modifier.fillMaxWidth().padding(vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                IconButton(onClick = { tabKey = "dashboard" }) { Icon(Icons.Rounded.ArrowBack, "العودة للوحة") }
                Text(
                    when (tabKey) {
                        "users" -> "المستخدمون"
                        "features" -> "الميزات والتحكم"
                        "broadcast" -> "الإشعارات العامة"
                        "ai" -> "مراقبة Ask AI"
                        "v14" -> "التوثيق والدعم"
                        "operations" -> listOf("طلبات المدرسين","الإعلانات","Learn English","التعليم","المتجر").getOrElse(operationsSection){"الإدارة"}
                        "rooms" -> "إدارة الغرف"
                        "update" -> "التحديث الإجباري"
                        else -> "الإدارة"
                    },
                    fontWeight = FontWeight.Black,
                    fontSize = 18.sp
                )
            }
            HorizontalDivider()
        }

        when (tabKey) {
            "dashboard" -> AdminDashboard(
                onOpenUsers = { tabKey = "users" },
                onOpenFeatures = { tabKey = "features" },
                onOpenTeachers = { operationsSection = 0; tabKey = "operations" },
                onOpenAds = { operationsSection = 1; tabKey = "operations" },
                onOpenLearnEnglish = { operationsSection = 2; tabKey = "operations" },
                onOpenEducation = { operationsSection = 3; tabKey = "operations" },
                onOpenStore = { operationsSection = 4; tabKey = "operations" },
                onOpenBroadcast = { tabKey = "broadcast" },
                onOpenAi = { tabKey = "ai" },
                onOpenSupport = { tabKey = "v14" },
                onOpenRooms = { tabKey = "rooms" },
                onOpenUpdate = { tabKey = "update" }
            )

            "users" -> LazyColumn(
                contentPadding = PaddingValues(vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                item {
                    OutlinedTextField(userQuery,{userQuery=it.take(100)},label={Text("البحث بالاسم أو اليوزر أو البريد")},singleLine=true,modifier=Modifier.fillMaxWidth(),
                        trailingIcon={IconButton(onClick={refresh()},enabled=!loading){Icon(Icons.Rounded.Search,"بحث")}})
                    Text("المستخدمون المعروضون: ${users.size}",color=StudentMuted,fontSize=12.sp,modifier=Modifier.padding(6.dp))
                    OutlinedButton(onClick={bulkGiftOpen=true},enabled=!loading,modifier=Modifier.fillMaxWidth()){Text("هدية ألماس عامة")}
                }
                items(users, key = { it.id }) { user ->
                    Card(
                        modifier = Modifier.fillMaxWidth().clickable { selected = user },
                        shape = RoundedCornerShape(16.dp),
                        colors = CardDefaults.cardColors(containerColor = Color.White),
                        border = BorderStroke(1.dp, Color(0xFFE9EDF3))
                    ) {
                        Row(
                            Modifier.fillMaxWidth().padding(13.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            StudentAvatar(user.fullName, null, null, 45.dp)
                            Spacer(Modifier.width(8.dp))
                            Column(Modifier.weight(1f)) {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                                    Text(user.fullName, fontWeight = FontWeight.Bold, color = StudentText)
                                    VerificationBadge(user.isVerified, roleVerificationColor(user.role), size = 16.dp)
                                }
                                Text("@${user.username}", color = StudentMuted, fontSize = 11.sp)
                                if(user.banned) Text("محظور",color=MaterialTheme.colorScheme.error,fontWeight=FontWeight.Bold,fontSize=11.sp)
                                Text(user.email, color = StudentMuted, fontSize = 10.sp)
                                Text(prettyTime(user.createdAt), color = Color(0xFF98A2B1), fontSize = 9.sp)
                            }
                            Text("إدارة", color = StudentBlue, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        }
                    }
                }
                if(hasMoreUsers) item {
                    OutlinedButton(onClick={
                        scope.launch {
                            loading=true
                            val query=activeUserQuery
                            withContext(Dispatchers.IO){api.adminRecentUsers(session,users.size,query)}
                                .onSuccess{rows->users=(users+rows).distinctBy{it.id};hasMoreUsers=rows.size==100}
                                .onFailure{message=it.message}
                            loading=false
                        }
                    },enabled=!loading,modifier=Modifier.fillMaxWidth()){Text("عرض المزيد")}
                }
                if (users.isEmpty() && checked && !loading) {
                    item { Text("لا يوجد مستخدمون لعرضهم.", color = StudentMuted, modifier = Modifier.padding(14.dp)) }
                }
            }

            "features" -> LazyColumn(
                contentPadding = PaddingValues(vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                items(flags, key = { it.id.ifBlank { it.key } }) { flag ->
                    Card(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(16.dp),
                        colors = CardDefaults.cardColors(containerColor = Color.White),
                        border = BorderStroke(1.dp, Color(0xFFE9EDF3))
                    ) {
                        Row(
                            Modifier.fillMaxWidth().padding(14.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(Modifier.weight(1f)) {
                                Text(flag.name, fontWeight = FontWeight.Bold, color = StudentText)
                                Text(flag.key, color = StudentMuted, fontSize = 10.sp)
                            }
                            Switch(
                                checked = flag.enabled,
                                onCheckedChange = { enabled ->
                                    scope.launch {
                                        val r = withContext(Dispatchers.IO) { api.updateFeatureFlag(session, flag.id, enabled) }
                                        r.onSuccess {
                                            flags = flags.map { if (it.id == flag.id) it.copy(enabled = enabled) else it }
                                            message = "تم تحديث الميزة."
                                        }.onFailure { message = it.message }
                                    }
                                }
                            )
                        }
                    }
                }
            }

            "v14" -> AdminV14Pane(api, session) { message = it }
            "ai" -> AdminAiAlertsPane(api, session, aiAlerts, { refresh() }) { message = it }

            "broadcast" -> Column(
                Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(vertical = 14.dp, horizontal = 4.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text("نشر إشعار للجميع", fontWeight = FontWeight.Black, fontSize = 19.sp, color = StudentText)
                OutlinedTextField(
                    value = broadcastTitle,
                    onValueChange = { broadcastTitle = it },
                    label = { Text("العنوان") },
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true
                )
                OutlinedTextField(
                    value = broadcastBody,
                    onValueChange = { broadcastBody = it },
                    label = { Text("النص") },
                    modifier = Modifier.fillMaxWidth(),
                    minLines = 4,
                    maxLines = 8
                )
                Button(
                    onClick = {
                        scope.launch {
                            loading = true
                            val r = withContext(Dispatchers.IO) {
                                api.adminBroadcast(session, broadcastTitle.trim(), broadcastBody.trim())
                            }
                            loading = false
                            r.onSuccess {
                                message = "تم نشر الإشعار للجميع."
                                broadcastTitle = ""
                                broadcastBody = ""
                            }.onFailure { message = it.message }
                        }
                    },
                    enabled = !loading && broadcastTitle.isNotBlank() && broadcastBody.isNotBlank(),
                    modifier = Modifier.fillMaxWidth(),
                    colors = ButtonDefaults.buttonColors(containerColor = StudentBlue)
                ) { Text("نشر الآن") }
            }
            "operations" -> AdminOperationsPane(api, session, { message = it }, initialSection = operationsSection, showTabs = false)
            "rooms" -> AdminRoomsControl(api, session) { message = it }
            "update" -> AdminUpdateControl(api, session) { message = it }
            else -> AdminDashboard(
                onOpenUsers = { tabKey = "users" },
                onOpenFeatures = { tabKey = "features" },
                onOpenTeachers = { operationsSection = 0; tabKey = "operations" },
                onOpenAds = { operationsSection = 1; tabKey = "operations" },
                onOpenLearnEnglish = { operationsSection = 2; tabKey = "operations" },
                onOpenEducation = { operationsSection = 3; tabKey = "operations" },
                onOpenStore = { operationsSection = 4; tabKey = "operations" },
                onOpenBroadcast = { tabKey = "broadcast" },
                onOpenSupport = { tabKey = "v14" },
                onOpenRooms = { tabKey = "rooms" },
                onOpenUpdate = { tabKey = "update" }
            )
        }
    }
}

@Composable
private fun AdminMetricChip(label: String, value: String, modifier: Modifier = Modifier) {
    Surface(modifier = modifier, shape = RoundedCornerShape(14.dp), color = Color(0xFF1F2937)) {
        Column(Modifier.padding(horizontal = 10.dp, vertical = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(value, color = Color.White, fontWeight = FontWeight.Black, fontSize = 16.sp)
            Text(label, color = Color(0xFF9CA3AF), fontSize = 9.sp)
        }
    }
}

@Composable
private fun AdminGiftDialog(
    user: AdminRecentUser,
    loading: Boolean,
    onDismiss: () -> Unit,
    onGiftVerification: (String) -> Unit,
    onGiftFrame: (String, Int?) -> Unit,
    onGiftCustomBadge: (String, String) -> Unit,
    onAdjustDiamonds: (Int) -> Unit,
    onAccountBan: (Boolean) -> Unit
) {
    var giftTab by remember(user.id) { mutableIntStateOf(0) }
    var verificationColor by remember(user.id) { mutableStateOf(roleVerificationColor(user.role)) }
    var frameKey by remember(user.id) { mutableStateOf("fire") }
    var frameDays by remember(user.id) { mutableStateOf("30") }
    var badgeLabel by remember(user.id) { mutableStateOf("علامة مميزة") }
    var badgeColor by remember(user.id) { mutableStateOf("#7c3aed") }
    var amount by remember(user.id){mutableStateOf("")}
    var confirm by remember(user.id){mutableStateOf<(() -> Unit)?>(null)}
    if(confirm != null) {
        AlertDialog(onDismissRequest={confirm=null},title={Text("تأكيد الإجراء")},
            text={Text("هل أنت متأكد من تنفيذ هذا الإجراء على @${user.username}؟")},
            confirmButton={Button(onClick={val action=confirm;confirm=null;action?.invoke()},enabled=!loading){Text("تأكيد")}},
            dismissButton={TextButton(onClick={confirm=null}){Text("إلغاء")}})
        return
    }

    AlertDialog(
        modifier = Modifier.imePadding().navigationBarsPadding(),
        onDismissRequest = onDismiss,
        title = {
            Column {
                Text(user.fullName, fontWeight = FontWeight.Black)
                Text("@${user.username}", color = StudentMuted, fontSize = 11.sp)
            }
        },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("إدارة الحساب والهدايا", color = StudentMuted, fontSize = 12.sp)
                TabRow(selectedTabIndex = giftTab, containerColor = Color.Transparent, contentColor = StudentBlue) {
                    Tab(selected = giftTab == 0, onClick = { giftTab = 0 }, text = { Text("توثيق", fontSize = 11.sp) })
                    Tab(selected = giftTab == 1, onClick = { giftTab = 1 }, text = { Text("إطار", fontSize = 11.sp) })
                    Tab(selected = giftTab == 2, onClick = { giftTab = 2 }, text = { Text("علامة", fontSize = 11.sp) })
                    Tab(selected = giftTab == 3, onClick = { giftTab = 3 }, text = { Text("ألماس", fontSize = 11.sp) })
                }

                when (giftTab) {
                    0 -> {
                        Text("لون التوثيق", fontWeight = FontWeight.Bold, fontSize = 12.sp)
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            listOf("blue", "red", "orange").forEach { color ->
                                FilterChip(
                                    selected = verificationColor == color,
                                    onClick = { verificationColor = color },
                                    label = { Text(verificationColorLabel(color), fontSize = 10.sp) }
                                )
                            }
                        }
                    }
                    1 -> {
                        Text("نوع الإطار", fontWeight = FontWeight.Bold, fontSize = 12.sp)
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            listOf(
                                listOf("fire", "blue-fire", "neon"),
                                listOf("lightning", "royal", "ember")
                            ).forEach { rowKeys ->
                                Row(horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                                    rowKeys.forEach { key ->
                                        FilterChip(
                                            selected = frameKey == key,
                                            onClick = { frameKey = key },
                                            label = { Text(frameShortLabel(key), fontSize = 9.sp) }
                                        )
                                    }
                                }
                            }
                        }
                        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                            StudentAvatar("S", null, "student-frame:$frameKey", 62.dp)
                        }
                        OutlinedTextField(
                            value = frameDays,
                            onValueChange = { frameDays = it.filter { ch -> ch.isDigit() }.take(4) },
                            label = { Text("المدة بالأيام — اتركها فارغة للدائم") },
                            modifier = Modifier.fillMaxWidth(),
                            singleLine = true
                        )
                    }
                    3 -> {
                        OutlinedTextField(amount,{amount=it.take(9).filter{c->c.isDigit()||c=='-'}},label={Text("العدد (+ لمنح، - للخصم)")},singleLine=true,modifier=Modifier.fillMaxWidth())
                    }
                    else -> {
                        OutlinedTextField(
                            value = badgeLabel,
                            onValueChange = { badgeLabel = it.take(40) },
                            label = { Text("اسم العلامة") },
                            modifier = Modifier.fillMaxWidth(),
                            singleLine = true
                        )
                        OutlinedTextField(
                            value = badgeColor,
                            onValueChange = { badgeColor = it.take(20) },
                            label = { Text("اللون مثل #7c3aed") },
                            modifier = Modifier.fillMaxWidth(),
                            singleLine = true
                        )
                    }
                }
                if(!user.role.equals("admin",true)) {
                    HorizontalDivider()
                    OutlinedButton(onClick={confirm={onAccountBan(!user.banned)}},enabled=!loading,modifier=Modifier.fillMaxWidth()){
                        Text(if(user.banned)"رفع الحظر" else "حظر تسجيل الدخول",color=MaterialTheme.colorScheme.error)
                    }
                }
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    confirm = {
                        when (giftTab) {
                            0 -> onGiftVerification(verificationColor)
                            1 -> onGiftFrame(frameKey, frameDays.toIntOrNull()?.takeIf { it > 0 })
                            3 -> amount.toIntOrNull()?.let { onAdjustDiamonds(it) }
                            else -> onGiftCustomBadge(badgeLabel.trim(), badgeColor.trim())
                        }
                    }
                },
                enabled = !loading && (giftTab != 2 || badgeLabel.isNotBlank()) && (giftTab != 3 || (amount.toIntOrNull() ?: 0) != 0),
                colors = ButtonDefaults.buttonColors(containerColor = StudentBlue)
            ) { Text(if (loading) "جارٍ الإرسال..." else "إرسال الهدية") }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, enabled = !loading) { Text("إغلاق") }
        }
    )
}


@Composable
private fun AdminDashboard(
    onOpenUsers:()->Unit,
    onOpenFeatures:()->Unit,
    onOpenTeachers:()->Unit,
    onOpenAds:()->Unit,
    onOpenLearnEnglish:()->Unit,
    onOpenEducation:()->Unit,
    onOpenStore:()->Unit,
    onOpenBroadcast:()->Unit,
    onOpenAi:()->Unit = {},
    onOpenSupport:()->Unit,
    onOpenRooms:()->Unit,
    onOpenUpdate:()->Unit
) {
    val groups = listOf(
        "المستخدمون والحسابات" to listOf(
            Triple("المستخدمون", Icons.Rounded.People, onOpenUsers),
            Triple("طلبات المدرسين", Icons.Rounded.School, onOpenTeachers),
            Triple("التوثيق والدعم", Icons.Rounded.VerifiedUser, onOpenSupport)
        ),
        "المحتوى والتعليم" to listOf(
            Triple("التعليم", Icons.Rounded.MenuBook, onOpenEducation),
            Triple("Learn English", Icons.Rounded.Language, onOpenLearnEnglish)
        ),
        "المتجر والمالية" to listOf(
            Triple("المتجر والمدفوعات", Icons.Rounded.Storefront, onOpenStore),
            Triple("إدارة الغرف", Icons.Rounded.Groups, onOpenRooms)
        ),
        "التسويق والتواصل" to listOf(
            Triple("الإعلانات", Icons.Rounded.Campaign, onOpenAds),
            Triple("الإشعارات العامة", Icons.Rounded.NotificationsActive, onOpenBroadcast),
            Triple("مراقبة Ask AI", Icons.Rounded.BugReport, onOpenAi)
        ),
        "التحكم بالنظام" to listOf(
            Triple("الميزات والتحكم", Icons.Rounded.Tune, onOpenFeatures),
            Triple("التحديثات", Icons.Rounded.SystemUpdate, onOpenUpdate)
        )
    )
    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(vertical = 12.dp, horizontal = 2.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        groups.forEach { (groupTitle, groupItems) ->
            item(key = "header-$groupTitle") {
                Text(groupTitle, fontWeight = FontWeight.Black, fontSize = 15.sp, color = StudentMuted, modifier = Modifier.padding(top = 8.dp, bottom = 2.dp))
            }
            items(groupItems.size, key = { index -> "$groupTitle-${groupItems[index].first}" }) { index ->
                val item = groupItems[index]
                AdminDashboardItem(item.first, item.second, item.third)
            }
        }
        item { Spacer(Modifier.height(28.dp)) }
    }
}

@Composable
private fun AdminDashboardItem(title:String, icon:ImageVector, onClick:()->Unit) {
    Surface(
        modifier = Modifier.fillMaxWidth().clickable(onClick=onClick),
        shape = MaterialTheme.shapes.medium,
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
        shadowElevation = StudentDimens.SoftElevation
    ) {
        Row(Modifier.fillMaxWidth().padding(horizontal=14.dp,vertical=14.dp),verticalAlignment=Alignment.CenterVertically) {
            Surface(Modifier.size(44.dp),shape=MaterialTheme.shapes.small,color=MaterialTheme.colorScheme.secondaryContainer) {
                Box(contentAlignment=Alignment.Center){Icon(icon,null,tint=MaterialTheme.colorScheme.onSecondaryContainer)}
            }
            Spacer(Modifier.width(12.dp))
            Text(title,Modifier.weight(1f),fontWeight=FontWeight.Black,color=MaterialTheme.colorScheme.onSurface)
            Icon(Icons.Rounded.ChevronRight,null,tint=MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun AdminRoomsControl(api: SupabaseApi, session: StudentSession, onMessage:(String)->Unit) {
    val scope=rememberCoroutineScope()
    var settings by remember{mutableStateOf(VoiceRoomSettings())}
    var price by remember{mutableStateOf("100")}
    var micPrice by remember{mutableStateOf("50")}
    var tiers by remember{mutableStateOf<List<VoiceRoomCapacityTier>>(emptyList())}
    var loading by remember{mutableStateOf(true)}
    var confirmSave by remember{mutableStateOf(false)}
    fun reload(){ scope.launch{ loading=true; withContext(Dispatchers.IO){api.voiceRoomSettings(session)}.onSuccess{settings=it;price=it.creationPriceDiamonds.toString();micPrice=it.extraMicPriceDiamonds.toString()}; withContext(Dispatchers.IO){api.voiceRoomCapacityTiers(session)}.onSuccess{tiers=it}; loading=false } }
    LaunchedEffect(Unit){reload()}
    LazyColumn(Modifier.fillMaxSize(),contentPadding=PaddingValues(vertical=10.dp),verticalArrangement=Arrangement.spacedBy(10.dp)){
        item{StudentOutlinedCard(Modifier.fillMaxWidth()){Column(Modifier.padding(14.dp),verticalArrangement=Arrangement.spacedBy(9.dp)){
            Text("إعدادات الغرف",fontWeight=FontWeight.Black,fontSize=19.sp)
            OutlinedTextField(price,{price=it.filter(Char::isDigit).take(7)},label={Text("سعر إنشاء الغرفة بالماس")},modifier=Modifier.fillMaxWidth())
            OutlinedTextField(micPrice,{micPrice=it.filter(Char::isDigit).take(7)},label={Text("سعر فتح مايك إضافي")},modifier=Modifier.fillMaxWidth())
            Row(verticalAlignment=Alignment.CenterVertically){Text("تفعيل الغرف",Modifier.weight(1f));Switch(settings.roomsEnabled,{settings=settings.copy(roomsEnabled=it)})}
            Row(verticalAlignment=Alignment.CenterVertically){Text("تفعيل الهدايا",Modifier.weight(1f));Switch(settings.giftsEnabled,{settings=settings.copy(giftsEnabled=it)})}
            Button(onClick={ if(!confirmSave){confirmSave=true;onMessage("اضغط حفظ مرة ثانية لتأكيد تغيير إعدادات الغرف.")} else scope.launch{loading=true;val next=settings.copy(creationPriceDiamonds=price.toIntOrNull()?:0,extraMicPriceDiamonds=micPrice.toIntOrNull()?:0,maxSpeakers=10);withContext(Dispatchers.IO){api.adminSetVoiceRoomSettingsV25(session,next)}.onSuccess{onMessage("تم تحديث إعدادات الغرف.");settings=next;confirmSave=false}.onFailure{onMessage(it.message?:"تعذر الحفظ")};loading=false}},enabled=!loading,modifier=Modifier.fillMaxWidth()){Text(if(confirmSave)"تأكيد الحفظ" else "حفظ الإعدادات")}
        }}}
        item{Text("توسعة السعة",fontWeight=FontWeight.Black,fontSize=18.sp)}
        items(tiers,key={it.capacity}){tier->StudentOutlinedCard(Modifier.fillMaxWidth()){Row(Modifier.padding(13.dp),verticalAlignment=Alignment.CenterVertically){Text("${tier.capacity} عضو",Modifier.weight(1f),fontWeight=FontWeight.Bold);Text("${tier.diamonds} ♦",color=StudentBlue)}}}
        item{Text("10 مايكات ثابتة: 5 أساسية و5 إضافية مدفوعة.",color=StudentMuted,fontSize=12.sp)}
    }
}

@Composable
private fun AdminUpdateControl(api:SupabaseApi, session:StudentSession, onMessage:(String)->Unit) {
    val scope=rememberCoroutineScope()
    var force by remember{mutableStateOf(false)}
    var minimum by remember{mutableStateOf("0")}
    var latest by remember{mutableStateOf("0")}
    var apkUrl by remember{mutableStateOf("")}
    var updateMessage by remember{mutableStateOf("يتوفر تحديث ضروري لمتابعة استخدام Student.")}
    var loading by remember{mutableStateOf(true)}

    LaunchedEffect(Unit){
        withContext(Dispatchers.IO){api.runtimeUpdateConfig()}
            .onSuccess{
                force=it.forceUpdate
                minimum=it.minimumVersionCode.toString()
                latest=it.latestVersionCode.toString()
                apkUrl=it.apkUrl
                updateMessage=it.message.ifBlank{updateMessage}
            }.onFailure{onMessage(it.message?:"تعذر تحميل إعدادات التحديث.")}
        loading=false
    }

    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding=PaddingValues(vertical=12.dp),
        verticalArrangement=Arrangement.spacedBy(10.dp)
    ){
        item{
            Surface(color=Color(0xFFFFF7E8),shape=RoundedCornerShape(16.dp),modifier=Modifier.fillMaxWidth()){
                Text("عند تفعيل التحديث الإجباري، أي نسخة أقل من أقل Version Code مسموح لن تدخل التطبيق حتى تتحدث.",Modifier.padding(13.dp),fontSize=12.sp,color=Color(0xFF7A4A00))
            }
        }
        item{
            Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically){
                Text("تحديث إجباري",Modifier.weight(1f),fontWeight=FontWeight.Bold)
                Switch(force,{force=it})
            }
        }
        item{OutlinedTextField(minimum,{minimum=it.filter(Char::isDigit).take(7)},label={Text("أقل Version Code مسموح")},modifier=Modifier.fillMaxWidth(),singleLine=true)}
        item{OutlinedTextField(latest,{latest=it.filter(Char::isDigit).take(7)},label={Text("Latest Version Code")},modifier=Modifier.fillMaxWidth(),singleLine=true)}
        item{OutlinedTextField(apkUrl,{apkUrl=it.take(800)},label={Text("رابط APK")},modifier=Modifier.fillMaxWidth(),singleLine=true)}
        item{OutlinedTextField(updateMessage,{updateMessage=it.take(500)},label={Text("رسالة التحديث")},modifier=Modifier.fillMaxWidth(),minLines=3)}
        item{
            Button(
                onClick={
                    scope.launch{
                        loading=true
                        val min=minimum.toIntOrNull()?:0
                        val last=(latest.toIntOrNull()?:min).coerceAtLeast(min)
                        withContext(Dispatchers.IO){api.adminSetRuntimeUpdate(session,force,min,last,apkUrl,updateMessage)}
                            .onSuccess{onMessage("تم حفظ إعدادات التحديث.")}
                            .onFailure{onMessage(it.message?:"تعذر حفظ إعدادات التحديث.")}
                        loading=false
                    }
                },
                enabled=!loading && (!force || apkUrl.isNotBlank()),
                modifier=Modifier.fillMaxWidth()
            ){Text(if(loading)"جارٍ الحفظ..." else "حفظ إعدادات التحديث")}
        }
    }
}

private fun roleVerificationColor(role: String): String = when (role.lowercase()) {
    "admin" -> "orange"
    "teacher" -> "red"
    else -> "blue"
}

private fun verificationColorLabel(color: String): String = when (color) {
    "orange" -> "برتقالي"
    "red" -> "أحمر"
    else -> "أزرق"
}

private fun frameShortLabel(key: String): String = when (key) {
    "fire" -> "نار"
    "blue-fire" -> "نار زرقاء"
    "neon" -> "نيون"
    "lightning" -> "برق"
    "royal" -> "ملكي"
    "ember" -> "جمر"
    else -> key
}

package com.student.app

import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.student.core.data.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
internal fun ProfileLoadingGate(busy: Boolean, message: String?, onRetry: () -> Unit, onLogout: () -> Unit) {
    Surface(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
            if (busy) CircularProgressIndicator()
            else { Text(message ?: "يجب تحميل بيانات حسابك أولًا"); Button(onClick = onRetry) { Text("إعادة المحاولة") }; TextButton(onClick = onLogout) { Text("تسجيل الخروج") } }
        }
    }
}

private data class RequiredProfileForm(
    val name: String,
    val username: String,
    val governorate: String,
    val gender: String,
    val accountType: String
) {
    val valid: Boolean get() = name.trim().length in 2..100 &&
        name.trim().lowercase() !in setOf("مستخدم", "طالب", "student") &&
        StudentProfileIdentity.validUsername(username) &&
        governorate in StudentProfileIdentity.governorates &&
        gender in setOf("male", "female") && accountType in setOf("student", "teacher")
}

private enum class UsernameCheck { IDLE, CHECKING, AVAILABLE, TAKEN, FAILED }

@Composable
internal fun RequiredProfileScreen(api: SupabaseApi, session: StudentSession, profile: StudentProfile,
    onComplete: (StudentProfile) -> Unit, onLogout: () -> Unit) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var form by remember(profile.id) { mutableStateOf(RequiredProfileForm(
        name = profile.fullName.takeUnless { it in setOf("مستخدم", "طالب", "Student") }.orEmpty(),
        username = profile.username.takeUnless { it == "student" }.orEmpty().lowercase(),
        governorate = profile.governorate.takeIf { it in StudentProfileIdentity.governorates }.orEmpty(),
        gender = profile.gender,
        accountType = if (profile.role == "teacher") "teacher" else profile.requestedRole.orEmpty()
    )) }
    var selected by remember(profile.id) { mutableStateOf<android.net.Uri?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var provinceMenu by remember { mutableStateOf(false) }
    var confirm by remember { mutableStateOf(false) }
    var check by remember { mutableStateOf(UsernameCheck.IDLE) }
    var checkedUsername by remember { mutableStateOf("") }
    var retryCheck by remember { mutableIntStateOf(0) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) { selected = uri; error = null }
    }

    // Cancel stale checks when the user keeps typing; a response cannot approve another value.
    LaunchedEffect(form.username, retryCheck, session.userId) {
        val candidate = form.username
        checkedUsername = ""
        if (!StudentProfileIdentity.validUsername(candidate)) {
            check = UsernameCheck.IDLE
            return@LaunchedEffect
        }
        check = UsernameCheck.CHECKING
        delay(350)
        val result = withContext(Dispatchers.IO) { api.usernameAvailable(session, candidate) }
        checkedUsername = candidate
        check = result.fold({ if (it) UsernameCheck.AVAILABLE else UsernameCheck.TAKEN }, { UsernameCheck.FAILED })
    }
    val valid = form.valid && check == UsernameCheck.AVAILABLE && checkedUsername == form.username &&
        (selected != null || !profile.avatarUrl.isNullOrBlank())
    BackHandler { }
    Surface(Modifier.fillMaxSize()) {
        Column(
            Modifier.fillMaxSize().imePadding().navigationBarsPadding()
                .verticalScroll(rememberScrollState()).padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            Text("أكمل حسابك", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
            Text("أدخل بياناتك الحقيقية قبل الدخول إلى Student.")
            val preview: Any? = selected ?: profile.avatarUrl?.takeIf { it.isNotBlank() }
            if (preview != null) {
                AsyncImage(model = preview, contentDescription = "صورتك الشخصية",
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.size(104.dp).align(Alignment.CenterHorizontally).clip(CircleShape))
            }
            OutlinedButton(onClick = { picker.launch("image/*") }, enabled = !busy, modifier = Modifier.fillMaxWidth()) {
                Text(if (preview != null) "تغيير الصورة الشخصية" else "اختر صورة من المعرض")
            }
            OutlinedTextField(form.name, { form = form.copy(name = it.take(100)) },
                label = { Text("الاسم الكامل") }, singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
                shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth(), enabled = !busy)
            OutlinedTextField(form.username, { raw ->
                form = form.copy(username = raw.lowercase().filter { it in 'a'..'z' || it in '0'..'9' || it == '_' }.take(30))
                checkedUsername = ""
            }, label = { Text("اسم المستخدم") }, prefix = { Text("@") }, singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth(), enabled = !busy,
                isError = check == UsernameCheck.TAKEN && checkedUsername == form.username,
                supportingText = {
                    Text(when {
                        check == UsernameCheck.CHECKING -> "جارٍ التحقق من الاسم..."
                        checkedUsername == form.username && check == UsernameCheck.AVAILABLE -> "اسم المستخدم متاح"
                        checkedUsername == form.username && check == UsernameCheck.TAKEN -> "اسم المستخدم غير متاح"
                        checkedUsername == form.username && check == UsernameCheck.FAILED -> "تعذر التحقق. أعد المحاولة."
                        else -> "من 3 إلى 30 حرفًا إنجليزيًا أو رقمًا أو شرطة سفلية. الاسم الثلاثي يحتاج استحقاقه."
                    })
                })
            if (check == UsernameCheck.FAILED) TextButton(onClick = { retryCheck++ }, enabled = !busy) { Text("إعادة التحقق") }
            Text("المحافظة", fontWeight = FontWeight.SemiBold)
            Box(Modifier.fillMaxWidth()) {
                OutlinedButton(onClick = { provinceMenu = true }, enabled = !busy, modifier = Modifier.fillMaxWidth()) {
                    Text(form.governorate.ifBlank { "اختر المحافظة" })
                }
                DropdownMenu(expanded = provinceMenu, onDismissRequest = { provinceMenu = false },
                    modifier = Modifier.heightIn(max = 320.dp)) {
                    StudentProfileIdentity.governorates.forEach { province ->
                        DropdownMenuItem(text = { Text(province) }, onClick = {
                            form = form.copy(governorate = province); provinceMenu = false
                        })
                    }
                }
            }
            Text("الجنس", fontWeight = FontWeight.SemiBold)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilterChip(form.gender == "male", { form = form.copy(gender = "male") }, { Text("ذكر") }, enabled = !busy)
                FilterChip(form.gender == "female", { form = form.copy(gender = "female") }, { Text("أنثى") }, enabled = !busy)
            }
            Text("نوع الحساب", fontWeight = FontWeight.SemiBold)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilterChip(form.accountType == "student", { form = form.copy(accountType = "student") }, { Text("طالب") }, enabled = !busy && profile.role != "teacher")
                FilterChip(form.accountType == "teacher", { form = form.copy(accountType = "teacher") }, { Text("مدرس") }, enabled = !busy)
            }
            if (form.accountType == "teacher" && profile.role != "teacher") {
                Text("اختيار مدرس يرسل رغبتك؛ الصلاحيات التدريسية تحتاج موافقة الإدارة.", style = MaterialTheme.typography.bodySmall)
            }
            Text("هذه البيانات تثبت لمدة 30 يومًا بعد الحفظ.", style = MaterialTheme.typography.bodyMedium)
            error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            Button(onClick = { confirm = true }, enabled = valid && !busy, modifier = Modifier.fillMaxWidth().height(50.dp)) {
                if (busy) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                else Text("حفظ ومتابعة", fontWeight = FontWeight.Bold)
            }
            TextButton(onClick = onLogout, enabled = !busy, modifier = Modifier.fillMaxWidth()) { Text("تسجيل الخروج") }
        }
    }
    if (confirm) {
        AlertDialog(onDismissRequest = { confirm = false }, title = { Text("تثبيت البيانات") },
            text = { Text("تنبيه: هذه المعلومات ستُثبّت في ملفك الشخصي ولا يمكن تعديلها إلا بعد مرور 30 يوماً.") },
            dismissButton = { TextButton(onClick = { confirm = false }) { Text("مراجعة") } },
            confirmButton = { Button(onClick = {
                confirm = false
                if (!valid || busy) return@Button
                val snapshot = form
                val picked = selected
                busy = true
                error = null
                scope.launch {
                    val result = withContext(Dispatchers.IO) { runCatching {
                        var avatar = profile.avatarUrl.orEmpty()
                        if (picked != null) {
                            val temp = StudentProfileIdentity.compressAvatar(context, picked)
                            try {
                                val key = session.userId + "/" + java.util.UUID.randomUUID() + ".jpg"
                                avatar = api.uploadObjectFile(session, "avatars", key, temp, "image/jpeg").getOrThrow()
                            } finally { temp.delete() }
                        }
                        // Never delete the uploaded object after an uncertain RPC response: the row may reference it.
                        api.completeRequiredProfile(session, snapshot.name, snapshot.username, snapshot.governorate,
                            snapshot.accountType, avatar, snapshot.gender).getOrThrow()
                    } }
                    result.onSuccess(onComplete).onFailure { error = it.message ?: "تعذر حفظ الحساب." }
                    busy = false
                }
            }) { Text("تأكيد وحفظ") } })
    }
}

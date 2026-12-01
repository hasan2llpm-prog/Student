package com.student.feature.home

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AddAPhoto
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.LocationOn
import androidx.compose.material.icons.rounded.Person
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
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
import com.student.core.data.StudentProfile
import com.student.core.data.StudentSession
import com.student.core.data.SupabaseApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * لا يمكن الوصول إلى HomeScreen قبل اكتمال الحقول الأساسية والصورة.
 * الحفظ يتم عبر Supabase ثم يعاد تحميل الملف من الخادم قبل فتح التطبيق.
 */
@Composable
fun ProfileCompletionScreen(
    api: SupabaseApi,
    session: StudentSession,
    profile: StudentProfile,
    onCompleted: (StudentProfile) -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var fullName by remember(profile.id) { mutableStateOf(profile.fullName) }
    var username by remember(profile.id) { mutableStateOf(profile.username) }
    var governorate by remember(profile.id) { mutableStateOf(profile.governorate) }
    var avatarUrl by remember(profile.id) { mutableStateOf(profile.avatarUrl) }
    var pickedUri by remember { mutableStateOf<Uri?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) pickedUri = uri
    }

    fun submit() {
        val cleanName = fullName.trim()
        val cleanUsername = username.trim().removePrefix("@").lowercase()
        val cleanGovernorate = governorate.trim()
        if (cleanName.isBlank() || cleanUsername.length < 4 || cleanGovernorate.isBlank()) {
            error = "أكمل الاسم واليوزر والمحافظة بشكل صحيح."
            return
        }
        if (avatarUrl.isNullOrBlank() && pickedUri == null) {
            error = "صورة الملف الشخصي مطلوبة للمتابعة."
            return
        }
        scope.launch {
            busy = true
            error = null
            val result = withContext(Dispatchers.IO) {
                runCatching {
                    var uploadedAvatar = avatarUrl
                    pickedUri?.let { uri ->
                        val mime = context.contentResolver.getType(uri) ?: "image/jpeg"
                        val ext = when {
                            mime.contains("png") -> "png"
                            mime.contains("webp") -> "webp"
                            else -> "jpg"
                        }
                        val temp = materializeUriToCacheFile(context, uri, ext, 5L * 1024L * 1024L)
                        try {
                            val path = "${session.userId}/profile-${System.currentTimeMillis()}.$ext"
                            uploadedAvatar = api.uploadObjectFile(session, "avatars", path, temp, mime).getOrThrow()
                        } finally {
                            temp.delete()
                        }
                    }
                    api.updateProfile(session, cleanName, cleanUsername, profile.bio, profile.accountStatus.ifBlank { "public" }, cleanGovernorate, profile.schoolName, profile.universityName).getOrThrow()
                    if (!uploadedAvatar.isNullOrBlank() && uploadedAvatar != profile.avatarUrl) {
                        api.updateAvatar(session, uploadedAvatar!!).getOrThrow()
                    }
                    api.profile(session).getOrThrow()
                }
            }
            result.onSuccess(onCompleted).onFailure { error = it.message ?: "تعذر حفظ الملف." }
            busy = false
        }
    }

    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Column(
            modifier = Modifier.fillMaxSize().padding(horizontal = 24.dp, vertical = 28.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            Text("أكمل ملفك الشخصي", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Black)
            Text("هذه الخطوة إلزامية قبل الدخول إلى التطبيق. أضف بياناتك الأساسية لتظهر حساباتك بشكل صحيح.", color = MaterialTheme.colorScheme.onSurfaceVariant, lineHeight = 22.sp)

            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                Box(
                    Modifier.size(112.dp).clip(CircleShape).background(MaterialTheme.colorScheme.surfaceVariant),
                    contentAlignment = Alignment.Center
                ) {
                    when {
                        !avatarUrl.isNullOrBlank() -> AsyncImage(avatarUrl, "صورة الملف الشخصي", Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
                        pickedUri != null -> AsyncImage(pickedUri, "الصورة المختارة", Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
                        else -> Icon(Icons.Rounded.Person, null, Modifier.size(52.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                IconButton(onClick = { picker.launch("image/*") }, modifier = Modifier.align(Alignment.BottomCenter).padding(start = 76.dp)) {
                    Surface(shape = CircleShape, color = MaterialTheme.colorScheme.primary) {
                        Icon(Icons.Rounded.AddAPhoto, "اختيار صورة", Modifier.padding(9.dp), tint = Color.White)
                    }
                }
            }
            Text("صورة شخصية حقيقية مطلوبة", Modifier.align(Alignment.CenterHorizontally), fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)

            OutlinedTextField(fullName, { fullName = it.take(100) }, label = { Text("الاسم الكامل") }, leadingIcon = { Icon(Icons.Rounded.Person, null) }, modifier = Modifier.fillMaxWidth(), singleLine = true)
            OutlinedTextField(username, { username = it.filterNot(Char::isWhitespace).take(30) }, label = { Text("اسم المستخدم") }, prefix = { Text("@") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
            OutlinedTextField(governorate, { governorate = it.take(80) }, label = { Text("المحافظة") }, leadingIcon = { Icon(Icons.Rounded.LocationOn, null) }, modifier = Modifier.fillMaxWidth(), singleLine = true)

            error?.let { Text(it, color = MaterialTheme.colorScheme.error, fontSize = 13.sp, fontWeight = FontWeight.Bold) }
            Spacer(Modifier.height(4.dp))
            Button(onClick = ::submit, enabled = !busy, modifier = Modifier.fillMaxWidth().height(52.dp), shape = RoundedCornerShape(16.dp)) {
                if (busy) CircularProgressIndicator(Modifier.size(20.dp), color = Color.White)
                else {
                    Icon(Icons.Rounded.CheckCircle, null)
                    Text("حفظ والمتابعة", Modifier.padding(start = 8.dp), fontWeight = FontWeight.Bold)
                }
            }
        }
    }
}

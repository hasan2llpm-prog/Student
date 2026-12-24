package com.student.app

import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.student.core.data.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

@Composable
internal fun ProfileLoadingGate(busy:Boolean,message:String?,onRetry:()->Unit,onLogout:()->Unit) {
    Surface(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().padding(24.dp),verticalArrangement=Arrangement.Center,horizontalAlignment=Alignment.CenterHorizontally) {
            if(busy) CircularProgressIndicator()
            else { Text(message ?: "يجب تحميل بيانات حسابك أولًا"); Button(onClick=onRetry){Text("إعادة المحاولة")};TextButton(onClick=onLogout){Text("تسجيل الخروج")} }
        }
    }
}
@Composable
internal fun RequiredProfileScreen(api:SupabaseApi,session:StudentSession,profile:StudentProfile,onComplete:(StudentProfile)->Unit,onLogout:()->Unit) {
    val scope=rememberCoroutineScope(); val context=LocalContext.current
    var name by remember(profile.id){mutableStateOf(profile.fullName.takeUnless{it in setOf("مستخدم","طالب","Student")}.orEmpty())}
    var username by remember(profile.id){mutableStateOf(profile.username.takeUnless{it=="student"}.orEmpty())}
    var governorate by remember(profile.id){mutableStateOf(profile.governorate)}
    var role by remember(profile.id){mutableStateOf(if(profile.role=="teacher")"teacher" else profile.requestedRole.orEmpty())}
    var selected by remember(profile.id){mutableStateOf<android.net.Uri?>(null)}
    var busy by remember{mutableStateOf(false)}
    var error by remember{mutableStateOf<String?>(null)}
    val picker=rememberLauncherForActivityResult(ActivityResultContracts.GetContent()){uri->selected=uri}
    BackHandler { }
    Surface(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp).imePadding(),verticalArrangement=Arrangement.spacedBy(14.dp)) {
            Text("أكمل حسابك",style=MaterialTheme.typography.headlineMedium,fontWeight=FontWeight.Bold)
            Text("أدخل بياناتك الحقيقية قبل الدخول إلى Student.")
            OutlinedTextField(name,{name=it.take(100)},label={Text("الاسم الحقيقي الكامل")},singleLine=true,modifier=Modifier.fillMaxWidth(),enabled=!busy)
            OutlinedTextField(username,{username=it.lowercase().filter{c->c in 'a'..'z'||c in '0'..'9'||c=='_'}.take(30)},label={Text("اسم المستخدم")},prefix={Text("@")},singleLine=true,modifier=Modifier.fillMaxWidth(),enabled=!busy)
            OutlinedTextField(governorate,{governorate=it.take(80)},label={Text("المحافظة")},singleLine=true,modifier=Modifier.fillMaxWidth(),enabled=!busy)
            Text("الصفة")
            Row(horizontalArrangement=Arrangement.spacedBy(8.dp)){
                FilterChip(role=="student",{role="student"},{Text("طالب")},enabled=!busy&&profile.role!="teacher")
                FilterChip(role=="teacher",{role="teacher"},{Text("مدرس")},enabled=!busy)
            }
            if(role=="teacher" && profile.role!="teacher") Text("اختيار مدرس يرسل رغبتك؛ الصلاحيات التدريسية تحتاج موافقة الإدارة.",style=MaterialTheme.typography.bodySmall)
            OutlinedButton(onClick={picker.launch("image/*")},enabled=!busy,modifier=Modifier.fillMaxWidth()){
                Text(if(selected!=null)"تم اختيار الصورة — تغيير" else if(!profile.avatarUrl.isNullOrBlank())"الصورة موجودة — تغيير" else "اختر صورة الحساب")
            }
            error?.let{Text(it,color=MaterialTheme.colorScheme.error)}
            val valid=name.trim().length>=2 && username.matches(Regex("[a-z0-9_]{3,30}")) && governorate.isNotBlank() && role in setOf("student","teacher") && (selected!=null||!profile.avatarUrl.isNullOrBlank())
            Button(onClick={
                scope.launch {
                    busy=true;error=null
                    val picked=selected
                    val result=withContext(Dispatchers.IO){runCatching{
                        var avatar=profile.avatarUrl.orEmpty()
                        var path:String?=null
                        try {
                            if(picked!=null){
                                val mime=context.contentResolver.getType(picked).orEmpty()
                                require(mime in setOf("image/jpeg","image/png","image/webp")){"اختر صورة JPEG أو PNG أو WebP."}
                                val ext=when(mime){"image/png"->"png";"image/webp"->"webp";else->"jpg"}
                                val temp=File.createTempFile("student_avatar_",".$ext",context.cacheDir)
                                try {
                                    context.contentResolver.openInputStream(picked)?.use{input->temp.outputStream().use{out->
                                        val buffer=ByteArray(16384);var size=0L
                                        while(true){val n=input.read(buffer);if(n<0)break;size+=n;require(size<=5L*1024*1024){"الحد الأقصى للصورة 5MB."};out.write(buffer,0,n)}
                                    }} ?: throw IllegalStateException("تعذر قراءة الصورة.")
                                    require(temp.length()>0){"الصورة فارغة."}
                                    val key="${session.userId}/${java.util.UUID.randomUUID()}.$ext"
                                    avatar=api.uploadObjectFile(session,"avatars",key,temp,mime).getOrThrow();path=key
                                }finally{temp.delete()}
                            }
                            path=null // Do not remove an uploaded avatar if the server committed but the response was lost.
                            api.completeRequiredProfile(session,name,username,governorate,role,avatar).getOrThrow()
                        }catch(t:Throwable){path?.let{api.deleteObject(session,"avatars",it)};throw t}
                    }}
                    result.onSuccess(onComplete).onFailure{error=it.message?:"تعذر حفظ الحساب."};busy=false
                }
            },enabled=valid&&!busy,modifier=Modifier.fillMaxWidth()){Text(if(busy)"جارٍ الحفظ..." else "حفظ ومتابعة")}
            TextButton(onClick=onLogout,enabled=!busy,modifier=Modifier.fillMaxWidth()){Text("تسجيل الخروج")}
        }
    }
}

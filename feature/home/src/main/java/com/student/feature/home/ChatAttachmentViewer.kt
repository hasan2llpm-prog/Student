package com.student.feature.home

import android.content.Context
import android.net.Uri
import android.webkit.MimeTypeMap
import android.widget.MediaController
import android.widget.VideoView
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil.compose.AsyncImage
import com.student.core.data.StudentSession
import com.student.core.data.StudentFeature
import com.student.core.data.SupabaseApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import kotlin.coroutines.coroutineContext

internal data class ChatAttachment(val url: String,val type: String,val name: String,val sizeBytes: Long?=null,val threadKind:String?=null,val threadId:String?=null) {
    val filename: String get()=name.ifBlank{Uri.parse(url).lastPathSegment.orEmpty().ifBlank{"مرفق"}}
    val extension:String get()=filename.substringAfterLast('.', "").lowercase()
    val mime:String get()=MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension)
        ?: when(type){"image"->"image/jpeg";"video"->"video/mp4";"audio"->"audio/mp4";else->"application/octet-stream"}
}

private fun sha256(value:String)=MessageDigest.getInstance("SHA-256").digest(value.toByteArray()).joinToString(""){"%02x".format(it)}
private const val CHAT_ATTACHMENT_LIMIT=20L*1024*1024
private const val CHAT_CACHE_LIMIT=300L*1024*1024

/** Cached objects live in private app storage, scoped to the signed-in account. */
private fun cacheFile(context: Context, userId:String, attachment: ChatAttachment):File {
    val dir=File(context.cacheDir,"student_chat_files/"+sha256(userId)).apply{mkdirs()}
    val suffix=attachment.extension.takeIf{it.matches(Regex("[a-z0-9]{1,8}"))}?:"bin"
    return File(dir,sha256(attachment.url.substringBefore('?'))+"."+suffix)
}

/** Download streamed to disk with cancellation, byte limit, progress and atomic rename. */
private suspend fun cacheAttachment(context: Context,api:SupabaseApi,session:StudentSession,attachment:ChatAttachment,progress:suspend (Float?)->Unit):File = withContext(Dispatchers.IO) {
    require(api.chatMediaReferenceAllowed(attachment.url,attachment.threadKind,attachment.threadId)){"رابط المرفق غير موثوق أو لا يخص المحادثة."}
    val target=cacheFile(context,session.userId,attachment)
    if(target.exists() && target.length()>0L){target.setLastModified(System.currentTimeMillis());return@withContext target}
    val directory=target.parentFile ?: error("تعذر تجهيز الملف.")
    // Resolve only when an authorized private object is not already cached. Signed URLs never become cache keys or message data.
    val resolved=api.resolveChatMedia(session,attachment.url,attachment.threadKind,attachment.threadId).getOrThrow()
    val connection=URL(resolved).openConnection() as HttpURLConnection
    val temp=File.createTempFile("download_",".part",directory)
    connection.instanceFollowRedirects=false
    connection.connectTimeout=15000;connection.readTimeout=30000
    try {
        check(connection.responseCode==200){"تعذر تحميل المرفق."}
        val expected=connection.contentLengthLong.takeIf{it>0} ?: attachment.sizeBytes?.takeIf{it>0}
        require(expected==null || expected<=CHAT_ATTACHMENT_LIMIT){"حجم المرفق أكبر من الحد المسموح."}
        var count=0L;var lastProgress=0L
        // Keep suspended progress callbacks outside inline Closeable.use lambdas.
        // Explicit finally scopes release both streams on cancellation and errors.
        val input = connection.inputStream.buffered()
        try {
            val output = temp.outputStream().buffered()
            try {
                val buffer = ByteArray(32768)
                while(true){
                    coroutineContext.ensureActive()
                    val size = input.read(buffer)
                    if(size < 0) break
                    count += size
                    require(count <= CHAT_ATTACHMENT_LIMIT){"حجم المرفق أكبر من الحد المسموح."}
                    output.write(buffer,0,size)
                    if(count-lastProgress>=262144){
                        lastProgress=count
                        val ratio = if(expected == null) null else (count.toFloat()/expected.toFloat()).coerceIn(0f,1f)
                        progress(ratio)
                    }
                }
            } finally { output.close() }
        } finally { input.close() }
        require(count>0 && (expected==null || count==expected)){"المرفق غير مكتمل."}
        if(!temp.renameTo(target)){
            check(target.exists() && target.length()==count){"تعذر حفظ المرفق مؤقتًا."}
        }
        target.setLastModified(System.currentTimeMillis())
        val files=directory.listFiles()?.filter{it.isFile&&!it.name.endsWith(".part")}?.sortedBy{it.lastModified()}.orEmpty()
        var total=files.sumOf{it.length()}
        for(file in files){if(total<=CHAT_CACHE_LIMIT)break;if(file!=target){val size=file.length();if(file.delete())total-=size}}
        progress(1f)
        target
    } finally { connection.disconnect();temp.delete() }
}

private fun readableFileSize(bytes:Long):String=when{
    bytes>=1024L*1024 -> String.format(java.util.Locale.US,"%.1f MB",bytes/1048576.0)
    bytes>=1024 -> String.format(java.util.Locale.US,"%.1f KB",bytes/1024.0)
    else -> "$bytes B"
}

@Composable
internal fun ChatAttachmentCard(api:SupabaseApi,session:StudentSession,attachment:ChatAttachment,textColor:Color,onOpen:(ChatAttachment)->Unit) {
    val context=LocalContext.current
    val scope=rememberCoroutineScope()
    var cached by remember(session.userId,attachment.url){mutableStateOf(cacheFile(context,session.userId,attachment).takeIf{it.exists()&&it.length()>0})}
    var downloading by remember(attachment.url){mutableStateOf(false)}
    var progress by remember(attachment.url){mutableStateOf<Float?>(null)}
    var failure by remember(attachment.url){mutableStateOf(false)}
    val open:()->Unit={
        if(!downloading) {
            if(!api.chatMediaReferenceAllowed(attachment.url,attachment.threadKind,attachment.threadId))failure=true
            else if(cached?.exists()==true)onOpen(attachment)
            else scope.launch {
                downloading=true;failure=false;progress=null
                try{cached=cacheAttachment(context,api,session,attachment){p->withContext(Dispatchers.Main){progress=p}};onOpen(attachment)}
                catch(e:kotlinx.coroutines.CancellationException){throw e}
                catch(_:Exception){failure=true}
                finally{downloading=false}
            }
        }
    }
    Row(Modifier.widthIn(min=170.dp,max=280.dp).clip(RoundedCornerShape(StudentDimens.ControlRadius))
        .background(textColor.copy(alpha=.08f)).border(.5.dp,textColor.copy(alpha=.18f),RoundedCornerShape(StudentDimens.ControlRadius))
        .clickable(enabled=!downloading,onClick=open).padding(8.dp),verticalAlignment=Alignment.CenterVertically) {
        Surface(Modifier.size(44.dp),shape=CircleShape,color=textColor.copy(alpha=.13f),contentColor=textColor) {
            Box(contentAlignment=Alignment.Center) {
                if(downloading) { val value=progress;if(value==null)CircularProgressIndicator(Modifier.size(30.dp),color=textColor,strokeWidth=2.dp) else CircularProgressIndicator(progress=value,modifier=Modifier.size(30.dp),color=textColor,strokeWidth=2.dp) }
                else Icon(if(cached?.exists()==true) Icons.Rounded.OpenInNew else if(attachment.type in setOf("video","audio"))Icons.Rounded.PlayArrow else Icons.Rounded.Download,"فتح أو تحميل",tint=textColor)
            }
        }
        Spacer(Modifier.width(8.dp))
        Column(Modifier.weight(1f)) {
            Text(attachment.filename,maxLines=3,overflow=TextOverflow.Ellipsis,color=textColor,fontSize=14.sp,fontWeight=FontWeight.Medium)
            val size=attachment.sizeBytes ?: cached?.length()
            Text(when{failure->"تعذر التحميل، اضغط للمحاولة";downloading->"جارٍ التحميل";else->listOfNotNull(attachment.extension.uppercase().takeIf{it.isNotBlank()},size?.let(::readableFileSize)).joinToString(" • ").ifBlank{"مرفق"}},color=textColor.copy(alpha=.90f),fontSize=12.sp)
        }
    }
}

@Composable
internal fun ChatAttachmentViewer(api:SupabaseApi,session:StudentSession,attachment:ChatAttachment,onClose:()->Unit,onExternal:()->Unit) {
    val context=LocalContext.current
    val scope=rememberCoroutineScope()
    var file by remember(attachment.url){mutableStateOf<File?>(null)}
    var progress by remember(attachment.url){mutableStateOf<Float?>(null)}
    var error by remember(attachment.url){mutableStateOf<String?>(null)}
    var retry by remember(attachment.url){mutableIntStateOf(0)}
    var video by remember(attachment.url){mutableStateOf<VideoView?>(null)}
    var readerOpen by remember(attachment.url){mutableStateOf(false)}
    var saveStatus by remember(attachment.url){mutableStateOf<String?>(null)}
    val readable=attachment.extension in setOf("pdf","docx","txt")
    val manager=LocalStudentFeatureManager.current
    val readerVisible=manager?.isVisible(StudentFeature.FILE_READER)!=false
    val readerActive=manager?.isActive(StudentFeature.FILE_READER)!=false
    var readerGateOpen by remember(attachment.url){mutableStateOf(false)}
    val image=attachment.type=="image" || attachment.mime.startsWith("image/")
    val playable=attachment.type in setOf("audio","video")
    val save=rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument(attachment.mime)){uri->
        val source=file
        if(uri!=null&&source!=null)scope.launch{
            val result=withContext(Dispatchers.IO){runCatching{context.contentResolver.openOutputStream(uri)?.use{out->source.inputStream().use{it.copyTo(out)}}?:throw IllegalStateException("تعذر حفظ الملف.")}}
            saveStatus=if(result.isSuccess)"تم حفظ الملف" else "تعذر حفظ الملف"
        }
    }
    DisposableEffect(attachment.url){onDispose{video?.stopPlayback()}}
    LaunchedEffect(attachment.url,retry){
        error=null;progress=null
        try { file=cacheAttachment(context,api,session,attachment){p->withContext(Dispatchers.Main){progress=p}};readerOpen=readable && readerActive }
        catch(e:kotlinx.coroutines.CancellationException){throw e}
        catch(e:Exception){error=e.message?:"تعذر فتح المرفق."}
    }
    if(readerGateOpen && manager!=null)StudentFeatureGateDialog(manager,StudentFeature.FILE_READER,onDismiss={readerGateOpen=false},onAvailable={readerGateOpen=false;readerOpen=true})
    LaunchedEffect(readerActive){if(!readerActive)readerOpen=false}
    Dialog(onDismissRequest=onClose,properties=DialogProperties(usePlatformDefaultWidth=false)) {
        Surface(Modifier.fillMaxSize(),color=MaterialTheme.colorScheme.background,contentColor=MaterialTheme.colorScheme.onBackground) {
            val local=file
            if(readerOpen && local!=null && readerActive) {
                // The shared Reader renders PDF pages continuously and text using tappable words.
                Column(Modifier.fillMaxSize()) {
                    Surface(color=MaterialTheme.colorScheme.surface,contentColor=MaterialTheme.colorScheme.onSurface) {
                        Row(Modifier.fillMaxWidth().padding(horizontal=StudentDimens.ScreenPadding,vertical=4.dp),verticalAlignment=Alignment.CenterVertically) {
                            Text(saveStatus ?: attachment.filename,Modifier.weight(1f),style=MaterialTheme.typography.titleSmall,maxLines=1,overflow=TextOverflow.Ellipsis)
                            IconButton(onClick={save.launch(attachment.filename)}){Icon(Icons.Rounded.Download,"حفظ في الهاتف",tint=MaterialTheme.colorScheme.primary)}
                        }
                    }
                    HorizontalDivider(color=MaterialTheme.colorScheme.outlineVariant)
                    Box(Modifier.weight(1f)) { InteractiveFileReaderScreen(api=api,session=session,onBack=onClose,initialFile=local,initialFileName=attachment.filename) }
                }
            } else Column(Modifier.fillMaxSize().padding(StudentDimens.ScreenPadding),horizontalAlignment=Alignment.CenterHorizontally) {
                Surface(shape=RoundedCornerShape(StudentDimens.CardRadius),color=MaterialTheme.colorScheme.surface,contentColor=MaterialTheme.colorScheme.onSurface,border=androidx.compose.foundation.BorderStroke(.5.dp,MaterialTheme.colorScheme.outlineVariant)) {
                    Row(Modifier.fillMaxWidth().padding(horizontal=8.dp,vertical=4.dp),verticalAlignment=Alignment.CenterVertically) {
                        Text(attachment.filename,Modifier.weight(1f),maxLines=2,overflow=TextOverflow.Ellipsis,style=MaterialTheme.typography.titleSmall)
                        IconButton(onClick={save.launch(attachment.filename)},enabled=local!=null){Icon(Icons.Rounded.Download,"حفظ في الهاتف")}
                        IconButton(onClick=onClose){Icon(Icons.Rounded.Close,"إغلاق")}
                    }
                }
                Box(Modifier.weight(1f).fillMaxWidth(),contentAlignment=Alignment.Center) {
                    when {
                        error!=null -> Surface(shape=RoundedCornerShape(StudentDimens.CardRadius),color=MaterialTheme.colorScheme.errorContainer,contentColor=MaterialTheme.colorScheme.onErrorContainer) { Column(Modifier.padding(16.dp),horizontalAlignment=Alignment.CenterHorizontally,verticalArrangement=Arrangement.spacedBy(8.dp)){Icon(Icons.Rounded.ErrorOutline,null,Modifier.size(28.dp));Text(error.orEmpty(),style=MaterialTheme.typography.bodyMedium);OutlinedButton(onClick={retry++}){Text("إعادة المحاولة")}} }
                        local==null -> Column(horizontalAlignment=Alignment.CenterHorizontally,verticalArrangement=Arrangement.spacedBy(12.dp)){val value=progress;if(value==null)CircularProgressIndicator(Modifier.size(36.dp),strokeWidth=3.dp)else CircularProgressIndicator(progress=value,modifier=Modifier.size(36.dp),strokeWidth=3.dp);Text("جارٍ تحميل المرفق",style=MaterialTheme.typography.bodyMedium);if(value!=null)Text("${(value*100).toInt()}%",style=MaterialTheme.typography.labelLarge,color=MaterialTheme.colorScheme.onSurfaceVariant)}
                        image -> AsyncImage(local,attachment.filename,Modifier.fillMaxSize(),contentScale=ContentScale.Fit)
                        playable -> AndroidView(modifier=Modifier.fillMaxSize(),factory={ctx->
                            VideoView(ctx).apply{val controller=MediaController(ctx);controller.setAnchorView(this);setMediaController(controller);setOnErrorListener{_,_,_->error="تعذر تشغيل المرفق.";true};setVideoURI(Uri.fromFile(local));setOnPreparedListener{start()};video=this}
                        })
                        readable && readerVisible -> Button(onClick={if(readerActive)readerOpen=true else readerGateOpen=true}){Text("فتح القارئ")}
                        readable -> Text("الملف متاح للحفظ",style=MaterialTheme.typography.bodyMedium,color=MaterialTheme.colorScheme.onSurfaceVariant)
                        else -> Column(horizontalAlignment=Alignment.CenterHorizontally){Icon(Icons.Rounded.InsertDriveFile,null,Modifier.size(56.dp),tint=MaterialTheme.colorScheme.primary);Text("هذا النوع متاح للحفظ، ولا يدعم القارئ معاينته.")}
                    }
                }
                saveStatus?.let{status->Text(status,Modifier.padding(vertical=8.dp),style=MaterialTheme.typography.labelLarge,color=if(status.startsWith("تم"))MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.error)}
                if(local!=null&&!readable&&!image&&!playable&&api.isLegacyChatMedia(attachment.url))OutlinedButton(onClick=onExternal){Text("فتح باستخدام تطبيق آخر")}
            }
        }
    }
}

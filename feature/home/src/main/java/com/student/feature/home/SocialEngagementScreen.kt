package com.student.feature.home

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.student.core.data.SocialEngagementPerson
import com.student.core.data.SocialEngagementTarget
import com.student.core.data.StudentSession
import com.student.core.data.SupabaseApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private const val ENGAGEMENT_PAGE_SIZE=30

/** Full-window page, independent of the action that toggles a like. */
@Composable
internal fun SocialEngagementPage(
    api:SupabaseApi,
    session:StudentSession,
    target:SocialEngagementTarget,
    contentId:String,
    totalCount:Int?,
    onDismiss:()->Unit,
    onOpenProfile:(String)->Unit,
    inContent:Boolean=false
){
    val scope=rememberCoroutineScope()
    var rows by remember(session.userId,session.accessToken,target,contentId){mutableStateOf<List<SocialEngagementPerson>>(emptyList())}
    var loading by remember(session.userId,session.accessToken,target,contentId){mutableStateOf(false)}
    var loadedOnce by remember(session.userId,session.accessToken,target,contentId){mutableStateOf(false)}
    var hasMore by remember(session.userId,session.accessToken,target,contentId){mutableStateOf(true)}
    var error by remember(session.userId,session.accessToken,target,contentId){mutableStateOf<String?>(null)}
    var cursorAt by remember(session.userId,session.accessToken,target,contentId){mutableStateOf<String?>(null)}
    var cursorUser by remember(session.userId,session.accessToken,target,contentId){mutableStateOf<String?>(null)}
    val comments=target==SocialEngagementTarget.POST_COMMENT_REACTORS||target==SocialEngagementTarget.REEL_COMMENT_REACTORS
    val title=if(comments)"التفاعلات" else "الإعجابات"

    suspend fun loadPage(reset:Boolean){
        if(loading||(!reset&&!hasMore))return
        if(reset){rows=emptyList();cursorAt=null;cursorUser=null;hasMore=true;loadedOnce=false}
        loading=true;error=null
        try{
            val previousAt=cursorAt
            val previousUser=cursorUser
            withContext(Dispatchers.IO){
                api.socialEngagementPeople(session,target,contentId,ENGAGEMENT_PAGE_SIZE,previousAt,previousUser)
            }.onSuccess{page->
                // Keep the exact server order (newest first), ignoring duplicate IDs on page boundaries.
                rows=(rows+page).distinctBy{it.userId}
                val last=page.lastOrNull()
                val advances=last!=null&&(last.occurredAt!=previousAt||last.userId!=previousUser)
                if(last!=null){cursorAt=last.occurredAt;cursorUser=last.userId}
                hasMore=page.size>=ENGAGEMENT_PAGE_SIZE&&advances
                if(page.size>=ENGAGEMENT_PAGE_SIZE&&!advances)error="تعذر متابعة القائمة."
            }.onFailure{
                error=if(it is java.io.IOException)"تعذر الاتصال. حاول مجددًا."
                    else "تعذر تحميل القائمة الآن."
            }
        }finally{loading=false;loadedOnce=true}
    }

    LaunchedEffect(session.userId,session.accessToken,target,contentId){loadPage(true)}
    val page: @Composable () -> Unit = {
        Surface(Modifier.fillMaxSize(),color=MaterialTheme.colorScheme.background){
            Column(Modifier.fillMaxSize().then(if(inContent) Modifier else Modifier.statusBarsPadding().navigationBarsPadding())){
                Row(Modifier.fillMaxWidth().padding(horizontal=8.dp,vertical=7.dp),verticalAlignment=Alignment.CenterVertically){
                    IconButton(onClick=onDismiss){Icon(Icons.Rounded.ArrowBack,"رجوع")}
                    Text(title,Modifier.weight(1f),fontSize=21.sp,fontWeight=FontWeight.Bold)
                    IconButton(enabled=!loading,onClick={scope.launch{loadPage(true)}}){Icon(Icons.Rounded.Refresh,"تحديث")}
                }
                HorizontalDivider()
                if(!loadedOnce&&rows.isEmpty()&&error==null){
                    Box(Modifier.fillMaxWidth().weight(1f),contentAlignment=Alignment.Center){CircularProgressIndicator()}
                }else{
                    LazyColumn(Modifier.weight(1f).fillMaxWidth(),contentPadding=PaddingValues(vertical=8.dp)){
                        items(rows,key={it.userId}){person->
                            val name=person.fullName?.takeIf{it.isNotBlank()}?:person.username?.takeIf{it.isNotBlank()}?:"حساب بلا اسم"
                            ListItem(
                                modifier=Modifier.fillMaxWidth().clickable{onDismiss();onOpenProfile(person.userId)},
                                headlineContent={Text(name,fontWeight=FontWeight.SemiBold)},
                                supportingContent={
                                    Column{
                                        person.username?.takeIf{it.isNotBlank()}?.let{Text("@$it")}
                                        Text(prettyTime(person.occurredAt),fontSize=11.sp,color=MaterialTheme.colorScheme.onSurfaceVariant)
                                    }
                                },
                                leadingContent={StudentAvatar(name,person.avatarUrl,null,45.dp)},
                                trailingContent=if(comments&&!person.reaction.isNullOrBlank())({Text(person.reaction.orEmpty(),fontSize=21.sp)})else null
                            )
                        }
                        if(error!=null)item(key="engagement-error"){
                            Column(Modifier.fillMaxWidth().padding(18.dp),horizontalAlignment=Alignment.CenterHorizontally){
                                Text(error.orEmpty(),color=MaterialTheme.colorScheme.error)
                                TextButton(enabled=!loading,onClick={scope.launch{loadPage(rows.isEmpty()||!hasMore)}}){Text("إعادة المحاولة")}
                            }
                        }else if(loading)item(key="engagement-loading"){
                            Box(Modifier.fillMaxWidth().padding(18.dp),contentAlignment=Alignment.Center){CircularProgressIndicator(Modifier.size(25.dp),strokeWidth=2.dp)}
                        }else if(hasMore&&rows.isNotEmpty())item(key="engagement-more"){
                            OutlinedButton(onClick={scope.launch{loadPage(false)}},modifier=Modifier.fillMaxWidth().padding(horizontal=20.dp,vertical=9.dp)){Text("تحميل المزيد")}
                        }else if(rows.isEmpty())item(key="engagement-empty"){
                            Text("لا توجد حسابات مرئية.",Modifier.padding(22.dp),color=MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        // The count on the parent card is not a promise that every liker is visible.
                        // Do not invent or fetch profiles outside the server-authorized list.
                        if(loadedOnce&&!loading&&error==null&&!hasMore&&totalCount!=null&&totalCount>rows.size)item(key="engagement-private"){
                            Text("الحسابات المرئية: ${rows.size} من $totalCount. بعض الحسابات غير متاحة للعرض.",
                                Modifier.padding(18.dp),fontSize=12.sp,color=MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
            }
        }
    }
    if(inContent){
        BackHandler { onDismiss() }
        page()
    }else{
        Dialog(onDismissRequest=onDismiss,
            properties=DialogProperties(dismissOnBackPress=true,dismissOnClickOutside=false,usePlatformDefaultWidth=false)){page()}
    }
}

@Composable
internal fun PostLikesPage(
    api:SupabaseApi,session:StudentSession,postId:String,totalCount:Int?,
    onDismiss:()->Unit,onOpenProfile:(String)->Unit,inContent:Boolean=false
){
    SocialEngagementPage(api,session,SocialEngagementTarget.POST_LIKERS,postId,totalCount,onDismiss,onOpenProfile,inContent)
}

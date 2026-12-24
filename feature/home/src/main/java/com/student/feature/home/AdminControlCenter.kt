package com.student.feature.home

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.student.core.data.*
import kotlinx.coroutines.*
import org.json.JSONObject
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.util.UUID

private enum class AdminSection(val key:String,val title:String){
    FEATURES("features","الأقسام والميزات"),USERS("users","المستخدمون"),PRODUCTS("products","المنتجات"),
    PACKAGES("packages","باقات الألماس"),TASKS("tasks","المهام"),PAYMENTS("payments","طلبات الشحن"),
    ROOMS("rooms","الغرف الصوتية"),REPORTS("reports","البلاغات"),ERRORS("errors","الأخطاء"),NOTIFICATIONS("notifications","الإشعارات")
}
private fun JSONObject.str(k:String)=optString(k).takeUnless{it=="null"}.orEmpty()
private data class AdminField(val key:String,val label:String,val start:String="",val choices:List<String> = emptyList(),val required:Boolean=false)
private data class AdminEdit(val title:String,val action:String,val target:String,val fields:List<AdminField>,val fixed:JSONObject=JSONObject(),val dangerous:Boolean=true)

internal data class AdminCenterState(val authorized:Boolean?=null,val loading:Boolean=false,val saving:Boolean=false,
    val rows:List<JSONObject> = emptyList(),val more:Boolean=false,val status:String?=null)
private class AdminCenterController(private val api:SupabaseApi,private val session:StudentSession,private val scope:CoroutineScope){
    var state by mutableStateOf(AdminCenterState());private set
    private var generation=0
    private var page=0
    private var key=""
    private var query=""
    private var role=""
    private var governorate=""
    fun verify(){scope.launch{
        state=state.copy(loading=true)
        val r=withContext(Dispatchers.IO){api.isAdmin(session)}
        state=state.copy(authorized=r.getOrNull(),loading=false,status=r.exceptionOrNull()?.message)
    }}
    fun load(section:String,q:String="",r:String="",g:String="",append:Boolean=false){
        if(state.authorized!=true || state.saving)return
        if(append && (state.loading || !state.more))return
        val same=section==key && q==query && r==role && g==governorate
        val offset=if(append&&same)page else 0
        val request=++generation;key=section;query=q;role=r;governorate=g
        state=state.copy(loading=true,rows=if(same)state.rows else emptyList(),status=null)
        scope.launch{
            val result=withContext(Dispatchers.IO){api.adminV2List(session,section,q,r,g,offset)}
            if(request!=generation)return@launch
            result.onSuccess {
                page=offset+it.size
                state=state.copy(rows=if(append&&same)(state.rows+it).distinctBy{row->row.str("id")} else it,more=it.size==50,loading=false)
            }.onFailure{state=state.copy(loading=false,status=it.message?:"تعذر الاتصال بالخادم.")}
        }
    }
    fun refresh(){if(key.isNotBlank())load(key,query,role,governorate)}
    fun save(edit:AdminEdit,operation:String,data:JSONObject,done:(Boolean)->Unit){
        if(state.authorized!=true||state.saving)return
        state=state.copy(saving=true,status=null)
        scope.launch{
            val r=withContext(Dispatchers.IO){api.adminV2Action(session,operation,edit.action,edit.target,data)}
            state=state.copy(saving=false,status=if(r.isSuccess)"تم تنفيذ العملية." else r.exceptionOrNull()?.message?:"تعذر تأكيد العملية.")
            done(r.isSuccess)
            if(r.isSuccess)refresh()
        }
    }
}

@Composable
internal fun AdminControlCenter(api:SupabaseApi,session:StudentSession,onBack:()->Unit){
    val scope=rememberCoroutineScope()
    val vm=remember(session.userId,api){AdminCenterController(api,session,scope)}
    val state=vm.state
    var section by remember(session.userId){mutableStateOf(AdminSection.FEATURES)}
    var search by remember{mutableStateOf("")}
    var role by remember{mutableStateOf("")}
    var province by remember{mutableStateOf("")}
    var editor by remember{mutableStateOf<AdminEdit?>(null)}
    var connection by remember{mutableStateOf(false)}
    var receiptPreview by remember{mutableStateOf<String?>(null)}
    var receiptError by remember{mutableStateOf<String?>(null)}
    val context=androidx.compose.ui.platform.LocalContext.current
    receiptPreview?.let{url->AlertDialog(onDismissRequest={receiptPreview=null},title={Text("إيصال التحويل")},text={
        coil.compose.AsyncImage(coil.request.ImageRequest.Builder(context).data(url).diskCachePolicy(coil.request.CachePolicy.DISABLED).memoryCachePolicy(coil.request.CachePolicy.DISABLED).build(),"إيصال التحويل",Modifier.fillMaxWidth().heightIn(max=500.dp),contentScale=androidx.compose.ui.layout.ContentScale.Fit)
    },confirmButton={TextButton(onClick={receiptPreview=null}){Text("إغلاق")}})}
    receiptError?.let{err->AlertDialog(onDismissRequest={receiptError=null},title={Text("تعذر فتح الإيصال")},text={Text(err)},confirmButton={TextButton(onClick={receiptError=null}){Text("حسناً")}})}
    BackHandler(onBack=onBack)
    LaunchedEffect(vm){vm.verify()}
    LaunchedEffect(state.authorized,section,search,role,province){
        if(state.authorized==true){delay(250);vm.load(section.key,search,role,province)}
    }
    // Realtime events carry only invalidation signals, never any personal content.
    LaunchedEffect(state.authorized,session.accessToken){
        if(state.authorized!=true)return@LaunchedEffect
        while(isActive){
            val signals=kotlinx.coroutines.channels.Channel<Boolean>(kotlinx.coroutines.channels.Channel.CONFLATED)
            val watcher=api.observeAdminV2Refresh(session,"admin",{signals.trySend(true)},{signals.trySend(false)})
            try{
                while(isActive){
                    val event=withTimeoutOrNull(30_000){signals.receive()}
                    if(event==false){connection=false;break}
                    connection=event==true
                    vm.refresh()
                }
            }finally{watcher.close();signals.close()}
            delay(2500)
        }
    }
    if(state.authorized!=true){
        Column(Modifier.fillMaxSize().padding(24.dp),horizontalAlignment=Alignment.CenterHorizontally,verticalArrangement=Arrangement.Center){
            if(state.loading)CircularProgressIndicator() else{
                Text(if(state.authorized==false)"غير مصرح لك بالدخول." else "تعذر التحقق من صلاحيات الإدارة.")
                state.status?.let{Text(it)};TextButton(onClick={vm.verify()}){Text("إعادة المحاولة")}
            }
            TextButton(onClick=onBack){Text("رجوع")}
        };return
    }
    editor?.let{e->AdminEditDialog(e,state.saving,onDismiss={editor=null},onSubmit={op,data->
        vm.save(e,op,data){ok->if(ok)editor=null}
    },error=state.status)}
    BoxWithConstraints(Modifier.fillMaxSize()){
        val wide=maxWidth>=700.dp
        Column(Modifier.fillMaxSize().padding(12.dp)){
            Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically){
                Column(Modifier.weight(1f)){
                    Text("إدارة Student",style=MaterialTheme.typography.headlineSmall,fontWeight=FontWeight.Bold)
                    Text(if(connection)"متصل بالتحديثات الحية" else "التحديث الدوري",style=MaterialTheme.typography.labelMedium,color=MaterialTheme.colorScheme.onSurfaceVariant)
                }
                TextButton(onClick={vm.refresh()},enabled=!state.loading&&!state.saving){Text("تحديث")}
                TextButton(onClick=onBack){Text("رجوع")}
            }
            HorizontalDivider()
            Row(Modifier.weight(1f).fillMaxWidth()){
                if(wide)Column(Modifier.width(205.dp).fillMaxHeight().verticalScroll(rememberScrollState()).padding(8.dp)){
                    AdminSection.values().forEach{item->NavigationRailItem(selected=section==item,onClick={section=item;search=""},icon={Text(item.title)},alwaysShowLabel=false)}
                }
                Column(Modifier.weight(1f).fillMaxHeight().padding(8.dp)){
                    if(!wide){var menu by remember{mutableStateOf(false)}
                        Box{
                            OutlinedButton(onClick={menu=true}){Text(section.title)}
                            DropdownMenu(expanded=menu,onDismissRequest={menu=false}){AdminSection.values().forEach{item->DropdownMenuItem(text={Text(item.title)},onClick={section=item;search="";menu=false})}}
                        }
                    }else Text(section.title,style=MaterialTheme.typography.titleLarge)
                    if(section in setOf(AdminSection.USERS,AdminSection.PRODUCTS,AdminSection.PACKAGES,AdminSection.TASKS,AdminSection.ROOMS))
                        OutlinedTextField(search,{search=it.take(100)},label={Text("بحث")},singleLine=true,modifier=Modifier.fillMaxWidth())
                    if(section==AdminSection.USERS){
                        Row(horizontalArrangement=Arrangement.spacedBy(6.dp)){
                            listOf("" to "الكل","student" to "طالب","teacher" to "مدرس").forEach{(v,l)->FilterChip(selected=role==v,onClick={role=v},label={Text(l)})}
                        }
                        OutlinedTextField(province,{province=it.take(80)},label={Text("المحافظة (الاسم كما في الملف)")},singleLine=true,modifier=Modifier.fillMaxWidth())
                    }
                    when(section){
                        AdminSection.PRODUCTS,AdminSection.PACKAGES,AdminSection.TASKS->Button(onClick={editor=storeEdit(section,JSONObject())}){Text("إضافة")}
                        AdminSection.NOTIFICATIONS->Button(onClick={editor=AdminEdit("إشعار للجميع","broadcast","",listOf(AdminField("title","العنوان",required=true),AdminField("body","النص",required=true)))}){Text("بث إداري")}
                        else->Unit
                    }
                    state.status?.let{Text(it,color=MaterialTheme.colorScheme.onSurfaceVariant,modifier=Modifier.padding(4.dp))}
                    if(state.loading)LinearProgressIndicator(Modifier.fillMaxWidth())
                    LazyColumn(Modifier.weight(1f),verticalArrangement=Arrangement.spacedBy(8.dp),contentPadding=PaddingValues(vertical=8.dp)){
                        items(state.rows,key={it.str("id").ifBlank{it.str("feature_key")}}){row->
                            AdminRecord(section,row,onEdit={editor=it},onReceipt={path->scope.launch{withContext(Dispatchers.IO){api.signedDiamondReceipt(session,path)}.onSuccess{receiptPreview=it}.onFailure{receiptError=it.message?:"أعد المحاولة."}}})
                        }
                        if(state.more)item{TextButton(enabled=!state.loading,onClick={vm.load(section.key,search,role,province,true)}){Text("تحميل المزيد")}}
                        if(state.rows.isEmpty()&&!state.loading&&state.status==null)item{Text("لا توجد سجلات.",color=MaterialTheme.colorScheme.onSurfaceVariant)}
                    }
                }
            }
        }
    }
}
private fun action(title:String,key:String,id:String,fixed:JSONObject=JSONObject())=AdminEdit(title,key,id,emptyList(),fixed)
private fun fields(vararg x:AdminField)=x.toList()
private fun str(row:JSONObject,k:String,def:String="")=row.str(k).ifBlank{def}
private fun boolField(row:JSONObject,k:String,label:String,default:Boolean=true)=AdminField(k,label,row.optBoolean(k,default).toString(),listOf("true","false"))
private fun storeEdit(section:AdminSection,r:JSONObject):AdminEdit{
    val id=r.str("id")
    return when(section){
        AdminSection.PRODUCTS->AdminEdit("منتج","save_product",id,fields(
            AdminField("name","الاسم",r.str("name"),required=true),AdminField("description","الوصف",r.str("description")),
            AdminField("product_type","نوع المنتج",str(r,"product_type","physical"),required=true),
            AdminField("price_money","السعر بالدينار",str(r,"price_money","0"),required=true),
            AdminField("price_diamonds","السعر بالألماس",str(r,"price_diamonds","0"),required=true),
            AdminField("image_url","رابط صورة HTTPS",r.str("image_url")),boolField(r,"allow_money","الدفع النقدي"),boolField(r,"allow_diamonds","الدفع بالألماس",false),
            AdminField("active","ظاهر في المتجر",r.optBoolean("is_active",true).toString(),listOf("true","false"))))
        AdminSection.PACKAGES->AdminEdit("باقة ألماس","save_package",id,fields(
            AdminField("title","الاسم",r.str("title"),required=true),AdminField("diamonds","الألماس",str(r,"diamonds","1"),required=true),
            AdminField("user_price_iqd","سعر المستخدم",str(r,"user_price_iqd","0"),required=true),AdminField("agent_price_iqd","سعر الوكيل",str(r,"agent_price_iqd","0"),required=true),
            AdminField("image_url","رابط صورة HTTPS",r.str("image_url")),AdminField("active","فعالة",r.optBoolean("is_active",true).toString(),listOf("true","false"))))
        else->AdminEdit("مهمة","save_task",id,fields(
            AdminField("title","العنوان",r.str("title"),required=true),AdminField("description","الوصف",r.str("description")),
            AdminField("reward","مكافأة الألماس",str(r,"reward_diamonds","0"),required=true),
            AdminField("repeat_kind","التكرار",str(r,"repeat_kind","daily"),listOf("daily","once")),
            AdminField("verification_type","طريقة التحقق",str(r,"verification_type","manual"),required=true),
            AdminField("active","فعالة",r.optBoolean("is_active",true).toString(),listOf("true","false"))))
    }
}
@Composable private fun AdminRecord(section:AdminSection,r:JSONObject,onEdit:(AdminEdit)->Unit,onReceipt:(String)->Unit){
    val id=r.str("id")
    val title=when(section){
        AdminSection.FEATURES->StudentFeature.fromKey(r.str("feature_key"))?.label ?: r.str("feature_key")
        AdminSection.USERS,AdminSection.PAYMENTS->str(r,"full_name",r.str("username"))
        AdminSection.PRODUCTS->r.str("name")
        AdminSection.PACKAGES,AdminSection.TASKS,AdminSection.ROOMS->r.str("title")
        AdminSection.REPORTS->r.str("target_kind")
        AdminSection.ERRORS->r.str("area")
        AdminSection.NOTIFICATIONS->"الإشعارات"
    }
    Card(Modifier.fillMaxWidth(),colors=CardDefaults.cardColors(containerColor=MaterialTheme.colorScheme.surfaceContainer)){
        Column(Modifier.padding(12.dp),verticalArrangement=Arrangement.spacedBy(5.dp)){
            Text(title,style=MaterialTheme.typography.titleMedium,fontWeight=FontWeight.Bold)
            when(section){
                AdminSection.FEATURES->{
                    Text(str(r,"display_name",title)+" • "+r.str("availability")); if(r.str("description").isNotBlank())Text(r.str("description"))
                    TextButton(onClick={onEdit(AdminEdit("تعديل "+title,"feature",r.str("feature_key"),fields(
                        AdminField("availability","الحالة",r.str("availability"),FeatureAvailability.values().map{it.name}),
                        AdminField("name","اسم القسم",r.str("display_name")),AdminField("description","الوصف",r.str("description")),
                        AdminField("message","رسالة الإيقاف",r.str("custom_message")),
                        AdminField("launch_at","موعد الإطلاق UTC بصيغة ISO",r.str("launch_at"))),
                        JSONObject().put("updated_at",r.str("updated_at"))))}){Text("تحرير")}
                }
                AdminSection.USERS->{
                    Text("@"+r.str("username")+" • "+r.str("role")+" • "+r.str("governorate"))
                    Text("الألماس: "+r.str("balance")+"  |  "+if(r.optBoolean("banned"))"محظور" else "نشط")
                    val prohibited=r.str("role")=="admin"
                    if(!prohibited)TextButton(onClick={onEdit(action(if(r.optBoolean("banned"))"رفع الحظر" else "حظر الحساب","ban",id,JSONObject().put("banned",!r.optBoolean("banned"))))}){Text(if(r.optBoolean("banned"))"رفع الحظر" else "حظر")}
                    TextButton(onClick={onEdit(AdminEdit("تعديل رصيد "+title,"wallet",id,fields(AdminField("delta","عدد الألماس (+ أو -)",required=true),AdminField("reason","السبب",required=true))))}){Text("تعديل الرصيد")}
                    TextButton(onClick={onEdit(action("فك قفل الهوية","unlock",id))}){Text("فك قفل 30 يوماً")}
                    TextButton(onClick={onEdit(AdminEdit("منح التوثيق","gift_verification",id,fields(AdminField("value","اللون","blue",listOf("blue","red","orange")))))}){Text("منح توثيق")}
                    TextButton(onClick={onEdit(AdminEdit("منح إطار","gift_frame",id,fields(AdminField("value","رابط الإطار HTTPS",required=true))))}){Text("منح إطار")}
                    TextButton(onClick={onEdit(AdminEdit("منح علامة","gift_badge",id,fields(AdminField("icon","الرمز",required=true),AdminField("value","الاسم",required=true),AdminField("color","اللون","#7c3aed"))))}){Text("منح علامة")}
                    TextButton(onClick={onEdit(AdminEdit("تنبيه إلى "+title,"notify",id,fields(AdminField("title","العنوان",required=true),AdminField("body","الرسالة",required=true))))}){Text("تنبيه خاص")}
                }
                AdminSection.PRODUCTS,AdminSection.PACKAGES,AdminSection.TASKS->{
                    Text(when(section){AdminSection.PRODUCTS->r.str("price_money")+" د.ع • "+r.str("price_diamonds")+" ألماسة";AdminSection.PACKAGES->r.str("diamonds")+" ألماسة • "+r.str("user_price_iqd")+" د.ع";else->r.str("reward_diamonds")+" ألماسة • "+r.str("repeat_kind")})
                    if(r.str("image_url").startsWith("https://"))coil.compose.AsyncImage(r.str("image_url"),"صورة",Modifier.size(64.dp))
                    Row{TextButton(onClick={onEdit(storeEdit(section,r))}){Text("تعديل")};TextButton(onClick={onEdit(action("حذف "+title,when(section){AdminSection.PRODUCTS->"delete_product";AdminSection.PACKAGES->"delete_package";else->"delete_task"},id))}){Text("حذف",color=MaterialTheme.colorScheme.error)}}
                }
                AdminSection.PAYMENTS->{
                    Text(r.str("diamonds")+" ألماسة – "+r.str("amount_iqd")+" د.ع")
                    Text("مرجع التحويل: "+str(r,"payment_reference","غير متوفر"));Text("الحالة: "+r.str("status"))
                    if(r.str("receipt_path").isNotBlank()) TextButton(onClick={onReceipt(r.str("receipt_path"))}){Text("معاينة الإيصال الخاص")}
                    else Text("لا يوجد إيصال مرفق بهذا الطلب.",color=MaterialTheme.colorScheme.onSurfaceVariant)
                    if(r.str("status")=="pending")Row{
                        TextButton(onClick={onEdit(action("الموافقة على شحن "+r.str("diamonds")+" ألماسة","approve_payment",id))}){Text("موافقة")}
                        TextButton(onClick={onEdit(action("رفض طلب الشحن","reject_payment",id))}){Text("رفض")}
                    }
                }
                AdminSection.ROOMS->{
                    Text(r.str("members")+" عضو • "+if(r.optBoolean("is_active"))"مفتوحة" else "مغلقة")
                    if(r.optBoolean("is_active"))TextButton(onClick={onEdit(action("إغلاق الغرفة في قاعدة البيانات","close_room",id))}){Text("إغلاق")}
                }
                AdminSection.REPORTS->{
                    Text(r.str("reason"));Text(r.str("status"))
                    if(r.str("status")=="pending")Row{
                        val legacy=r.str("target_kind")=="legacy_reel"
                        TextButton(onClick={onEdit(action("إزالة المحتوى المخالف",if(legacy)"legacy_reel_remove" else "remove_report",id))}){Text("إزالة")}
                        TextButton(onClick={onEdit(action("رفض البلاغ",if(legacy)"legacy_reel_dismiss" else "dismiss_report",id))}){Text("رفض البلاغ")}
                    }
                }
                AdminSection.ERRORS->{Text(r.str("error_code"));Text(r.str("version"));Text(r.str("created_at"))}
                AdminSection.NOTIFICATIONS->{Text("القديمة: "+r.str("old_count")+" / الإجمالي: "+r.str("total"))
                    TextButton(onClick={onEdit(action("حذف الإشعارات السابقة لليوم بتوقيت بغداد","clean_old_notifications",""))}){Text("تنظيف القديمة",color=MaterialTheme.colorScheme.error)}
                }
            }
        }
    }
}
@Composable private fun AdminEditDialog(edit:AdminEdit,busy:Boolean,onDismiss:()->Unit,onSubmit:(String,JSONObject)->Unit,error:String?){
    val values=remember(edit){mutableStateMapOf<String,String>().apply{edit.fields.forEach{put(it.key,it.start)}}}
    var operation by remember(edit){mutableStateOf(UUID.randomUUID().toString())}
    val context=androidx.compose.ui.platform.LocalContext.current
    var confirm by remember(edit){mutableStateOf(false)}
    var validation by remember(edit){mutableStateOf<String?>(null)}
    AlertDialog(onDismissRequest={if(!busy)onDismiss()},title={Text(edit.title)},text={
        Column(Modifier.fillMaxWidth().heightIn(max=450.dp).verticalScroll(rememberScrollState()),verticalArrangement=Arrangement.spacedBy(8.dp)){
            edit.fields.forEach{f->
                if(f.choices.isNotEmpty()){
                    var open by remember(f.key){mutableStateOf(false)}
                    Box{OutlinedButton(enabled=!busy&&!confirm,onClick={open=true}){Text(f.label+": "+values[f.key].orEmpty())}
                        DropdownMenu(open,{open=false}){f.choices.forEach{v->DropdownMenuItem(text={Text(v)},onClick={values[f.key]=v;open=false})}}}
                }else if(f.key=="launch_at"){
                    val zone=java.time.ZoneId.of("Asia/Baghdad")
                    val date=runCatching{java.time.Instant.parse(values[f.key]).atZone(zone)}.getOrNull() ?: java.time.ZonedDateTime.now(zone).plusHours(1)
                    OutlinedButton(enabled=!busy&&!confirm,onClick={android.app.DatePickerDialog(context,{_,y,m,d->android.app.TimePickerDialog(context,{_,h,min->values[f.key]=java.time.LocalDateTime.of(y,m+1,d,h,min).atZone(zone).toInstant().toString()},date.hour,date.minute,true).show()},date.year,date.monthValue-1,date.dayOfMonth).show()}){
                        Text(if(values[f.key].isNullOrBlank())"حدد تاريخ ووقت الإطلاق (بغداد)" else date.format(DateTimeFormatter.ofPattern("yyyy/MM/dd HH:mm"))+" (بغداد)")
                    }
                }else OutlinedTextField(values[f.key].orEmpty(),{values[f.key]=it.take(500)},enabled=!busy&&!confirm,label={Text(f.label)},modifier=Modifier.fillMaxWidth())
            }
            if(confirm)Text("تأكيد العملية؟ سيتم تعديل البيانات الفعلية على الخادم بعد التفعيل.",color=MaterialTheme.colorScheme.error)
            validation?.let{Text(it,color=MaterialTheme.colorScheme.error)}
            if(confirm)error?.let{Text(it)}
        }
    },confirmButton={Button(enabled=!busy,onClick={
        if(edit.fields.any{it.required&&values[it.key].isNullOrBlank()}){validation="أكمل الحقول المطلوبة.";return@Button}
        if(!confirm){
            if(edit.action=="feature"&&values["availability"]=="SCHEDULED" && runCatching{java.time.Instant.parse(values["launch_at"]).isAfter(java.time.Instant.now())}.getOrDefault(false)==false){validation="حدد موعد إطلاق مستقبلياً.";return@Button}
            confirm=true;return@Button
        }
        val data=JSONObject(edit.fixed.toString()).put("confirm",true)
        values.forEach{(k,v)->data.put(k,v.trim())}
        if(edit.action=="feature"&&data.str("availability")!="SCHEDULED")data.put("launch_at","")
        onSubmit(operation,data)
    }){Text(if(confirm)"تأكيد التنفيذ" else "متابعة")}},dismissButton={TextButton(enabled=!busy,onClick={if(confirm){confirm=false;operation=UUID.randomUUID().toString()} else onDismiss()}){Text("إلغاء")}})
}


/** Lifecycle-scoped invalidation with reconnect and a bounded polling fallback. */
@Composable
internal fun AdminV2RefreshEffect(api:SupabaseApi,session:StudentSession,scopeKey:String,onRefresh:()->Unit){
    val refresh by rememberUpdatedState(onRefresh)
    LaunchedEffect(session.accessToken,scopeKey){
        while(isActive){
            val channel=kotlinx.coroutines.channels.Channel<Boolean>(kotlinx.coroutines.channels.Channel.CONFLATED)
            val watcher=api.observeAdminV2Refresh(session,scopeKey,{channel.trySend(true)},{channel.trySend(false)})
            try{
                while(isActive){
                    val event=withTimeoutOrNull(30_000){channel.receive()}
                    if(event==false)break
                    refresh()
                }
            }finally{watcher.close();channel.close()}
            delay(2500)
        }
    }
}

@Composable
internal fun StudentContentReportDialog(api:SupabaseApi,session:StudentSession,kind:String,target:String,onDismiss:()->Unit){
    val scope=rememberCoroutineScope()
    var reason by remember(target){mutableStateOf("")}
    var busy by remember(target){mutableStateOf(false)}
    var result by remember(target){mutableStateOf<String?>(null)}
    var sent by remember(target){mutableStateOf(false)}
    AlertDialog(onDismissRequest={if(!busy)onDismiss()},title={Text("إبلاغ عن محتوى")},text={
        Column(verticalArrangement=Arrangement.spacedBy(8.dp)){
            if(!sent)OutlinedTextField(reason,{reason=it.take(500)},label={Text("سبب البلاغ")},enabled=!busy,modifier=Modifier.fillMaxWidth())
            result?.let{Text(it)}
        }
    },confirmButton={
        if(sent)TextButton(onClick=onDismiss){Text("تم")}
        else Button(enabled=!busy&&reason.isNotBlank(),onClick={
            busy=true
            scope.launch{
                val response=withContext(Dispatchers.IO){api.reportAdminV2(session,kind,target,reason.trim())}
                busy=false
                sent=response.isSuccess
                result=if(sent)"تم إرسال البلاغ للإدارة." else "تعذر إرسال البلاغ. أعد المحاولة."
            }
        }){Text("إرسال البلاغ")}
    },dismissButton={if(!sent)TextButton(enabled=!busy,onClick=onDismiss){Text("إلغاء")}})
}

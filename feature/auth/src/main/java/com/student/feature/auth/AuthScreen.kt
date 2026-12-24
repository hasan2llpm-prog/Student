package com.student.feature.auth

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
fun AuthScreen(
    busy: Boolean,
    message: String?,
    onLogin: (String, String) -> Unit,
    onRegister: (String, String, String, String) -> Unit,
    onForgotPassword: (String) -> Unit
) {
    val focus = LocalFocusManager.current
    // IME insets are consumed before scrolling, so controls remain reachable on small screens.
    var register by remember { mutableStateOf(false) }
    var fullName by remember { mutableStateOf("") }
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var confirmPassword by remember { mutableStateOf("") }
    var requestedRole by remember { mutableStateOf("student") }
    var localMessage by remember { mutableStateOf<String?>(null) }

    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .imePadding()
                .navigationBarsPadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 24.dp),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            AuthBrandHeader("منصة الطالب التعليمية")
            Spacer(Modifier.height(24.dp))

            Card(
                modifier = Modifier.widthIn(max = 440.dp).fillMaxWidth(),
                shape = RoundedCornerShape(16.dp),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                elevation = CardDefaults.cardElevation(defaultElevation = 0.dp)
            ) {
                Column(Modifier.padding(20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(if (register) "إنشاء حساب جديد" else "تسجيل الدخول", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, modifier = Modifier.fillMaxWidth())
                    Spacer(Modifier.height(16.dp))
                    if (register) {
                        OutlinedTextField(
                            value = fullName,
                            onValueChange = { fullName = it },
                            label = { Text("الاسم الكامل") },
                            leadingIcon = { AuthFieldIcon(AuthGlyph.PERSON) },
                            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
                            keyboardActions = KeyboardActions(onNext = { focus.moveFocus(FocusDirection.Next) }),
                            enabled = !busy,
                            singleLine = true,
                            shape = RoundedCornerShape(16.dp),
                            modifier = Modifier.fillMaxWidth()
                        )
                        Spacer(Modifier.height(12.dp))
                        Text("نوع الحساب", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, modifier = Modifier.fillMaxWidth())
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            FilterChip(selected = requestedRole == "student", onClick = { requestedRole = "student" }, label = { Text("طالب") }, modifier = Modifier.heightIn(min = 48.dp).weight(1f), shape = RoundedCornerShape(14.dp))
                            FilterChip(selected = requestedRole == "teacher", onClick = { requestedRole = "teacher" }, label = { Text("أرغب أن أصبح مدرسًا") }, modifier = Modifier.heightIn(min = 48.dp).weight(1.65f), shape = RoundedCornerShape(14.dp))
                        }
                        if (requestedRole == "teacher") {
                            Text("سيُنشأ الحساب كطالب أولًا، ثم ترسل طلب مدرس للمراجعة من داخل التطبيق.", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                        }
                        Spacer(Modifier.height(12.dp))
                    }
                    OutlinedTextField(
                        value = email,
                        onValueChange = { email = it },
                        label = { Text("البريد الإلكتروني") },
                        leadingIcon = { AuthFieldIcon(AuthGlyph.EMAIL) },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Next),
                        keyboardActions = KeyboardActions(onNext = { focus.moveFocus(FocusDirection.Next) }),
                        singleLine = true,
                        enabled = !busy,
                        shape = RoundedCornerShape(16.dp),
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(Modifier.height(12.dp))
                    OutlinedTextField(
                        value = password,
                        onValueChange = { password = it },
                        label = { Text("كلمة المرور") },
                        leadingIcon = { AuthFieldIcon(AuthGlyph.LOCK) },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = if (register) ImeAction.Next else ImeAction.Done),
                        keyboardActions = KeyboardActions(onNext = { focus.moveFocus(FocusDirection.Next) }, onDone = { focus.clearFocus() }),
                        visualTransformation = PasswordVisualTransformation(),
                        singleLine = true,
                        enabled = !busy,
                        shape = RoundedCornerShape(16.dp),
                        modifier = Modifier.fillMaxWidth()
                    )
                    if (!register) {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                            TextButton(
                                enabled = !busy,
                                onClick = {
                                    val clean = email.trim()
                                    if (!clean.contains("@") || !clean.contains(".")) {
                                        localMessage = "اكتب بريدك الإلكتروني أولًا."
                                    } else {
                                        localMessage = null
                                        onForgotPassword(clean)
                                    }
                                }
                            ) { Text("نسيت كلمة المرور؟") }
                        }
                    }
                    if (register) {
                        Spacer(Modifier.height(12.dp))
                        OutlinedTextField(
                            value = confirmPassword,
                            onValueChange = { confirmPassword = it },
                            label = { Text("تأكيد كلمة المرور") },
                            leadingIcon = { AuthFieldIcon(AuthGlyph.LOCK) },
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
                            keyboardActions = KeyboardActions(onDone = { focus.clearFocus() }),
                            visualTransformation = PasswordVisualTransformation(),
                            singleLine = true,
                            enabled = !busy,
                            shape = RoundedCornerShape(16.dp),
                            modifier = Modifier.fillMaxWidth()
                        )
                    }
                    (localMessage ?: message)?.let {
                        Spacer(Modifier.height(12.dp))
                        AuthStatusMessage(it)
                    }
                    Spacer(Modifier.height(16.dp))
                    Button(
                        onClick = {
                            focus.clearFocus()
                            localMessage = null
                            if (register) {
                                when {
                                    password.length < 6 -> localMessage = "كلمة المرور يجب أن تكون 6 أحرف على الأقل."
                                    password != confirmPassword -> localMessage = "كلمتا المرور غير متطابقتين."
                                    else -> onRegister(fullName.trim(), email.trim(), password, requestedRole)
                                }
                            } else onLogin(email.trim(), password)
                        },
                        enabled = !busy && email.isNotBlank() && password.length >= 6 && (!register || (fullName.isNotBlank() && confirmPassword.isNotBlank())),
                        modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp),
                        shape = RoundedCornerShape(16.dp)
                    ) {
                        if (busy) CircularProgressIndicator(Modifier.size(21.dp), strokeWidth = 2.dp, color = MaterialTheme.colorScheme.onPrimary)
                        else Text(if (register) "إنشاء الحساب" else "دخول", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                    }
                    TextButton(onClick = { register = !register; localMessage = null }, enabled = !busy, modifier = Modifier.heightIn(min = 48.dp)) {
                        Text(if (register) "لديك حساب؟ تسجيل الدخول" else "ليس لديك حساب؟ إنشاء حساب")
                    }
                }
            }
        }
    }
}

/** Shared, theme-aware vector mark drawn in Compose; no bitmap asset or icon dependency. */
@Composable
internal fun AuthBrandHeader(subtitle: String) {
    val colors = MaterialTheme.colorScheme
    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Surface(
            shape = RoundedCornerShape(16.dp),
            color = colors.primaryContainer,
            contentColor = colors.onPrimaryContainer
        ) {
            val ink = colors.onPrimaryContainer
            Canvas(Modifier.size(64.dp).padding(15.dp)) {
                val w = size.width
                val h = size.height
                val book = Path().apply {
                    moveTo(w * .5f, h * .25f)
                    cubicTo(w * .36f, h * .10f, w * .14f, h * .15f, w * .08f, h * .22f)
                    lineTo(w * .08f, h * .76f)
                    cubicTo(w * .23f, h * .68f, w * .40f, h * .72f, w * .5f, h * .85f)
                    cubicTo(w * .60f, h * .72f, w * .77f, h * .68f, w * .92f, h * .76f)
                    lineTo(w * .92f, h * .22f)
                    cubicTo(w * .86f, h * .15f, w * .64f, h * .10f, w * .5f, h * .25f)
                    close()
                }
                val stroke = Stroke(width = w * .065f, cap = StrokeCap.Round, join = StrokeJoin.Round)
                drawPath(book, ink, style = stroke)
                drawLine(ink, Offset(w * .5f, h * .25f), Offset(w * .5f, h * .85f), strokeWidth = w * .055f)
            }
        }
        Text("Student", style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold, color = colors.onBackground)
        Text(subtitle, style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant)
    }
}

internal enum class AuthGlyph { PERSON, EMAIL, LOCK }

/** Decorative input glyphs inherit the scheme and have no redundant accessibility node. */
@Composable
internal fun AuthFieldIcon(icon: AuthGlyph) {
    val ink = MaterialTheme.colorScheme.onSurfaceVariant
    Canvas(Modifier.size(22.dp)) {
        val w = size.width
        val h = size.height
        val sw = w * .075f
        when (icon) {
            AuthGlyph.EMAIL -> {
                drawRoundRect(ink, Offset(w*.10f,h*.20f), Size(w*.80f,h*.60f), CornerRadius(w*.10f), style=Stroke(sw))
                val flap = Path().apply { moveTo(w*.13f,h*.26f); lineTo(w*.5f,h*.54f); lineTo(w*.87f,h*.26f) }
                drawPath(flap, ink, style=Stroke(sw,cap=StrokeCap.Round,join=StrokeJoin.Round))
            }
            AuthGlyph.LOCK -> {
                drawArc(ink, startAngle=180f, sweepAngle=180f, useCenter=false,
                    topLeft=Offset(w*.27f,h*.08f),size=Size(w*.46f,h*.48f),style=Stroke(sw,cap=StrokeCap.Round))
                drawRoundRect(ink, Offset(w*.15f,h*.36f),Size(w*.70f,h*.52f),CornerRadius(w*.10f),style=Stroke(sw))
                drawCircle(ink,radius=w*.06f,center=Offset(w*.50f,h*.60f))
            }
            AuthGlyph.PERSON -> {
                drawCircle(ink,radius=w*.17f,center=Offset(w*.50f,h*.28f),style=Stroke(sw))
                drawArc(ink,startAngle=180f,sweepAngle=180f,useCenter=false,
                    topLeft=Offset(w*.12f,h*.56f),size=Size(w*.76f,h*.54f),style=Stroke(sw,cap=StrokeCap.Round))
            }
        }
    }
}

@Composable
internal fun AuthStatusMessage(text: String) {
    val ok = text.startsWith("تم")
    val colors = MaterialTheme.colorScheme
    Surface(
        modifier=Modifier.fillMaxWidth(),
        shape=RoundedCornerShape(14.dp),
        color=if(ok)colors.secondaryContainer else colors.errorContainer,
        contentColor=if(ok)colors.onSecondaryContainer else colors.onErrorContainer
    ) {
        Text(text, modifier=Modifier.padding(12.dp), style=MaterialTheme.typography.bodySmall)
    }
}

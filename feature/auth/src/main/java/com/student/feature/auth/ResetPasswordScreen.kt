package com.student.feature.auth

import androidx.compose.foundation.BorderStroke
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
fun ResetPasswordScreen(
    busy: Boolean,
    message: String?,
    onSave: (String) -> Unit,
    onCancel: () -> Unit
) {
    val focus = LocalFocusManager.current
    var password by remember { mutableStateOf("") }
    var confirmPassword by remember { mutableStateOf("") }
    var localMessage by remember { mutableStateOf<String?>(null) }
    var confirmSave by remember { mutableStateOf(false) }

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
            AuthBrandHeader("استعادة الحساب")
            Spacer(Modifier.height(20.dp))
            Text("تعيين كلمة مرور جديدة", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
            Text("اكتب كلمة مرور جديدة لحسابك ثم أكدها.", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Spacer(Modifier.height(24.dp))

            Card(
                modifier = Modifier.widthIn(max=440.dp).fillMaxWidth(),
                shape = RoundedCornerShape(16.dp),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                elevation = CardDefaults.cardElevation(defaultElevation = 0.dp)
            ) {
                Column(Modifier.padding(20.dp)) {
                    OutlinedTextField(
                        value = password,
                        onValueChange = { password = it; localMessage = null },
                        label = { Text("كلمة المرور الجديدة") },
                        leadingIcon = { AuthFieldIcon(AuthGlyph.LOCK) },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Next),
                        keyboardActions = KeyboardActions(onNext = { focus.moveFocus(FocusDirection.Next) }),
                        visualTransformation = PasswordVisualTransformation(),
                        singleLine = true,
                        enabled = !busy,
                        shape = RoundedCornerShape(16.dp),
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(Modifier.height(12.dp))
                    OutlinedTextField(
                        value = confirmPassword,
                        onValueChange = { confirmPassword = it; localMessage = null },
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

                    (localMessage ?: message)?.let {
                        Spacer(Modifier.height(10.dp))
                        AuthStatusMessage(it)
                    }

                    Spacer(Modifier.height(16.dp))
                    Button(
                        onClick = {
                            focus.clearFocus()
                            localMessage = null
                            when {
                                password.length < 8 -> localMessage = "كلمة المرور يجب أن تكون 8 أحرف على الأقل."
                                password != confirmPassword -> localMessage = "كلمتا المرور غير متطابقتين."
                                else -> confirmSave = true
                            }
                        },
                        enabled = !busy && password.length >= 8 && confirmPassword.isNotBlank(),
                        modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp),
                        shape = RoundedCornerShape(16.dp)
                    ) {
                        if (busy) CircularProgressIndicator(Modifier.size(21.dp), strokeWidth = 2.dp, color = MaterialTheme.colorScheme.onPrimary)
                        else Text("حفظ كلمة المرور", fontWeight = FontWeight.Bold)
                    }
                    TextButton(
                        onClick = onCancel,
                        enabled = !busy,
                        modifier = Modifier.align(Alignment.CenterHorizontally).heightIn(min=48.dp)
                    ) { Text("العودة لتسجيل الدخول") }
                }
            }
        }
    }

    if (confirmSave) {
        Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
            Column(Modifier.fillMaxSize().imePadding().navigationBarsPadding()) {
                Row(Modifier.fillMaxWidth().padding(horizontal=16.dp,vertical=8.dp), verticalAlignment = Alignment.CenterVertically) {
                    TextButton(enabled = !busy, onClick = { confirmSave = false }) { Text("رجوع") }
                    Text("تأكيد تغيير كلمة المرور", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                }
                HorizontalDivider(color=MaterialTheme.colorScheme.outlineVariant)
                Column(Modifier.weight(1f).padding(20.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    Surface(color=MaterialTheme.colorScheme.surface, shape=RoundedCornerShape(16.dp), border=BorderStroke(1.dp,MaterialTheme.colorScheme.outlineVariant), modifier=Modifier.fillMaxWidth()) {
                        Row(Modifier.padding(20.dp),horizontalArrangement=Arrangement.spacedBy(12.dp),verticalAlignment=Alignment.CenterVertically) {
                            AuthFieldIcon(AuthGlyph.LOCK)
                            Text("هل تريد اعتماد كلمة المرور الجديدة لهذا الحساب؟",style=MaterialTheme.typography.bodyLarge)
                        }
                    }
                    Spacer(Modifier.weight(1f))
                    Button(
                        enabled = !busy,
                        onClick = { confirmSave = false; onSave(password) },
                        modifier = Modifier.fillMaxWidth().heightIn(min=52.dp), shape=RoundedCornerShape(16.dp)
                    ) { Text("تأكيد") }
                    OutlinedButton(enabled = !busy, onClick = { confirmSave = false }, modifier = Modifier.fillMaxWidth().heightIn(min=48.dp),shape=RoundedCornerShape(16.dp)) { Text("إلغاء") }
                }
            }
        }
    }
}

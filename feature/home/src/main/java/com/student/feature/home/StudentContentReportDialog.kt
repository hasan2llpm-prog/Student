package com.student.feature.home

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import com.student.core.data.StudentSession
import com.student.core.data.SupabaseApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Receives only an identifier of the selected item; no automatic message
 * body or private attachment is captured. User explicitly submits a reason.
 */
@Composable
internal fun StudentContentReportDialog(
    api: SupabaseApi,
    session: StudentSession,
    kind: String,
    targetId: String,
    onDismiss: () -> Unit
) {
    val scope = rememberCoroutineScope()
    val live = LocalStudentAdminLiveEvents.current
    var reason by remember(kind, targetId) { mutableStateOf("") }
    var busy by remember(kind, targetId) { mutableStateOf(false) }
    var sent by remember(kind, targetId) { mutableStateOf(false) }
    var error by remember(kind, targetId) { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text(if (sent) "تم إرسال البلاغ" else "الإبلاغ عن المحتوى") },
        text = {
            Column {
                if (sent) Text("سيتم مراجعة البلاغ من الإدارة.")
                else {
                    OutlinedTextField(reason, { reason = it.take(500); error = false },
                        modifier = Modifier.fillMaxWidth(), enabled = !busy,
                        label = { Text("سبب البلاغ") }, minLines = 2, maxLines = 5)
                    if (error) Text("تعذر إرسال البلاغ. حاول مرة أخرى.", color = MaterialTheme.colorScheme.error)
                }
            }
        },
        confirmButton = {
            Button(enabled = sent || (!busy && reason.trim().length >= 3), onClick = {
                if (sent) { onDismiss(); return@Button }
                busy = true
                error = false
                scope.launch {
                    val result = withContext(Dispatchers.IO) { api.reportContentV1(session, kind, targetId, reason.trim()) }
                    busy = false
                    result.onSuccess { sent = true }.onFailure {
                        error = true
                        live?.reportFailure(api, session, "REPORT_SUBMIT_FAILED", "report")
                    }
                }
            }) { Text(if (sent) "إغلاق" else if (busy) "جارٍ الإرسال" else "إرسال البلاغ") }
        },
        dismissButton = {
            if (!sent) TextButton(onClick = onDismiss, enabled = !busy) { Text("إلغاء") }
        }
    )
}

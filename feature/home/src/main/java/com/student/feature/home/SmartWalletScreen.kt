package com.student.feature.home

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.student.core.data.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

// Separate read-only destination, controlled independently by the diamond feature.
@Composable
internal fun SmartWalletScreen(api: SupabaseApi,session: StudentSession) {
    val featureManager = LocalStudentFeatureManager.current
    if (featureManager != null && !featureManager.isActive(StudentFeature.DIAMONDS)) {
        StudentFeatureUnavailableContent(featureManager, StudentFeature.DIAMONDS)
        return
    }
    var wallet by remember(session.userId) { mutableStateOf<WalletSummary?>(null) }
    var error by remember(session.userId) { mutableStateOf(false) }
    var retry by remember(session.userId) { mutableIntStateOf(0) }
    val accountRevision = LocalStudentAdminLiveEvents.current?.accountRevision ?: 0
    LaunchedEffect(session.userId,retry,accountRevision) {
        error=false
        withContext(Dispatchers.IO) { api.walletSummary(session) }
            .onSuccess { wallet=it }.onFailure { error=true }
    }
    Column(Modifier.fillMaxSize().padding(24.dp),horizontalAlignment=Alignment.CenterHorizontally,
        verticalArrangement=Arrangement.Center) {
        if(error) {
            Text("تعذر جلب الرصيد.")
            TextButton(onClick={retry++}) { Text("إعادة المحاولة") }
        } else wallet?.let {
            StudentOutlinedCard(Modifier.fillMaxWidth()) {
                Column(Modifier.fillMaxWidth().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("💎",style=MaterialTheme.typography.displaySmall)
                    Text("رصيد الألماس",style=MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Text(it.diamonds.toString(),style=MaterialTheme.typography.displayMedium, color = MaterialTheme.colorScheme.primary)
                }
            }
        } ?: CircularProgressIndicator()
    }
}

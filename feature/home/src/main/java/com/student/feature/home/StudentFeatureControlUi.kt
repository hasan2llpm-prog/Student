package com.student.feature.home

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.student.core.data.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.util.Locale

private val featureDateFormat = DateTimeFormatter.ofPattern("yyyy/MM/dd HH:mm", Locale.US)

private fun featureLaunchLabel(at: Instant): String =
    featureDateFormat.format(at.atZone(studentFeatureZone)) + " (توقيت بغداد)"

@Composable
private fun FeatureCountdown(manager: StudentFeatureManager, control: StudentFeatureControl) {
    val at = control.launchAt ?: return
    val seconds by produceState(
        initialValue = Duration.between(manager.now(), at).seconds.coerceAtLeast(0),
        key1 = manager, key2 = at
    ) {
        while (true) {
            val millis = Duration.between(manager.now(), at).toMillis()
            value = ((millis + 999) / 1000).coerceAtLeast(0)
            if (millis <= 0) break
            delay(minOf(1000L, millis))
        }
    }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        FeatureTimeChip((seconds / 86400).toString(), "يوم", Modifier.weight(1f))
        FeatureTimeChip(((seconds / 3600) % 24).toString(), "ساعة", Modifier.weight(1f))
        FeatureTimeChip(((seconds / 60) % 60).toString(), "دقيقة", Modifier.weight(1f))
        FeatureTimeChip((seconds % 60).toString(), "ثانية", Modifier.weight(1f))
    }
    Text(featureLaunchLabel(at), color = MaterialTheme.colorScheme.onSurfaceVariant,
        style = MaterialTheme.typography.bodySmall, textAlign = TextAlign.Center)

}

@Composable
private fun FeatureTimeChip(value: String, label: String, modifier: Modifier = Modifier) {
    val color = MaterialTheme.colorScheme
    Surface(modifier, shape = RoundedCornerShape(14.dp), color = color.surfaceVariant,
        border = BorderStroke(1.dp, color.outlineVariant)) {
        Column(Modifier.padding(horizontal = 4.dp, vertical = 10.dp), horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(value, color = color.primary, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
            Text(label, color = color.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
        }
    }
}

private fun studentFeatureIcon(feature: StudentFeature): ImageVector = when (feature) {
    StudentFeature.STORIES -> Icons.Rounded.AutoStories
    StudentFeature.REELS -> Icons.Rounded.SmartDisplay
    StudentFeature.POSTS -> Icons.Rounded.Article
    StudentFeature.CHATS -> Icons.Rounded.ChatBubbleOutline
    StudentFeature.ROOMS -> Icons.Rounded.Groups
    StudentFeature.STORE -> Icons.Rounded.Storefront
    StudentFeature.DIAMONDS -> Icons.Rounded.Diamond
    StudentFeature.FILE_READER -> Icons.Rounded.Description
    StudentFeature.SPEECH -> Icons.Rounded.RecordVoiceOver
    StudentFeature.EDUCATION -> Icons.Rounded.School
    StudentFeature.DICTIONARY -> Icons.Rounded.MenuBook
    StudentFeature.GAME_HUB -> Icons.Rounded.SportsEsports
    StudentFeature.LEISURE_HUB -> Icons.Rounded.Extension
    StudentFeature.ODD_ONE_OUT -> Icons.Rounded.Category
    StudentFeature.WORD_WHEEL -> Icons.Rounded.TextFields
    StudentFeature.SPEED_TRUE_FALSE -> Icons.Rounded.FactCheck
    StudentFeature.GUESS_GAME -> Icons.Rounded.Psychology
    StudentFeature.WORD_DUEL -> Icons.Rounded.Groups
    StudentFeature.CONTEXT_RUN -> Icons.Rounded.Timer
    StudentFeature.LISTEN_SPELL -> Icons.Rounded.Headphones
    StudentFeature.GUESS_GAME_DIAMONDS -> Icons.Rounded.Diamond
}

@Composable
private fun FeatureUnavailableMessage(manager: StudentFeatureManager, feature: StudentFeature) {
    val control = manager.control(feature)
    val now = manager.now()
    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Surface(Modifier.size(68.dp), shape = RoundedCornerShape(16.dp), color = MaterialTheme.colorScheme.primaryContainer) {
            Box(contentAlignment = Alignment.Center) {
                Icon(Icons.Rounded.Schedule, null, tint = MaterialTheme.colorScheme.onPrimaryContainer, modifier = Modifier.size(36.dp))
            }
        }
        Text(control.messageAt(now), style = MaterialTheme.typography.titleLarge,
            fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
        if (control.effectiveAt(now) == FeatureAvailability.SCHEDULED) FeatureCountdown(manager, control)
    }
}

/** Real modal for a blocked feature tap, including taps from reader or speech components. */
@Composable
fun StudentFeatureGateDialog(
    manager: StudentFeatureManager,
    feature: StudentFeature,
    onDismiss: () -> Unit,
    onAvailable: () -> Unit = onDismiss
) {
    val status = manager.effectiveStatus(feature)
    val availableCallback by rememberUpdatedState(onAvailable)
    LaunchedEffect(feature, status) {
        if (status == FeatureAvailability.ACTIVE) availableCallback()
    }
    if (status == FeatureAvailability.ACTIVE) return
    androidx.compose.material3.AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(manager.label(feature), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold) },
        shape = RoundedCornerShape(16.dp),
        containerColor = MaterialTheme.colorScheme.surface,
        text = { Box(Modifier.fillMaxWidth().heightIn(max = 320.dp).verticalScroll(rememberScrollState()), contentAlignment = Alignment.Center) { FeatureUnavailableMessage(manager, feature) } },
        confirmButton = { Button(onClick = onDismiss, shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth()) { Text("حسناً") } }
    )
}

/** Guard a route that is already open when Realtime hides or suspends it. */
@Composable
fun StudentFeatureUnavailableContent(manager: StudentFeatureManager, feature: StudentFeature) {
    Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).padding(22.dp), contentAlignment = Alignment.Center) {
        Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp), color = MaterialTheme.colorScheme.surface,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant)) {
            Box(Modifier.padding(24.dp), contentAlignment = Alignment.Center) { FeatureUnavailableMessage(manager, feature) }
        }
    }
}

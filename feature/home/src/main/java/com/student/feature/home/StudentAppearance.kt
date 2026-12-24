package com.student.feature.home

import android.content.Context
import android.content.SharedPreferences
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.DarkMode
import androidx.compose.material.icons.rounded.LightMode
import androidx.compose.material.icons.rounded.SettingsBrightness
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp

enum class StudentAppearanceMode(val label: String) {
    SYSTEM("حسب الجهاز"), LIGHT("فاتح"), DARK("داكن")
}

@Stable
class StudentAppearanceState internal constructor(private val preferences: SharedPreferences) {
    var mode by mutableStateOf(
        runCatching {
            StudentAppearanceMode.valueOf(preferences.getString("appearance", null).orEmpty())
        }.getOrDefault(StudentAppearanceMode.SYSTEM)
    )
        private set

    fun select(value: StudentAppearanceMode) {
        if (mode == value) return
        mode = value
        preferences.edit().putString("appearance", value.name).apply()
    }
}

val LocalStudentAppearance = staticCompositionLocalOf<StudentAppearanceState?> { null }

@Composable
fun rememberStudentAppearanceState(): StudentAppearanceState {
    val appContext = LocalContext.current.applicationContext
    return remember(appContext) {
        StudentAppearanceState(appContext.getSharedPreferences("student_appearance", Context.MODE_PRIVATE))
    }
}

/** Uses the existing theme state; selecting a mode is instant and does not recreate the activity. */
@Composable
internal fun StudentAppearanceSection() {
    val local = LocalStudentAppearance.current
    val state = local ?: rememberStudentAppearanceState()
    val colors = MaterialTheme.colorScheme
    val dark = colors.background.luminance() < 0.5f
    StudentOutlinedCard(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(StudentDimens.ScreenPadding), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("المظهر", style = MaterialTheme.typography.titleMedium)
            Text("اختر المظهر الذي يناسبك.", style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
            StudentAppearanceMode.entries.forEach { mode ->
                val selected = state.mode == mode
                // Reset selection animation on a full light/dark palette change so text contrast stays strong.
                key(dark, mode) {
                    val fill by animateColorAsState(
                        if (selected) colors.primaryContainer else colors.surface,
                        animationSpec = tween(StudentMotion.FastMillis), label = "appearanceSelection"
                    )
                    Surface(
                        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(StudentDimens.ControlRadius))
                            .selectable(selected, role = Role.RadioButton, onClick = { state.select(mode) }),
                        shape = RoundedCornerShape(StudentDimens.ControlRadius), color = fill,
                        contentColor = if (selected) colors.onPrimaryContainer else colors.onSurface
                    ) {
                        Row(Modifier.padding(horizontal = 12.dp, vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
                            Icon(when (mode) {
                                StudentAppearanceMode.SYSTEM -> Icons.Rounded.SettingsBrightness
                                StudentAppearanceMode.LIGHT -> Icons.Rounded.LightMode
                                StudentAppearanceMode.DARK -> Icons.Rounded.DarkMode
                            }, contentDescription = null)
                            Spacer(Modifier.width(12.dp))
                            Text(mode.label, modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                            RadioButton(selected = selected, onClick = null)
                        }
                    }
                }
            }
        }
    }
}

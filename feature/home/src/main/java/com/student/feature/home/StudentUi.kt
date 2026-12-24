package com.student.feature.home

import androidx.compose.animation.core.*
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
// Existing screen token names now follow the active theme where they are used as
// UI colors. Deep navy remains a stable brand-panel color; explicit panel text
// should use the corresponding on-color.
val StudentBlue: Color
    @Composable @ReadOnlyComposable get() = MaterialTheme.colorScheme.primary
val StudentBlueDark = StudentPalette.NavyDark
val StudentTeal: Color
    @Composable @ReadOnlyComposable get() = MaterialTheme.colorScheme.tertiary
val StudentGold: Color
    @Composable @ReadOnlyComposable get() = if (MaterialTheme.colorScheme.background.luminance() < 0.5f) Color(0xFFFBBF24) else StudentPalette.Gold
val StudentCoral: Color
    @Composable @ReadOnlyComposable get() = if (MaterialTheme.colorScheme.background.luminance() < 0.5f) Color(0xFFFDBA74) else StudentPalette.Coral
val StudentText: Color
    @Composable @ReadOnlyComposable get() = MaterialTheme.colorScheme.onSurface
val StudentMuted: Color
    @Composable @ReadOnlyComposable get() = MaterialTheme.colorScheme.onSurfaceVariant
val StudentBorder: Color
    @Composable @ReadOnlyComposable get() = MaterialTheme.colorScheme.outlineVariant
val StudentSoft: Color
    @Composable @ReadOnlyComposable get() = MaterialTheme.colorScheme.background
val StudentMessageBg: Color
    @Composable @ReadOnlyComposable get() = MaterialTheme.colorScheme.primaryContainer

@Composable
fun VerificationBadge(
    verified: Boolean,
    colorName: String?,
    modifier: Modifier = Modifier,
    size: Dp = 18.dp
) {
    if (!verified) return
    val badgeColor = when (colorName?.lowercase()) {
        "orange" -> Color(0xFFFF8A00)
        "red" -> Color(0xFFE53935)
        "blue" -> Color(0xFF0095F6)
        "green" -> Color(0xFF1B8B55)
        "purple" -> Color(0xFF7C3AED)
        else -> Color(0xFF0095F6)
    }
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val points = listOf(
            .50f to .00f, .61f to .08f, .74f to .05f, .82f to .18f,
            .95f to .26f, .92f to .40f, 1.00f to .50f, .92f to .61f,
            .95f to .74f, .82f to .82f, .74f to .95f, .61f to .92f,
            .50f to 1.00f, .39f to .92f, .26f to .95f, .18f to .82f,
            .05f to .74f, .08f to .61f, .00f to .50f, .08f to .40f,
            .05f to .26f, .18f to .18f, .26f to .05f, .39f to .08f
        )
        val badge = Path().apply {
            moveTo(points.first().first * w, points.first().second * h)
            points.drop(1).forEach { (x, y) -> lineTo(x * w, y * h) }
            close()
        }
        drawPath(badge, badgeColor)
        val check = Path().apply {
            moveTo(.27f * w, .52f * h)
            lineTo(.43f * w, .68f * h)
            lineTo(.74f * w, .34f * h)
        }
        drawPath(
            path = check,
            color = Color.White,
            style = Stroke(
                width = (size.value * .12f).dp.toPx(),
                cap = StrokeCap.Round,
                join = StrokeJoin.Round
            )
        )
    }
}

@Composable
fun StudentAvatar(
    name: String,
    avatarUrl: String?,
    frameUrl: String? = null,
    size: Dp = 52.dp,
    modifier: Modifier = Modifier
) {
    Box(modifier = modifier.size(size + 10.dp), contentAlignment = Alignment.Center) {
        Surface(
            modifier = Modifier.size(size),
            shape = CircleShape,
            color = MaterialTheme.colorScheme.primaryContainer,
            contentColor = MaterialTheme.colorScheme.onPrimaryContainer
        ) {
            Box(contentAlignment = Alignment.Center) {
                // Initials stay available while the photo loads or when the connection fails.
                Text(
                    name.trim().firstOrNull()?.toString()?.uppercase() ?: "S",
                    color = MaterialTheme.colorScheme.onPrimaryContainer,
                    fontSize = (size.value * 0.36f).sp,
                    fontWeight = FontWeight.SemiBold
                )
                if (!avatarUrl.isNullOrBlank()) {
                    AsyncImage(
                        model = avatarUrl, contentDescription = "صورة الحساب",
                        contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize().clip(CircleShape)
                    )
                }
            }
        }
        if (!frameUrl.isNullOrBlank()) {
            if (frameUrl.startsWith("student-frame:")) {
                NativeProfileFrame(frameUrl.substringAfter("student-frame:"), Modifier.fillMaxSize(), animated = size >= 60.dp)
            } else {
                AsyncImage(
                    model = frameUrl,
                    contentDescription = "إطار الحساب",
                    contentScale = ContentScale.FillBounds,
                    modifier = Modifier.fillMaxSize()
                )
            }
        }
    }
}

@Composable
fun StudentName(
    name: String,
    verified: Boolean,
    verificationColor: String?,
    modifier: Modifier = Modifier,
    style: androidx.compose.ui.text.TextStyle = MaterialTheme.typography.titleMedium,
    color: Color = MaterialTheme.colorScheme.onSurface
) {
    Row(modifier = modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
        Text(name, modifier = Modifier.weight(1f, fill = false), maxLines = 1, overflow = TextOverflow.Ellipsis,
            style = style, fontWeight = FontWeight.SemiBold, color = color)
        VerificationBadge(verified, verificationColor)
    }
}


@Composable
fun CustomProfileBadge(label: String?, colorValue: String?, modifier: Modifier = Modifier) {
    if (label.isNullOrBlank()) return
    val accent = runCatching { Color(android.graphics.Color.parseColor(colorValue ?: "#0F766E")) }.getOrDefault(StudentTeal)
    val bg = accent.copy(alpha = 0.12f).compositeOver(MaterialTheme.colorScheme.surface)
    val high = maxOf(bg.luminance(), accent.luminance())
    val low = minOf(bg.luminance(), accent.luminance())
    val foreground = if ((high + .05f) / (low + .05f) >= 4.5f) accent else MaterialTheme.colorScheme.onSurface
    Surface(modifier = modifier, shape = RoundedCornerShape(999.dp), color = bg,
        contentColor = foreground, border = androidx.compose.foundation.BorderStroke(StudentDimens.Hairline, accent.copy(alpha = 0.35f))) {
        Text(label, color = foreground, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp))
    }
}

@Composable
fun StudentOutlinedCard(
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit
) {
    Card(
        modifier = modifier,
        shape = MaterialTheme.shapes.medium,
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface, contentColor = MaterialTheme.colorScheme.onSurface),
        border = androidx.compose.foundation.BorderStroke(StudentDimens.Hairline, MaterialTheme.colorScheme.outlineVariant),
        elevation = CardDefaults.cardElevation(defaultElevation = StudentDimens.SoftElevation),
        content = content
    )
}

@Composable
fun StudentLogo() {
    Text(
        "Student",
        color = MaterialTheme.colorScheme.primary,
        fontSize = 25.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = (-0.4).sp
    )
}


@Composable
private fun NativeProfileFrame(frameKey: String, modifier: Modifier = Modifier, animated: Boolean = true) {
    // Keep purchased frames animated on profile/large previews. Use a static ring in
    // scrolling avatar lists to avoid dozens of continuous frame animations.
    val rotation: Float
    val pulse: Float
    if (animated) {
        val transition = rememberInfiniteTransition(label = "studentFrame")
        val angle by transition.animateFloat(
            initialValue = 0f, targetValue = 360f,
            animationSpec = infiniteRepeatable(animation = tween(4000, easing = LinearEasing)),
            label = "frameRotation"
        )
        val alpha by transition.animateFloat(
            initialValue = 0.78f, targetValue = 1f,
            animationSpec = infiniteRepeatable(animation = tween(1400), repeatMode = RepeatMode.Reverse),
            label = "framePulse"
        )
        rotation = angle
        pulse = alpha
    } else {
        rotation = 0f
        pulse = 1f
    }
    val colors = when (frameKey.lowercase()) {
        "fire" -> listOf(Color(0xFFFFD54F), Color(0xFFFF6D00), Color(0xFFE53935), Color(0xFFFFD54F))
        "blue-fire" -> listOf(Color(0xFF80D8FF), Color(0xFF2979FF), Color(0xFF00E5FF), Color(0xFF80D8FF))
        "neon" -> listOf(Color(0xFFFF00E5), Color(0xFF00E5FF), Color(0xFF7C4DFF), Color(0xFFFF00E5))
        "lightning" -> listOf(Color(0xFFFFEA00), Color(0xFFFFFFFF), Color(0xFF2979FF), Color(0xFFFFEA00))
        "royal" -> listOf(Color(0xFFFFF3B0), Color(0xFFFFC107), Color(0xFFB8860B), Color(0xFFFFF3B0))
        "ember" -> listOf(Color(0xFFFF8A65), Color(0xFFBF360C), Color(0xFFFFCA28), Color(0xFFFF8A65))
        else -> listOf(StudentBlue, StudentTeal, StudentGold, StudentBlue)
    }
    Canvas(modifier = modifier.rotate(rotation)) {
        drawCircle(
            brush = Brush.sweepGradient(colors),
            radius = size.minDimension / 2f - 3.dp.toPx(),
            style = Stroke(width = 4.dp.toPx()),
            alpha = pulse
        )
        drawCircle(
            color = colors[1].copy(alpha = 0.25f),
            radius = size.minDimension / 2f - 7.dp.toPx(),
            style = Stroke(width = 1.5.dp.toPx())
        )
    }
}

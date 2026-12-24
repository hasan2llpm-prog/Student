package com.student.feature.home

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp

/** Shared, accessible colors, spacing and motion between the app and feature modules. */
object StudentPalette {
    val RoyalBlue = Color(0xFF254EDB)
    val RoyalPurple = Color(0xFF6D28D9)
    val DeepNavy = Color(0xFF172554)

    val LightBackground = Color(0xFFF8FAFC)
    val LightSurface = Color(0xFFFFFFFF)
    val LightInk = Color(0xFF0F172A)
    val LightMuted = Color(0xFF475569)
    val LightBorder = Color(0xFFCBD5E1)

    val DarkBackground = Color(0xFF0F172A)
    val DarkSurface = Color(0xFF1B263B)
    val DarkInk = Color(0xFFF1F5F9)
    val DarkMuted = Color(0xFFCBD5E1)
    val DarkBorder = Color(0xFF40516C)

    // Stable aliases for brand artwork and older non-themed custom surfaces.
    val Navy = RoyalBlue
    val NavyDark = DeepNavy
    val Teal = Color(0xFF0F766E)
    val TealLight = Color(0xFFCCFBF1)
    val Gold = Color(0xFFA16207)
    val Coral = Color(0xFFC2410C)
    val Ink = LightInk
    val Muted = LightMuted
    val Border = LightBorder
    val SurfaceSoft = LightBackground
    val Error = Color(0xFFB91C1C)
}

object StudentDimens {
    val ScreenPadding = 16.dp
    val CompactPadding = 8.dp
    val CardRadius = 16.dp
    val LargeRadius = 20.dp
    val ControlRadius = 14.dp
    val SmallGap = 6.dp
    val ContentGap = 12.dp
    val Hairline = 0.75.dp
    val SoftElevation = 1.dp
}

object StudentMotion {
    const val FastMillis = 180
    const val StandardMillis = 240
}

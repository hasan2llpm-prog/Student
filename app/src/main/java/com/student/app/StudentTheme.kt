@file:OptIn(androidx.compose.ui.text.ExperimentalTextApi::class)

package com.student.app

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.os.Build
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.*
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFontFamilyResolver
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.googlefonts.Font
import androidx.compose.ui.text.googlefonts.GoogleFont
import androidx.compose.ui.text.googlefonts.isAvailableOnDevice
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import com.student.feature.home.LocalStudentAppearance
import com.student.feature.home.StudentAppearanceMode
import com.student.feature.home.StudentDimens
import com.student.feature.home.StudentPalette
import com.student.feature.home.rememberStudentAppearanceState
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

private val StudentLightColors = lightColorScheme(
    primary = StudentPalette.RoyalBlue,
    onPrimary = Color.White,
    primaryContainer = Color(0xFFE0E7FF),
    onPrimaryContainer = Color(0xFF172554),
    secondary = StudentPalette.RoyalPurple,
    onSecondary = Color.White,
    secondaryContainer = Color(0xFFEDE9FE),
    onSecondaryContainer = Color(0xFF3B0764),
    tertiary = Color(0xFF0F766E),
    onTertiary = Color.White,
    tertiaryContainer = Color(0xFFCCFBF1),
    onTertiaryContainer = Color(0xFF134E4A),
    background = StudentPalette.LightBackground,
    onBackground = StudentPalette.LightInk,
    surface = StudentPalette.LightSurface,
    onSurface = StudentPalette.LightInk,
    surfaceVariant = Color(0xFFE2E8F0),
    onSurfaceVariant = StudentPalette.LightMuted,
    surfaceTint = StudentPalette.RoyalBlue,
    surfaceBright = Color.White,
    surfaceDim = Color(0xFFE2E8F0),
    surfaceContainerLowest = Color.White,
    surfaceContainerLow = Color(0xFFF8FAFC),
    surfaceContainer = Color(0xFFF1F5F9),
    surfaceContainerHigh = Color(0xFFEAF0F7),
    surfaceContainerHighest = Color(0xFFE2E8F0),
    inverseSurface = Color(0xFF1E293B),
    inverseOnSurface = Color(0xFFF1F5F9),
    inversePrimary = Color(0xFFA5B4FC),
    outline = Color(0xFF64748B),
    outlineVariant = StudentPalette.LightBorder,
    error = StudentPalette.Error,
    onError = Color.White,
    errorContainer = Color(0xFFFEE2E2),
    onErrorContainer = Color(0xFF7F1D1D)
)

private val StudentDarkColors = darkColorScheme(
    primary = Color(0xFFA5B4FC),
    onPrimary = Color(0xFF172554),
    primaryContainer = Color(0xFF263A82),
    onPrimaryContainer = Color(0xFFE0E7FF),
    secondary = Color(0xFFC4B5FD),
    onSecondary = Color(0xFF2E1065),
    secondaryContainer = Color(0xFF432478),
    onSecondaryContainer = Color(0xFFEDE9FE),
    tertiary = Color(0xFF5EEAD4),
    onTertiary = Color(0xFF134E4A),
    tertiaryContainer = Color(0xFF155E56),
    onTertiaryContainer = Color(0xFFCCFBF1),
    background = StudentPalette.DarkBackground,
    onBackground = StudentPalette.DarkInk,
    surface = StudentPalette.DarkSurface,
    onSurface = StudentPalette.DarkInk,
    surfaceVariant = Color(0xFF26354D),
    onSurfaceVariant = StudentPalette.DarkMuted,
    surfaceTint = Color(0xFFA5B4FC),
    surfaceBright = Color(0xFF35435C),
    surfaceDim = StudentPalette.DarkBackground,
    surfaceContainerLowest = Color(0xFF0B1324),
    surfaceContainerLow = Color(0xFF152035),
    surfaceContainer = Color(0xFF1B263B),
    surfaceContainerHigh = Color(0xFF223149),
    surfaceContainerHighest = Color(0xFF2A3951),
    inverseSurface = Color(0xFFE2E8F0),
    inverseOnSurface = Color(0xFF0F172A),
    inversePrimary = StudentPalette.RoyalBlue,
    outline = Color(0xFF94A3B8),
    outlineVariant = StudentPalette.DarkBorder,
    error = Color(0xFFFCA5A5),
    onError = Color(0xFF7F1D1D),
    errorContainer = Color(0xFF7F1D1D),
    onErrorContainer = Color(0xFFFEE2E2)
)

// Official Google Play services downloadable font provider; only production signing
// certificates are trusted. If unavailable or offline, the system Arabic font remains.
// See https://developer.android.com/develop/ui/compose/text/fonts
private val CairoProvider = GoogleFont.Provider(
    providerAuthority = "com.google.android.gms.fonts",
    providerPackage = "com.google.android.gms",
    certificates = R.array.com_google_android_gms_fonts_certs_prod
)
private val Cairo = GoogleFont("Cairo")
private val CairoFamily = FontFamily(
    Font(googleFont = Cairo, fontProvider = CairoProvider, weight = FontWeight.Normal),
    Font(googleFont = Cairo, fontProvider = CairoProvider, weight = FontWeight.SemiBold),
    Font(googleFont = Cairo, fontProvider = CairoProvider, weight = FontWeight.Bold)
)

/** Preload asynchronously before applying Cairo; offline UI is never blocked or reflowing per glyph. */
@Composable
private fun studentFontFamily(): FontFamily {
    val appContext = LocalContext.current.applicationContext
    val resolver = LocalFontFamilyResolver.current
    var family by remember { mutableStateOf<FontFamily>(FontFamily.SansSerif) }
    LaunchedEffect(appContext, resolver) {
        val loaded = try {
            withTimeoutOrNull(12_000L) {
                val available = withContext(Dispatchers.IO) { CairoProvider.isAvailableOnDevice(appContext) }
                if (available) {
                    resolver.preload(CairoFamily)
                    true
                } else false
            } ?: false
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (_: Exception) {
            false
        }
        family = if (loaded) CairoFamily else FontFamily.SansSerif
    }
    return family
}

private fun studentTypography(family: FontFamily): Typography {
    fun type(size: Int, height: Int, weight: FontWeight = FontWeight.Normal) = TextStyle(
        fontFamily = family, fontWeight = weight, fontSize = size.sp, lineHeight = height.sp,
        letterSpacing = 0.sp, textDirection = TextDirection.ContentOrRtl
    )
    return Typography(
        displayLarge = type(44, 56, FontWeight.Bold),
        displayMedium = type(38, 50, FontWeight.Bold),
        displaySmall = type(32, 42, FontWeight.Bold),
        headlineLarge = type(30, 40, FontWeight.Bold),
        headlineMedium = type(26, 36, FontWeight.Bold),
        headlineSmall = type(22, 31, FontWeight.Bold),
        titleLarge = type(20, 28, FontWeight.Bold),
        titleMedium = type(17, 25, FontWeight.SemiBold),
        titleSmall = type(14, 21, FontWeight.SemiBold),
        bodyLarge = type(16, 24),
        bodyMedium = type(14, 22),
        bodySmall = type(12, 18),
        labelLarge = type(14, 20, FontWeight.SemiBold),
        labelMedium = type(12, 18, FontWeight.SemiBold),
        labelSmall = type(11, 16, FontWeight.SemiBold)
    )
}

private val StudentShapes = Shapes(
    extraSmall = RoundedCornerShape(8.dp),
    small = RoundedCornerShape(StudentDimens.ControlRadius),
    medium = RoundedCornerShape(StudentDimens.CardRadius),
    large = RoundedCornerShape(StudentDimens.LargeRadius),
    extraLarge = RoundedCornerShape(24.dp)
)

private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> if (baseContext === this) null else baseContext.findActivity()
    else -> null
}

@Suppress("DEPRECATION")
@Composable
fun StudentTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit
) {
    val appearance = rememberStudentAppearanceState()
    val useDark = when (appearance.mode) {
        StudentAppearanceMode.SYSTEM -> darkTheme
        StudentAppearanceMode.LIGHT -> false
        StudentAppearanceMode.DARK -> true
    }
    val colors = if (useDark) StudentDarkColors else StudentLightColors
    val family = studentFontFamily()
    val typography = remember(family) { studentTypography(family) }
    val view = LocalView.current

    // Android 15+ enforces edge-to-edge: the app background handles transparent bars.
    // On older releases set the bar colors directly; API 24/25 need a dark navigation
    // bar because dark navigation icons were not available there.
    SideEffect {
        if (!view.isInEditMode) view.context.findActivity()?.window?.let { window ->
            val controller = WindowCompat.getInsetsController(window, view)
            controller.isAppearanceLightStatusBars = !useDark
            controller.isAppearanceLightNavigationBars = !useDark && Build.VERSION.SDK_INT >= 26
            if (Build.VERSION.SDK_INT < 35) {
                window.statusBarColor = colors.background.toArgb()
                window.navigationBarColor = if (Build.VERSION.SDK_INT >= 26) colors.background.toArgb()
                    else StudentPalette.DarkBackground.toArgb()
            }
        }
    }
    CompositionLocalProvider(
        LocalLayoutDirection provides LayoutDirection.Rtl,
        LocalStudentAppearance provides appearance
    ) {
        // Swap paired foreground/background colors together rather than cross-fade the
        // whole app, preserving contrast, focus ownership and screen state.
        MaterialTheme(colorScheme = colors, typography = typography, shapes = StudentShapes, content = content)
    }
}

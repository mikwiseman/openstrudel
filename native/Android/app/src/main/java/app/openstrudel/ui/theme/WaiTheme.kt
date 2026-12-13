package app.openstrudel.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import app.openstrudel.R

val OnestFamily = FontFamily(
    Font(R.font.onest_regular, FontWeight.Light),
    Font(R.font.onest_regular, FontWeight.Normal),
    Font(R.font.onest_medium, FontWeight.Medium),
    Font(R.font.onest_medium, FontWeight.SemiBold),
    Font(R.font.onest_bold, FontWeight.Bold),
    Font(R.font.onest_bold, FontWeight.ExtraBold),
)

val LocalWaiPalette = staticCompositionLocalOf { Wai.LightPalette }

private val WaiTypography = Typography(
    displayLarge = TextStyle(fontFamily = OnestFamily, fontWeight = FontWeight.Normal, fontSize = 34.sp, lineHeight = 36.sp, letterSpacing = (-1.36).sp),
    headlineLarge = TextStyle(fontFamily = OnestFamily, fontWeight = FontWeight.Normal, fontSize = 28.sp, lineHeight = 30.sp, letterSpacing = (-1.12).sp),
    headlineSmall = TextStyle(fontFamily = OnestFamily, fontWeight = FontWeight.Normal, fontSize = 22.sp, lineHeight = 25.sp, letterSpacing = (-0.77).sp),
    titleLarge = TextStyle(fontFamily = OnestFamily, fontWeight = FontWeight.Medium, fontSize = 20.sp, lineHeight = 24.sp, letterSpacing = (-0.5).sp),
    titleMedium = TextStyle(fontFamily = OnestFamily, fontWeight = FontWeight.Medium, fontSize = 17.sp, lineHeight = 22.sp, letterSpacing = (-0.3).sp),
    titleSmall = TextStyle(fontFamily = OnestFamily, fontWeight = FontWeight.Medium, fontSize = 15.sp, lineHeight = 20.sp, letterSpacing = (-0.16).sp),
    bodyLarge = TextStyle(fontFamily = OnestFamily, fontWeight = FontWeight.Normal, fontSize = 16.sp, lineHeight = 24.sp, letterSpacing = (-0.18).sp),
    bodyMedium = TextStyle(fontFamily = OnestFamily, fontWeight = FontWeight.Normal, fontSize = 15.sp, lineHeight = 22.sp, letterSpacing = (-0.16).sp),
    bodySmall = TextStyle(fontFamily = OnestFamily, fontWeight = FontWeight.Normal, fontSize = 13.sp, lineHeight = 18.sp),
    labelLarge = TextStyle(fontFamily = OnestFamily, fontWeight = FontWeight.Medium, fontSize = 15.sp, lineHeight = 19.sp, letterSpacing = (-0.16).sp),
    labelMedium = TextStyle(fontFamily = OnestFamily, fontWeight = FontWeight.Medium, fontSize = 13.sp, lineHeight = 16.sp),
    labelSmall = TextStyle(fontFamily = OnestFamily, fontWeight = FontWeight.Medium, fontSize = 12.sp, lineHeight = 15.sp),
)

private val WaiShapes = Shapes(
    extraSmall = RoundedCornerShape(Wai.Radius.xs),
    small = RoundedCornerShape(Wai.Radius.s),
    medium = RoundedCornerShape(Wai.Radius.m),
    large = RoundedCornerShape(Wai.Radius.l),
    extraLarge = RoundedCornerShape(Wai.Radius.xl),
)

@Composable
fun WaiTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit,
) {
    val palette = if (darkTheme) Wai.DarkPalette else Wai.LightPalette
    val colorScheme = if (darkTheme) {
        darkColorScheme(
            primary = palette.dark,
            onPrimary = palette.onDark,
            secondary = palette.adult,
            onSecondary = palette.onDark,
            tertiary = palette.school,
            onTertiary = palette.onDark,
            background = palette.canvas,
            onBackground = palette.ink,
            surface = palette.canvas,
            onSurface = palette.ink,
            surfaceVariant = palette.paper,
            onSurfaceVariant = palette.ink2,
            surfaceContainer = palette.paper,
            surfaceContainerHigh = palette.tile,
            surfaceContainerHighest = palette.tilePressed,
            secondaryContainer = palette.dark,
            onSecondaryContainer = palette.onDark,
            outline = palette.edge,
            outlineVariant = palette.hair,
            error = palette.red,
            onError = palette.canvas,
        )
    } else {
        lightColorScheme(
            primary = palette.dark,
            onPrimary = palette.onDark,
            secondary = palette.adult,
            onSecondary = palette.ink,
            tertiary = palette.school,
            onTertiary = palette.ink,
            background = palette.canvas,
            onBackground = palette.ink,
            surface = palette.canvas,
            onSurface = palette.ink,
            surfaceVariant = palette.paper,
            onSurfaceVariant = palette.ink2,
            surfaceContainer = palette.paper,
            surfaceContainerHigh = palette.tile,
            surfaceContainerHighest = palette.tilePressed,
            secondaryContainer = palette.dark,
            onSecondaryContainer = palette.onDark,
            outline = palette.edge,
            outlineVariant = palette.hair,
            error = palette.red,
            onError = palette.canvas,
        )
    }

    CompositionLocalProvider(LocalWaiPalette provides palette) {
        MaterialTheme(
            colorScheme = colorScheme,
            typography = WaiTypography,
            shapes = WaiShapes,
            content = content,
        )
    }
}

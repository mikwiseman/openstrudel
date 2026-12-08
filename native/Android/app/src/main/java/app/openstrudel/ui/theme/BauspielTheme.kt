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
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.openstrudel.R

val GeologicaBauspielFamily = FontFamily(
    Font(R.font.geologica_bauspiel_light, FontWeight.Light),
    Font(R.font.geologica_bauspiel_light, FontWeight.Normal),
    Font(R.font.geologica_bauspiel_medium, FontWeight.Medium),
    Font(R.font.geologica_bauspiel_bold, FontWeight.SemiBold),
    Font(R.font.geologica_bauspiel_bold, FontWeight.Bold),
    Font(R.font.geologica_bauspiel_extrabold, FontWeight.ExtraBold),
)

val LocalBauspielPalette = staticCompositionLocalOf { Bauspiel.LightPalette }

private val BauspielTypography = Typography(
    displayLarge = TextStyle(fontFamily = GeologicaBauspielFamily, fontWeight = FontWeight.Bold, fontSize = 36.sp, lineHeight = 40.sp, letterSpacing = (-0.72).sp),
    headlineLarge = TextStyle(fontFamily = GeologicaBauspielFamily, fontWeight = FontWeight.Bold, fontSize = 28.sp, lineHeight = 32.sp, letterSpacing = (-0.56).sp),
    headlineSmall = TextStyle(fontFamily = GeologicaBauspielFamily, fontWeight = FontWeight.Bold, fontSize = 22.sp, lineHeight = 26.sp, letterSpacing = (-0.3).sp),
    titleLarge = TextStyle(fontFamily = GeologicaBauspielFamily, fontWeight = FontWeight.Bold, fontSize = 20.sp, lineHeight = 24.sp),
    titleMedium = TextStyle(fontFamily = GeologicaBauspielFamily, fontWeight = FontWeight.Bold, fontSize = 17.sp, lineHeight = 22.sp),
    titleSmall = TextStyle(fontFamily = GeologicaBauspielFamily, fontWeight = FontWeight.Bold, fontSize = 15.sp, lineHeight = 20.sp),
    bodyLarge = TextStyle(fontFamily = GeologicaBauspielFamily, fontWeight = FontWeight.Light, fontSize = 17.sp, lineHeight = 24.sp),
    bodyMedium = TextStyle(fontFamily = GeologicaBauspielFamily, fontWeight = FontWeight.Light, fontSize = 15.sp, lineHeight = 20.sp),
    bodySmall = TextStyle(fontFamily = GeologicaBauspielFamily, fontWeight = FontWeight.Light, fontSize = 13.sp, lineHeight = 18.sp),
    labelLarge = TextStyle(fontFamily = GeologicaBauspielFamily, fontWeight = FontWeight.Bold, fontSize = 15.sp, lineHeight = 20.sp),
    labelMedium = TextStyle(fontFamily = GeologicaBauspielFamily, fontWeight = FontWeight.Bold, fontSize = 13.sp, lineHeight = 18.sp, letterSpacing = 0.26.sp),
    labelSmall = TextStyle(fontFamily = GeologicaBauspielFamily, fontWeight = FontWeight.Medium, fontSize = 12.sp, lineHeight = 16.sp),
)

private val BauspielShapes = Shapes(
    extraSmall = RoundedCornerShape(Bauspiel.Radius.block),
    small = RoundedCornerShape(Bauspiel.Radius.block),
    medium = RoundedCornerShape(Bauspiel.Radius.large),
    large = RoundedCornerShape(Bauspiel.Radius.large),
    extraLarge = RoundedCornerShape(Bauspiel.Radius.pane),
)

@Composable
fun BauspielTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit,
) {
    val palette = if (darkTheme) Bauspiel.DarkPalette else Bauspiel.LightPalette
    val colorScheme = if (darkTheme) {
        darkColorScheme(
            primary = palette.ink,
            onPrimary = palette.onInk,
            secondary = palette.blue,
            onSecondary = palette.page,
            tertiary = palette.green,
            background = palette.page,
            onBackground = palette.ink,
            surface = palette.page,
            onSurface = palette.ink,
            surfaceVariant = palette.soft,
            onSurfaceVariant = palette.grey,
            surfaceContainer = palette.soft,
            surfaceContainerHigh = palette.soft2,
            surfaceContainerHighest = palette.soft3,
            secondaryContainer = palette.ink,
            onSecondaryContainer = palette.onInk,
            outline = palette.edge,
            outlineVariant = palette.soft3,
            error = palette.red,
            onError = palette.page,
        )
    } else {
        lightColorScheme(
            primary = palette.ink,
            onPrimary = palette.onInk,
            secondary = palette.blue,
            onSecondary = palette.page,
            tertiary = palette.green,
            background = palette.page,
            onBackground = palette.ink,
            surface = palette.page,
            onSurface = palette.ink,
            surfaceVariant = palette.soft,
            onSurfaceVariant = palette.grey,
            surfaceContainer = palette.soft,
            surfaceContainerHigh = palette.soft2,
            surfaceContainerHighest = palette.soft3,
            secondaryContainer = palette.ink,
            onSecondaryContainer = palette.onInk,
            outline = palette.edge,
            outlineVariant = palette.soft3,
            error = palette.red,
            onError = palette.page,
        )
    }

    CompositionLocalProvider(LocalBauspielPalette provides palette) {
        MaterialTheme(
            colorScheme = colorScheme,
            typography = BauspielTypography,
            shapes = BauspielShapes,
            content = content,
        )
    }
}

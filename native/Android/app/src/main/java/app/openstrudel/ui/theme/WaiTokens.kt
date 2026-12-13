package app.openstrudel.ui.theme

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.Easing
import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * WAI Design System 0.3.0 tokens for OpenStrudel Android.
 *
 * Generated from design/tokens.json by scripts/generate-tokens.py. Do not edit.
 */
@Immutable
data class WaiPalette(
    val canvas: Color,
    val card: Color,
    val paper: Color,
    val tile: Color,
    val tilePressed: Color,
    val dark: Color,
    val dark2: Color,
    val ink: Color,
    val ink2: Color,
    val ink3: Color,
    val grey500: Color,
    val onDark: Color,
    val edge: Color,
    val school: Color,
    val schoolTint: Color,
    val schoolInk: Color,
    val adult: Color,
    val adultTint: Color,
    val adultInk: Color,
    val dev: Color,
    val devTint: Color,
    val devInk: Color,
    val red: Color,
    val redTint: Color,
    val green: Color,
    val greenTint: Color,
    val blue: Color,
    val blueTint: Color,
) {
    val hair: Color get() = ink.copy(alpha = 0.12f)
    val hairSoft: Color get() = ink.copy(alpha = 0.07f)
    val ring: Color get() = ink.copy(alpha = 0.10f)
    val ringSoft: Color get() = ink.copy(alpha = 0.06f)
}

object Wai {
    const val version: String = "0.3.0"
    val grid: Dp = 4.dp

    val LightPalette = WaiPalette(
        canvas = Color(0xFFFFFFFF),
        card = Color(0xFFFAFAFA),
        paper = Color(0xFFF0F0F0),
        tile = Color(0xFFECEEED),
        tilePressed = Color(0xFFE2E4E3),
        dark = Color(0xFF191919),
        dark2 = Color(0xFF0F0F0F),
        ink = Color(0xFF191919),
        ink2 = Color(0xFF5B5B5B),
        ink3 = Color(0xFF8D8D8D),
        grey500 = Color(0xFF737373),
        onDark = Color(0xFFF0F0F0),
        edge = Color(0xFFD9D9D7),
        school = Color(0xFFFAC581),
        schoolTint = Color(0xFFFDEBD6),
        schoolInk = Color(0xFF8A5A1B),
        adult = Color(0xFFED9DC4),
        adultTint = Color(0xFFF9E3EE),
        adultInk = Color(0xFF9A4A7A),
        dev = Color(0xFF191919),
        devTint = Color(0xFFE6E6E4),
        devInk = Color(0xFF191919),
        red = Color(0xFFD93829),
        redTint = Color(0xFFFCECEB),
        green = Color(0xFF1F7A4C),
        greenTint = Color(0xFFE8F5EE),
        blue = Color(0xFF2456C8),
        blueTint = Color(0xFFEAF0FC),
    )

    val DarkPalette = WaiPalette(
        canvas = Color(0xFF111111),
        card = Color(0xFF191919),
        paper = Color(0xFF222222),
        tile = Color(0xFF2C2C2B),
        tilePressed = Color(0xFF363635),
        dark = Color(0xFFF0F0F0),
        dark2 = Color(0xFFFFFFFF),
        ink = Color(0xFFF0F0F0),
        ink2 = Color(0xFFB2B2B0),
        ink3 = Color(0xFF8A8A88),
        grey500 = Color(0xFF9E9E9C),
        onDark = Color(0xFF191919),
        edge = Color(0xFF383836),
        school = Color(0xFFFAC581),
        schoolTint = Color(0xFF3B2D1C),
        schoolInk = Color(0xFFFAC581),
        adult = Color(0xFFED9DC4),
        adultTint = Color(0xFF3B2230),
        adultInk = Color(0xFFED9DC4),
        dev = Color(0xFFF0F0F0),
        devTint = Color(0xFF292927),
        devInk = Color(0xFFF0F0F0),
        red = Color(0xFFF25C4D),
        redTint = Color(0xFF3D1F1D),
        green = Color(0xFF4CC38A),
        greenTint = Color(0xFF1B3326),
        blue = Color(0xFF6E9BFF),
        blueTint = Color(0xFF1C2944),
    )

    val LightContrastPalette = WaiPalette(
        canvas = Color(0xFFFFFFFF),
        card = Color(0xFFFAFAFA),
        paper = Color(0xFFF0F0F0),
        tile = Color(0xFFECEEED),
        tilePressed = Color(0xFFE2E4E3),
        dark = Color(0xFF191919),
        dark2 = Color(0xFF0F0F0F),
        ink = Color(0xFF000000),
        ink2 = Color(0xFF3B3B3B),
        ink3 = Color(0xFF595959),
        grey500 = Color(0xFF4D4D4D),
        onDark = Color(0xFFFFFFFF),
        edge = Color(0xFF737373),
        school = Color(0xFFFAC581),
        schoolTint = Color(0xFFFDEBD6),
        schoolInk = Color(0xFF69420D),
        adult = Color(0xFFED9DC4),
        adultTint = Color(0xFFF9E3EE),
        adultInk = Color(0xFF76315B),
        dev = Color(0xFF191919),
        devTint = Color(0xFFE6E6E4),
        devInk = Color(0xFF191919),
        red = Color(0xFFB02518),
        redTint = Color(0xFFFCECEB),
        green = Color(0xFF145B37),
        greenTint = Color(0xFFE8F5EE),
        blue = Color(0xFF183FA0),
        blueTint = Color(0xFFEAF0FC),
    )

    val DarkContrastPalette = WaiPalette(
        canvas = Color(0xFF111111),
        card = Color(0xFF191919),
        paper = Color(0xFF222222),
        tile = Color(0xFF2C2C2B),
        tilePressed = Color(0xFF363635),
        dark = Color(0xFFF0F0F0),
        dark2 = Color(0xFFFFFFFF),
        ink = Color(0xFFFFFFFF),
        ink2 = Color(0xFFD4D4D2),
        ink3 = Color(0xFFB5B5B3),
        grey500 = Color(0xFFC4C4C2),
        onDark = Color(0xFF000000),
        edge = Color(0xFF8A8A88),
        school = Color(0xFFFAC581),
        schoolTint = Color(0xFF3B2D1C),
        schoolInk = Color(0xFFFFD9A6),
        adult = Color(0xFFED9DC4),
        adultTint = Color(0xFF3B2230),
        adultInk = Color(0xFFF8C2DD),
        dev = Color(0xFFF0F0F0),
        devTint = Color(0xFF292927),
        devInk = Color(0xFFF0F0F0),
        red = Color(0xFFFF7A6D),
        redTint = Color(0xFF3D1F1D),
        green = Color(0xFF72D9A7),
        greenTint = Color(0xFF1B3326),
        blue = Color(0xFF95B6FF),
        blueTint = Color(0xFF1C2944),
    )

    object Space {
        val s1: Dp = 4.dp
        val s2: Dp = 8.dp
        val s3: Dp = 12.dp
        val s4: Dp = 16.dp
        val s5: Dp = 24.dp
        val s6: Dp = 32.dp
        val s7: Dp = 48.dp
        val s8: Dp = 64.dp
        val s9: Dp = 96.dp
        val s10: Dp = 128.dp
    }

    object Radius {
        val xs: Dp = 8.dp
        val s: Dp = 13.dp
        val m: Dp = 16.dp
        val l: Dp = 22.dp
        val xl: Dp = 24.dp
        val pill: Dp = 999.dp
    }

    object Control {
        val s: Dp = 36.dp
        val regular: Dp = 48.dp
        val l: Dp = 56.dp
        val xl: Dp = 64.dp
        val target: Dp = 44.dp
        val buttonPadding: Dp = 20.dp
        val buttonGap: Dp = 10.dp
        val segment: Dp = 36.dp
        val segmentPadding: Dp = 14.dp
        val trayInset: Dp = 3.dp
        val iconBlock: Dp = 40.dp
        val icon: Dp = 18.dp
        val fieldPadding: Dp = 16.dp
        val rowPaddingVertical: Dp = 10.dp
        val rowPaddingHorizontal: Dp = 14.dp
        val progressHeight: Dp = 6.dp
        val progressBlock: Dp = 14.dp
        val progressGap: Dp = 4.dp
    }

    object Typography {
        @Immutable
        data class Role(
            val weight: FontWeight,
            val size: TextUnit,
            val lineHeight: TextUnit,
            val trackingRatio: Float,
            val tabular: Boolean,
        )

        val wordmark = Role(FontWeight.Bold, 22.sp, 26.sp, -0.05f, false)
        val display = Role(FontWeight.Normal, 34.sp, 36.sp, -0.04f, false)
        val h1 = Role(FontWeight.Normal, 28.sp, 30.sp, -0.04f, false)
        val h2 = Role(FontWeight.Normal, 22.sp, 24.sp, -0.035f, false)
        val h3 = Role(FontWeight.Medium, 19.sp, 22.sp, -0.025f, false)
        val lead = Role(FontWeight.Normal, 17.sp, 25.sp, -0.015f, false)
        val body = Role(FontWeight.Normal, 15.sp, 22.5.sp, -0.011f, false)
        val button = Role(FontWeight.Medium, 15.sp, 19.sp, -0.011f, false)
        val rowTitle = Role(FontWeight.Medium, 15.sp, 20.sp, -0.011f, false)
        val small = Role(FontWeight.Normal, 14.sp, 20.sp, -0.01f, false)
        val chip = Role(FontWeight.Medium, 13.sp, 16.sp, 0f, false)
        val caption = Role(FontWeight.Normal, 13.sp, 18.sp, 0f, true)
        val eyebrow = Role(FontWeight.Medium, 12.sp, 15.sp, 0.08f, false)
        val micro = Role(FontWeight.Medium, 11.sp, 14.sp, 0.02f, true)
        val timer = Role(FontWeight.Medium, 15.sp, 20.sp, 0f, true)
    }

    object Motion {
        object Curves {
            val ease: Easing = CubicBezierEasing(0.25f, 1f, 0.5f, 1f)
            val easeExpo: Easing = CubicBezierEasing(0.22f, 1f, 0.36f, 1f)
            val pop: Easing = CubicBezierEasing(0.16f, 1.42f, 0.4f, 1f)
        }

        object Ms {
            const val dur1: Int = 200
            const val dur2: Int = 400
            const val dur3: Int = 620
            const val press: Int = 110
            const val pop: Int = 340
        }
    }
}

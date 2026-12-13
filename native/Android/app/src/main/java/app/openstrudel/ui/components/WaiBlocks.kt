package app.openstrudel.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.openstrudel.ui.theme.LocalWaiPalette
import app.openstrudel.ui.theme.OnestFamily
import app.openstrudel.ui.theme.Wai

enum class WaiSignKind { Voice, Working, Done, NeedsYou, Failed }

@Composable
fun WaiStatusSign(kind: WaiSignKind, size: Dp = 14.dp, modifier: Modifier = Modifier) {
    val palette = LocalWaiPalette.current
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        when (kind) {
            WaiSignKind.Voice -> drawCircle(palette.red)
            WaiSignKind.Working -> drawCircle(palette.blue)
            WaiSignKind.Done -> {
                drawCircle(palette.green)
                val check = Path().apply {
                    moveTo(w * 0.28f, h * 0.52f)
                    lineTo(w * 0.44f, h * 0.68f)
                    lineTo(w * 0.74f, h * 0.34f)
                }
                drawPath(
                    check,
                    palette.canvas,
                    style = Stroke(width = w * 0.14f, cap = StrokeCap.Round, join = StrokeJoin.Round),
                )
            }
            WaiSignKind.NeedsYou -> {
                drawCircle(palette.school)
                drawCircle(
                    palette.schoolInk.copy(alpha = 0.45f),
                    style = Stroke(width = maxOf(1.2f, w * 0.08f)),
                )
                drawLine(
                    palette.ink,
                    Offset(w * 0.5f, h * 0.28f),
                    Offset(w * 0.5f, h * 0.56f),
                    strokeWidth = maxOf(1.4f, w * 0.11f),
                    cap = StrokeCap.Round,
                )
                drawCircle(
                    palette.ink,
                    radius = maxOf(1f, w * 0.07f),
                    center = Offset(w * 0.5f, h * 0.72f),
                )
            }
            WaiSignKind.Failed -> {
                drawCircle(palette.red)
                val pad = w * 0.30f
                drawLine(palette.canvas, Offset(pad, pad), Offset(w - pad, h - pad), strokeWidth = w * 0.14f, cap = StrokeCap.Round)
                drawLine(palette.canvas, Offset(w - pad, pad), Offset(pad, h - pad), strokeWidth = w * 0.14f, cap = StrokeCap.Round)
            }
        }
    }
}

enum class WaiProgressTone { Working, Waiting, Done, Failed, Idle }

@Composable
fun WaiProgressBar(
    fraction: Float,
    tone: WaiProgressTone = WaiProgressTone.Working,
    modifier: Modifier = Modifier,
) {
    val palette = LocalWaiPalette.current
    val fill = when (tone) {
        WaiProgressTone.Working -> palette.ink
        WaiProgressTone.Waiting -> palette.school
        WaiProgressTone.Done -> palette.green
        WaiProgressTone.Failed -> palette.red
        WaiProgressTone.Idle -> palette.ink3
    }
    Box(
        modifier
            .fillMaxWidth()
            .height(Wai.Control.progressHeight)
            .clip(CircleShape)
            .background(palette.tile),
    ) {
        val clamped = fraction.coerceIn(0f, 1f)
        if (clamped > 0f) {
            Box(
                Modifier
                    .fillMaxHeight()
                    .fillMaxWidth(clamped)
                    .clip(CircleShape)
                    .background(fill),
            )
        }
    }
}

@Composable
fun WaiCard(
    modifier: Modifier = Modifier,
    stroke: Color? = null,
    fill: Color? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val palette = LocalWaiPalette.current
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(Wai.Radius.xl),
        color = fill ?: palette.paper,
        border = BorderStroke(1.dp, stroke ?: palette.ringSoft),
        tonalElevation = 0.dp,
        shadowElevation = 0.dp,
    ) {
        Column(Modifier.padding(18.dp), content = content)
    }
}

@Composable
fun WaiPrimaryButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    val palette = LocalWaiPalette.current
    Button(
        onClick = onClick,
        enabled = enabled,
        shape = CircleShape,
        colors = ButtonDefaults.buttonColors(
            containerColor = palette.dark,
            contentColor = palette.onDark,
            disabledContainerColor = palette.tile,
            disabledContentColor = palette.ink3,
        ),
        contentPadding = PaddingValues(horizontal = 20.dp, vertical = 12.dp),
        modifier = modifier.heightIn(min = Wai.Control.regular),
    ) {
        Text(text, fontFamily = OnestFamily, fontWeight = FontWeight.Medium, fontSize = 15.sp, letterSpacing = (-0.16).sp)
    }
}

@Composable
fun WaiSecondaryButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    val palette = LocalWaiPalette.current
    Button(
        onClick = onClick,
        enabled = enabled,
        shape = CircleShape,
        colors = ButtonDefaults.buttonColors(
            containerColor = palette.paper,
            contentColor = palette.ink,
            disabledContainerColor = palette.paper,
            disabledContentColor = palette.ink3,
        ),
        border = BorderStroke(1.dp, palette.ring),
        contentPadding = PaddingValues(horizontal = 18.dp, vertical = 12.dp),
        modifier = modifier.heightIn(min = Wai.Control.regular),
    ) {
        Text(text, fontFamily = OnestFamily, fontWeight = FontWeight.Medium, fontSize = 15.sp, letterSpacing = (-0.16).sp)
    }
}

@Composable
fun WaiQuietButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    val palette = LocalWaiPalette.current
    TextButton(
        onClick = onClick,
        enabled = enabled,
        shape = CircleShape,
        colors = ButtonDefaults.textButtonColors(contentColor = palette.ink2),
        modifier = modifier.heightIn(min = Wai.Control.s),
    ) {
        Text(text, fontFamily = OnestFamily, fontWeight = FontWeight.Medium, fontSize = 14.sp)
    }
}

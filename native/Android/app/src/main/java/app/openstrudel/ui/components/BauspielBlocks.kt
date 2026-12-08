package app.openstrudel.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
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
import app.openstrudel.ui.theme.Bauspiel
import app.openstrudel.ui.theme.GeologicaBauspielFamily
import app.openstrudel.ui.theme.LocalBauspielPalette

enum class BauspielSignKind { Voice, Working, Done, NeedsYou, Failed }

@Composable
fun BauspielSign(kind: BauspielSignKind, size: Dp = 14.dp, modifier: Modifier = Modifier) {
    val palette = LocalBauspielPalette.current
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        when (kind) {
            BauspielSignKind.Voice -> drawCircle(palette.red)
            BauspielSignKind.Working -> drawCircle(palette.blue)
            BauspielSignKind.Done -> {
                drawCircle(palette.green)
                val check = Path().apply {
                    moveTo(w * 0.28f, h * 0.52f)
                    lineTo(w * 0.44f, h * 0.68f)
                    lineTo(w * 0.74f, h * 0.34f)
                }
                drawPath(check, palette.page, style = Stroke(width = w * 0.14f, cap = StrokeCap.Round, join = StrokeJoin.Round))
            }
            BauspielSignKind.NeedsYou -> {
                val tri = Path().apply {
                    moveTo(w * 0.5f, h * 0.08f)
                    lineTo(w * 0.94f, h * 0.92f)
                    lineTo(w * 0.06f, h * 0.92f)
                    close()
                }
                drawPath(tri, palette.yellow)
                drawPath(tri, palette.yellowEdge, style = Stroke(width = maxOf(1.5f, w * 0.09f), join = StrokeJoin.Round))
                drawLine(palette.onYellow, Offset(w * 0.5f, h * 0.36f), Offset(w * 0.5f, h * 0.63f), strokeWidth = maxOf(1.5f, w * 0.11f), cap = StrokeCap.Round)
                drawCircle(palette.onYellow, radius = maxOf(1f, w * 0.06f), center = Offset(w * 0.5f, h * 0.77f))
            }
            BauspielSignKind.Failed -> {
                drawRoundRect(palette.red, cornerRadius = androidx.compose.ui.geometry.CornerRadius(w * 0.15f))
                val pad = w * 0.28f
                drawLine(palette.page, Offset(pad, pad), Offset(w - pad, h - pad), strokeWidth = w * 0.14f, cap = StrokeCap.Round)
                drawLine(palette.page, Offset(w - pad, pad), Offset(pad, h - pad), strokeWidth = w * 0.14f, cap = StrokeCap.Round)
            }
        }
    }
}

enum class BauspielProgressTone { Working, Waiting, Done, Failed, Idle }

@Composable
fun BauspielProgressBlocks(
    fraction: Float,
    tone: BauspielProgressTone = BauspielProgressTone.Working,
    modifier: Modifier = Modifier,
) {
    val palette = LocalBauspielPalette.current
    val fill = when (tone) {
        BauspielProgressTone.Working -> palette.blue
        BauspielProgressTone.Waiting -> palette.yellow
        BauspielProgressTone.Done -> palette.green
        BauspielProgressTone.Failed -> palette.red
        BauspielProgressTone.Idle -> palette.grey
    }
    Row(modifier = modifier, horizontalArrangement = Arrangement.spacedBy(Bauspiel.Size.progressGap)) {
        for (i in 0 until 10) {
            val part = (fraction * 10f - i).coerceIn(0f, 1f)
            Box(
                Modifier
                    .size(14.dp)
                    .clip(RoundedCornerShape(Bauspiel.Radius.block))
                    .background(palette.soft3)
            ) {
                if (part > 0f) {
                    Box(
                        Modifier
                            .fillMaxHeight()
                            .fillMaxWidth(part)
                            .background(fill)
                    )
                }
            }
        }
    }
}

@Composable
fun BauspielCard(
    modifier: Modifier = Modifier,
    stroke: Color? = null,
    fill: Color? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val palette = LocalBauspielPalette.current
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(Bauspiel.Radius.large),
        color = fill ?: palette.soft,
        border = stroke?.let { BorderStroke(Bauspiel.Line.contrastEdge, it) },
        tonalElevation = 0.dp,
        shadowElevation = 0.dp,
    ) {
        Column(Modifier.padding(16.dp), content = content)
    }
}

@Composable
fun BauspielInkButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    val palette = LocalBauspielPalette.current
    Button(
        onClick = onClick,
        enabled = enabled,
        shape = RoundedCornerShape(Bauspiel.Radius.block),
        colors = ButtonDefaults.buttonColors(
            containerColor = palette.ink,
            contentColor = palette.onInk,
            disabledContainerColor = palette.soft2,
            disabledContentColor = palette.grey,
        ),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 10.dp),
        modifier = modifier.heightIn(min = Bauspiel.Size.control),
    ) {
        Text(text, fontFamily = GeologicaBauspielFamily, fontWeight = FontWeight.Bold, fontSize = 15.sp)
    }
}

@Composable
fun BauspielSoftButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    val palette = LocalBauspielPalette.current
    Button(
        onClick = onClick,
        enabled = enabled,
        shape = RoundedCornerShape(Bauspiel.Radius.block),
        colors = ButtonDefaults.buttonColors(
            containerColor = palette.page,
            contentColor = palette.ink,
            disabledContainerColor = palette.soft,
            disabledContentColor = palette.grey,
        ),
        border = BorderStroke(Bauspiel.Line.contrastEdge, palette.edge),
        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 10.dp),
        modifier = modifier.heightIn(min = Bauspiel.Size.control),
    ) {
        Text(text, fontFamily = GeologicaBauspielFamily, fontWeight = FontWeight.Bold, fontSize = 15.sp)
    }
}

@Composable
fun BauspielQuietButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    val palette = LocalBauspielPalette.current
    TextButton(
        onClick = onClick,
        enabled = enabled,
        shape = RoundedCornerShape(Bauspiel.Radius.block),
        colors = ButtonDefaults.textButtonColors(contentColor = palette.ink),
        modifier = modifier.heightIn(min = Bauspiel.Size.control),
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(text, fontFamily = GeologicaBauspielFamily, fontWeight = FontWeight.Bold, fontSize = 15.sp)
            Box(Modifier.width(48.dp).height(2.dp).background(if (enabled) palette.ink else palette.grey))
        }
    }
}

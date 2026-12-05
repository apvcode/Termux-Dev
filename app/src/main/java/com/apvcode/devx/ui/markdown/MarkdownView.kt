package com.apvcode.devx.ui.markdown

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import kotlinx.coroutines.flow.collectLatest
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.apvcode.devx.ui.chat.CodeView
import com.apvcode.devx.ui.theme.DevxColors
import com.apvcode.devx.ui.theme.DevxType
import android.os.SystemClock
import androidx.compose.runtime.CompositionLocalProvider

/** The fading edge is wider the faster the writing goes, so that it never turns into a jump: between these widths, in characters. */
private const val FADE_MIN = 14f
private const val FADE_CHARS = 64

/** How wide the fading edge is right now (set by the pace of the writing, read by the drawing of every paragraph). */
private val LocalRevealFade = androidx.compose.runtime.compositionLocalOf { androidx.compose.runtime.mutableFloatStateOf(FADE_MIN) }

/**
 * Markdown the way a chat needs it: headings, lists (nested, numbered), quotes, tables, code,
 * links, strikethrough, and LaTeX formulas as pictures.
 *
 * With [animate] the text is revealed from the start and keeps chasing the text while it grows
 * (a streamed answer): the edge fades in and the layout never jumps, because the hidden
 * characters are already laid out. Code, tables and formulas appear whole when their turn comes.
 */
/** A block with the list of formulas it was read together with (each piece of the text has its own). */
private class Placed(val block: Md, val math: List<MathSpan>)

@Composable
fun MarkdownText(rawMarkdown: String, modifier: Modifier = Modifier, animate: Boolean = false) {
    // A citation the assistant wrote, [[file, p. 3]], becomes a link that opens the source.
    val markdown = remember(rawMarkdown) { Citations.rewrite(rawMarkdown) }
    val smooth = remember { animate }
    // The text is read in pieces; the pieces that are finished are read once and kept, so that only the end of an answer that
    // is still being written is read again with every update.
    val kept = remember { HashMap<String, MarkdownDoc>() }
    val placed = remember(markdown) {
        val pieces = MarkdownSegments.split(markdown)
        val docs = pieces.map { kept.getOrPut(it) { MarkdownParser.parse(it) } }
        kept.keys.retainAll(pieces.toSet())
        docs.flatMap { d -> d.blocks.map { Placed(it, d.math) } }
    }
    // Where each block begins in the running count of characters.
    val offsets = remember(placed) {
        var at = 0
        IntArray(placed.size).also { out -> placed.forEachIndexed { i, p -> out[i] = at; at += p.block.revealLength() } }
    }
    val total = remember(placed) { placed.sumOf { it.block.revealLength() } + FADE_CHARS }
    val reveal = remember { Animatable(if (smooth) 0f else total.toFloat()) }
    val goal = androidx.compose.runtime.rememberUpdatedState(total)
    val fade = remember { androidx.compose.runtime.mutableFloatStateOf(FADE_MIN) }
    LaunchedEffect(smooth) {
        if (!smooth) return@LaunchedEffect
        // One steady pace, frame by frame. It is kept across the arrival of new text (the loop below is restarted for every piece, but the
        // speed and the time of the last frame are not), so no frame is lost and the speed never starts over. The writing trails the
        // text by a short while, however fast the text comes (see [RevealPace]); the faster it goes, the wider the fading edge.
        var lastGrowth = SystemClock.uptimeMillis()
        var lastFrame = 0L
        var speed = RevealPace.MIN_CPS
        androidx.compose.runtime.snapshotFlow { goal.value }.collectLatest { target ->
            lastGrowth = SystemClock.uptimeMillis()
            while (reveal.value < target) {
                val now = androidx.compose.runtime.withFrameNanos { it }
                val dt = if (lastFrame == 0L) 0f else ((now - lastFrame) / 1_000_000_000f).coerceIn(0f, 0.05f)
                lastFrame = now
                val behind = target - reveal.value
                val growing = SystemClock.uptimeMillis() - lastGrowth < 400
                speed = RevealPace.next(speed, behind, growing, dt)
                fade.floatValue += ((speed * 0.16f).coerceIn(FADE_MIN, FADE_CHARS.toFloat()) - fade.floatValue) * 0.15f
                reveal.snapTo(minOf(target.toFloat(), reveal.value + speed * dt))
            }
            // Caught up: the next piece of text starts from the slowest pace, and its first frame only sets the clock.
            speed = RevealPace.MIN_CPS
            lastFrame = 0L
        }
    }
    LaunchedEffect(total) { if (!smooth) reveal.snapTo(total.toFloat()) }
    // The count of blocks that have begun to show: the layout is rebuilt only when a new block starts, not with every
    // character. The edge inside a block moves in the drawing (see [revealing]), so it costs no new layout.
    val begun by remember(placed) { derivedStateOf { val v = reveal.value.toInt(); offsets.count { it < v } } }

    CompositionLocalProvider(LocalRevealFade provides fade) {
    Column(modifier.fillMaxWidth()) {
        var previous: Md? = null
        placed.forEachIndexed { i, item ->
            val block = item.block
            if (i < begun) {
                val gap = when {
                    previous == null -> 0.dp
                    previous is Md.Item && block is Md.Item -> 5.dp
                    else -> 12.dp
                }
                val start = offsets[i]
                val end = start + block.revealLength() + FADE_CHARS
                androidx.compose.runtime.key(i) {
                    val endState = rememberUpdatedState(end)
                    // A block that has been shown whole stops following the animation: otherwise every paragraph of a long
                    // answer would be drawn again with every frame, and the longer the answer the worse it would lag.
                    val finished by remember { derivedStateOf { reveal.value >= endState.value } }
                    val follow: () -> Float = if (finished) ALL else { { reveal.value - start } }
                    Box(Modifier.padding(top = gap)) { BlockView(block, item.math, follow) }
                }
            }
            previous = block
        }
    }
    }
}

/** A block that is shown whole: how far its reveal has gone is so large that nothing is hidden. */
private val ALL: () -> Float = { Float.MAX_VALUE / 2 }

@Composable
private fun BlockView(block: Md, math: List<MathSpan>, local: () -> Float) {
    when (block) {
        is Md.Para -> RichText(block.rich, math, DevxType.Reply, local)
        is Md.Head -> RichText(block.rich, math, headingStyle(block.level), local)
        is Md.Item -> Row(Modifier.padding(start = (block.depth * 22).dp)) {
            Text(
                block.marker,
                style = DevxType.Reply,
                color = DevxColors.TextSecondary,
                modifier = Modifier.width(if (block.marker.length > 2) 34.dp else 24.dp),
            )
            RichText(block.rich, math, DevxType.Reply, local, Modifier.weight(1f))
        }
        is Md.Quote -> Row(Modifier.height(IntrinsicSize.Min)) {
            Box(Modifier.width(3.dp).fillMaxHeight().background(DevxColors.Outline, RoundedCornerShape(2.dp)))
            Column(Modifier.padding(start = 14.dp)) {
                block.blocks.forEachIndexed { i, inner ->
                    Box(Modifier.padding(top = if (i == 0) 0.dp else 8.dp)) { BlockView(inner, math, ALL) }
                }
            }
        }
        is Md.CodeBlock -> CodeView(block.language, block.code)
        is Md.Table -> TableView(block, math)
        is Md.MathBlock -> MathBlockView(block.math)
        Md.Rule -> HorizontalDivider(color = DevxColors.Outline, thickness = 1.dp, modifier = Modifier.padding(vertical = 6.dp))
    }
}

private fun headingStyle(level: Int): TextStyle = DevxType.Reply.copy(
    fontWeight = FontWeight.SemiBold,
    fontSize = when (level) { 1 -> 26.sp; 2 -> 22.sp; 3 -> 19.sp; else -> 17.sp },
    lineHeight = when (level) { 1 -> 32.sp; 2 -> 28.sp; 3 -> 25.sp; else -> 24.sp },
)

/** Text with formulas in it: each formula is a picture sitting in the line. */
@Composable
private fun RichText(rich: Rich, math: List<MathSpan>, style: TextStyle, local: () -> Float, modifier: Modifier = Modifier) {
    val density = LocalDensity.current
    val textPrimary = DevxColors.TextPrimary
    val color = textPrimary.toArgb()
    val light = DevxColors.palette.light
    val accent = DevxColors.Accent
    val cardColor = DevxColors.Card
    val cardInnerColor = DevxColors.CardInner
    val outlineColor = DevxColors.Outline
    val textMeasurer = rememberTextMeasurer()
    val inline = remember(rich, density.density, color, light, accent, outlineColor) {
        val px = with(density) { style.fontSize.toPx() }
        buildMap {
            rich.mathIds.distinct().forEach { id -> put("m$id", inlineMath(math[id], px, density, color)) }
            rich.rubies.forEach { ruby ->
                put(ruby.id, inlineRuby(ruby, style, density, textMeasurer, light, accent, textPrimary))
            }
            rich.swatches.forEach { sw ->
                put(sw.id, inlineSwatch(sw, outlineColor))
            }
        }
    }
    val holder = remember { LayoutHolder() }
    val length = rich.text.length
    val fade = LocalRevealFade.current
    val text = remember(rich, accent, light, textPrimary) { withInlineStyles(rich.text, accent, light, textPrimary) }
    val codeRanges = remember(rich) { rich.text.getStringAnnotations(CODE_TAG, 0, length).map { it.start until it.end } }
    val decorSpans = remember(rich) {
        rich.text.getStringAnnotations(DECOR_TAG, 0, length).mapNotNull { ann ->
            if (ann.end <= ann.start) null else decodeDecor(ann.item, ann.start until ann.end)
        }
    }
    val hasInteractive = remember(decorSpans) {
        decorSpans.any { it.kind == DecorKind.SPOILER || it.kind == DecorKind.BLANK }
    }
    val revealedSpoilers = remember(rich) { mutableStateMapOf<Int, Boolean>() }
    val chipRadius = with(density) { 5.dp.toPx() }

    var m = modifier
    if (codeRanges.isNotEmpty()) {
        m = m.codeChips(codeRanges, accent.copy(alpha = 0.14f), chipRadius, local, holder)
    }
    if (decorSpans.any { it.kind == DecorKind.HIGHLIGHT || it.kind == DecorKind.BADGE || it.kind == DecorKind.KBD }) {
        m = m.decorBackground(decorSpans, light, accent, textPrimary, cardInnerColor, outlineColor, local, holder)
    }
    m = m.revealing(length, { fade.floatValue }, local, holder)
    if (decorSpans.any { it.kind != DecorKind.HIGHLIGHT && it.kind != DecorKind.BADGE && it.kind != DecorKind.KBD }) {
        m = m.decorForeground(decorSpans, revealedSpoilers, light, accent, textPrimary, cardColor, cardInnerColor, outlineColor, local, holder)
    }
    if (hasInteractive) {
        m = m.pointerInput(decorSpans) {
            awaitEachGesture {
                awaitFirstDown(requireUnconsumed = false)
                val up = waitForUpOrCancellation() ?: return@awaitEachGesture
                val layout = holder.layout ?: return@awaitEachGesture
                val pos = layout.getOffsetForPosition(up.position)
                val hit = decorSpans.firstOrNull {
                    (it.kind == DecorKind.SPOILER || it.kind == DecorKind.BLANK) && pos in it.range
                }
                if (hit != null) {
                    up.consume()
                    revealedSpoilers[hit.id] = !(revealedSpoilers[hit.id] ?: false)
                }
            }
        }
    }

    Text(
        text, style = style, color = textPrimary, inlineContent = inline,
        onTextLayout = { holder.layout = it },
        modifier = m,
    )
}

private fun inlineRuby(
    ruby: RubySpan,
    style: TextStyle,
    density: Density,
    measurer: TextMeasurer,
    light: Boolean,
    accent: Color,
    textPrimary: Color,
): InlineTextContent {
    val noteStyle = DevxType.Caption.copy(fontSize = 10.sp, lineHeight = 12.sp, fontWeight = FontWeight.Medium)
    val wordMeasured = measurer.measure(ruby.word, style = style)
    val noteMeasured = measurer.measure(ruby.note, style = noteStyle)
    val padPx = with(density) { 4.dp.toPx() }
    val w = with(density) { (maxOf(wordMeasured.size.width, noteMeasured.size.width) + padPx).toSp() }
    val h = with(density) { (wordMeasured.size.height + noteMeasured.size.height + 2.dp.toPx()).toSp() }
    val noteColor = decorColor(ruby.colorKey, light, accent, textPrimary.copy(alpha = 0.72f))
    return InlineTextContent(Placeholder(w, h, PlaceholderVerticalAlign.TextBottom)) {
        Column(
            Modifier.fillMaxSize(),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Bottom,
        ) {
            Text(ruby.note, style = noteStyle, color = noteColor, maxLines = 1, softWrap = false, overflow = TextOverflow.Clip)
            Text(ruby.word, style = style, color = textPrimary, maxLines = 1, softWrap = false)
        }
    }
}

private fun inlineSwatch(sw: SwatchSpan, outlineColor: Color): InlineTextContent =
    InlineTextContent(Placeholder(12.sp, 12.sp, PlaceholderVerticalAlign.TextCenter)) {
        Box(
            Modifier
                .fillMaxSize()
                .padding(0.5.dp)
                .clip(CircleShape)
                .background(Color(sw.colorArgb))
                .border(BorderStroke(1.dp, outlineColor.copy(alpha = 0.8f)), CircleShape),
        )
    }

/** Inline code and inline semantic text colours (`<c>`, `<badge>`, `<acc>`), following the active theme. */
private fun withInlineStyles(source: AnnotatedString, accent: Color, light: Boolean, textPrimary: Color): AnnotatedString {
    val codeMarks = source.getStringAnnotations(CODE_TAG, 0, source.length)
    val colorMarks = source.getStringAnnotations(COLOR_TAG, 0, source.length)
    if (codeMarks.isEmpty() && colorMarks.isEmpty()) return source
    val codeLook = SpanStyle(color = accent, fontSize = 0.92f.em)
    return buildAnnotatedString {
        append(source)
        codeMarks.forEach { addStyle(codeLook, it.start, it.end) }
        colorMarks.forEach { ann ->
            addStyle(SpanStyle(color = decorColor(ann.item, light, accent, textPrimary)), ann.start, ann.end)
        }
    }
}

/** Highlight markers, pill badges, and 3D keyboard keycaps drawn cleanly behind each line segment. */
private fun Modifier.decorBackground(
    spans: List<DecorSpan>,
    light: Boolean,
    accent: Color,
    textPrimary: Color,
    cardInner: Color,
    outlineColor: Color,
    shown: () -> Float,
    holder: LayoutHolder,
): Modifier = drawBehind {
    val layout = holder.layout ?: return@drawBehind
    val textLen = layout.layoutInput.text.length
    val limit = shown()
    val visLimit = if (limit >= textLen) textLen else limit.toInt()
    val radius = 5.dp.toPx()
    val borderStroke = 1.dp.toPx()

    for (span in spans) {
        if (span.kind != DecorKind.HIGHLIGHT && span.kind != DecorKind.BADGE && span.kind != DecorKind.KBD) continue
        val r = span.range
        if (r.last < r.first || r.first >= visLimit || r.last >= textLen) continue
        val base = decorColor(span.colorKey, light, accent, textPrimary)
        val fill = base.copy(alpha = if (span.kind == DecorKind.HIGHLIGHT) (if (light) 0.26f else 0.24f) else (if (light) 0.14f else 0.18f))
        val border = base.copy(alpha = if (light) 0.35f else 0.40f)

        for (line in layout.getLineForOffset(r.first)..layout.getLineForOffset(r.last)) {
            val from = maxOf(r.first, layout.getLineStart(line))
            val to = minOf(r.last + 1, visLimit, layout.getLineEnd(line, visibleEnd = true))
            if (to <= from) continue
            val left = layout.getHorizontalPosition(from, true)
            val right = layout.getHorizontalPosition(to, true)
            val top = layout.getLineTop(line)
            val bottom = layout.getLineBottom(line)
            val inset = (bottom - top) * (if (span.kind == DecorKind.KBD) 0.08f else 0.10f)
            val rectTopLeft = Offset(minOf(left, right), top + inset)
            val rectSize = Size(kotlin.math.abs(right - left), (bottom - top - 2 * inset).coerceAtLeast(1f))
            if (span.kind == DecorKind.KBD) {
                val lip = 2.dp.toPx()
                val kbdRadius = 6.dp.toPx()
                drawRoundRect(
                    outlineColor.copy(alpha = if (light) 0.55f else 0.9f),
                    Offset(rectTopLeft.x, rectTopLeft.y + lip),
                    rectSize,
                    CornerRadius(kbdRadius, kbdRadius),
                )
                drawRoundRect(cardInner, rectTopLeft, rectSize, CornerRadius(kbdRadius, kbdRadius))
                drawRoundRect(
                    outlineColor.copy(alpha = 0.85f),
                    rectTopLeft,
                    rectSize,
                    CornerRadius(kbdRadius, kbdRadius),
                    style = Stroke(width = borderStroke),
                )
            } else {
                drawRoundRect(fill, rectTopLeft, rectSize, CornerRadius(radius, radius))
                if (span.kind == DecorKind.BADGE) {
                    drawRoundRect(border, rectTopLeft, rectSize, CornerRadius(radius, radius), style = Stroke(width = borderStroke))
                }
            }
        }
    }
}

/** Syntax underlines (solid, double, dashed, dash-dot, wavy), fill-in-the-blanks, and interactive spoiler covers drawn over text. */
private fun Modifier.decorForeground(
    spans: List<DecorSpan>,
    revealedSpoilers: Map<Int, Boolean>,
    light: Boolean,
    accent: Color,
    textPrimary: Color,
    cardColor: Color,
    cardInner: Color,
    outlineColor: Color,
    shown: () -> Float,
    holder: LayoutHolder,
): Modifier = drawWithContent {
    drawContent()
    val layout = holder.layout ?: return@drawWithContent
    val textLen = layout.layoutInput.text.length
    val limit = shown()
    val visLimit = if (limit >= textLen) textLen else limit.toInt()
    val strokeW = 1.6.dp.toPx()
    val doubleStrokeW = 1.25.dp.toPx()
    val dashedEffect = PathEffect.dashPathEffect(floatArrayOf(5.dp.toPx(), 3.5.dp.toPx()), 0f)
    val dashDotEffect = PathEffect.dashPathEffect(floatArrayOf(7.dp.toPx(), 3.dp.toPx(), 1.8.dp.toPx(), 3.dp.toPx()), 0f)
    val spoilerRadius = 6.dp.toPx()

    for (span in spans) {
        if (span.kind == DecorKind.HIGHLIGHT || span.kind == DecorKind.BADGE || span.kind == DecorKind.KBD) continue
        if (span.kind == DecorKind.SPOILER && revealedSpoilers[span.id] == true) continue
        val r = span.range
        if (r.last < r.first || r.first >= visLimit || r.last >= textLen) continue
        val ink = decorColor(span.colorKey, light, accent, textPrimary)

        for (line in layout.getLineForOffset(r.first)..layout.getLineForOffset(r.last)) {
            val from = maxOf(r.first, layout.getLineStart(line))
            val to = minOf(r.last + 1, visLimit, layout.getLineEnd(line, visibleEnd = true))
            if (to <= from) continue
            val left = minOf(layout.getHorizontalPosition(from, true), layout.getHorizontalPosition(to, true))
            val right = maxOf(layout.getHorizontalPosition(from, true), layout.getHorizontalPosition(to, true))
            if (right - left <= 1f) continue
            val top = layout.getLineTop(line)
            val bottom = layout.getLineBottom(line)
            val baseline = layout.getLineBaseline(line)

            when (span.kind) {
                DecorKind.UNDERLINE_SOLID -> {
                    val y = (baseline + 2.2.dp.toPx()).coerceAtMost(bottom - 0.8.dp.toPx())
                    drawLine(ink, Offset(left, y), Offset(right, y), strokeWidth = strokeW, cap = StrokeCap.Round)
                }
                DecorKind.UNDERLINE_DOUBLE -> {
                    val y1 = (baseline + 1.0.dp.toPx()).coerceAtMost(bottom - 3.2.dp.toPx())
                    val y2 = (y1 + 2.5.dp.toPx()).coerceAtMost(bottom - 0.5.dp.toPx())
                    drawLine(ink, Offset(left, y1), Offset(right, y1), strokeWidth = doubleStrokeW, cap = StrokeCap.Round)
                    drawLine(ink, Offset(left, y2), Offset(right, y2), strokeWidth = doubleStrokeW, cap = StrokeCap.Round)
                }
                DecorKind.UNDERLINE_DASHED -> {
                    val y = (baseline + 2.2.dp.toPx()).coerceAtMost(bottom - 0.8.dp.toPx())
                    drawLine(ink, Offset(left, y), Offset(right, y), strokeWidth = strokeW, cap = StrokeCap.Round, pathEffect = dashedEffect)
                }
                DecorKind.UNDERLINE_DASHDOT -> {
                    val y = (baseline + 2.2.dp.toPx()).coerceAtMost(bottom - 0.8.dp.toPx())
                    drawLine(ink, Offset(left, y), Offset(right, y), strokeWidth = strokeW, cap = StrokeCap.Round, pathEffect = dashDotEffect)
                }
                DecorKind.UNDERLINE_WAVY -> {
                    val wy = (baseline + 2.2.dp.toPx()).coerceAtMost(bottom - 1.5.dp.toPx())
                    val amp = 1.35.dp.toPx()
                    val halfWave = 3.2.dp.toPx()
                    val path = Path().apply {
                        moveTo(left, wy)
                        var x = left
                        var up = true
                        while (x < right) {
                            val next = minOf(x + halfWave, right)
                            val mid = (x + next) * 0.5f
                            val scale = (next - x) / halfWave
                            quadraticTo(mid, wy + (if (up) -amp else amp) * scale, next, wy)
                            x = next
                            up = !up
                        }
                    }
                    drawPath(path, ink, style = Stroke(width = 1.4.dp.toPx(), cap = StrokeCap.Round))
                }
                DecorKind.BLANK -> {
                    val y = (baseline + 2.2.dp.toPx()).coerceAtMost(bottom - 0.8.dp.toPx())
                    if (revealedSpoilers[span.id] != true) {
                        val inset = (bottom - top) * 0.08f
                        val boxTop = top + inset
                        val boxH = (bottom - top - 2 * inset).coerceAtLeast(4f)
                        drawRoundRect(
                            cardInner,
                            Offset(left - 1.dp.toPx(), boxTop),
                            Size(right - left + 2.dp.toPx(), boxH),
                            CornerRadius(4.dp.toPx(), 4.dp.toPx()),
                        )
                        drawLine(accent, Offset(left, y), Offset(right, y), strokeWidth = 1.8.dp.toPx(), cap = StrokeCap.Round)
                    } else {
                        drawLine(ink.copy(alpha = 0.7f), Offset(left, y), Offset(right, y), strokeWidth = 1.4.dp.toPx(), cap = StrokeCap.Round)
                    }
                }
                DecorKind.SPOILER -> {
                    val inset = (bottom - top) * 0.08f
                    val boxTop = top + inset
                    val boxH = (bottom - top - 2 * inset).coerceAtLeast(4f)
                    val tl = Offset(left - 1.dp.toPx(), boxTop)
                    val sz = Size(right - left + 2.dp.toPx(), boxH)
                    drawRoundRect(cardColor, tl, sz, CornerRadius(spoilerRadius, spoilerRadius))
                    drawRoundRect(outlineColor.copy(alpha = 0.7f), tl, sz, CornerRadius(spoilerRadius, spoilerRadius), style = Stroke(width = 1.dp.toPx()))
                    // Subtle noise dots so the covered word clearly looks interactive/tap-to-reveal.
                    val dotColor = textPrimary.copy(alpha = 0.24f)
                    val step = 5.5.dp.toPx()
                    val dotR = 0.85.dp.toPx()
                    var dx = tl.x + step * 0.7f
                    var rowIdx = 0
                    while (dx < tl.x + sz.width - step * 0.5f) {
                        val dy = boxTop + boxH * (if (rowIdx % 2 == 0) 0.38f else 0.64f)
                        drawCircle(dotColor, dotR, Offset(dx, dy))
                        dx += step
                        rowIdx++
                    }
                }
                else -> Unit
            }
        }
    }
}

/** Rounded chips behind the inline code: one piece for each line the code runs over; those not yet revealed are not drawn. */
private fun Modifier.codeChips(ranges: List<IntRange>, color: Color, radius: Float, shown: () -> Float, holder: LayoutHolder): Modifier = drawBehind {
    val layout = holder.layout ?: return@drawBehind
    val limit = shown()
    for (r in ranges) {
        if (r.last < r.first || r.first >= limit || r.last >= layout.layoutInput.text.length) continue
        for (line in layout.getLineForOffset(r.first)..layout.getLineForOffset(r.last)) {
            val from = maxOf(r.first, layout.getLineStart(line))
            val to = minOf(r.last + 1, layout.getLineEnd(line, visibleEnd = true))
            if (to <= from) continue
            val left = layout.getHorizontalPosition(from, true)
            val right = layout.getHorizontalPosition(to, true)
            val top = layout.getLineTop(line)
            val bottom = layout.getLineBottom(line)
            val inset = (bottom - top) * 0.12f
            drawRoundRect(color, Offset(minOf(left, right), top + inset), Size(kotlin.math.abs(right - left), bottom - top - 2 * inset), CornerRadius(radius, radius))
        }
    }
}

/** The last layout of a text, kept for the drawing (it is not state: the drawing reads it, nothing is rebuilt for it). */
private class LayoutHolder { var layout: TextLayoutResult? = null }

/**
 * Shows the first [shown] characters of a text that is already laid out, with the last few fading in: the lines above the
 * edge are drawn whole, the line of the edge is drawn through a mask that fades to nothing at the edge, the rest is not
 * drawn. Only the drawing changes from frame to frame; the text is not rebuilt and not laid out again.
 */
private fun Modifier.revealing(length: Int, fade: () -> Float, shown: () -> Float, holder: LayoutHolder): Modifier =
    if (shown === ALL) this else revealingDraw(length, fade, shown, holder)

private fun Modifier.revealingDraw(length: Int, fadeWidth: () -> Float, shown: () -> Float, holder: LayoutHolder): Modifier = drawWithContent {
    val s = shown()
    val fadeChars = fadeWidth()
    val layout = holder.layout
    if (s >= length + fadeChars || length == 0 || (layout != null && layout.layoutInput.layoutDirection == LayoutDirection.Rtl)) {
        drawContent()
        return@drawWithContent
    }
    if (layout == null || s <= 0f) return@drawWithContent

    fun lineOf(at: Float) = layout.getLineForOffset(at.toInt().coerceIn(0, length))
    // Where a character offset (with a fraction) falls on its line, from the left of the text.
    fun xAt(at: Float): Float {
        val whole = at.toInt().coerceIn(0, length)
        val line = layout.getLineForOffset(whole)
        val x0 = layout.getHorizontalPosition(whole, true)
        if (whole >= length) return x0
        val next = layout.getLineForOffset(whole + 1)
        val x1 = if (next == line) layout.getHorizontalPosition(whole + 1, true) else layout.getLineRight(line)
        return x0 + (x1 - x0) * (at - whole)
    }

    val edge = s.coerceIn(0f, length.toFloat())
    val oldEdge = (s - fadeChars).coerceIn(0f, length.toFloat())
    val line = lineOf(edge)
    val top = layout.getLineTop(line)
    val bottom = layout.getLineBottom(line)
    val xs = xAt(edge)
    // The fade covers the last few characters; when they sit on the line before, this line starts from its left.
    val xo = if (lineOf(oldEdge) == line) xAt(oldEdge) else layout.getLineLeft(line)
    val fadeFrom = minOf(xo, xs).coerceAtLeast(0f)

    // Everything down to the end of the line of the edge is drawn; what comes after is not. On that line the part to the right of
    // the edge is covered with the background colour and the fade is a gradient of it: no offscreen layer is needed (on a phone
    // each of those costs a whole extra pass of the graphics chip, with every frame).
    val bg = DevxColors.Bg
    clipRect(0f, 0f, size.width, bottom) { this@drawWithContent.drawContent() }
    val w = size.width.coerceAtLeast(1f)
    drawRect(
        brush = Brush.horizontalGradient(
            0f to bg.copy(alpha = 0f),
            (fadeFrom / w).coerceIn(0f, 1f) to bg.copy(alpha = 0f),
            (xs / w).coerceIn(0f, 1f) to bg,
            1f to bg,
            startX = 0f, endX = size.width,
        ),
        topLeft = Offset(0f, top),
        size = Size(size.width, bottom - top),
    )
}

private fun inlineMath(span: MathSpan, fontPx: Float, density: Density, color: Int): InlineTextContent {
    val rendered = MathRenderer.render(span.latex, fontPx, color)
    // A formula that cannot be drawn is read as words, not as a backslash soup: "сила = масса × ускорение".
    val words = if (rendered == null) MathClean.plain(span.latex) else ""
    val width = rendered?.let { with(density) { it.width.toSp() } } ?: (words.length.coerceAtLeast(3) * 8).sp
    val height = rendered?.let { with(density) { it.height.toSp() } } ?: 22.sp
    val fallbackSize = with(density) { fontPx.toSp() }
    return InlineTextContent(Placeholder(width, height, PlaceholderVerticalAlign.TextCenter)) {
        if (rendered != null) {
            Image(rendered.bitmap, span.latex, Modifier.fillMaxSize())
        } else {
            Text(words, style = DevxType.Reply.copy(fontSize = fallbackSize), color = DevxColors.TextPrimary, maxLines = 1)
        }
    }
}

/**
 * A formula on a line of its own. Wide formulas shrink slightly first (down to 0.78×) and scroll horizontally if still wider
 * than the screen so they stay readable. A formula the renderer cannot draw is shown as readable text inside the same frame.
 */
@Composable
private fun MathBlockView(span: MathSpan) {
    val density = LocalDensity.current
    val color = DevxColors.TextPrimary.toArgb()
    val px = with(density) { 22.sp.toPx() }
    val rendered = remember(span.latex, px, color) { MathRenderer.render(span.latex, px, color) }
    val shape = RoundedCornerShape(14.dp)
    val frame = Modifier.fillMaxWidth().clip(shape).background(DevxColors.CardInner.copy(alpha = 0.55f)).padding(horizontal = 12.dp, vertical = 10.dp)
    if (rendered != null) {
        BoxWithConstraints(frame, contentAlignment = Alignment.Center) {
            val natural = with(density) { rendered.width.toDp() }
            val naturalHeight = with(density) { rendered.height.toDp() }
            // Smaller only down to a readable minimum; anything wider scrolls cleanly sideways.
            val scale = if (natural > maxWidth) (maxWidth / natural).coerceAtLeast(0.78f) else 1f
            val drawnW = natural * scale
            val drawnH = naturalHeight * scale
            if (drawnW > maxWidth) {
                Box(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())) {
                    Image(
                        rendered.bitmap,
                        span.latex,
                        contentScale = ContentScale.FillBounds,
                        modifier = Modifier.size(drawnW, drawnH),
                    )
                }
            } else {
                Image(
                    rendered.bitmap,
                    span.latex,
                    contentScale = ContentScale.FillBounds,
                    modifier = Modifier.size(drawnW, drawnH),
                )
            }
        }
    } else {
        // No picture: the formula as text that can be selected and copied, in a frame of its own.
        Column(frame, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            SelectionContainer {
                Text(MathClean.plain(span.latex), style = DevxType.Mono.copy(fontSize = 15.sp, lineHeight = 22.sp), color = DevxColors.TextPrimary)
            }
        }
    }
}

@Composable
private fun TableView(table: Md.Table, math: List<MathSpan>) {
    val columns = maxOf(table.header.size, table.rows.maxOfOrNull { it.size } ?: 0)
    val widths = remember(table) {
        (0 until columns).map { c ->
            val longest = (listOf(table.header) + table.rows).maxOf { row -> row.getOrNull(c)?.rich?.text?.length ?: 0 }
            (longest * 9 + 32).coerceIn(96, 260).dp
        }
    }
    val shape = RoundedCornerShape(14.dp)
    BoxWithConstraints(Modifier.fillMaxWidth().clip(shape).border(1.dp, DevxColors.Outline, shape)) {
        // A narrow table is stretched to the full width; a wide one scrolls sideways.
        val extra = ((maxWidth - widths.fold(0.dp) { sum, w -> sum + w }) / columns).coerceAtLeast(0.dp)
        val fitted = widths.map { it + extra }
        Column(Modifier.horizontalScroll(rememberScrollState())) {
            val all = (if (table.header.isNotEmpty()) listOf(table.header) else emptyList()) + table.rows
            all.forEachIndexed { r, cells ->
                Row(Modifier.background(if (r == 0 && table.header.isNotEmpty()) DevxColors.Card else Color.Transparent)) {
                    (0 until columns).forEach { c ->
                        val cell = cells.getOrNull(c)
                        Box(Modifier.width(fitted[c]).padding(horizontal = 12.dp, vertical = 10.dp)) {
                            if (cell != null) {
                                val style = DevxType.Body.copy(
                                    textAlign = cell.align,
                                    fontWeight = if (r == 0 && table.header.isNotEmpty()) FontWeight.Medium else FontWeight.Normal,
                                )
                                RichText(cell.rich, math, style, ALL, Modifier.fillMaxWidth())
                            }
                        }
                    }
                }
                if (r < all.lastIndex) HorizontalDivider(color = DevxColors.Outline, thickness = 0.5.dp)
            }
        }
    }
}

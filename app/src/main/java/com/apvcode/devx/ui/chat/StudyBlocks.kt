package com.apvcode.devx.ui.chat

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.apvcode.devx.ui.components.pressable
import com.apvcode.devx.ui.markdown.MarkdownText
import com.apvcode.devx.ui.markdown.decorColor
import com.apvcode.devx.ui.theme.DevxColors
import com.apvcode.devx.ui.theme.DevxType
import org.json.JSONArray
import org.json.JSONObject

private val studyCardShape = RoundedCornerShape(22.dp)
private val CELL_W = 22.dp
private val CELL_H = 28.dp

private fun JSONObject.strOrNull(name: String): String? =
    if (has(name) && !isNull(name)) optString(name).takeIf { it.isNotBlank() } else null

@Composable
private fun StudyPill(text: String, onClick: () -> Unit) {
    Text(
        text,
        style = DevxType.Caption.copy(fontWeight = FontWeight.Medium),
        color = DevxColors.TextPrimary,
        modifier = Modifier
            .clip(RoundedCornerShape(50))
            .border(BorderStroke(1.dp, DevxColors.Outline), RoundedCornerShape(50))
            .pressable(scaleTo = 0.96f, haptic = false, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 8.dp),
    )
}

// ───────────────────────── column arithmetic & Russian long division ─────────────────────────

internal data class LongDivStep(
    val num: String,
    val sub: String,
    val col: Int,
    val rem: String,
    val bring: String,
)

internal data class LongDivSpec(
    val dividend: String,
    val divisor: String,
    val quotient: String,
    val steps: List<LongDivStep>,
    val remainder: String,
)

/**
 * Computes exact Russian school long-division ("уголок") steps for positive integers [dividend] ÷ [divisor].
 * Each step records the rightmost column index [LongDivStep.col] in [dividend] where its subtraction aligns.
 */
internal fun computeLongDivisionSteps(dividend: String, divisor: String): LongDivSpec? {
    val dd = dividend.trim()
    val dv = divisor.trim()
    if (dd.isEmpty() || dv.isEmpty() || !dd.all { it.isDigit() } || !dv.all { it.isDigit() }) return null
    val d = dv.toLongOrNull() ?: return null
    if (d <= 0L) return null
    val ddVal = dd.toLongOrNull()
    if (ddVal != null && ddVal < d) {
        return LongDivSpec(dd, dv, "0", emptyList(), ddVal.toString())
    }

    val quotient = StringBuilder()
    val rawSteps = ArrayList<LongDivStep>()
    var cur = 0L
    var started = false
    var i = 0
    while (i < dd.length) {
        cur = cur * 10L + (dd[i] - '0')
        if (!started) {
            if (cur >= d) {
                started = true
                val qDigit = cur / d
                val subVal = qDigit * d
                val remVal = cur - subVal
                quotient.append(qDigit)
                val stepNum = cur.toString()
                cur = remVal
                val bring = StringBuilder()
                // Bring down consecutive digits if multiple digits are needed or trailing zeros finish the dividend.
                var j = i + 1
                var peek = remVal
                while (j < dd.length) {
                    val nextDigit = dd[j] - '0'
                    peek = peek * 10L + nextDigit
                    bring.append(nextDigit)
                    if (peek >= d) break
                    quotient.append('0')
                    j++
                }
                rawSteps += LongDivStep(stepNum, subVal.toString(), i, remVal.toString(), bring.toString())
                if (j > i + 1 && peek < d) {
                    // Remaining digits formed a final number smaller than divisor.
                    cur = peek
                    i = dd.length
                    break
                }
                i++
            } else {
                i++
            }
        } else {
            if (cur >= d) {
                val qDigit = cur / d
                val subVal = qDigit * d
                val remVal = cur - subVal
                quotient.append(qDigit)
                val stepNum = cur.toString()
                cur = remVal
                val bring = StringBuilder()
                var j = i + 1
                var peek = remVal
                while (j < dd.length) {
                    val nextDigit = dd[j] - '0'
                    peek = peek * 10L + nextDigit
                    bring.append(nextDigit)
                    if (peek >= d) break
                    quotient.append('0')
                    j++
                }
                rawSteps += LongDivStep(stepNum, subVal.toString(), i, remVal.toString(), bring.toString())
                if (j > i + 1 && peek < d) {
                    cur = peek
                    i = dd.length
                    break
                }
                i++
            } else {
                i++
            }
        }
    }
    if (quotient.isEmpty()) quotient.append('0')
    return LongDivSpec(dd, dv, quotient.toString(), rawSteps, cur.toString())
}

private sealed interface ColumnSpec {
    val title: String?
    val note: String?

    class Arith(
        override val title: String?,
        override val note: String?,
        val op: String,
        val a: String,
        val b: String,
        val carries: String,
        val partials: List<String>,
        val result: String,
    ) : ColumnSpec

    class Division(
        override val title: String?,
        override val note: String?,
        val spec: LongDivSpec,
    ) : ColumnSpec
}

private fun parseColumnSpec(json: String): ColumnSpec? = runCatching {
    val o = JSONObject(json)
    val title = o.strOrNull("title")
    val note = o.strOrNull("note")
    val rawOp = o.optString("op", "+").trim().lowercase()
    if (rawOp == "/" || rawOp == "÷" || rawOp == "уголок" || rawOp == "div") {
        val dividend = o.optString("dividend", o.optString("a")).trim()
        val divisor = o.optString("divisor", o.optString("b")).trim()
        if (dividend.isEmpty() || divisor.isEmpty()) return null
        val customStepsArr = o.optJSONArray("steps")
        val spec = if (customStepsArr != null && customStepsArr.length() > 0) {
            val steps = (0 until customStepsArr.length()).mapNotNull { idx ->
                val s = customStepsArr.optJSONObject(idx) ?: return@mapNotNull null
                val sub = s.optString("sub").trim()
                val col = s.optInt("col", dividend.lastIndex).coerceIn(0, dividend.lastIndex)
                val rem = s.optString("rem", "").trim()
                val bring = s.optString("bring", "").trim()
                val num = s.optString("num", "").trim().ifEmpty { rem }
                if (sub.isEmpty()) null else LongDivStep(num, sub, col, rem, bring)
            }
            if (steps.isEmpty()) computeLongDivisionSteps(dividend, divisor)
            else {
                val q = o.optString("quotient", "").trim().ifEmpty {
                    computeLongDivisionSteps(dividend, divisor)?.quotient ?: "?"
                }
                val r = o.optString("remainder", "").trim().ifEmpty {
                    steps.lastOrNull()?.rem ?: "0"
                }
                LongDivSpec(dividend, divisor, q, steps, r)
            }
        } else {
            computeLongDivisionSteps(dividend, divisor)
        }
        spec?.let { ColumnSpec.Division(title, note, it) }
    } else {
        val op = when (rawOp) {
            "*", "×", "x" -> "×"
            "-", "−" -> "−"
            else -> "+"
        }
        val a = o.optString("a").trimEnd()
        val b = o.optString("b").trimEnd()
        if (a.isBlank() || b.isBlank()) return null
        val carries = o.optString("carries", "")
        val partials = o.optJSONArray("partials")?.let { arr ->
            (0 until arr.length()).mapNotNull { arr.optString(it)?.takeIf { p -> p.isNotBlank() } }
        }.orEmpty()
        val result = o.optString("result", "").trimEnd()
        ColumnSpec.Arith(title, note, op, a, b, carries, partials, result)
    }
}.getOrNull()

@Composable
fun ColumnMathBlock(json: String, modifier: Modifier = Modifier) {
    val parsed = remember(json) { parseColumnSpec(json) }
    if (parsed == null) {
        CodeView("column", json, modifier)
        return
    }
    val light = DevxColors.palette.light
    val gridColor = DevxColors.Outline.copy(alpha = if (light) 0.28f else 0.22f)
    val carryColor = decorColor("amber", light, DevxColors.Accent, DevxColors.TextPrimary)
    val accent = DevxColors.Accent

    Column(
        modifier
            .fillMaxWidth()
            .clip(studyCardShape)
            .background(DevxColors.Card)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        parsed.title?.let {
            Text(it, style = DevxType.BodyStrong, color = DevxColors.TextPrimary)
        }

        Box(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(DevxColors.CardInner)
                .border(BorderStroke(1.dp, DevxColors.Outline.copy(alpha = 0.5f)), RoundedCornerShape(14.dp))
                .drawBehind {
                    val stepX = CELL_W.toPx()
                    val stepY = CELL_H.toPx()
                    var x = stepX
                    while (x < size.width) {
                        drawLine(gridColor, Offset(x, 0f), Offset(x, size.height), strokeWidth = 1f)
                        x += stepX
                    }
                    var y = stepY
                    while (y < size.height) {
                        drawLine(gridColor, Offset(0f, y), Offset(size.width, y), strokeWidth = 1f)
                        y += stepY
                    }
                }
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = 16.dp, vertical = 14.dp),
        ) {
            when (parsed) {
                is ColumnSpec.Arith -> ArithColumnContent(parsed, carryColor, accent)
                is ColumnSpec.Division -> LongDivisionContent(parsed.spec, carryColor, accent)
            }
        }

        parsed.note?.let {
            MarkdownText(it)
        }
    }
}

@Composable
private fun ArithColumnContent(spec: ColumnSpec.Arith, carryColor: Color, accent: Color) {
    val cols = maxOf(
        spec.a.length,
        spec.b.length,
        spec.carries.length,
        spec.result.length,
        spec.partials.maxOfOrNull { it.length } ?: 0,
    ).coerceAtLeast(1)
    val lineColor = DevxColors.TextSecondary

    Column {
        if (spec.carries.isNotBlank()) {
            DigitCellsRow(
                text = spec.carries,
                totalCols = cols,
                leadCols = 1,
                color = carryColor,
                fontSizeSp = 12f,
                rowHeight = 18.dp,
            )
        }
        DigitCellsRow(text = spec.a, totalCols = cols, leadCols = 1, color = DevxColors.TextPrimary)
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(CELL_W, CELL_H), contentAlignment = Alignment.Center) {
                Text(spec.op, style = DevxType.Mono.copy(fontSize = 18.sp, fontWeight = FontWeight.Bold), color = accent)
            }
            DigitCellsRow(text = spec.b, totalCols = cols, leadCols = 0, color = DevxColors.TextPrimary)
        }
        Box(
            Modifier
                .padding(start = CELL_W, top = 2.dp, bottom = 2.dp)
                .width(CELL_W * cols)
                .height(2.dp)
                .background(lineColor, RoundedCornerShape(1.dp)),
        )
        if (spec.partials.isNotEmpty()) {
            spec.partials.forEachIndexed { idx, part ->
                val lead = if (idx == 0) "" else "+ "
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(CELL_W, CELL_H), contentAlignment = Alignment.Center) {
                        if (lead.isNotEmpty()) {
                            Text("+", style = DevxType.Mono.copy(fontSize = 16.sp, fontWeight = FontWeight.SemiBold), color = DevxColors.TextSecondary)
                        }
                    }
                    DigitCellsRow(text = part, totalCols = cols, leadCols = 0, color = DevxColors.TextPrimary)
                }
            }
            Box(
                Modifier
                    .padding(start = CELL_W, top = 2.dp, bottom = 2.dp)
                    .width(CELL_W * cols)
                    .height(2.dp)
                    .background(lineColor, RoundedCornerShape(1.dp)),
            )
        }
        if (spec.result.isNotBlank()) {
            DigitCellsRow(
                text = spec.result,
                totalCols = cols,
                leadCols = 1,
                color = accent,
                bold = true,
            )
        }
    }
}

@Composable
private fun DigitCellsRow(
    text: String,
    totalCols: Int,
    leadCols: Int,
    color: Color,
    bold: Boolean = false,
    fontSizeSp: Float = 19f,
    rowHeight: Dp = CELL_H,
) {
    val padded = text.padStart(totalCols, ' ')
    Row(verticalAlignment = Alignment.CenterVertically) {
        if (leadCols > 0) Box(Modifier.size(CELL_W * leadCols, rowHeight))
        for (ch in padded) {
            Box(Modifier.size(CELL_W, rowHeight), contentAlignment = Alignment.Center) {
                if (ch != ' ') {
                    Text(
                        ch.toString(),
                        style = DevxType.Mono.copy(
                            fontSize = fontSizeSp.sp,
                            fontWeight = if (bold) FontWeight.Bold else FontWeight.Medium,
                        ),
                        color = color,
                    )
                }
            }
        }
    }
}

@Composable
private fun LongDivisionContent(spec: LongDivSpec, carryColor: Color, accent: Color) {
    val ddLen = spec.dividend.length
    val rightLen = maxOf(spec.divisor.length, spec.quotient.length).coerceAtLeast(1)
    val sepColor = DevxColors.TextSecondary
    val subColor = DevxColors.TextPrimary

    Row(verticalAlignment = Alignment.Top) {
        // Left column: dividend + sequential subtractions & remainders aligned by digit column.
        Column {
            // Top row: optional leading minus column + dividend digits
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(CELL_W * 0.7f, CELL_H))
                for (ch in spec.dividend) {
                    Box(Modifier.size(CELL_W, CELL_H), contentAlignment = Alignment.Center) {
                        Text(
                            ch.toString(),
                            style = DevxType.Mono.copy(fontSize = 19.sp, fontWeight = FontWeight.SemiBold),
                            color = DevxColors.TextPrimary,
                        )
                    }
                }
            }

            if (spec.steps.isEmpty()) {
                // Case when dividend < divisor
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(CELL_W * 0.7f, CELL_H), contentAlignment = Alignment.Center) {
                        Text("−", style = DevxType.Mono.copy(fontSize = 16.sp), color = DevxColors.TextSecondary)
                    }
                    LongDivAlignedText(text = "0", endCol = ddLen - 1, totalCols = ddLen, color = subColor)
                }
                LongDivRule(startCol = ddLen - 1, lengthCols = 1, color = sepColor)
                LongDivAlignedText(text = spec.remainder, endCol = ddLen - 1, totalCols = ddLen, color = carryColor, bold = true, leadingGap = true)
            } else {
                spec.steps.forEachIndexed { idx, step ->
                    if (idx > 0) {
                        // Display the active working number formed by previous remainder + brought-down digit(s).
                        val working = buildWorkingNumber(spec.steps[idx - 1].rem, spec.steps[idx - 1].bring, step.num)
                        LongDivAlignedText(
                            text = working,
                            endCol = step.col,
                            totalCols = ddLen,
                            color = DevxColors.TextPrimary,
                            leadingGap = true,
                        )
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(CELL_W * 0.7f, CELL_H), contentAlignment = Alignment.Center) {
                            Text("−", style = DevxType.Mono.copy(fontSize = 16.sp), color = DevxColors.TextSecondary)
                        }
                        LongDivAlignedText(text = step.sub, endCol = step.col, totalCols = ddLen, color = subColor)
                    }
                    val barLen = maxOf(step.sub.length, if (idx > 0) step.num.length else step.sub.length)
                    LongDivRule(startCol = (step.col - barLen + 1).coerceAtLeast(0), lengthCols = barLen, color = sepColor)
                }
                val lastCol = maxOf(ddLen - 1, spec.steps.last().col)
                LongDivAlignedText(
                    text = spec.remainder,
                    endCol = lastCol,
                    totalCols = ddLen,
                    color = if (spec.remainder == "0") DevxColors.Success else carryColor,
                    bold = true,
                    leadingGap = true,
                )
            }
        }

        // Right column: Russian "уголок" bracket (`│` + `────`) separating divisor and quotient.
        Column(Modifier.padding(start = 4.dp)) {
            Row(
                Modifier
                    .height(IntrinsicSize.Min)
                    .drawBehind {
                        // Vertical bar on the left edge + horizontal bar underneath divisor.
                        val w = 2.dp.toPx()
                        drawLine(sepColor, Offset(0f, 2.dp.toPx()), Offset(0f, size.height * 2f), strokeWidth = w, cap = StrokeCap.Round)
                        drawLine(sepColor, Offset(0f, size.height), Offset(size.width, size.height), strokeWidth = w, cap = StrokeCap.Round)
                    }
                    .padding(start = 10.dp, end = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                for (ch in spec.divisor.padEnd(rightLen, ' ')) {
                    Box(Modifier.size(CELL_W, CELL_H), contentAlignment = Alignment.Center) {
                        if (ch != ' ') {
                            Text(
                                ch.toString(),
                                style = DevxType.Mono.copy(fontSize = 19.sp, fontWeight = FontWeight.SemiBold),
                                color = DevxColors.TextPrimary,
                            )
                        }
                    }
                }
            }
            Row(
                Modifier.padding(start = 10.dp, end = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                for (ch in spec.quotient.padEnd(rightLen, ' ')) {
                    Box(Modifier.size(CELL_W, CELL_H), contentAlignment = Alignment.Center) {
                        if (ch != ' ') {
                            Text(
                                ch.toString(),
                                style = DevxType.Mono.copy(fontSize = 19.sp, fontWeight = FontWeight.Bold),
                                color = accent,
                            )
                        }
                    }
                }
            }
        }
    }
}

private fun buildWorkingNumber(prevRem: String, prevBring: String, stepNum: String): String {
    if (prevRem.isNotEmpty() && prevBring.isNotEmpty()) {
        return if (prevRem == "0") prevBring else prevRem + prevBring
    }
    return stepNum
}

@Composable
private fun LongDivAlignedText(
    text: String,
    endCol: Int,
    totalCols: Int,
    color: Color,
    bold: Boolean = false,
    leadingGap: Boolean = false,
) {
    val startCol = (endCol - text.length + 1).coerceAtLeast(0)
    Row(verticalAlignment = Alignment.CenterVertically) {
        if (leadingGap) Box(Modifier.size(CELL_W * 0.7f, CELL_H))
        for (c in 0 until totalCols) {
            val ch = if (c in startCol..endCol) text.getOrNull(c - startCol) ?: ' ' else ' '
            Box(Modifier.size(CELL_W, CELL_H), contentAlignment = Alignment.Center) {
                if (ch != ' ') {
                    Text(
                        ch.toString(),
                        style = DevxType.Mono.copy(
                            fontSize = 18.sp,
                            fontWeight = if (bold) FontWeight.Bold else FontWeight.Medium,
                        ),
                        color = color,
                    )
                }
            }
        }
    }
}

@Composable
private fun LongDivRule(startCol: Int, lengthCols: Int, color: Color) {
    Box(
        Modifier
            .padding(start = CELL_W * (0.7f + startCol), top = 1.dp, bottom = 1.dp)
            .width(CELL_W * lengthCols.coerceAtLeast(1))
            .height(2.dp)
            .background(color, RoundedCornerShape(1.dp)),
    )
}

// ───────────────────────── morpheme breakdown (разбор слова по составу) ─────────────────────────

private enum class MorphemeKind(val label: String, val colorKey: String) {
    PREFIX("приставка", "blue"),
    ROOT("корень", "green"),
    SUFFIX("суффикс", "amber"),
    ENDING("окончание", "purple"),
    POSTFIX("постфикс", "teal"),
    LINK("соед. гласная", "muted"),
}

private class MorphemePart(val text: String, val kind: MorphemeKind)
private class MorphemeSpec(
    val word: String?,
    val parts: List<MorphemePart>,
    val stemRange: IntRange?,
    val note: String?,
)

private fun parseMorphemeKind(raw: String): MorphemeKind? = when (raw.trim().lowercase()) {
    "prefix", "pref", "приставка" -> MorphemeKind.PREFIX
    "root", "корень" -> MorphemeKind.ROOT
    "suffix", "suff", "суффикс" -> MorphemeKind.SUFFIX
    "ending", "end", "окончание" -> MorphemeKind.ENDING
    "postfix", "post", "постфикс" -> MorphemeKind.POSTFIX
    "link", "interfix", "соединительная", "соед" -> MorphemeKind.LINK
    else -> null
}

private fun parseMorphemeSpec(json: String): MorphemeSpec? = runCatching {
    val o = JSONObject(json)
    val arr = o.optJSONArray("parts") ?: return null
    val parts = (0 until arr.length()).mapNotNull { idx ->
        val p = arr.optJSONObject(idx) ?: return@mapNotNull null
        val kind = parseMorphemeKind(p.optString("kind")) ?: return@mapNotNull null
        val text = p.optString("text", "")
        MorphemePart(text, kind)
    }
    if (parts.isEmpty()) return null
    val stemArr = o.optJSONArray("stem")
    val stemRange = if (stemArr != null && stemArr.length() >= 2) {
        val s = stemArr.optInt(0, 0).coerceIn(0, parts.lastIndex)
        val e = stemArr.optInt(1, parts.lastIndex).coerceIn(s, parts.lastIndex)
        s..e
    } else {
        val endingIdx = parts.indexOfFirst { it.kind == MorphemeKind.ENDING }
        val endIdx = if (endingIdx > 0) endingIdx - 1 else if (endingIdx == 0) -1 else parts.lastIndex
        if (endIdx >= 0) 0..endIdx else null
    }
    MorphemeSpec(o.strOrNull("word"), parts, stemRange, o.strOrNull("note"))
}.getOrNull()

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun MorphemeBlock(json: String, modifier: Modifier = Modifier) {
    val spec = remember(json) { parseMorphemeSpec(json) }
    if (spec == null) {
        CodeView("morpheme", json, modifier)
        return
    }
    val light = DevxColors.palette.light
    val accent = DevxColors.Accent
    val textPrimary = DevxColors.TextPrimary
    val stemColor = DevxColors.TextSecondary

    Column(
        modifier
            .fillMaxWidth()
            .clip(studyCardShape)
            .background(DevxColors.Card)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (spec.word != null) {
            Text(
                "Разбор слова: ${spec.word}",
                style = DevxType.Caption.copy(fontWeight = FontWeight.Medium),
                color = DevxColors.TextSecondary,
            )
        }

        Box(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(DevxColors.CardInner)
                .border(BorderStroke(1.dp, DevxColors.Outline.copy(alpha = 0.5f)), RoundedCornerShape(14.dp))
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = 18.dp, vertical = 14.dp),
        ) {
            Row(verticalAlignment = Alignment.Top) {
                spec.parts.forEachIndexed { idx, part ->
                    val ink = decorColor(part.kind.colorKey, light, accent, textPrimary)
                    val inStem = spec.stemRange != null && idx in spec.stemRange
                    val stemStart = spec.stemRange?.first == idx
                    val stemEnd = spec.stemRange?.last == idx

                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        modifier = Modifier.width(IntrinsicSize.Min),
                    ) {
                        // Top morpheme symbol zone (`¬`, `⌒`, `^`)
                        Canvas(
                            Modifier
                                .fillMaxWidth()
                                .height(16.dp)
                                .padding(horizontal = 2.dp),
                        ) {
                            val stroke = Stroke(width = 2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round)
                            val w = size.width
                            val h = size.height
                            when (part.kind) {
                                MorphemeKind.PREFIX -> {
                                    val yTop = h * 0.42f
                                    val path = Path().apply {
                                        moveTo(2.dp.toPx(), yTop)
                                        lineTo(w - 2.dp.toPx(), yTop)
                                        lineTo(w - 2.dp.toPx(), h - 2.dp.toPx())
                                    }
                                    drawPath(path, ink, style = stroke)
                                }
                                MorphemeKind.ROOT -> {
                                    val path = Path().apply {
                                        moveTo(2.dp.toPx(), h - 2.dp.toPx())
                                        quadraticTo(w * 0.5f, -h * 0.1f, w - 2.dp.toPx(), h - 2.dp.toPx())
                                    }
                                    drawPath(path, ink, style = stroke)
                                }
                                MorphemeKind.SUFFIX, MorphemeKind.POSTFIX -> {
                                    val baseY = h - 2.dp.toPx()
                                    val peakY = h * 0.25f
                                    val path = Path().apply {
                                        moveTo(2.dp.toPx(), baseY)
                                        lineTo(w * 0.5f, peakY)
                                        lineTo(w - 2.dp.toPx(), baseY)
                                    }
                                    drawPath(path, ink, style = stroke)
                                }
                                MorphemeKind.LINK -> {
                                    drawCircle(ink, radius = 2.5.dp.toPx(), center = Offset(w * 0.5f, h * 0.65f))
                                }
                                MorphemeKind.ENDING -> Unit
                            }
                        }

                        // Word letters (ending gets the box `□`, empty ending shows `□`)
                        val displayLetters = if (part.kind == MorphemeKind.ENDING && part.text.isEmpty()) " " else part.text
                        Box(
                            contentAlignment = Alignment.Center,
                            modifier = Modifier
                                .padding(horizontal = 2.dp)
                                .widthIn(min = if (part.kind == MorphemeKind.ENDING) 22.dp else 14.dp)
                                .then(
                                    if (part.kind == MorphemeKind.ENDING) {
                                        Modifier
                                            .border(BorderStroke(1.8.dp, ink), RoundedCornerShape(5.dp))
                                            .padding(horizontal = 5.dp, vertical = 2.dp)
                                    } else {
                                        Modifier.padding(horizontal = 2.dp, vertical = 2.dp)
                                    },
                                ),
                        ) {
                            Text(
                                displayLetters,
                                style = DevxType.Reply.copy(fontSize = 23.sp, fontWeight = FontWeight.Medium, lineHeight = 28.sp),
                                color = textPrimary,
                                textAlign = TextAlign.Center,
                            )
                        }

                        // Bottom stem bracket (`└────┘`)
                        Canvas(
                            Modifier
                                .fillMaxWidth()
                                .height(12.dp),
                        ) {
                            if (inStem) {
                                val sw = 1.8.dp.toPx()
                                val bottomY = size.height - 2.dp.toPx()
                                val leftX = if (stemStart) 3.dp.toPx() else 0f
                                val rightX = if (stemEnd) size.width - 3.dp.toPx() else size.width
                                drawLine(stemColor, Offset(leftX, bottomY), Offset(rightX, bottomY), strokeWidth = sw, cap = StrokeCap.Round)
                                if (stemStart) {
                                    drawLine(stemColor, Offset(leftX, 2.dp.toPx()), Offset(leftX, bottomY), strokeWidth = sw, cap = StrokeCap.Round)
                                }
                                if (stemEnd) {
                                    drawLine(stemColor, Offset(rightX, 2.dp.toPx()), Offset(rightX, bottomY), strokeWidth = sw, cap = StrokeCap.Round)
                                }
                            }
                        }
                    }
                }
            }
        }

        // Compact legend of the kinds actually present in the word
        val kinds = spec.parts.map { it.kind }.distinct()
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            kinds.forEach { k ->
                val ink = decorColor(k.colorKey, light, accent, textPrimary)
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                    modifier = Modifier
                        .clip(RoundedCornerShape(50))
                        .background(ink.copy(alpha = 0.14f))
                        .padding(horizontal = 9.dp, vertical = 4.dp),
                ) {
                    Box(Modifier.size(7.dp).clip(CircleShape).background(ink))
                    Text(k.label, style = DevxType.Caption, color = DevxColors.TextPrimary)
                }
            }
            if (spec.stemRange != null) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                    modifier = Modifier
                        .clip(RoundedCornerShape(50))
                        .background(DevxColors.Outline.copy(alpha = 0.35f))
                        .padding(horizontal = 9.dp, vertical = 4.dp),
                ) {
                    Text("└─┘ основа", style = DevxType.Caption, color = DevxColors.TextSecondary)
                }
            }
        }

        spec.note?.let { MarkdownText(it) }
    }
}

// ───────────────────────── study callout (`devx-callout`) ─────────────────────────

private class CalloutSpec(
    val colorKey: String,
    val badge: String,
    val title: String,
    val body: String,
)

private fun parseCalloutSpec(json: String): CalloutSpec? = runCatching {
    val o = JSONObject(json)
    val body = o.strOrNull("body") ?: o.strOrNull("text") ?: return null
    val kind = o.optString("kind", "info").trim().lowercase()
    val (colorKey, badge, defaultTitle) = when (kind) {
        "rule", "правило" -> Triple("blue", "§", "Правило")
        "remember", "tip", "лайфхак", "запомни" -> Triple("amber", "★", "Запомни")
        "warning", "mistake", "error", "осторожно", "ошибка" -> Triple("red", "!", "Осторожно")
        "example", "пример" -> Triple("purple", "✎", "Пример")
        "answer", "ответ" -> Triple("green", "✓", "Ответ")
        else -> Triple("teal", "i", "Заметка")
    }
    CalloutSpec(colorKey, badge, o.strOrNull("title") ?: defaultTitle, body)
}.getOrNull()

@Composable
fun CalloutBlock(json: String, modifier: Modifier = Modifier) {
    val spec = remember(json) { parseCalloutSpec(json) }
    if (spec == null) {
        CodeView("callout", json, modifier)
        return
    }
    val light = DevxColors.palette.light
    val tone = decorColor(spec.colorKey, light, DevxColors.Accent, DevxColors.TextPrimary)

    Row(
        modifier
            .fillMaxWidth()
            .height(IntrinsicSize.Min)
            .clip(RoundedCornerShape(18.dp))
            .background(tone.copy(alpha = if (light) 0.10f else 0.12f))
            .border(BorderStroke(1.dp, tone.copy(alpha = 0.28f)), RoundedCornerShape(18.dp)),
    ) {
        Box(
            Modifier
                .width(4.dp)
                .fillMaxHeight()
                .background(tone),
        )
        Column(
            Modifier
                .weight(1f)
                .padding(horizontal = 14.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Box(
                    Modifier
                        .size(22.dp)
                        .clip(CircleShape)
                        .background(tone.copy(alpha = 0.22f)),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        spec.badge,
                        style = DevxType.Caption.copy(fontWeight = FontWeight.Bold),
                        color = tone,
                    )
                }
                Text(
                    spec.title,
                    style = DevxType.BodyStrong,
                    color = tone,
                )
            }
            MarkdownText(spec.body)
        }
    }
}

// ───────────────────────── step-by-step solution (`devx-steps`) ─────────────────────────

private class StepItem(val title: String?, val body: String)
private class StepsSpec(
    val title: String?,
    val steps: List<StepItem>,
    val answer: String?,
    val revealAll: Boolean,
)

private fun parseStepsSpec(json: String): StepsSpec? = runCatching {
    val o = JSONObject(json)
    val arr = o.optJSONArray("steps") ?: return null
    val steps = (0 until arr.length()).mapNotNull { idx ->
        when (val item = arr.opt(idx)) {
            is JSONObject -> {
                val body = item.strOrNull("body") ?: item.strOrNull("text") ?: return@mapNotNull null
                StepItem(item.strOrNull("title"), body)
            }
            is String -> item.takeIf { it.isNotBlank() }?.let { StepItem(null, it) }
            else -> null
        }
    }
    if (steps.isEmpty()) return null
    StepsSpec(o.strOrNull("title"), steps, o.strOrNull("answer"), o.optBoolean("revealAll", false))
}.getOrNull()

@Composable
fun StepsBlock(json: String, modifier: Modifier = Modifier) {
    val spec = remember(json) { parseStepsSpec(json) }
    if (spec == null) {
        CodeView("steps", json, modifier)
        return
    }
    var shownCount by remember(json) { mutableIntStateOf(if (spec.revealAll) spec.steps.size else 1) }
    var answerShown by remember(json) { mutableStateOf(spec.revealAll) }

    Column(
        modifier
            .fillMaxWidth()
            .clip(studyCardShape)
            .background(DevxColors.Card)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        spec.title?.let {
            Text(it, style = DevxType.BodyStrong, color = DevxColors.TextPrimary)
        }

        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            spec.steps.take(shownCount).forEachIndexed { idx, step ->
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(14.dp))
                        .background(DevxColors.CardInner)
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalAlignment = Alignment.Top,
                ) {
                    Box(
                        Modifier
                            .padding(top = 2.dp)
                            .size(22.dp)
                            .clip(CircleShape)
                            .background(DevxColors.Accent.copy(alpha = 0.18f)),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            "${idx + 1}",
                            style = DevxType.Caption.copy(fontWeight = FontWeight.Bold),
                            color = DevxColors.Accent,
                        )
                    }
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        step.title?.let {
                            Text(it, style = DevxType.BodyStrong, color = DevxColors.TextPrimary)
                        }
                        MarkdownText(step.body)
                    }
                }
            }
        }

        AnimatedVisibility(visible = answerShown && spec.answer != null) {
            spec.answer?.let { ans ->
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(14.dp))
                        .background(DevxColors.Success.copy(alpha = 0.14f))
                        .border(BorderStroke(1.dp, DevxColors.Success.copy(alpha = 0.35f)), RoundedCornerShape(14.dp))
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.Top,
                ) {
                    Text("Ответ:", style = DevxType.BodyStrong, color = DevxColors.Success)
                    Box(Modifier.weight(1f)) { MarkdownText(ans) }
                }
            }
        }

        val hasMoreSteps = shownCount < spec.steps.size
        val canRevealAnswer = !hasMoreSteps && spec.answer != null && !answerShown
        if (hasMoreSteps || canRevealAnswer) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (hasMoreSteps) {
                    StudyPill("Следующий шаг ($shownCount/${spec.steps.size})") {
                        shownCount = (shownCount + 1).coerceAtMost(spec.steps.size)
                    }
                    if (spec.steps.size - shownCount > 1 || spec.answer != null) {
                        StudyPill("Показать всё") {
                            shownCount = spec.steps.size
                            answerShown = true
                        }
                    }
                } else if (canRevealAnswer) {
                    StudyPill("Показать ответ") { answerShown = true }
                }
            }
        }
    }
}

// ───────────────────────── physics/geometry Дано / СИ / Найти / Решение (`devx-given`) ─────────────────────────

private class GivenSpec(
    val title: String?,
    val given: List<String>,
    val si: List<String>,
    val find: List<String>,
    val solution: String?,
    val answer: String?,
)

private fun JSONObject.strList(vararg keys: String): List<String> {
    for (k in keys) {
        if (!has(k) || isNull(k)) continue
        when (val v = opt(k)) {
            is JSONArray -> return (0 until v.length()).mapNotNull { i ->
                v.optString(i).trim().takeIf { it.isNotEmpty() && it != "null" }
            }
            is String -> if (v.isNotBlank()) return v.lines().map { it.trim() }.filter { it.isNotEmpty() }
        }
    }
    return emptyList()
}

private fun parseGivenSpec(json: String): GivenSpec? = runCatching {
    val o = JSONObject(json)
    val given = o.strList("given", "дано")
    val si = o.strList("si", "си")
    val find = o.strList("find", "найти")
    val solution = o.strOrNull("solution") ?: o.strOrNull("решение")
    val answer = o.strOrNull("answer") ?: o.strOrNull("ответ")
    if (given.isEmpty() && find.isEmpty() && solution == null) return null
    GivenSpec(o.strOrNull("title"), given, si, find, solution, answer)
}.getOrNull()

@Composable
fun GivenBlock(json: String, modifier: Modifier = Modifier) {
    val spec = remember(json) { parseGivenSpec(json) }
    if (spec == null) {
        CodeView("given", json, modifier)
        return
    }
    val hasRight = spec.solution != null || spec.answer != null

    Column(
        modifier
            .fillMaxWidth()
            .clip(studyCardShape)
            .background(DevxColors.Card)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        spec.title?.let { Text(it, style = DevxType.BodyStrong, color = DevxColors.TextPrimary) }

        Row(
            Modifier
                .fillMaxWidth()
                .height(IntrinsicSize.Min)
                .clip(RoundedCornerShape(14.dp))
                .background(DevxColors.CardInner)
                .border(BorderStroke(1.dp, DevxColors.Outline.copy(alpha = 0.55f)), RoundedCornerShape(14.dp))
                .padding(12.dp),
        ) {
            Column(
                Modifier.weight(if (hasRight) 0.44f else 1f),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (spec.given.isNotEmpty()) {
                    Text("Дано:", style = DevxType.BodyStrong, color = DevxColors.Accent)
                    spec.given.forEach { MarkdownText(it) }
                }
                if (spec.si.isNotEmpty()) {
                    HorizontalDivider(color = DevxColors.Outline.copy(alpha = 0.6f))
                    Text("СИ:", style = DevxType.Caption.copy(fontWeight = FontWeight.SemiBold), color = DevxColors.TextSecondary)
                    spec.si.forEach { MarkdownText(it) }
                }
                if (spec.find.isNotEmpty()) {
                    HorizontalDivider(color = DevxColors.Outline.copy(alpha = 0.75f))
                    Text("Найти:", style = DevxType.BodyStrong, color = DevxColors.Accent)
                    spec.find.forEach { MarkdownText(it) }
                }
            }

            if (hasRight) {
                Box(
                    Modifier
                        .padding(horizontal = 10.dp)
                        .width(1.5.dp)
                        .fillMaxHeight()
                        .background(DevxColors.Outline.copy(alpha = 0.8f)),
                )
                Column(
                    Modifier.weight(0.56f),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    spec.solution?.let { sol ->
                        Text("Решение:", style = DevxType.BodyStrong, color = DevxColors.Accent)
                        MarkdownText(sol)
                    }
                    spec.answer?.let { ans ->
                        Column(
                            Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp))
                                .background(DevxColors.Success.copy(alpha = 0.14f))
                                .border(BorderStroke(1.dp, DevxColors.Success.copy(alpha = 0.35f)), RoundedCornerShape(10.dp))
                                .padding(horizontal = 10.dp, vertical = 7.dp),
                            verticalArrangement = Arrangement.spacedBy(2.dp),
                        ) {
                            Text("Ответ:", style = DevxType.Caption.copy(fontWeight = FontWeight.Bold), color = DevxColors.Success)
                            MarkdownText(ans)
                        }
                    }
                }
            }
        }
    }
}

// ───────────────────────── number line / method of intervals (`devx-numberline`) ─────────────────────────

private class LinePoint(val label: String, val closed: Boolean)
private class NumberLineSpec(
    val title: String?,
    val axisLabel: String,
    val points: List<LinePoint>,
    val signs: List<String>,
    val shaded: List<Boolean>,
    val answer: String?,
    val note: String?,
)

private fun parseNumberLineSpec(json: String): NumberLineSpec? = runCatching {
    val o = JSONObject(json)
    val ptsArr = o.optJSONArray("points")
    val points = if (ptsArr != null) {
        (0 until ptsArr.length()).mapNotNull { idx ->
            when (val p = ptsArr.opt(idx)) {
                is JSONObject -> {
                    val v = p.opt("value")?.toString()?.takeIf { it.isNotBlank() && it != "null" }
                        ?: p.opt("label")?.toString()?.takeIf { it.isNotBlank() && it != "null" }
                        ?: return@mapNotNull null
                    LinePoint(v, p.optBoolean("closed", p.optBoolean("filled", true)))
                }
                else -> p?.toString()?.takeIf { it.isNotBlank() && it != "null" }?.let { LinePoint(it, true) }
            }
        }
    } else emptyList()

    val signsArr = o.optJSONArray("signs")
    val signs = if (signsArr != null) {
        (0 until signsArr.length()).map { signsArr.optString(it, "").trim() }
    } else emptyList()

    val shadedArr = o.optJSONArray("shaded")
    val shaded = if (shadedArr != null) {
        (0 until shadedArr.length()).map { shadedArr.optBoolean(it, false) }
    } else emptyList()

    if (points.isEmpty() && signs.isEmpty() && shaded.isEmpty()) return null
    NumberLineSpec(
        o.strOrNull("title"),
        o.optString("axis", "x").ifBlank { "x" },
        points,
        signs,
        shaded,
        o.strOrNull("answer"),
        o.strOrNull("note"),
    )
}.getOrNull()

@Composable
fun NumberLineBlock(json: String, modifier: Modifier = Modifier) {
    val spec = remember(json) { parseNumberLineSpec(json) }
    if (spec == null) {
        CodeView("numberline", json, modifier)
        return
    }
    val light = DevxColors.palette.light
    val axisColor = DevxColors.TextPrimary
    val accent = DevxColors.Accent
    val cardInner = DevxColors.CardInner
    val hatchColor = decorColor("blue", light, accent, axisColor)
    val plusColor = decorColor("green", light, accent, axisColor)
    val minusColor = decorColor("red", light, accent, axisColor)

    val intervals = spec.points.size + 1
    val segW = 72.dp
    val sidePad = 20.dp
    val totalW = segW * intervals + sidePad * 2

    Column(
        modifier
            .fillMaxWidth()
            .clip(studyCardShape)
            .background(DevxColors.Card)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        spec.title?.let { Text(it, style = DevxType.BodyStrong, color = DevxColors.TextPrimary) }

        Box(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(cardInner)
                .border(BorderStroke(1.dp, DevxColors.Outline.copy(alpha = 0.55f)), RoundedCornerShape(14.dp))
                .horizontalScroll(rememberScrollState())
                .padding(vertical = 12.dp, horizontal = 8.dp),
        ) {
            Box(Modifier.width(totalW).height(94.dp)) {
                Canvas(Modifier.fillMaxSize()) {
                    val leftX = sidePad.toPx()
                    val rightX = size.width - sidePad.toPx()
                    val axisY = size.height * 0.56f
                    val segPx = (rightX - leftX) / intervals.coerceAtLeast(1)
                    val ptXs = (0 until spec.points.size).map { idx -> leftX + segPx * (idx + 1) }

                    // Draw diagonal hatch shading over marked intervals (`shaded[i] == true`)
                    val hatchTop = axisY - 18.dp.toPx()
                    for (r in 0 until intervals) {
                        if (spec.shaded.getOrNull(r) == true) {
                            val rStart = if (r == 0) leftX else ptXs[r - 1]
                            val rEnd = if (r == intervals - 1) rightX - 10.dp.toPx() else ptXs[r]
                            val step = 8.dp.toPx()
                            var hx = rStart + 4.dp.toPx()
                            while (hx < rEnd - 2.dp.toPx()) {
                                val topX = (hx + 9.dp.toPx()).coerceAtMost(rEnd)
                                drawLine(
                                    hatchColor.copy(alpha = 0.72f),
                                    Offset(hx, axisY),
                                    Offset(topX, hatchTop),
                                    strokeWidth = 1.6.dp.toPx(),
                                    cap = StrokeCap.Round,
                                )
                                hx += step
                            }
                        }
                    }

                    // Main horizontal axis with arrowhead on right
                    val axisStroke = 2.dp.toPx()
                    drawLine(axisColor, Offset(leftX, axisY), Offset(rightX, axisY), strokeWidth = axisStroke, cap = StrokeCap.Round)
                    val arrow = 7.dp.toPx()
                    drawLine(axisColor, Offset(rightX - arrow, axisY - arrow * 0.6f), Offset(rightX, axisY), strokeWidth = axisStroke, cap = StrokeCap.Round)
                    drawLine(axisColor, Offset(rightX - arrow, axisY + arrow * 0.6f), Offset(rightX, axisY), strokeWidth = axisStroke, cap = StrokeCap.Round)

                    // Point circles: filled ● (`closed`) vs hollow ○ (`open`)
                    val r = 5.5.dp.toPx()
                    spec.points.forEachIndexed { idx, pt ->
                        val px = ptXs[idx]
                        if (pt.closed) {
                            drawCircle(accent, radius = r, center = Offset(px, axisY))
                        } else {
                            drawCircle(cardInner, radius = r, center = Offset(px, axisY))
                            drawCircle(accent, radius = r, center = Offset(px, axisY), style = Stroke(width = 2.dp.toPx()))
                        }
                    }
                }

                // Region sign badges (`+` / `−`) positioned cleanly over each interval
                for (r in 0 until intervals) {
                    val signRaw = spec.signs.getOrNull(r)?.trim().orEmpty()
                    if (signRaw.isNotEmpty()) {
                        val isNeg = signRaw == "-" || signRaw == "−"
                        val signColor = if (isNeg) minusColor else plusColor
                        val signText = if (isNeg) "−" else signRaw
                        val centerOffset = sidePad + segW * r + segW / 2 - 12.dp
                        Box(
                            Modifier
                                .padding(start = centerOffset, top = 4.dp)
                                .size(24.dp)
                                .clip(CircleShape)
                                .background(signColor.copy(alpha = 0.16f)),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                signText,
                                style = DevxType.BodyStrong.copy(fontWeight = FontWeight.Bold),
                                color = signColor,
                            )
                        }
                    }
                }

                // Point value labels directly below each circle
                spec.points.forEachIndexed { idx, pt ->
                    val labelOffset = sidePad + segW * (idx + 1) - 28.dp
                    Box(
                        Modifier
                            .padding(start = labelOffset, top = 62.dp)
                            .width(56.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            pt.label,
                            style = DevxType.Mono.copy(fontSize = 13.sp, fontWeight = FontWeight.SemiBold),
                            color = DevxColors.TextPrimary,
                            textAlign = TextAlign.Center,
                        )
                    }
                }

                // Axis name near arrow tip
                Text(
                    spec.axisLabel,
                    style = DevxType.Caption.copy(fontWeight = FontWeight.SemiBold),
                    color = DevxColors.TextSecondary,
                    modifier = Modifier
                        .align(Alignment.BottomEnd)
                        .padding(end = 4.dp, bottom = 10.dp),
                )
            }
        }

        spec.answer?.let { ans ->
            Row(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(DevxColors.Success.copy(alpha = 0.13f))
                    .border(BorderStroke(1.dp, DevxColors.Success.copy(alpha = 0.35f)), RoundedCornerShape(12.dp))
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("Ответ:", style = DevxType.BodyStrong, color = DevxColors.Success)
                Box(Modifier.weight(1f)) { MarkdownText(ans) }
            }
        }
        spec.note?.let { MarkdownText(it) }
    }
}

// ───────────────────────── periodic table chemical element (`devx-element`) ─────────────────────────

private class ElementSpec(
    val number: String,
    val symbol: String,
    val name: String,
    val mass: String?,
    val group: String?,
    val period: String?,
    val valence: String?,
    val category: String?,
    val categoryColorKey: String,
    val shells: List<String>,
    val config: String?,
    val note: String?,
)

private fun parseElementSpec(json: String): ElementSpec? = runCatching {
    val o = JSONObject(json)
    val symbol = o.strOrNull("symbol") ?: return null
    val number = o.opt("number")?.toString()?.takeIf { it.isNotBlank() && it != "null" } ?: ""
    val name = o.strOrNull("name") ?: symbol
    val rawCat = o.optString("category", "").trim().lowercase()
    val colorKey = when {
        "noble" in rawCat || "благород" in rawCat || "инерт" in rawCat -> "purple"
        "halogen" in rawCat || "галоген" in rawCat -> "amber"
        "nonmetal" in rawCat || "неметал" in rawCat -> "green"
        "metalloid" in rawCat || "полуметал" in rawCat -> "teal"
        "alkali" in rawCat || "щелоч" in rawCat -> "red"
        "lanthan" in rawCat || "actin" in rawCat || "лант" in rawCat || "актин" in rawCat -> "orange"
        "metal" in rawCat || "метал" in rawCat -> "blue"
        else -> "accent"
    }
    val shellsArr = o.optJSONArray("shells")
    val shells = if (shellsArr != null) {
        (0 until shellsArr.length()).mapNotNull { shellsArr.opt(it)?.toString()?.takeIf { s -> s.isNotBlank() } }
    } else emptyList()
    ElementSpec(
        number = number,
        symbol = symbol,
        name = name,
        mass = o.opt("mass")?.toString()?.takeIf { it.isNotBlank() && it != "null" },
        group = o.opt("group")?.toString()?.takeIf { it.isNotBlank() && it != "null" },
        period = o.opt("period")?.toString()?.takeIf { it.isNotBlank() && it != "null" },
        valence = o.strOrNull("valence"),
        category = o.strOrNull("category"),
        categoryColorKey = colorKey,
        shells = shells,
        config = o.strOrNull("config"),
        note = o.strOrNull("note"),
    )
}.getOrNull()

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ElementBlock(json: String, modifier: Modifier = Modifier) {
    val spec = remember(json) { parseElementSpec(json) }
    if (spec == null) {
        CodeView("element", json, modifier)
        return
    }
    val light = DevxColors.palette.light
    val tone = decorColor(spec.categoryColorKey, light, DevxColors.Accent, DevxColors.TextPrimary)

    Column(
        modifier
            .fillMaxWidth()
            .clip(studyCardShape)
            .background(DevxColors.Card)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            // Classic periodic-table square tile
            Box(
                Modifier
                    .size(width = 98.dp, height = 104.dp)
                    .clip(RoundedCornerShape(16.dp))
                    .background(tone.copy(alpha = if (light) 0.14f else 0.18f))
                    .border(BorderStroke(1.5.dp, tone.copy(alpha = 0.55f)), RoundedCornerShape(16.dp))
                    .padding(horizontal = 9.dp, vertical = 8.dp),
            ) {
                Row(
                    Modifier.fillMaxWidth().align(Alignment.TopCenter),
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(spec.number, style = DevxType.Caption.copy(fontWeight = FontWeight.Bold), color = tone)
                    spec.mass?.let {
                        Text(it, style = DevxType.Caption.copy(fontSize = 11.sp), color = DevxColors.TextSecondary)
                    }
                }
                Text(
                    spec.symbol,
                    style = DevxType.Large.copy(fontSize = 32.sp, fontWeight = FontWeight.Bold),
                    color = DevxColors.TextPrimary,
                    modifier = Modifier.align(Alignment.Center),
                )
                Text(
                    spec.name,
                    style = DevxType.Caption.copy(fontWeight = FontWeight.Medium),
                    color = DevxColors.TextPrimary,
                    maxLines = 1,
                    modifier = Modifier.align(Alignment.BottomCenter),
                )
            }

            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                Text(spec.name, style = DevxType.BodyStrong, color = DevxColors.TextPrimary)
                spec.category?.let {
                    Text(it, style = DevxType.Caption, color = tone)
                }
                val meta = buildList {
                    spec.period?.let { add("Период: $it") }
                    spec.group?.let { add("Группа: $it") }
                }.joinToString(" • ")
                if (meta.isNotEmpty()) {
                    Text(meta, style = DevxType.Caption, color = DevxColors.TextSecondary)
                }
                spec.valence?.let {
                    Text("Валентность: $it", style = DevxType.Caption, color = DevxColors.TextPrimary)
                }
                spec.config?.let {
                    Text(it, style = DevxType.Mono.copy(fontSize = 12.sp), color = DevxColors.TextSecondary)
                }
                if (spec.shells.isNotEmpty()) {
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        spec.shells.forEach { sh ->
                            Box(
                                Modifier
                                    .clip(RoundedCornerShape(6.dp))
                                    .background(DevxColors.CardInner)
                                    .padding(horizontal = 6.dp, vertical = 2.dp),
                            ) {
                                Text(sh, style = DevxType.Mono.copy(fontSize = 11.sp), color = DevxColors.TextPrimary)
                            }
                        }
                    }
                }
            }
        }
        spec.note?.let { MarkdownText(it) }
    }
}

// ───────────────────────── interactive study flashcards (`devx-flashcard`) ─────────────────────────

private class StudyCardItem(val front: String, val back: String, val hint: String?)
private class FlashcardSpec(val title: String?, val cards: List<StudyCardItem>)

private fun parseFlashcardSpec(json: String): FlashcardSpec? = runCatching {
    val o = JSONObject(json)
    val arr = o.optJSONArray("cards")
    val cards = if (arr != null) {
        (0 until arr.length()).mapNotNull { idx ->
            val c = arr.optJSONObject(idx) ?: return@mapNotNull null
            val f = c.strOrNull("front") ?: return@mapNotNull null
            val b = c.strOrNull("back") ?: return@mapNotNull null
            StudyCardItem(f, b, c.strOrNull("hint"))
        }
    } else {
        val f = o.strOrNull("front")
        val b = o.strOrNull("back")
        if (f != null && b != null) listOf(StudyCardItem(f, b, o.strOrNull("hint"))) else emptyList()
    }
    if (cards.isEmpty()) return null
    FlashcardSpec(o.strOrNull("title"), cards)
}.getOrNull()

@Composable
fun FlashcardBlock(
    json: String,
    modifier: Modifier = Modifier,
    onSaveCard: ((front: String, back: String) -> Boolean)? = null,
) {
    val spec = remember(json) { parseFlashcardSpec(json) }
    if (spec == null) {
        CodeView("flashcard", json, modifier)
        return
    }
    var index by remember(json) { mutableIntStateOf(0) }
    var flipped by remember(json) { mutableStateOf(false) }
    var showHint by remember(json) { mutableStateOf(false) }
    var savedIndices by remember(json) { mutableStateOf(emptySet<Int>()) }
    val card = spec.cards[index.coerceIn(0, spec.cards.lastIndex)]
    val isSaved = index in savedIndices

    Column(
        modifier
            .fillMaxWidth()
            .clip(studyCardShape)
            .background(DevxColors.Card)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                spec.title ?: "Карточки для запоминания",
                style = DevxType.BodyStrong,
                color = DevxColors.TextPrimary,
            )
            if (spec.cards.size > 1) {
                Text(
                    "${index + 1} / ${spec.cards.size}",
                    style = DevxType.Caption.copy(fontWeight = FontWeight.Medium),
                    color = DevxColors.TextSecondary,
                )
            }
        }

        Box(
            Modifier
                .fillMaxWidth()
                .defaultMinSize(minHeight = 112.dp)
                .clip(RoundedCornerShape(16.dp))
                .background(if (flipped) DevxColors.Accent.copy(alpha = 0.10f) else DevxColors.CardInner)
                .border(
                    BorderStroke(
                        1.5.dp,
                        if (flipped) DevxColors.Accent.copy(alpha = 0.55f) else DevxColors.Outline.copy(alpha = 0.65f),
                    ),
                    RoundedCornerShape(16.dp),
                )
                .pressable(scaleTo = 0.985f, haptic = false, onClick = { flipped = !flipped })
                .padding(16.dp),
        ) {
            AnimatedContent(targetState = Pair(index, flipped), label = "flashcard") { (_, isBack) ->
                Column(
                    Modifier.fillMaxWidth(),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Row(
                        Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            if (isBack) "ОТВЕТ" else "ВОПРОС",
                            style = DevxType.Caption.copy(fontWeight = FontWeight.Bold),
                            color = if (isBack) DevxColors.Accent else DevxColors.TextSecondary,
                        )
                        Text(
                            "Нажми, чтобы перевернуть",
                            style = DevxType.Caption,
                            color = DevxColors.TextDisabled,
                        )
                    }
                    MarkdownText(if (isBack) card.back else card.front)
                    if (!isBack && showHint && card.hint != null) {
                        Spacer(Modifier.height(2.dp))
                        Text(
                            "Подсказка: ${card.hint}",
                            style = DevxType.Caption,
                            color = DevxColors.Warning,
                        )
                    }
                }
            }
        }

        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (spec.cards.size > 1) {
                    StudyPill("Назад") {
                        index = if (index > 0) index - 1 else spec.cards.lastIndex
                        flipped = false
                        showHint = false
                    }
                    StudyPill("Дальше") {
                        index = (index + 1) % spec.cards.size
                        flipped = false
                        showHint = false
                    }
                } else {
                    StudyPill(if (flipped) "Показать вопрос" else "Показать ответ") {
                        flipped = !flipped
                    }
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (!flipped && card.hint != null) {
                    StudyPill(if (showHint) "Скрыть подсказку" else "Подсказка") {
                        showHint = !showHint
                    }
                }
                if (onSaveCard != null) {
                    StudyPill(if (isSaved) "Сохранено ✓" else "В колоду") {
                        if (!isSaved && onSaveCard(card.front, card.back)) {
                            savedIndices = savedIndices + index
                        }
                    }
                }
            }
        }
    }
}

package com.apvcode.devx.ui.chat

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.apvcode.devx.ui.components.pressable
import com.apvcode.devx.ui.markdown.MarkdownText
import com.apvcode.devx.ui.markdown.decorColor
import com.apvcode.devx.ui.theme.DevxColors
import com.apvcode.devx.ui.theme.DevxType
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.roundToLong

private val extraCardShape = RoundedCornerShape(22.dp)

private fun JSONObject.strOrNull(name: String): String? =
    if (has(name) && !isNull(name)) optString(name).takeIf { it.isNotBlank() } else null

// ───────────────────────── vertical timeline (`devx-timeline`) ─────────────────────────

private class TimelineItem(
    val date: String?,
    val title: String?,
    val body: String?,
    val colorKey: String,
)

private class TimelineSpec(val title: String?, val items: List<TimelineItem>)

private fun parseTimelineSpec(json: String): TimelineSpec? = runCatching {
    val o = JSONObject(json)
    val arr = o.optJSONArray("items") ?: return null
    val items = (0 until arr.length()).mapNotNull { idx ->
        val it = arr.optJSONObject(idx) ?: return@mapNotNull null
        val date = it.strOrNull("date") ?: it.strOrNull("time") ?: it.strOrNull("label")
        val title = it.strOrNull("title")
        val body = it.strOrNull("body") ?: it.strOrNull("text")
        if (date == null && title == null && body == null) return@mapNotNull null
        TimelineItem(date, title, body, it.optString("color", "accent"))
    }
    if (items.isEmpty()) return null
    TimelineSpec(o.strOrNull("title"), items)
}.getOrNull()

@Composable
fun TimelineBlock(json: String, modifier: Modifier = Modifier) {
    val spec = remember(json) { parseTimelineSpec(json) }
    if (spec == null) {
        CodeView("timeline", json, modifier)
        return
    }
    val light = DevxColors.palette.light
    val railColor = DevxColors.Outline

    Column(
        modifier
            .fillMaxWidth()
            .clip(extraCardShape)
            .background(DevxColors.Card)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        spec.title?.let { Text(it, style = DevxType.BodyStrong, color = DevxColors.TextPrimary) }

        Column {
            spec.items.forEachIndexed { idx, item ->
                val tone = decorColor(item.colorKey, light, DevxColors.Accent, DevxColors.Accent)
                val isFirst = idx == 0
                val isLast = idx == spec.items.lastIndex
                Row(
                    Modifier
                        .fillMaxWidth()
                        .height(IntrinsicSize.Min),
                ) {
                    // Left rail & circular marker
                    Box(
                        Modifier
                            .width(24.dp)
                            .fillMaxHeight(),
                        contentAlignment = Alignment.TopCenter,
                    ) {
                        Column(Modifier.fillMaxHeight(), horizontalAlignment = Alignment.CenterHorizontally) {
                            Box(
                                Modifier
                                    .width(2.dp)
                                    .height(10.dp)
                                    .background(if (isFirst) DevxColors.Card else railColor),
                            )
                            Box(
                                Modifier
                                    .size(11.dp)
                                    .clip(CircleShape)
                                    .background(tone),
                            )
                            if (!isLast) {
                                Box(
                                    Modifier
                                        .width(2.dp)
                                        .weight(1f)
                                        .background(railColor),
                                )
                            }
                        }
                    }

                    // Content card on right
                    Column(
                        Modifier
                            .weight(1f)
                            .padding(start = 8.dp, bottom = if (isLast) 0.dp else 12.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            item.date?.let { d ->
                                Text(
                                    d,
                                    style = DevxType.Caption.copy(fontWeight = FontWeight.SemiBold),
                                    color = tone,
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(6.dp))
                                        .background(tone.copy(alpha = 0.14f))
                                        .padding(horizontal = 7.dp, vertical = 2.dp),
                                )
                            }
                            item.title?.let { t ->
                                Text(t, style = DevxType.BodyStrong, color = DevxColors.TextPrimary)
                            }
                        }
                        item.body?.let { b -> MarkdownText(b) }
                    }
                }
            }
        }
    }
}

// ───────────────────────── pros/cons or before/after comparison (`devx-compare`) ─────────────────────────

private class CompareSide(val title: String, val colorKey: String, val items: List<String>)
private class CompareSpec(val title: String?, val left: CompareSide, val right: CompareSide)

private fun parseSide(obj: JSONObject?, defaultTitle: String, defaultColor: String): CompareSide? {
    if (obj == null) return null
    val arr = obj.optJSONArray("items") ?: return null
    val items = (0 until arr.length()).mapNotNull { arr.optString(it)?.takeIf { s -> s.isNotBlank() && s != "null" } }
    if (items.isEmpty()) return null
    return CompareSide(obj.strOrNull("title") ?: defaultTitle, obj.optString("color", defaultColor), items)
}

private fun parseStringArray(arr: JSONArray?): List<String> = if (arr == null) emptyList() else {
    (0 until arr.length()).mapNotNull { arr.optString(it)?.takeIf { s -> s.isNotBlank() && s != "null" } }
}

private fun parseCompareSpec(json: String): CompareSpec? = runCatching {
    val o = JSONObject(json)
    val left = parseSide(o.optJSONObject("left"), "Плюсы", "green")
        ?: parseStringArray(o.optJSONArray("pros")).takeIf { it.isNotEmpty() }?.let { CompareSide("Плюсы", "green", it) }
    val right = parseSide(o.optJSONObject("right"), "Минусы", "red")
        ?: parseStringArray(o.optJSONArray("cons")).takeIf { it.isNotEmpty() }?.let { CompareSide("Минусы", "red", it) }
    if (left == null || right == null) return null
    CompareSpec(o.strOrNull("title"), left, right)
}.getOrNull()

@Composable
fun CompareBlock(json: String, modifier: Modifier = Modifier) {
    val spec = remember(json) { parseCompareSpec(json) }
    if (spec == null) {
        CodeView("compare", json, modifier)
        return
    }
    val light = DevxColors.palette.light

    Column(
        modifier
            .fillMaxWidth()
            .clip(extraCardShape)
            .background(DevxColors.Card)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        spec.title?.let { Text(it, style = DevxType.BodyStrong, color = DevxColors.TextPrimary) }

        Row(
            Modifier.fillMaxWidth().height(IntrinsicSize.Min),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            CompareSideCard(spec.left, light, Modifier.weight(1f).fillMaxHeight())
            CompareSideCard(spec.right, light, Modifier.weight(1f).fillMaxHeight())
        }
    }
}

@Composable
private fun CompareSideCard(side: CompareSide, light: Boolean, modifier: Modifier) {
    val tone = decorColor(side.colorKey, light, DevxColors.Accent, DevxColors.TextPrimary)
    Column(
        modifier
            .clip(RoundedCornerShape(14.dp))
            .background(tone.copy(alpha = if (light) 0.10f else 0.12f))
            .border(BorderStroke(1.dp, tone.copy(alpha = 0.28f)), RoundedCornerShape(14.dp))
            .padding(11.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(side.title, style = DevxType.BodyStrong, color = tone)
        side.items.forEach { item ->
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.Top) {
                Text("•", style = DevxType.BodyStrong, color = tone)
                Box(Modifier.weight(1f)) { MarkdownText(item) }
            }
        }
    }
}

// ───────────────────────── horizontal progress/metric bars (`devx-bars`) ─────────────────────────

private class BarItem(
    val label: String,
    val value: Double,
    val max: Double,
    val unit: String?,
    val colorKey: String,
)

private class BarsSpec(val title: String?, val items: List<BarItem>)

private fun parseBarsSpec(json: String): BarsSpec? = runCatching {
    val o = JSONObject(json)
    val arr = o.optJSONArray("items") ?: return null
    val items = (0 until arr.length()).mapNotNull { idx ->
        val it = arr.optJSONObject(idx) ?: return@mapNotNull null
        val label = it.strOrNull("label") ?: it.strOrNull("name") ?: return@mapNotNull null
        val value = it.optDouble("value", Double.NaN)
        if (value.isNaN()) return@mapNotNull null
        val max = it.optDouble("max", 100.0).let { m -> if (m <= 0.0 || m.isNaN()) 100.0 else m }
        BarItem(label, value, max, it.strOrNull("unit"), it.optString("color", "accent"))
    }
    if (items.isEmpty()) return null
    BarsSpec(o.strOrNull("title"), items)
}.getOrNull()

private fun formatBarNumber(v: Double): String {
    val rounded = (v * 10.0).roundToLong() / 10.0
    return if (rounded == rounded.toLong().toDouble()) rounded.toLong().toString() else rounded.toString()
}

@Composable
fun BarsBlock(json: String, modifier: Modifier = Modifier) {
    val spec = remember(json) { parseBarsSpec(json) }
    if (spec == null) {
        CodeView("bars", json, modifier)
        return
    }
    val light = DevxColors.palette.light

    Column(
        modifier
            .fillMaxWidth()
            .clip(extraCardShape)
            .background(DevxColors.Card)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        spec.title?.let { Text(it, style = DevxType.BodyStrong, color = DevxColors.TextPrimary) }

        spec.items.forEach { item ->
            val tone = decorColor(item.colorKey, light, DevxColors.Accent, DevxColors.Accent)
            val fraction = (item.value / item.max).toFloat().coerceIn(0f, 1f)
            val displayValue = buildString {
                append(formatBarNumber(item.value))
                if (item.unit != null) {
                    append(' ').append(item.unit)
                } else if (item.max == 100.0) {
                    append('%')
                } else {
                    append(" / ").append(formatBarNumber(item.max))
                }
            }
            Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                Row(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(item.label, style = DevxType.Body, color = DevxColors.TextPrimary)
                    Text(displayValue, style = DevxType.Caption.copy(fontWeight = FontWeight.SemiBold), color = tone)
                }
                Box(
                    Modifier
                        .fillMaxWidth()
                        .height(8.dp)
                        .clip(RoundedCornerShape(50))
                        .background(DevxColors.CardInner),
                ) {
                    Box(
                        Modifier
                            .fillMaxWidth(fraction)
                            .height(8.dp)
                            .clip(RoundedCornerShape(50))
                            .background(tone),
                    )
                }
            }
        }
    }
}

// ───────────────────────── collapsible accordion (`devx-collapse`) ─────────────────────────

private class CollapseSpec(val title: String, val body: String, val initialOpen: Boolean)

private fun parseCollapseSpec(json: String): CollapseSpec? = runCatching {
    val o = JSONObject(json)
    val title = o.strOrNull("title") ?: "Подробности"
    val body = o.strOrNull("body") ?: o.strOrNull("text") ?: return null
    CollapseSpec(title, body, o.optBoolean("open", false))
}.getOrNull()

@Composable
fun CollapseBlock(json: String, modifier: Modifier = Modifier) {
    val spec = remember(json) { parseCollapseSpec(json) }
    if (spec == null) {
        CodeView("collapse", json, modifier)
        return
    }
    var open by remember(json) { mutableStateOf(spec.initialOpen) }

    Column(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(18.dp))
            .background(DevxColors.Card)
            .border(BorderStroke(1.dp, DevxColors.Outline.copy(alpha = 0.55f)), RoundedCornerShape(18.dp)),
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .pressable(scaleTo = 0.985f, haptic = false, onClick = { open = !open })
                .padding(horizontal = 16.dp, vertical = 13.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(spec.title, style = DevxType.BodyStrong, color = DevxColors.TextPrimary, modifier = Modifier.weight(1f))
            Text(
                if (open) "▾" else "▸",
                style = DevxType.BodyStrong.copy(fontSize = 16.sp),
                color = DevxColors.TextSecondary,
            )
        }
        AnimatedVisibility(visible = open) {
            Box(
                Modifier
                    .fillMaxWidth()
                    .background(DevxColors.CardInner)
                    .padding(horizontal = 16.dp, vertical = 12.dp),
            ) {
                MarkdownText(spec.body)
            }
        }
    }
}

// ───────────────────────── styled quote card (`devx-quote`) ─────────────────────────

private class QuoteSpec(val text: String, val author: String?, val source: String?)

private fun parseQuoteSpec(json: String): QuoteSpec? = runCatching {
    val o = JSONObject(json)
    val text = o.strOrNull("text") ?: o.strOrNull("quote") ?: return null
    QuoteSpec(text, o.strOrNull("author"), o.strOrNull("source"))
}.getOrNull()

@Composable
fun QuoteBlock(json: String, modifier: Modifier = Modifier) {
    val spec = remember(json) { parseQuoteSpec(json) }
    if (spec == null) {
        CodeView("quote", json, modifier)
        return
    }
    Row(
        modifier
            .fillMaxWidth()
            .height(IntrinsicSize.Min)
            .clip(RoundedCornerShape(18.dp))
            .background(DevxColors.Card),
    ) {
        Box(
            Modifier
                .width(4.dp)
                .fillMaxHeight()
                .background(DevxColors.Accent),
        )
        Column(
            Modifier
                .weight(1f)
                .padding(horizontal = 16.dp, vertical = 14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Top) {
                Text(
                    "«",
                    style = DevxType.Large.copy(fontSize = 26.sp, lineHeight = 26.sp),
                    color = DevxColors.Accent.copy(alpha = 0.7f),
                )
                Box(Modifier.weight(1f)) {
                    MarkdownText(spec.text)
                }
            }
            val attrib = listOfNotNull(spec.author, spec.source).joinToString(", ")
            if (attrib.isNotEmpty()) {
                Text(
                    "— $attrib",
                    style = DevxType.Caption.copy(fontStyle = FontStyle.Italic),
                    color = DevxColors.TextSecondary,
                    textAlign = TextAlign.End,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }
    }
}

package com.apvcode.devx.ui.markdown

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.BaselineShift
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.em
import androidx.compose.foundation.text.appendInlineContent
import org.commonmark.ext.gfm.strikethrough.Strikethrough
import org.commonmark.ext.gfm.strikethrough.StrikethroughExtension
import org.commonmark.ext.gfm.tables.TableBlock
import org.commonmark.ext.gfm.tables.TableBody
import org.commonmark.ext.gfm.tables.TableCell
import org.commonmark.ext.gfm.tables.TableHead
import org.commonmark.ext.gfm.tables.TableRow
import org.commonmark.ext.gfm.tables.TablesExtension
import org.commonmark.node.BlockQuote
import org.commonmark.node.BulletList
import org.commonmark.node.Code
import org.commonmark.node.Emphasis
import org.commonmark.node.FencedCodeBlock
import org.commonmark.node.HardLineBreak
import org.commonmark.node.Heading
import org.commonmark.node.HtmlBlock
import org.commonmark.node.HtmlInline
import org.commonmark.node.Image
import org.commonmark.node.IndentedCodeBlock
import org.commonmark.node.Link
import org.commonmark.node.ListItem
import org.commonmark.node.Node
import org.commonmark.node.OrderedList
import org.commonmark.node.Paragraph
import org.commonmark.node.SoftLineBreak
import org.commonmark.node.StrongEmphasis
import org.commonmark.node.Text
import org.commonmark.node.ThematicBreak
import org.commonmark.parser.Parser

/** Word with an annotation label centered right above it (`<ruby note="сущ.">Кошка</ruby>`). */
class RubySpan(val id: String, val word: String, val note: String, val colorKey: String)

/** Inline color circle swatch drawn right beside a HEX color code (`<swatch>#3FB950</swatch>`). */
class SwatchSpan(val id: String, val colorArgb: Int)

/** A piece of rich text: the styled string and which formulas, ruby notes, or color swatches sit inside it. */
class Rich(
    val text: AnnotatedString,
    val mathIds: List<Int>,
    val rubies: List<RubySpan> = emptyList(),
    val swatches: List<SwatchSpan> = emptyList(),
)

sealed interface Md {
    class Para(val rich: Rich) : Md
    class Head(val level: Int, val rich: Rich) : Md
    class Item(val depth: Int, val marker: String, val rich: Rich) : Md
    class Quote(val blocks: List<Md>) : Md
    class CodeBlock(val language: String, val code: String) : Md
    class Table(val header: List<Cell>, val rows: List<List<Cell>>) : Md
    class MathBlock(val math: MathSpan) : Md
    data object Rule : Md
}

class Cell(val rich: Rich, val align: TextAlign)

class MarkdownDoc(val blocks: List<Md>, val math: List<MathSpan>)

/** How much of the reveal animation a block takes: its characters, or one step for pictures and code. */
fun Md.revealLength(): Int = when (this) {
    is Md.Para -> rich.text.length
    is Md.Head -> rich.text.length
    is Md.Item -> rich.text.length + 1
    is Md.Quote -> blocks.sumOf { it.revealLength() }.coerceAtLeast(1)
    else -> 1
}

object MarkdownParser {
    private val parser: Parser = Parser.builder()
        .extensions(listOf(TablesExtension.create(), StrikethroughExtension.create()))
        .build()

    fun parse(markdown: String): MarkdownDoc {
        val extracted = MathExtract.extract(markdown)
        val preprocessed = RichInlinePreprocess.rewrite(extracted.text)
        val document = parser.parse(preprocessed)
        return MarkdownDoc(blocks(document, extracted.math, 0), extracted.math)
    }

    private fun blocks(parent: Node, math: List<MathSpan>, depth: Int): List<Md> {
        val out = ArrayList<Md>()
        var node = parent.firstChild
        while (node != null) {
            when (node) {
                is Paragraph -> out += paragraphBlocks(node, math)
                is Heading -> out += Md.Head(node.level, rich(node, math))
                is BulletList -> items(node, math, depth, out, ordered = false, start = 1)
                is OrderedList -> items(node, math, depth, out, ordered = true, start = node.markerStartNumber ?: 1)
                is BlockQuote -> out += Md.Quote(blocks(node, math, depth))
                is FencedCodeBlock -> out += Md.CodeBlock(node.info.orEmpty().trim(), node.literal.trimEnd('\n'))
                is IndentedCodeBlock -> out += Md.CodeBlock("", node.literal.trimEnd('\n'))
                is ThematicBreak -> out += Md.Rule
                is TableBlock -> table(node, math)?.let { out += it }
                is HtmlBlock -> out += Md.Para(Rich(AnnotatedString(node.literal.trim()), emptyList()))
                else -> Unit
            }
            node = node.next
        }
        return out
    }

    private fun items(list: Node, math: List<MathSpan>, depth: Int, out: MutableList<Md>, ordered: Boolean, start: Int) {
        var n = start
        var item = list.firstChild
        while (item != null) {
            if (item is ListItem) {
                val marker = if (ordered) "${n++}." else if (depth % 2 == 0) "•" else "◦"
                var child = item.firstChild
                var first = true
                while (child != null) {
                    when (child) {
                        is Paragraph -> {
                            val parts = paragraphBlocks(child, math)
                            parts.forEachIndexed { idx, md ->
                                if (first && idx == 0 && md is Md.Para) out += Md.Item(depth, marker, md.rich)
                                else out += md
                            }
                        }
                        is BulletList -> items(child, math, depth + 1, out, false, 1)
                        is OrderedList -> items(child, math, depth + 1, out, true, child.markerStartNumber ?: 1)
                        else -> out += otherBlock(child, math, depth)
                    }
                    first = false
                    child = child.next
                }
            }
            item = item.next
        }
    }

    /** A block inside a list item that is not a paragraph or a list (a code block, a quote, a table). */
    private fun otherBlock(node: Node, math: List<MathSpan>, depth: Int): List<Md> = when (node) {
        is FencedCodeBlock -> listOf(Md.CodeBlock(node.info.orEmpty().trim(), node.literal.trimEnd('\n')))
        is IndentedCodeBlock -> listOf(Md.CodeBlock("", node.literal.trimEnd('\n')))
        is BlockQuote -> listOf(Md.Quote(blocks(node, math, depth)))
        is TableBlock -> listOfNotNull(table(node, math))
        else -> emptyList()
    }

    private fun table(node: TableBlock, math: List<MathSpan>): Md.Table? {
        var header: List<Cell> = emptyList()
        val rows = ArrayList<List<Cell>>()
        var section = node.firstChild
        while (section != null) {
            var row = section.firstChild
            while (row != null) {
                if (row is TableRow) {
                    val cells = ArrayList<Cell>()
                    var cell = row.firstChild
                    while (cell is TableCell) {
                        val align = when (cell.alignment) {
                            TableCell.Alignment.CENTER -> TextAlign.Center
                            TableCell.Alignment.RIGHT -> TextAlign.End
                            else -> TextAlign.Start
                        }
                        cells += Cell(rich(cell, math), align)
                        cell = cell.next
                    }
                    if (section is TableHead) header = cells else rows += cells
                }
                row = row.next
            }
            section = section.next
        }
        return if (header.isEmpty() && rows.isEmpty()) null else Md.Table(header, rows)
    }

    // ---------- inline ----------

    private fun hasDisplayMath(node: Node, math: List<MathSpan>): Boolean {
        var child = node.firstChild
        while (child != null) {
            if (child is Text) {
                for (m in MathExtract.token.findAll(child.literal)) {
                    val id = m.groupValues[1].toIntOrNull() ?: continue
                    if (math.getOrNull(id)?.display == true) return true
                }
            } else if (hasDisplayMath(child, math)) {
                return true
            }
            child = child.next
        }
        return false
    }

    private fun paragraphBlocks(node: Paragraph, math: List<MathSpan>): List<Md> {
        if (!hasDisplayMath(node, math)) return listOf(Md.Para(rich(node, math)))
        val out = ArrayList<Md>()
        var ids = ArrayList<Int>()
        var state = InlineState()
        var builder = AnnotatedString.Builder()

        fun flushPara() {
            while (state.stack.isNotEmpty()) {
                builder.finishTag(state.stack.removeLast(), appendClosingDecor = false)
            }
            val built = builder.toAnnotatedString()
            val text = built.text
            val start = text.indexOfFirst { !it.isWhitespace() }
            if (start >= 0) {
                val end = text.indexOfLast { !it.isWhitespace() }
                out += Md.Para(Rich(built.subSequence(start, end + 1), ids, state.rubies, state.swatches))
            }
            ids = ArrayList()
            state = InlineState()
            builder = AnnotatedString.Builder()
        }

        var cursor = node.firstChild
        while (cursor != null) {
            if (cursor is Text) {
                val literal = cursor.literal
                var last = 0
                for (match in MathExtract.token.findAll(literal)) {
                    val id = match.groupValues[1].toIntOrNull() ?: continue
                    val span = math.getOrNull(id) ?: continue
                    if (span.display) {
                        val before = literal.substring(last, match.range.first)
                        if (before.isNotEmpty()) builder.append(before)
                        flushPara()
                        out += Md.MathBlock(span)
                        last = match.range.last + 1
                    } else {
                        builder.append(literal.substring(last, match.range.first))
                        ids += id
                        builder.appendInlineContent("m$id", span.latex)
                        last = match.range.last + 1
                    }
                }
                if (last < literal.length) builder.append(literal.substring(last))
            } else {
                val consumedEnd = if (cursor is HtmlInline) builder.tryConsumeCapturedTag(cursor, state) else null
                if (consumedEnd != null) {
                    cursor = consumedEnd
                } else {
                    builder.inlineSingle(cursor, math, ids, state)
                }
            }
            cursor = cursor.next
        }
        flushPara()
        return out
    }

    private data class InlineTag(
        val name: String,
        val kind: DecorKind?,
        val colorKey: String?,
        val id: Int,
        val start: Int,
        val isBadge: Boolean = false,
        val isKbd: Boolean = false,
        val isBlank: Boolean = false,
        val isFix: Boolean = false,
        val isColor: Boolean = false,
        val isSup: Boolean = false,
        val isSub: Boolean = false,
        val isAcc: Boolean = false,
    )

    private class InlineState {
        val stack = ArrayDeque<InlineTag>()
        val rubies = ArrayList<RubySpan>()
        val swatches = ArrayList<SwatchSpan>()
        var nextSpoilerId = 1
        var nextRubyId = 1
        var nextSwatchId = 1
    }

    private val openTagRegex = Regex("""^<\s*([A-Za-z][A-Za-z0-9]*)\b([^>]*)>$""")
    private val closeTagRegex = Regex("""^<\s*/\s*([A-Za-z][A-Za-z0-9]*)\s*>$""")
    private fun attrRegex(vararg names: String): Regex =
        Regex("""\b(?:${names.joinToString("|")})\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'/>]+))""", RegexOption.IGNORE_CASE)

    private val colorAttrRegex = attrRegex("color")
    private val noteAttrRegex = attrRegex("note", "top", "label", "rt")
    private val oldAttrRegex = attrRegex("old", "wrong", "was")

    private fun extractAttr(regex: Regex, attrs: String): String? = regex.find(attrs)?.let { m ->
        m.groupValues[1].ifEmpty { m.groupValues[2].ifEmpty { m.groupValues[3] } }.trim()
    }?.takeIf { it.isNotEmpty() }

    private fun rich(parent: Node, math: List<MathSpan>): Rich {
        val ids = ArrayList<Int>()
        val state = InlineState()
        val text = buildAnnotatedString {
            inline(parent.firstChild, math, ids, state)
            while (state.stack.isNotEmpty()) {
                finishTag(state.stack.removeLast(), appendClosingDecor = false)
            }
        }
        return Rich(text, ids, state.rubies, state.swatches)
    }

    private fun AnnotatedString.Builder.finishTag(tag: InlineTag, appendClosingDecor: Boolean) {
        if (appendClosingDecor && tag.isAcc) append('\u0301')
        if (appendClosingDecor && (tag.isBadge || tag.isBlank)) append(CODE_PAD)
        if (appendClosingDecor && tag.isKbd) { append(CODE_PAD); append(CODE_PAD) }
        val end = length
        if (end <= tag.start) return
        if (tag.kind != null) {
            addStringAnnotation(DECOR_TAG, encodeDecor(tag.kind, tag.colorKey ?: "default", tag.id), tag.start, end)
        }
        if (tag.isColor) {
            addStringAnnotation(COLOR_TAG, tag.colorKey ?: "accent", tag.start, end)
        }
        when {
            tag.isBadge -> addStyle(SpanStyle(fontSize = 0.84.em, fontWeight = FontWeight.SemiBold), tag.start, end)
            tag.isKbd -> addStyle(SpanStyle(fontFamily = FontFamily.Monospace, fontSize = 0.84.em, fontWeight = FontWeight.Medium), tag.start, end)
            tag.isBlank || tag.isFix || tag.isAcc -> addStyle(SpanStyle(fontWeight = FontWeight.SemiBold), tag.start, end)
            tag.isSup -> addStyle(SpanStyle(baselineShift = BaselineShift.Superscript, fontSize = 0.72.em), tag.start, end)
            tag.isSub -> addStyle(SpanStyle(baselineShift = BaselineShift.Subscript, fontSize = 0.72.em), tag.start, end)
        }
    }

    /** Captures `<ruby note="...">word</ruby>` / `<gloss>` / `<pos>` and `<swatch>#HEX</swatch>` inline spans up to their closing tag. */
    private fun AnnotatedString.Builder.tryConsumeCapturedTag(node: HtmlInline, state: InlineState): Node? {
        val trimmed = node.literal.trim()
        if (trimmed.endsWith("/>")) return null
        val open = openTagRegex.matchEntire(trimmed) ?: return null
        val rawName = open.groupValues[1].lowercase()
        val isRuby = rawName == "ruby" || rawName == "gloss" || rawName == "pos"
        val isSwatch = rawName == "swatch"
        if (!isRuby && !isSwatch) return null

        val attrs = open.groupValues[2]
        val attrColor = extractAttr(colorAttrRegex, attrs)?.lowercase()

        if (isRuby) {
            var note = extractAttr(noteAttrRegex, attrs).orEmpty()
            val wordBuf = StringBuilder()
            var inRt = false
            val rtBuf = StringBuilder()
            var cur = node.next
            while (cur != null) {
                when (cur) {
                    is HtmlInline -> {
                        val c = closeTagRegex.matchEntire(cur.literal.trim())?.groupValues?.get(1)?.lowercase()
                        if (c == rawName) {
                            val word = wordBuf.toString().trim()
                            val finalNote = note.ifBlank { rtBuf.toString().trim() }
                            if (word.isEmpty() || finalNote.isEmpty()) return null
                            val rid = "r${state.nextRubyId++}"
                            state.rubies += RubySpan(rid, word, finalNote, attrColor ?: "muted")
                            appendInlineContent(rid, word)
                            return cur
                        }
                        if (c == "rt") { inRt = false; cur = cur.next; continue }
                        val innerOpen = openTagRegex.matchEntire(cur.literal.trim())?.groupValues?.get(1)?.lowercase()
                        if (innerOpen == "rt") { inRt = true; cur = cur.next; continue }
                        return null
                    }
                    is Text -> if (inRt) rtBuf.append(cur.literal) else wordBuf.append(cur.literal)
                    is SoftLineBreak -> if (inRt) rtBuf.append(' ') else wordBuf.append(' ')
                    is Code -> if (inRt) rtBuf.append(cur.literal) else wordBuf.append(cur.literal)
                    else -> return null
                }
                cur = cur.next
            }
            return null
        }

        // <swatch>#3FB950</swatch>
        val hexBuf = StringBuilder()
        var cur = node.next
        while (cur != null) {
            when (cur) {
                is HtmlInline -> {
                    val c = closeTagRegex.matchEntire(cur.literal.trim())?.groupValues?.get(1)?.lowercase()
                    if (c == "swatch") {
                        val inner = hexBuf.toString().trim()
                        val argb = parseHexColorArgb(attrColor ?: inner)
                        if (argb == null) {
                            append(inner)
                            return cur
                        }
                        val swId = "sw${state.nextSwatchId++}"
                        state.swatches += SwatchSpan(swId, argb)
                        appendInlineContent(swId, "●")
                        if (inner.isNotEmpty()) {
                            append(CODE_PAD)
                            pushStringAnnotation(CODE_TAG, "1")
                            withStyle(SpanStyle(fontFamily = FontFamily.Monospace)) {
                                append(CODE_PAD); append(inner); append(CODE_PAD)
                            }
                            pop()
                        }
                        return cur
                    }
                    return null
                }
                is Text -> hexBuf.append(cur.literal)
                is Code -> hexBuf.append(cur.literal)
                else -> return null
            }
            cur = cur.next
        }
        return null
    }

    private fun AnnotatedString.Builder.handleHtmlInline(literal: String, state: InlineState) {
        val close = closeTagRegex.matchEntire(literal.trim())
        if (close != null) {
            val targetName = canonicalTagName(close.groupValues[1].lowercase())
            val idx = state.stack.indexOfLast { canonicalTagName(it.name) == targetName }
            if (idx >= 0) {
                val closing = state.stack.removeAt(idx)
                finishTag(closing, appendClosingDecor = true)
            }
            return
        }

        val trimmed = literal.trim()
        val selfClose = trimmed.endsWith("/>")
        val open = openTagRegex.matchEntire(if (selfClose) trimmed.dropLast(2) + ">" else trimmed) ?: return
        val rawName = open.groupValues[1].lowercase()
        if (rawName == "br") {
            append('\n')
            return
        }
        if (selfClose) return

        val attrs = open.groupValues[2]
        val attrColor = extractAttr(colorAttrRegex, attrs)?.lowercase()

        if (rawName == "fix" || rawName == "corr") {
            val old = extractAttr(oldAttrRegex, attrs)
            if (old != null) {
                pushStringAnnotation(COLOR_TAG, "red")
                withStyle(SpanStyle(textDecoration = TextDecoration.LineThrough)) { append(old) }
                pop()
                append(' ')
            }
        }

        val start = length
        val tag = when (rawName) {
            "u" -> InlineTag(rawName, DecorKind.UNDERLINE_SOLID, attrColor ?: "default", 0, start)
            "u1", "subj" -> InlineTag(rawName, DecorKind.UNDERLINE_SOLID, attrColor ?: "blue", 0, start)
            "u2", "pred" -> InlineTag(rawName, DecorKind.UNDERLINE_DOUBLE, attrColor ?: "red", 0, start)
            "ud", "obj" -> InlineTag(rawName, DecorKind.UNDERLINE_DASHED, attrColor ?: "amber", 0, start)
            "udad", "adv" -> InlineTag(rawName, DecorKind.UNDERLINE_DASHDOT, attrColor ?: "green", 0, start)
            "uw", "attr" -> InlineTag(rawName, DecorKind.UNDERLINE_WAVY, attrColor ?: "purple", 0, start)
            "mark", "hl" -> InlineTag(rawName, DecorKind.HIGHLIGHT, attrColor ?: "yellow", 0, start)
            "badge", "tag" -> InlineTag(rawName, DecorKind.BADGE, attrColor ?: "accent", 0, start, isBadge = true, isColor = true)
            "kbd" -> InlineTag(rawName, DecorKind.KBD, attrColor ?: "default", 0, start, isKbd = true)
            "blank", "gap" -> InlineTag(rawName, DecorKind.BLANK, attrColor ?: "green", state.nextSpoilerId++, start, isBlank = true, isColor = true)
            "fix", "corr" -> InlineTag(rawName, DecorKind.HIGHLIGHT, attrColor ?: "green", 0, start, isFix = true, isColor = true)
            "spoiler" -> InlineTag(rawName, DecorKind.SPOILER, attrColor ?: "default", state.nextSpoilerId++, start)
            "c", "color", "span" -> InlineTag(rawName, null, attrColor ?: "accent", 0, start, isColor = true)
            "sup" -> InlineTag(rawName, null, null, 0, start, isSup = true)
            "sub" -> InlineTag(rawName, null, null, 0, start, isSub = true)
            "acc" -> InlineTag(rawName, null, attrColor ?: "accent", 0, start, isColor = true, isAcc = true)
            else -> null
        } ?: return

        if (tag.isBadge || tag.isBlank) append(CODE_PAD)
        if (tag.isKbd) { append(CODE_PAD); append(CODE_PAD) }
        state.stack.addLast(tag)
    }

    private fun canonicalTagName(name: String): String = when (name) {
        "subj" -> "u1"
        "pred" -> "u2"
        "obj" -> "ud"
        "adv" -> "udad"
        "attr" -> "uw"
        "hl" -> "mark"
        "tag" -> "badge"
        "gap" -> "blank"
        "corr" -> "fix"
        "color", "span" -> "c"
        else -> name
    }

    private fun AnnotatedString.Builder.inline(first: Node?, math: List<MathSpan>, ids: MutableList<Int>, state: InlineState) {
        var cursor = first
        while (cursor != null) {
            val consumedEnd = if (cursor is HtmlInline) tryConsumeCapturedTag(cursor, state) else null
            if (consumedEnd != null) {
                cursor = consumedEnd.next
            } else {
                inlineSingle(cursor, math, ids, state)
                cursor = cursor.next
            }
        }
    }

    private fun AnnotatedString.Builder.inlineSingle(node: Node, math: List<MathSpan>, ids: MutableList<Int>, state: InlineState) {
        when (node) {
            is Text -> appendWithMath(node.literal, math, ids)
            is SoftLineBreak -> append(' ')
            is HardLineBreak -> append('\n')
            is Emphasis -> withStyle(SpanStyle(fontStyle = FontStyle.Italic)) { inline(node.firstChild, math, ids, state) }
            is StrongEmphasis -> withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { inline(node.firstChild, math, ids, state) }
            is Strikethrough -> withStyle(SpanStyle(textDecoration = TextDecoration.LineThrough)) { inline(node.firstChild, math, ids, state) }
            // Tagged, not coloured: the colours follow the theme and are put on when the text is drawn (see CODE_TAG in MarkdownView).
            is Code -> { pushStringAnnotation(CODE_TAG, "1"); withStyle(SpanStyle(fontFamily = FontFamily.Monospace)) { append(CODE_PAD); append(node.literal); append(CODE_PAD) }; pop() }
            is Link -> withLink(
                LinkAnnotation.Url(node.destination, TextLinkStyles(SpanStyle(textDecoration = TextDecoration.Underline))),
            ) { inline(node.firstChild, math, ids, state) }
            is Image -> inline(node.firstChild, math, ids, state)
            is HtmlInline -> handleHtmlInline(node.literal, state)
            else -> inline(node.firstChild, math, ids, state)
        }
    }

    /** Text may carry formula tokens: each becomes an inline picture slot (`appendInlineContent`). */
    private fun AnnotatedString.Builder.appendWithMath(literal: String, math: List<MathSpan>, ids: MutableList<Int>) {
        var last = 0
        for (match in MathExtract.token.findAll(literal)) {
            append(literal.substring(last, match.range.first))
            val id = match.groupValues[1].toInt()
            if (id in math.indices) {
                ids += id
                appendInlineContent("m$id", math[id].latex)
            }
            last = match.range.last + 1
        }
        append(literal.substring(last))
    }
}

/** Marks inline code in a [Rich] text so that the view can colour it for the theme in use. */
internal const val CODE_TAG = "devx-code"

/** A thin space inside each end of inline code: the room the rounded chip needs around the letters. */
internal const val CODE_PAD = '\u2009'

package com.apvcode.devx.ui.markdown

import androidx.compose.ui.graphics.Color

internal const val DECOR_TAG = "devx-decor"
internal const val COLOR_TAG = "devx-color"

enum class DecorKind {
    UNDERLINE_SOLID,
    UNDERLINE_DOUBLE,
    UNDERLINE_DASHED,
    UNDERLINE_DASHDOT,
    UNDERLINE_WAVY,
    HIGHLIGHT,
    BADGE,
    SPOILER,
    KBD,
    BLANK,
}

data class DecorSpan(
    val range: IntRange,
    val kind: DecorKind,
    val colorKey: String,
    val id: Int,
)

internal fun encodeDecor(kind: DecorKind, colorKey: String, id: Int): String =
    "${kind.name}|$colorKey|$id"

internal fun decodeDecor(value: String, range: IntRange): DecorSpan? {
    val parts = value.split('|', limit = 3)
    if (parts.size < 3) return null
    val kind = DecorKind.entries.firstOrNull { it.name == parts[0] } ?: return null
    val id = parts[2].toIntOrNull() ?: 0
    return DecorSpan(range, kind, parts[1], id)
}

/**
 * Rewrites shorthand `==highlight==` and `||spoiler||` into `<mark>` / `<spoiler>` tags before CommonMark parses,
 * while leaving fenced code blocks, inline code, math tokens, and Markdown table rows untouched.
 */
object RichInlinePreprocess {
    private const val PROT_OPEN = '\uE004'
    private const val PROT_CLOSE = '\uE005'

    private val fenced = Regex("(?s)(```|~~~).*?(\\1|\\z)")
    private val inlineCode = Regex("`+[^`\\n]+?`+")
    private val highlight = Regex("==([^=\\n]+?)==")
    private val spoiler = Regex("\\|\\|([^|\\n]+?)\\|\\|")

    fun rewrite(text: String): String {
        if ("==" !in text && "||" !in text) return text

        val protectedChunks = ArrayList<String>()
        fun protect(input: String, regex: Regex) = regex.replace(input) {
            protectedChunks += it.value
            "$PROT_OPEN${protectedChunks.size - 1}$PROT_CLOSE"
        }

        var working = protect(text, fenced)
        working = protect(working, inlineCode)
        working = protect(working, MathExtract.token)

        val lines = working.split("\n")
        val rebuilt = StringBuilder(working.length)
        for (idx in lines.indices) {
            var line = lines[idx]
            if ("==" in line) {
                line = highlight.replace(line) { m ->
                    val inner = m.groupValues[1]
                    if (inner.isBlank() || inner.startsWith('=') || inner.endsWith('=')) m.value
                    else "<mark>$inner</mark>"
                }
            }
            if ("||" in line && !line.trimStart().startsWith("|")) {
                line = spoiler.replace(line) { m ->
                    val inner = m.groupValues[1]
                    if (inner.isBlank()) m.value else "<spoiler>$inner</spoiler>"
                }
            }
            rebuilt.append(line)
            if (idx < lines.lastIndex) rebuilt.append('\n')
        }

        return Regex("$PROT_OPEN(\\d+)$PROT_CLOSE").replace(rebuilt.toString()) {
            protectedChunks[it.groupValues[1].toInt()]
        }
    }
}

/** Semantic & notebook ink/marker colours tuned for both light and dark Devx themes. */
internal fun decorColor(key: String, light: Boolean, accent: Color, textPrimary: Color): Color {
    return when (key.trim().lowercase()) {
        "yellow" -> if (light) Color(0xFFB38600) else Color(0xFFF5C842)
        "green" -> if (light) Color(0xFF1E8E3E) else Color(0xFF5AD47A)
        "blue" -> if (light) Color(0xFF1967D2) else Color(0xFF6BA6FF)
        "pink" -> if (light) Color(0xFFC2185B) else Color(0xFFFF7AA8)
        "red" -> if (light) Color(0xFFC5221F) else Color(0xFFFF6B68)
        "amber" -> if (light) Color(0xFFC27400) else Color(0xFFFFB74D)
        "purple" -> if (light) Color(0xFF7B1FA2) else Color(0xFFC78DFF)
        "orange" -> if (light) Color(0xFFD55400) else Color(0xFFFF934F)
        "teal" -> if (light) Color(0xFF00796B) else Color(0xFF4CD9C8)
        "muted" -> if (light) Color(0xFF6B6B6B) else Color(0xFF9A9A9A)
        "accent" -> accent
        else -> textPrimary
    }
}

/** Parses `#RGB`, `#RRGGBB`, or `#AARRGGBB` (with optional `#`) into an ARGB Int, or null if invalid. */
fun parseHexColorArgb(raw: String): Int? {
    val clean = raw.trim().removePrefix("#")
    if (clean.isEmpty() || !clean.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' }) return null
    val hex8 = when (clean.length) {
        3 -> "FF${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}"
        6 -> "FF$clean"
        8 -> clean
        else -> return null
    }
    return hex8.toLongOrNull(16)?.toInt()
}

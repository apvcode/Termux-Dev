package com.apvcode.devx.ui.markdown

class MathSpan(val latex: String, val display: Boolean)

class Extracted(val text: String, val math: List<MathSpan>)

/**
 * Markdown would mangle formulas (`_`, `*`, `\` mean things to it), so they are cut out first and
 * replaced by tokens, then put back as pictures. Code is left alone: a `$` in code is just a `$`.
 *
 * Recognised: `$$…$$` and `\[…\]` (display), `\(…\)` and `$…$` (inline). A lone `$` followed by a
 * space or a number ("it costs $5 and $10") is money, not a formula.
 */
object MathExtract {
    const val OPEN = ''
    const val CLOSE = ''
    private const val CODE_OPEN = ''
    private const val CODE_CLOSE = ''

    val token = Regex("$OPEN(\\d+)$CLOSE")

    private val fenced = Regex("(?s)(```|~~~).*?(\\1|\\z)")
    private val inlineCode = Regex("`+[^`\\n]+?`+")
    private val displayDollar = Regex("(?s)\\$\\$(.+?)\\$\\$")
    private val displayBracket = Regex("(?s)\\\\\\[(.+?)\\\\\\]")
    private val bareEnv = Regex("(?s)\\\\begin\\{(align\\*?|aligned|equation\\*?|gather\\*?|multline\\*?|cases|dcases|rcases|pmatrix|bmatrix|Bmatrix|vmatrix|Vmatrix|matrix|array|split|eqnarray\\*?)\\}.*?\\\\end\\{\\1\\}")
    private val inlineParen = Regex("(?s)\\\\\\((.+?)\\\\\\)")
    private val inlineDollar = Regex("(?<![\\\\$\\d])\\$(?![\\s$])([^$\\n]+?)(?<!\\s)\\$(?![\\d$])")
    private val inlineDollarSpaced = Regex("(?<![\\\\$\\d])\\$\\s+([^$\\n]+?)\\s+\\$(?![\\d$])")

    private fun looksLikeMath(inner: String): Boolean {
        val s = inner.trim()
        if (s.isEmpty()) return false
        if (s.length == 1 && (s[0] in 'A'..'Z' || s[0] in 'a'..'z' || s[0] in 'Α'..'Ω' || s[0] in 'α'..'ω')) return true
        return s.any { it in "\\^_=+-*/<>{}()" }
    }

    fun extract(source: String): Extracted {
        if ('$' !in source && '\\' !in source) return Extracted(source, emptyList())

        val code = ArrayList<String>()
        fun protect(text: String, regex: Regex) = regex.replace(text) {
            code += it.value
            "$CODE_OPEN${code.size - 1}$CODE_CLOSE"
        }
        var text = protect(protect(source, fenced), inlineCode)

        val math = ArrayList<MathSpan>()
        fun cut(input: String, regex: Regex, display: Boolean) = regex.replace(input) {
            math += MathSpan(it.groupValues[1].trim(), display)
            "$OPEN${math.size - 1}$CLOSE"
        }
        text = cut(text, displayDollar, true)
        text = cut(text, displayBracket, true)
        text = bareEnv.replace(text) {
            math += MathSpan(it.value.trim(), true)
            "$OPEN${math.size - 1}$CLOSE"
        }
        text = cut(text, inlineParen, false)
        text = cut(text, inlineDollar, false)
        text = inlineDollarSpaced.replace(text) { m ->
            val inner = m.groupValues[1].trim()
            if (looksLikeMath(inner)) {
                math += MathSpan(inner, false)
                "$OPEN${math.size - 1}$CLOSE"
            } else {
                m.value
            }
        }

        text = Regex("$CODE_OPEN(\\d+)$CODE_CLOSE").replace(text) { code[it.groupValues[1].toInt()] }
        return Extracted(text, math)
    }
}

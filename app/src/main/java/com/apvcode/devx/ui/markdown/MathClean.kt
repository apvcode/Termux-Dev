package com.apvcode.devx.ui.markdown

/**
 * Formulas come from models written for a browser: money signs, `\dfrac`, `\tag`, and unicode symbols that JLatexMath does not
 * know (`×`, `≤`, `π`, `°`). A single unknown character makes the whole formula fail, so the text is quietly rewritten into the
 * LaTeX the renderer understands. What cannot be turned into LaTeX stays as it is and is shown as plain text instead.
 */
object MathClean {
    /** Commands that are not needed for drawing, or are not understood: removed whole, with their argument. */
    private val DROP_WITH_ARG = listOf("tag", "label", "eqref", "color", "textcolor", "hspace", "vspace", "hfill", "vphantom")
    /** Commands that do nothing here but are harmless alone. */
    private val DROP = listOf("displaystyle", "textstyle", "scriptstyle", "limits", "nolimits", "nonumber", "notag", "mathstrut", "strut", "allowbreak", "quad", "qquad")
    /** Sizes and alignment hints that the renderer ignores anyway. */
    private val DROP_SIZED = listOf("big", "Big", "bigg", "Bigg", "bigl", "bigr", "Bigl", "Bigr", "biggl", "biggr", "Biggl", "Biggr")

    private val FRACTION = listOf("dfrac" to "frac", "tfrac" to "frac", "cfrac" to "frac")

    private val ENV_MAP = listOf(
        "align\\*" to "aligned",
        "align" to "aligned",
        "flalign\\*" to "aligned",
        "flalign" to "aligned",
        "equation\\*" to "aligned",
        "equation" to "aligned",
        "gather\\*" to "aligned",
        "gather" to "aligned",
        "multline\\*" to "aligned",
        "multline" to "aligned",
        "eqnarray\\*" to "aligned",
        "eqnarray" to "aligned",
        "split" to "aligned",
        "dcases" to "cases",
        "rcases" to "cases",
        "smallmatrix" to "matrix",
    )

    /** Unicode that has to become a command, or the formula is not drawn at all. */
    private val SYMBOLS = linkedMapOf(
        "×" to "\\times ", "·" to "\\cdot ", "÷" to "\\div ", "±" to "\\pm ", "∓" to "\\mp ",
        "≤" to "\\le ", "≥" to "\\ge ", "≠" to "\\ne ", "≈" to "\\approx ", "≡" to "\\equiv ", "∼" to "\\sim ",
        "∝" to "\\propto ", "≃" to "\\simeq ", "≅" to "\\cong ", "△" to "\\triangle ", "∴" to "\\therefore ", "∵" to "\\because ", "ℏ" to "\\hbar ",
        "∞" to "\\infty ", "√" to "\\sqrt ", "∑" to "\\sum ", "∏" to "\\prod ", "∫" to "\\int ",
        "∂" to "\\partial ", "∇" to "\\nabla ", "∈" to "\\in ", "∉" to "\\notin ", "⊂" to "\\subset ", "⊆" to "\\subseteq ",
        "∪" to "\\cup ", "∩" to "\\cap ", "∀" to "\\forall ", "∃" to "\\exists ", "∅" to "\\emptyset ",
        "→" to "\\to ", "←" to "\\leftarrow ", "↔" to "\\leftrightarrow ", "⇒" to "\\Rightarrow ", "⇐" to "\\Leftarrow ", "⇔" to "\\Leftrightarrow ",
        "∠" to "\\angle ", "⊥" to "\\perp ", "∥" to "\\parallel ", "℃" to "^{\\circ}\\mathrm{C}", "°" to "^{\\circ}", "′" to "'", "″" to "''",
        "−" to "-", "–" to "-", "—" to "-", "…" to "\\ldots ", "⋅" to "\\cdot ", "∙" to "\\cdot ",
        "⁰" to "^0", "¹" to "^1", "²" to "^2", "³" to "^3", "⁴" to "^4", "⁵" to "^5", "⁶" to "^6", "⁷" to "^7", "⁸" to "^8", "⁹" to "^9",
        "½" to "\\frac{1}{2}", "¼" to "\\frac{1}{4}", "¾" to "\\frac{3}{4}", "⅓" to "\\frac{1}{3}", "⅔" to "\\frac{2}{3}",
        "«" to "\"", "»" to "\"",
        "α" to "\\alpha ", "β" to "\\beta ", "γ" to "\\gamma ", "δ" to "\\delta ", "ε" to "\\varepsilon ", "ζ" to "\\zeta ",
        "η" to "\\eta ", "θ" to "\\theta ", "ι" to "\\iota ", "κ" to "\\kappa ", "λ" to "\\lambda ", "μ" to "\\mu ",
        "ν" to "\\nu ", "ξ" to "\\xi ", "π" to "\\pi ", "ρ" to "\\rho ", "σ" to "\\sigma ", "τ" to "\\tau ",
        "υ" to "\\upsilon ", "φ" to "\\varphi ", "χ" to "\\chi ", "ψ" to "\\psi ", "ω" to "\\omega ",
        "Γ" to "\\Gamma ", "Δ" to "\\Delta ", "Θ" to "\\Theta ", "Λ" to "\\Lambda ", "Ξ" to "\\Xi ", "Π" to "\\Pi ",
        "Σ" to "\\Sigma ", "Φ" to "\\Phi ", "Ψ" to "\\Psi ", "Ω" to "\\Omega ",
    )

    private val LEFT_CMD = Regex("\\\\left(?![A-Za-z])")
    private val RIGHT_CMD = Regex("\\\\right(?![A-Za-z])")
    private val TEXT_CMDS = setOf("text", "textrm", "textbf", "textit", "mathrm", "mbox", "operatorname")
    private val CYRILLIC_PHRASE = Regex("[А-Яа-яЁё]+(?:[ -][А-Яа-яЁё]+)*")

    /** The formula as the renderer likes it: the same formula, written the way it can draw it. */
    fun clean(source: String): String {
        var s = source.trim()
        // A model sometimes writes the delimiters into the formula itself.
        s = s.removePrefix("$$").removePrefix("\\[").removePrefix("$").removePrefix("\\(").trim()
        s = s.removeSuffix("$$").removeSuffix("\\]").removeSuffix("$").removeSuffix("\\)").trim()
        if (s.isEmpty()) return s

        for ((from, to) in FRACTION) s = s.replace("\\$from", "\\$to")

        // Map unsupported environments (align*, equation, dcases, etc.) to JLatexMath-supported ones.
        s = s.replace(Regex("\\\\begin\\{alignedat\\}(?:\\{[^{}]*\\})?")) { "\\begin{aligned}" }
        s = s.replace("\\end{alignedat}", "\\end{aligned}")
        for ((from, to) in ENV_MAP) {
            s = s.replace(Regex("\\\\begin\\{$from\\}")) { "\\begin{$to}" }
            s = s.replace(Regex("\\\\end\\{$from\\}")) { "\\end{$to}" }
        }

        for (name in DROP_WITH_ARG) s = s.replace(Regex("\\\\$name\\s*\\{[^{}]*\\}"), " ")
        for (name in DROP) s = s.replace(Regex("\\\\$name(?![A-Za-z])\\s*"), " ")
        for (name in DROP_SIZED) s = s.replace(Regex("\\\\$name(?![A-Za-z])\\s*"), " ")

        // Rewrite common LaTeX commands that JLatexMath does not natively define.
        s = s.replace(Regex("\\\\implies(?![A-Za-z])\\s*"), "\\\\Rightarrow ")
        s = s.replace(Regex("\\\\impliedby(?![A-Za-z])\\s*"), "\\\\Leftarrow ")
        s = s.replace(Regex("\\\\iff(?![A-Za-z])\\s*"), "\\\\Leftrightarrow ")
        s = s.replace(Regex("\\\\leqslant(?![A-Za-z])\\s*"), "\\\\le ")
        s = s.replace(Regex("\\\\geqslant(?![A-Za-z])\\s*"), "\\\\ge ")
        s = s.replace(Regex("\\\\neq(?![A-Za-z])\\s*"), "\\\\ne ")
        s = s.replace(Regex("\\\\varnothing(?![A-Za-z])\\s*"), "\\\\emptyset ")
        s = s.replace(Regex("\\\\land(?![A-Za-z])\\s*"), "\\\\wedge ")
        s = s.replace(Regex("\\\\lor(?![A-Za-z])\\s*"), "\\\\vee ")
        s = s.replace(Regex("\\\\lnot(?![A-Za-z])\\s*"), "\\\\neg ")
        s = s.replace(Regex("\\\\colon(?![A-Za-z])\\s*"), ": ")
        s = s.replace(Regex("\\\\[lr]vert(?![A-Za-z])"), "|")
        s = s.replace(Regex("\\\\[lr]Vert(?![A-Za-z])"), "\\\\|")
        s = s.replace(Regex("\\\\(?:boldsymbol|bm)(?![A-Za-z])"), "\\\\mathbf")
        s = s.replace(Regex("\\\\operatorname\\*?(?![A-Za-z])"), "\\\\mathrm")
        s = s.replace(Regex("\\\\[dt]binom(?![A-Za-z])"), "\\\\binom")
        s = s.replace(Regex("\\\\degree(?![A-Za-z])"), "^{\\\\circ}")
        s = s.replace(Regex("\\\\celsius(?![A-Za-z])"), "^{\\\\circ}\\\\mathrm{C}")
        s = s.replace(Regex("\\\\pmod\\s*\\{([^{}]*)\\}")) { m -> "\\;(\\mathrm{mod}\\; ${m.groupValues[1]})" }
        s = s.replace(Regex("\\\\bmod(?![A-Za-z])\\s*"), "\\\\;\\\\mathrm{mod}\\\\; ")
        s = s.replace(Regex("\\\\(?:cancel|bcancel|xcancel)\\s*\\{([^{}]*)\\}")) { m -> "{${m.groupValues[1]}}" }
        s = s.replace(Regex("\\\\xrightarrow(?:\\[[^\\]]*\\])?\\s*\\{([^{}]*)\\}")) { m -> "\\stackrel{${m.groupValues[1]}}{\\longrightarrow}" }
        s = s.replace(Regex("\\\\xleftarrow(?:\\[[^\\]]*\\])?\\s*\\{([^{}]*)\\}")) { m -> "\\stackrel{${m.groupValues[1]}}{\\longleftarrow}" }
        s = s.replace(Regex("\\\\SI\\s*\\{([^{}]*)\\}\\s*\\{([^{}]*)\\}")) { m -> "${m.groupValues[1]}\\;\\mathrm{${m.groupValues[2]}}" }
        s = s.replace(Regex("\\\\(?:si|unit)\\s*\\{([^{}]*)\\}")) { m -> "\\mathrm{${m.groupValues[1]}}" }
        s = s.replace(Regex("\\\\ce\\s*\\{([^{}]*)\\}")) { m -> cleanChem(m.groupValues[1]) }

        s = balanceLeftRight(s)
        s = s.replace("\\\\displaystyle", "")
        for ((glyph, command) in SYMBOLS) s = s.replace(glyph, command)
        // Non-breaking and thin spaces are not characters this renderer knows.
        s = s.replace('\u00A0', ' ').replace('\u2009', ' ').replace('\u202F', ' ').replace('\u2212', '-')
        // Money inside a formula is a text: $5 → \$5 (a lone $ would end the formula).
        s = s.replace(Regex("(?<!\\\\)\\$")) { "\\" + it.value }
        s = wrapBareCyrillic(s)
        s = wrapTopLevelLineBreaks(s)
        s = balanceBraces(s)
        s = s.replace(Regex("(?<!\\\\)\\\\$"), "")
        return s.replace(Regex("\\s+"), " ").trim()
    }

    /** Preserves paired `\left...\right` (including `\left\{...\right.`) while stripping unmatched ones that break parsing. */
    private fun balanceLeftRight(s: String): String {
        val leftCount = LEFT_CMD.findAll(s).count()
        val rightCount = RIGHT_CMD.findAll(s).count()
        if (leftCount == rightCount) return s
        return s.replace("\\left.", "")
            .replace("\\right.", "")
            .replace(LEFT_CMD, "")
            .replace(RIGHT_CMD, "")
    }

    private fun cleanChem(raw: String): String {
        var chem = raw.trim()
        chem = chem.replace("<=>", " \\rightleftharpoons ")
        chem = chem.replace("->", " \\to ")
        chem = chem.replace(Regex("([A-Za-z)])(\\d+)")) { m -> "${m.groupValues[1]}_{${m.groupValues[2]}}" }
        return "\\mathrm{$chem}"
    }

    /** Wraps bare Cyrillic phrases (e.g. `F_{трения}`) in `\text{...}` without touching text already inside `\text{...}` or `\mathrm{...}`. */
    private fun wrapBareCyrillic(s: String): String {
        val out = StringBuilder(s.length)
        val textBraceDepths = ArrayDeque<Int>()
        var depth = 0
        var i = 0
        while (i < s.length) {
            val c = s[i]
            if (c == '\\') {
                if (i + 1 < s.length) {
                    val cmdStart = i + 1
                    var cmdEnd = cmdStart
                    while (cmdEnd < s.length && s[cmdEnd].isLetter()) cmdEnd++
                    val cmd = s.substring(cmdStart, cmdEnd)
                    if (cmd in TEXT_CMDS) {
                        var bracePos = cmdEnd
                        while (bracePos < s.length && s[bracePos] == ' ') bracePos++
                        if (bracePos < s.length && s[bracePos] == '{') {
                            out.append(s, i, bracePos + 1)
                            depth++
                            textBraceDepths.addLast(depth)
                            i = bracePos + 1
                            continue
                        }
                    }
                    out.append(s, i, maxOf(cmdEnd, i + 2))
                    i = maxOf(cmdEnd, i + 2)
                    continue
                }
                out.append(c)
                i++
                continue
            }
            if (c == '{') {
                depth++
                out.append(c)
                i++
                continue
            }
            if (c == '}') {
                if (textBraceDepths.isNotEmpty() && textBraceDepths.last() == depth) {
                    textBraceDepths.removeLast()
                }
                if (depth > 0) depth--
                out.append(c)
                i++
                continue
            }
            if (textBraceDepths.isEmpty() && isCyrillic(c)) {
                val m = CYRILLIC_PHRASE.matchAt(s, i)
                if (m != null) {
                    out.append("\\text{").append(m.value).append('}')
                    i = m.range.last + 1
                    continue
                }
            }
            out.append(c)
            i++
        }
        return out.toString()
    }

    private fun isCyrillic(c: Char): Boolean = c in '\u0400'..'\u04FF'

    /** If a formula uses top-level `\\` line breaks without an environment, wrap it in `aligned` so JLatexMath splits the lines. */
    private fun wrapTopLevelLineBreaks(s: String): String {
        if ("\\begin{" in s) return s
        var depth = 0
        var i = 0
        var hasTopLevelBreak = false
        while (i < s.length) {
            val c = s[i]
            if (c == '\\') {
                if (i + 1 < s.length && s[i + 1] == '\\') {
                    val after = if (i + 2 < s.length) s[i + 2] else ' '
                    if (depth == 0 && !after.isLetter() && after != '{' && after != '}') {
                        hasTopLevelBreak = true
                        break
                    }
                    i += 2
                    continue
                }
                i += 2
                continue
            }
            if (c == '{') depth++
            else if (c == '}' && depth > 0) depth--
            i++
        }
        return if (hasTopLevelBreak) "\\begin{aligned} $s \\end{aligned}" else s
    }

    /** Repairs missing or excess structural braces (`{` / `}`, ignoring escaped `\{` / `\}`). */
    private fun balanceBraces(s: String): String {
        val out = StringBuilder(s.length)
        var depth = 0
        var i = 0
        while (i < s.length) {
            val c = s[i]
            if (c == '\\' && i + 1 < s.length) {
                out.append(c).append(s[i + 1])
                i += 2
                continue
            }
            when (c) {
                '{' -> {
                    depth++
                    out.append(c)
                }
                '}' -> {
                    if (depth > 0) {
                        depth--
                        out.append(c)
                    }
                }
                else -> out.append(c)
            }
            i++
        }
        repeat(depth) { out.append('}') }
        return out.toString()
    }

    /**
     * The formula as words a person can read, for when it cannot be drawn: `\frac{a}{b}` becomes `(a)/(b)`, `\sqrt{x}` becomes
     * `√(x)`, the commands that only shape a drawing are dropped.
     */
    fun plain(source: String): String {
        var s = source.trim()
        s = s.removePrefix("$$").removePrefix("\\[").removePrefix("\\(").removePrefix("$").trim()
        s = s.removeSuffix("$$").removeSuffix("\\]").removeSuffix("\\)").removeSuffix("$").trim()
        // The shapes that hold something in braces go first: turned into a bare sign, a \sqrt would lose its braces.
        s = s.replace(Regex("\\\\[dtc]?frac\\s*\\{([^{}]*)\\}\\s*\\{([^{}]*)\\}"), "($1)/($2)")
        s = s.replace(Regex("\\\\sqrt\\s*\\[([^\\]]*)\\]\\s*\\{([^{}]*)\\}"), "$1√($2)")
        s = s.replace(Regex("\\\\sqrt\\s*\\{([^{}]*)\\}"), "√($1)")
        for ((glyph, command) in SYMBOLS) s = s.replace(command.trim(), glyph)
        for (name in DROP_WITH_ARG) s = s.replace(Regex("\\\\$name\\s*\\{[^{}]*\\}"), " ")
        for (name in DROP) s = s.replace(Regex("\\\\$name(?![A-Za-z])\\s*"), " ")
        // \text{...} and its relatives keep only what is in the braces.
        s = s.replace(Regex("\\\\(?:text|mathrm|mathit|mathbf|textbf|operatorname|ce)\\s*\\{([^{}]*)\\}"), "$1")
        s = s.replace("\\left", "").replace("\\right", "").replace("\\,", " ").replace("\\;", " ").replace("\\!", "").replace("\\ ", " ")
        s = s.replace("\\\\", "\n")
        s = Regex("\\\\[A-Za-z]+").replace(s) { m ->
            // A command nobody turned into a sign stays readable: \alpha → alpha.
            m.value.drop(1)
        }
        s = s.replace("{", "").replace("}", "")
        return s.replace(Regex("\\s+"), " ").trim()
    }
}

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

    /** Unicode that has to become a command, or the formula is not drawn at all. */
    private val SYMBOLS = linkedMapOf(
        "×" to "\\times ", "·" to "\\cdot ", "÷" to "\\div ", "±" to "\\pm ", "∓" to "\\mp ",
        "≤" to "\\le ", "≥" to "\\ge ", "≠" to "\\ne ", "≈" to "\\approx ", "≡" to "\\equiv ", "∼" to "\\sim ",
        "∞" to "\\infty ", "√" to "\\sqrt ", "∑" to "\\sum ", "∏" to "\\prod ", "∫" to "\\int ",
        "∂" to "\\partial ", "∇" to "\\nabla ", "∈" to "\\in ", "∉" to "\\notin ", "⊂" to "\\subset ", "⊆" to "\\subseteq ",
        "∪" to "\\cup ", "∩" to "\\cap ", "∀" to "\\forall ", "∃" to "\\exists ", "∅" to "\\emptyset ",
        "→" to "\\to ", "←" to "\\leftarrow ", "↔" to "\\leftrightarrow ", "⇒" to "\\Rightarrow ", "⇐" to "\\Leftarrow ", "⇔" to "\\Leftrightarrow ",
        "∠" to "\\angle ", "⊥" to "\\perp ", "∥" to "\\parallel ", "°" to "^{\\circ}", "′" to "'", "″" to "''",
        "−" to "-", "–" to "-", "—" to "-", "…" to "\\ldots ", "⋅" to "\\cdot ", "∙" to "\\cdot ",
        "α" to "\\alpha ", "β" to "\\beta ", "γ" to "\\gamma ", "δ" to "\\delta ", "ε" to "\\varepsilon ", "ζ" to "\\zeta ",
        "η" to "\\eta ", "θ" to "\\theta ", "ι" to "\\iota ", "κ" to "\\kappa ", "λ" to "\\lambda ", "μ" to "\\mu ",
        "ν" to "\\nu ", "ξ" to "\\xi ", "π" to "\\pi ", "ρ" to "\\rho ", "σ" to "\\sigma ", "τ" to "\\tau ",
        "υ" to "\\upsilon ", "φ" to "\\varphi ", "χ" to "\\chi ", "ψ" to "\\psi ", "ω" to "\\omega ",
        "Γ" to "\\Gamma ", "Δ" to "\\Delta ", "Θ" to "\\Theta ", "Λ" to "\\Lambda ", "Ξ" to "\\Xi ", "Π" to "\\Pi ",
        "Σ" to "\\Sigma ", "Φ" to "\\Phi ", "Ψ" to "\\Psi ", "Ω" to "\\Omega ",
    )

    /** The formula as the renderer likes it: the same formula, written the way it can draw it. */
    fun clean(source: String): String {
        var s = source.trim()
        // A model sometimes writes the delimiters into the formula itself.
        s = s.removePrefix("$$").removePrefix("\\[").removePrefix("$").removePrefix("\\(").trim()
        s = s.removeSuffix("$$").removeSuffix("\\]").removeSuffix("$").removeSuffix("\\)").trim()
        if (s.isEmpty()) return s

        for ((from, to) in FRACTION) s = s.replace("\\$from", "\\$to")
        for (name in DROP_WITH_ARG) s = s.replace(Regex("\\\\$name\\s*\\{[^{}]*\\}"), " ")
        for (name in DROP) s = s.replace(Regex("\\\\$name(?![A-Za-z])\\s*"), " ")
        for (name in DROP_SIZED) s = s.replace(Regex("\\\\$name(?![A-Za-z])\\s*"), " ")
        // `\left.` and a `\right.` without a pair are the usual way to break the parser.
        s = s.replace("\\left.", "").replace("\\right.", "")
        s = s.replace("\\\\displaystyle", "")
        for ((glyph, command) in SYMBOLS) s = s.replace(glyph, command)
        // Non-breaking and thin spaces are not characters this renderer knows.
        s = s.replace('\u00A0', ' ').replace('\u2009', ' ').replace('\u202F', ' ').replace('\u2212', '-')
        // Money inside a formula is a text: $5 → \$5 (a lone $ would end the formula).
        s = s.replace(Regex("(?<!\\\\)\\$")) { "\\" + it.value }
        return s.replace(Regex("\\s+"), " ").trim()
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

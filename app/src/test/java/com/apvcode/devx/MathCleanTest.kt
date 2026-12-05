package com.apvcode.devx

import com.apvcode.devx.ui.markdown.MathClean
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The formula a model writes is hardly ever the formula this renderer takes: it is tidied, not rejected. */
class MathCleanTest {
    @Test
    fun `cyrillic inside text stays, and the delimiters are dropped`() {
        assertEquals("\\text{сила} = m \\cdot a", MathClean.clean("$$\\text{сила} = m \\cdot a$$"))
        assertEquals("\\text{кг}", MathClean.clean("$\\text{кг}$"))
    }

    @Test
    fun `dfrac becomes frac, and the tags nobody draws are removed`() {
        assertEquals("\\frac{a}{b}", MathClean.clean("\\dfrac{a}{b}"))
        assertEquals("E = mc^2", MathClean.clean("E = mc^2 \\tag{1}"))
        assertEquals("x + y", MathClean.clean("x + y \\label{eq:x}"))
    }

    @Test
    fun `unicode signs become commands the renderer knows`() {
        assertEquals("a \\times b \\le c", MathClean.clean("a × b ≤ c"))
        assertEquals("90^{\\circ}", MathClean.clean("90°"))
        assertEquals("\\pi r^2", MathClean.clean("π r^2"))
        assertEquals("x \\to \\infty", MathClean.clean("x → ∞"))
        // A minus sign copied from a web page is not a hyphen the parser takes.
        assertEquals("a - b", MathClean.clean("a − b"))
    }

    @Test
    fun `spacing and size commands are dropped, the formula itself is kept`() {
        assertEquals("x + y", MathClean.clean("\\displaystyle x + y"))
        assertEquals("\\frac{1}{2}", MathClean.clean("\\biggl\\frac{1}{2}\\biggr"))
        assertEquals("a b", MathClean.clean("a\\hspace{1cm} b"))
    }

    @Test
    fun `money inside a formula is escaped, not left to end it`() {
        assertTrue(MathClean.clean("5\\$ + 3").contains("\\$"))
    }

    @Test
    fun `a formula that cannot be drawn is read as words`() {
        assertEquals("(a)/(b)", MathClean.plain("\\frac{a}{b}"))
        assertEquals("√(x+1)", MathClean.plain("\\sqrt{x+1}"))
        assertEquals("сила = масса × ускорение", MathClean.plain("\\text{сила} = \\text{масса} \\times \\text{ускорение}"))
        // A Greek letter the phone’s fonts have is better than its name.
        assertEquals("α + β", MathClean.plain("\\alpha + \\beta"))
        assertFalse(MathClean.plain("\\frac{a}{b}").contains("\\"))
    }

    @Test
    fun `an empty formula stays empty`() {
        assertEquals("", MathClean.clean("   "))
        assertEquals("", MathClean.clean("$$$$"))
    }

    @Test
    fun `paired left and right with dot are preserved while unmatched ones are stripped`() {
        val system = "\\left\\{\\begin{cases} x + y = 5 \\\\ x - y = 1 \\end{cases}\\right."
        val cleaned = MathClean.clean(system)
        assertTrue(cleaned.contains("\\left\\{"))
        assertTrue(cleaned.contains("\\right."))

        val broken = MathClean.clean("\\left( x + y")
        assertFalse(broken.contains("\\left"))
        assertEquals("( x + y", broken)
    }

    @Test
    fun `unsupported environments and commands map cleanly to jlatexmath equivalents`() {
        val align = MathClean.clean("\\begin{align*} a &= 1 \\\\ b &= 2 \\end{align*}")
        assertEquals("\\begin{aligned} a &= 1 \\\\ b &= 2 \\end{aligned}", align)

        val dcases = MathClean.clean("\\begin{dcases} x \\ge 0 \\\\ x < 0 \\end{dcases}")
        assertEquals("\\begin{cases} x \\ge 0 \\\\ x < 0 \\end{cases}", dcases)

        val cmds = MathClean.clean("x \\leqslant y \\implies y \\geqslant x \\iff \\bm{v} = \\operatorname{rot}(A) + \\cancel{0}")
        assertTrue(cmds.contains("\\le"))
        assertTrue(cmds.contains("\\Rightarrow"))
        assertTrue(cmds.contains("\\ge"))
        assertTrue(cmds.contains("\\Leftrightarrow"))
        assertTrue(cmds.contains("\\mathbf{v}"))
        assertTrue(cmds.contains("\\mathrm{rot}"))
        assertFalse(cmds.contains("\\cancel"))

        val chem = MathClean.clean("\\ce{2H2 + O2 -> 2H2O}")
        assertTrue(chem.contains("\\mathrm{"))
        assertTrue(chem.contains("H_{2}"))
        assertTrue(chem.contains("\\to"))
    }

    @Test
    fun `bare cyrillic phrases are wrapped once and unicode powers fractions become latex`() {
        assertEquals("F_{\\text{трения}} = \\mu N", MathClean.clean("F_{трения} = μ N"))
        assertEquals("\\text{сила} = m a", MathClean.clean("\\text{сила} = m a"))
        assertEquals("x^2 + y^3 = \\frac{1}{2}", MathClean.clean("x² + y³ = ½"))
    }

    @Test
    fun `top level line breaks wrap in aligned and unbalanced braces are repaired`() {
        assertEquals("\\begin{aligned} x = 1 \\\\ y = 2 \\end{aligned}", MathClean.clean("x = 1 \\\\ y = 2"))
        assertEquals("\\frac{a}{b}", MathClean.clean("\\frac{a}{b"))
        assertEquals("\\frac{a}{b}", MathClean.clean("\\frac{a}{b}}"))
    }
}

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
}

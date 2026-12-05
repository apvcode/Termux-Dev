package com.apvcode.devx

import com.apvcode.devx.data.SystemPrompt
import com.apvcode.devx.data.parseBlocks
import com.apvcode.devx.model.Block
import com.apvcode.devx.ui.chat.computeLongDivisionSteps
import com.apvcode.devx.ui.markdown.COLOR_TAG
import com.apvcode.devx.ui.markdown.DECOR_TAG
import com.apvcode.devx.ui.markdown.DecorKind
import com.apvcode.devx.ui.markdown.MarkdownParser
import com.apvcode.devx.ui.markdown.MathExtract
import com.apvcode.devx.ui.markdown.Md
import com.apvcode.devx.ui.markdown.decodeDecor
import com.apvcode.devx.ui.markdown.parseHexColorArgb
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RichStudyTest {
    @Test
    fun `math extractor handles spaced inline math and bare environments while leaving money and code untouched`() {
        val extracted = MathExtract.extract(
            """
            Формула $ x + 1 = 2 $, а цена $ 5 и $ 10 долларов.
            Код `if ($ x = 1 $)` не трогаем.
            \begin{aligned}
            a &= 1 \\
            b &= 2
            \end{aligned}
            """.trimIndent(),
        )
        assertEquals(2, extracted.math.size)
        val inline = extracted.math.first { !it.display }
        val block = extracted.math.first { it.display }
        assertEquals("x + 1 = 2", inline.latex)
        assertTrue(block.latex.startsWith("\\begin{aligned}"))
        assertTrue(extracted.text.contains("$ 5 и $ 10"))
        assertTrue(extracted.text.contains("`if ($ x = 1 $)`"))
    }

    @Test
    fun `parseBlocks treats latex code fence as display math and recognizes study blocks`() {
        val blocks = parseBlocks(
            """
            ```latex
            \frac{a}{b} = c
            ```

            ```devx-column
            {"op":"/","dividend":"1248","divisor":"12"}
            ```

            ```devx-morpheme
            {"word":"поезд","parts":[{"text":"по","kind":"prefix"},{"text":"езд","kind":"root"}]}
            ```

            ```devx-callout
            {"kind":"rule","body":"Текст правила"}
            ```

            ```devx-steps
            {"steps":[{"body":"Шаг 1"}],"answer":"42"}
            ```
            """.trimIndent(),
        )
        assertEquals(5, blocks.size)
        val prose = blocks[0] as Block.Text
        assertTrue(prose.markdown.contains("$$\n\\frac{a}{b} = c\n$$"))
        assertEquals("column", (blocks[1] as Block.Rich).kind)
        assertEquals("morpheme", (blocks[2] as Block.Rich).kind)
        assertEquals("callout", (blocks[3] as Block.Rich).kind)
        assertEquals("steps", (blocks[4] as Block.Rich).kind)
    }

    @Test
    fun `markdown parser preserves syntax underlines highlights badges spoilers colors sup sub and stress`() {
        val doc = MarkdownParser.parse(
            "<u1>Маша</u1> <u2>читает</u2> <ud>книгу</ud> <udad>быстро</udad> <uw>новую</uw>. " +
                "==Главное==, <mark color=\"green\">верно</mark>, <badge color=\"blue\">RULE</badge>, " +
                "<c color=\"red\">ошибка</c>, ||секрет||, x<sup>2</sup> + H<sub>2</sub>O, зам<acc>о</acc>к.",
        )
        val para = doc.blocks.single() as Md.Para
        val text = para.rich.text
        val str = text.text
        assertTrue(str.contains("Маша читает книгу быстро новую."))
        assertTrue(str.contains("Главное"))
        assertTrue(str.contains("RULE"))
        assertTrue(str.contains("ошибка"))
        assertTrue(str.contains("секрет"))
        assertTrue(str.contains("зам\u043e\u0301к"))

        val decors = text.getStringAnnotations(DECOR_TAG, 0, str.length).mapNotNull {
            decodeDecor(it.item, it.start until it.end)
        }
        val kinds = decors.map { it.kind }.toSet()
        assertTrue(DecorKind.UNDERLINE_SOLID in kinds)
        assertTrue(DecorKind.UNDERLINE_DOUBLE in kinds)
        assertTrue(DecorKind.UNDERLINE_DASHED in kinds)
        assertTrue(DecorKind.UNDERLINE_DASHDOT in kinds)
        assertTrue(DecorKind.UNDERLINE_WAVY in kinds)
        assertTrue(DecorKind.HIGHLIGHT in kinds)
        assertTrue(DecorKind.BADGE in kinds)
        assertTrue(DecorKind.SPOILER in kinds)

        val colors = text.getStringAnnotations(COLOR_TAG, 0, str.length).map { it.item }
        assertTrue("red" in colors)
        assertTrue("blue" in colors)
        assertTrue("accent" in colors)
    }

    @Test
    fun `long division computes russian ugolk steps accurately`() {
        val spec = computeLongDivisionSteps("1248", "12")
        assertNotNull(spec)
        requireNotNull(spec)
        assertEquals("104", spec.quotient)
        assertEquals("0", spec.remainder)
        assertEquals(2, spec.steps.size)
        assertEquals("12", spec.steps[0].sub)
        assertEquals(1, spec.steps[0].col)
        assertEquals("48", spec.steps[1].sub)
        assertEquals(3, spec.steps[1].col)

        val withRem = computeLongDivisionSteps("125", "12")
        assertNotNull(withRem)
        assertEquals("10", withRem!!.quotient)
        assertEquals("5", withRem.remainder)
    }

    @Test
    fun `system prompt study guide is available`() {
        val study = SystemPrompt.guide("study")
        assertTrue(study.contains("devx-column"))
        assertTrue(study.contains("devx-morpheme"))
        assertTrue(study.contains("devx-given"))
        assertTrue(study.contains("devx-numberline"))
        assertTrue(study.contains("devx-element"))
        assertTrue(study.contains("devx-flashcard"))

        val blocks = SystemPrompt.guide("blocks")
        assertTrue(blocks.contains("devx-timeline"))
        assertTrue(blocks.contains("devx-compare"))
        assertTrue(blocks.contains("devx-bars"))
        assertTrue(blocks.contains("devx-collapse"))
        assertTrue(blocks.contains("devx-quote"))
        assertTrue(SystemPrompt.base(false).contains("devx-column"))
    }

    @Test
    fun `single newline display math splits cleanly from bold label into MathBlock`() {
        val sample = "**Система уравнений**\n$$\n\\begin{cases}\n2x+y=7,\\\\\nx-y=2.\n\\end{cases}\n$$"
        val doc = MarkdownParser.parse(sample)
        assertEquals(2, doc.blocks.size)
        val para = doc.blocks[0] as Md.Para
        assertEquals("Система уравнений", para.rich.text.text)
        val mathBlock = doc.blocks[1] as Md.MathBlock
        assertTrue(mathBlock.math.display)
        assertTrue(mathBlock.math.latex.contains("\\begin{cases}"))
    }

    @Test
    fun `parseBlocks recognizes all nine new study and universal blocks`() {
        val input = """
            ```devx-given
            {"given":["m=2"],"find":["F-?"]}
            ```

            ```devx-numberline
            {"points":[{"value":"-2","closed":false}]}
            ```

            ```devx-element
            {"number":79,"symbol":"Au","name":"Золото"}
            ```

            ```devx-flashcard
            {"cards":[{"front":"Q","back":"A"}]}
            ```

            ```devx-timeline
            {"items":[{"date":"2026","title":"Start"}]}
            ```

            ```devx-compare
            {"pros":["Fast"],"cons":["Heavy"]}
            ```

            ```devx-bars
            {"items":[{"label":"HP","value":80,"max":100}]}
            ```

            ```devx-collapse
            {"title":"More","body":"Details"}
            ```

            ```devx-quote
            {"text":"Hello","author":"World"}
            ```
        """.trimIndent()
        val kinds = parseBlocks(input).map { (it as Block.Rich).kind }
        assertEquals(
            listOf("given", "numberline", "element", "flashcard", "timeline", "compare", "bars", "collapse", "quote"),
            kinds,
        )
    }

    @Test
    fun `markdown parser supports ruby notes, fix corrections, kbd keycaps, blank gaps, and hex swatches`() {
        val doc = MarkdownParser.parse(
            "<ruby note=\"сущ.\">Кошка</ruby> <fix old=\"жывой\">живой</fix> <kbd>Ctrl</kbd>+<kbd>C</kbd> " +
                "<blank>жи</blank> <swatch>#3FB950</swatch>",
        )
        val para = doc.blocks.single() as Md.Para
        val rich = para.rich
        val str = rich.text.text

        assertEquals(1, rich.rubies.size)
        assertEquals("Кошка", rich.rubies[0].word)
        assertEquals("сущ.", rich.rubies[0].note)

        assertEquals(1, rich.swatches.size)
        assertEquals(0xFF3FB950.toInt(), rich.swatches[0].colorArgb)

        assertTrue(str.contains("Кошка"))
        assertTrue(str.contains("жывой живой"))
        assertTrue(str.contains("Ctrl"))
        assertTrue(str.contains("жи"))
        assertTrue(str.contains("#3FB950"))

        val kinds = rich.text.getStringAnnotations(DECOR_TAG, 0, str.length).mapNotNull {
            decodeDecor(it.item, it.start until it.end)?.kind
        }.toSet()
        assertTrue(DecorKind.KBD in kinds)
        assertTrue(DecorKind.BLANK in kinds)
        assertTrue(DecorKind.HIGHLIGHT in kinds)

        val colors = rich.text.getStringAnnotations(COLOR_TAG, 0, str.length).map { it.item }
        assertTrue("red" in colors)
        assertTrue("green" in colors)

        assertEquals(0xFF3FB950.toInt(), parseHexColorArgb("#3FB950"))
        assertEquals(0xFFFF00AA.toInt(), parseHexColorArgb("#F0A"))
        assertNull(parseHexColorArgb("notacolor"))
    }
}

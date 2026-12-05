package com.apvcode.devx

import com.apvcode.devx.data.Attachment
import com.apvcode.devx.data.AttachmentKind
import com.apvcode.devx.data.CardDraft
import com.apvcode.devx.data.Lesson
import com.apvcode.devx.data.MemoryStore
import com.apvcode.devx.data.NotebookPackage
import com.apvcode.devx.data.NotebookTools
import com.apvcode.devx.data.ProjectInfo
import com.apvcode.devx.data.StudyLog
import com.apvcode.devx.data.StudyPlan
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File

class NotebookUpgradesTest {

    @Rule
    @JvmField
    val tmp = TemporaryFolder()

    @Test
    fun `StudyLog records minutes, computes 28-day heatmap, and preserves JSON roundtrip`() {
        val log = StudyLog()
        val today = 20_000
        log.record(day = today - 2, n = 3)
        log.recordMinutes(25, day = today)
        log.recordMinutes(15, day = today - 1)

        assertEquals(40, log.totalMinutes(daysBack = 7, today = today))
        val heat = log.month(count = 28, today = today)
        assertEquals(28, heat.size)
        assertEquals(0, heat[0])
        assertTrue(heat.last() >= 5)

        val json = log.toJson()
        val restored = StudyLog.fromJson(json)
        assertEquals(3, restored.days[today - 2])
        assertEquals(25, restored.minutes[today])
        assertEquals(15, restored.minutes[today - 1])
        assertEquals(40, restored.totalMinutes(daysBack = 7, today = today))
    }

    @Test
    fun `StudyPlan supports card edit, removal, and mistakes ordering`() {
        val plan = StudyPlan()
        val now = 1_000_000L
        plan.addDrafts(
            listOf(
                CardDraft("Q1", "A1", "algebra"),
                CardDraft("Q2", "A2", "geometry"),
                CardDraft("Q3", "A3", "algebra"),
            ),
            now = now,
        )
        assertEquals(3, plan.cards.size)

        val c1 = plan.cards[0]
        val c2 = plan.cards[1]
        c1.review("again", now)
        c2.review("again", now)
        c2.review("again", now)

        val mistakes = plan.mistakes()
        assertEquals(listOf(c2.id, c1.id), mistakes.map { it.id })

        assertTrue(plan.editCard(c1.id, "Q1 edited", "A1 edited", "calculus"))
        assertEquals("Q1 edited", plan.cards.first { it.id == c1.id }.front)
        assertEquals("calculus", plan.cards.first { it.id == c1.id }.topic)

        assertTrue(plan.removeCard(c2.id))
        assertEquals(2, plan.cards.size)
        assertFalse(plan.removeCard("missing"))
    }

    @Test
    fun `ProjectInfo filters activeSources when sources are disabled`() {
        val mem = MemoryStore(tmp.root, "test_m.json", "test_ms.json")
        val a1 = Attachment("1", AttachmentKind.Text, "notes.txt", "text/plain", "notes.txt", 10)
        val a2 = Attachment("2", AttachmentKind.Pdf, "book.pdf", "application/pdf", "book.pdf", 200)
        val info = ProjectInfo("id1", memory = mem, sources = listOf(a1, a2))

        assertEquals(2, info.activeSources.size)
        info.disabledSources += "1"
        assertEquals(listOf("2"), info.activeSources.map { it.id })
    }

    @Test
    fun `NotebookPackage exports and imports zip with plan, cheatsheet and text sources`() {
        val srcFile = File(tmp.root, "lecture1.txt").apply {
            writeText("Newton's second law: F = m * a.")
        }
        val att = Attachment("s1", AttachmentKind.Text, "lecture1.txt", "text/plain", "lecture1.txt", srcFile.length(), url = "https://example.org/physics")
        val mem = MemoryStore(tmp.root, "test_pkg_m.json", "test_pkg_ms.json")
        val info = ProjectInfo(
            id = "pkg1",
            description = "Physics exam prep",
            instructions = "Explain clearly",
            icon = "flask",
            color = 0xFF6C9BE8L,
            memory = mem,
            kind = ProjectInfo.KIND_STUDY,
            goal = "Pass physics",
            sources = listOf(att),
        ).apply {
            cheatsheet = "## Formulas\n\n\$\$F = ma\$\$"
            plan.set(listOf("Kinematics", "Dynamics"))
            plan.mark("1", Lesson.DONE, "Solid")
            plan.addDrafts(listOf(CardDraft("What is F?", "m*a", "Dynamics")))
            plan.upsertConcept("Force", "Causes acceleration")
        }

        val out = ByteArrayOutputStream()
        val count = NotebookPackage.exportZip("Physics 101", info, { srcFile }, out)
        assertTrue(count >= 4)

        val imported = NotebookPackage.importZip(ByteArrayInputStream(out.toByteArray()))
        assertNotNull(imported)
        imported!!
        assertEquals("Physics 101", imported.name)
        assertEquals("Physics exam prep", imported.description)
        assertEquals("Pass physics", imported.goal)
        assertEquals(ProjectInfo.KIND_STUDY, imported.kind)
        assertEquals("## Formulas\n\n\$\$F = ma\$\$", imported.cheatsheet)
        assertEquals(2, imported.plan.lessons.size)
        assertEquals(Lesson.TODO, imported.plan.lessons[0].status)
        assertEquals(1, imported.plan.cards.size)
        assertEquals(1, imported.plan.concepts.size)
        assertEquals(1, imported.textSources.size)
        assertEquals("lecture1.txt", imported.textSources[0].name)
        assertEquals("https://example.org/physics", imported.textSources[0].url)
        assertTrue(imported.textSources[0].text.contains("Newton's second law"))
    }

    @Test
    fun `searchSourcesText ranks matching sources and returns excerpts`() {
        val sources = listOf(
            "history.txt" to "The Roman Empire lasted for centuries.\nCapital was Rome.",
            "physics.txt" to "Thermodynamics deals with heat and entropy.\nSecond law of thermodynamics states entropy increases.",
        )
        val hit = NotebookTools.searchSourcesText(sources, "entropy thermodynamics", limit = 3)
        assertTrue(hit.contains("[[physics.txt]]"))
        assertTrue(hit.contains("entropy"))
        assertFalse(hit.contains("[[history.txt]]"))
    }
}

package com.apvcode.devx

import com.apvcode.devx.data.Rewrite
import com.apvcode.devx.data.WireMessage
import com.apvcode.devx.data.addRewrite
import com.apvcode.devx.data.rewriteNote
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class RewriteTest {
    @Test fun addRewriteAppendsAssistantTurnAndUserInstruction() {
        val messages = mutableListOf(WireMessage("user", "q"))
        messages.addRewrite("  old answer  ", Rewrite.Longer)
        assertEquals(3, messages.size)
        assertEquals("user", messages[0].role)
        assertEquals("q", messages[0].text)
        assertEquals("assistant", messages[1].role)
        assertEquals("old answer", messages[1].text)
        assertEquals("user", messages[2].role)
        assertTrue(messages[2].text.contains("longer"))
    }

    @Test fun addRewriteWithBlankPreviousMergesIntoUserTurn() {
        val messages = mutableListOf(WireMessage("user", "q"))
        messages.addRewrite("   ", Rewrite.Shorter)
        assertEquals(1, messages.size)
        assertEquals("user", messages[0].role)
        assertTrue(messages[0].text.contains("q"))
        assertTrue(messages[0].text.contains(rewriteNote(Rewrite.Shorter)))
    }

    @Test fun rewriteNotesAreDistinctAndHideRewriteMeta() {
        val notes = Rewrite.entries.map { rewriteNote(it) }
        assertEquals(Rewrite.entries.size, notes.toSet().size)
        notes.forEach { assertTrue(it.contains("Reply with only the new answer")) }
        assertTrue(rewriteNote(Rewrite.Impersonal).contains("name"))
    }
}

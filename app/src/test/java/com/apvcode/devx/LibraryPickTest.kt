package com.apvcode.devx

import com.apvcode.devx.data.Artifact
import com.apvcode.devx.data.Attachment
import com.apvcode.devx.data.AttachmentKind
import com.apvcode.devx.data.LibKind
import com.apvcode.devx.data.LibOrigin
import com.apvcode.devx.data.LibraryEntry
import com.apvcode.devx.data.attachable
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Which files of the library the "+" of the message field can take. A tap on a file marked here puts it on the draft; the rest stay
 * visible, dimmed, because they have no file to send: a site is a link, and a file the assistant made on its own has no attachment.
 */
class LibraryPickTest {
    private fun sent(id: String, name: String) = Attachment(id, AttachmentKind.Pdf, name, "application/pdf", "$id.pdf", 1000)

    private fun entry(
        id: String, name: String, origin: LibOrigin,
        attachment: Attachment? = null, made: String = "", url: String = "", kind: LibKind = LibKind.Pdf,
    ) = LibraryEntry(
        id = id, name = name, mime = "application/pdf", size = 1000, kind = kind, origin = origin, at = 0L,
        attachment = attachment,
        artifact = if (made.isEmpty()) null else Artifact("art:$id", made, "application/pdf", 1000),
        url = url, summary = "", uses = emptyList(), notebooks = emptyList(),
    )

    private val pdf = entry("a1", "Report.pdf", LibOrigin.Sent, attachment = sent("a1", "Report.pdf"))
    private val made = entry("art:m1", "Chart.pdf", LibOrigin.Made, made = "Chart.pdf")
    private val site = entry("s1", "kotlinlang.org", LibOrigin.Sent, url = "https://kotlinlang.org", kind = LibKind.Site)
    private val source = entry("a2", "Go tour.txt", LibOrigin.Source, attachment = sent("a2", "Go tour.txt"))

    @Test fun aFileSentInAChatCanBeTaken() = assertTrue(pdf.attachable())

    @Test fun aSourceOfANotebookCanBeTaken() = assertTrue(source.attachable())

    @Test fun aFileTheAssistantMadeWithNothingSentIsLeftOut() = assertFalse(made.attachable())

    @Test fun aSiteIsLeftOut() = assertFalse(site.attachable())

    /** A file the assistant made and the person sent back into a chat has an attachment, and that is all that counts. */
    @Test fun aFileTheAssistantMadeAndThenSentCanBeTaken() {
        val back = entry("art:m1", "Chart.pdf", LibOrigin.Made, attachment = sent("a1", "Chart.pdf"), made = "Chart.pdf")
        assertTrue(back.attachable())
    }

    @Test fun theOriginNeverDecides() {
        for (origin in LibOrigin.entries) {
            assertTrue(origin.name, entry("x", "x.pdf", origin, attachment = sent("x", "x.pdf")).attachable())
            assertFalse(origin.name, entry("x", "x.pdf", origin, made = "x.pdf").attachable())
        }
    }
}

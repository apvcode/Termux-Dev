package com.apvcode.devx

import com.apvcode.devx.data.AtomicFile
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class AtomicFileTest {
    @get:Rule val tmp = TemporaryFolder()

    @Test
    fun writesReplacesAndLeavesNoTemporaryBehind() {
        val file = File(tmp.root, "notes.json")
        assertTrue(AtomicFile.write(file, "one"))
        assertEquals("one", file.readText())
        assertTrue(AtomicFile.write(file, "two"))
        assertEquals("two", file.readText())
        assertFalse(File(tmp.root, "notes.json.tmp").exists())
    }

    @Test
    fun makesTheFolderAndWritesBytes() {
        val file = File(File(tmp.root, "a/b/c"), "data.bin")
        val bytes = ByteArray(5000) { (it % 251).toByte() }
        assertTrue(AtomicFile.write(file, bytes))
        assertArrayEquals(bytes, file.readBytes())
    }

    @Test
    fun aTargetThatCannotBeReplacedKeepsWhatIsThere() {
        // A full folder where the file should go: both the rename and the move fail. The old code deleted the target first,
        // which is how a failed write took the good file with it; this one leaves it where it is.
        val file = File(tmp.root, "busy.json")
        assertTrue(file.mkdirs())
        val inside = File(file, "keep.txt").apply { writeText("keep") }
        assertTrue(inside.exists())

        assertFalse(AtomicFile.write(file, "text"))

        assertTrue("the folder is still there", file.isDirectory)
        assertEquals("keep", inside.readText())
    }

    @Test
    fun quietlySaysWhetherItWrote() {
        val file = File(tmp.root, "quiet.json")
        assertTrue(AtomicFile.writeQuietly("test", file, "x"))
        assertEquals("x", file.readText())
        val folder = File(tmp.root, "folder.json").apply { mkdirs() }
        File(folder, "keep.txt").writeText("keep")
        assertFalse(AtomicFile.writeQuietly("test", folder, "x"))
    }
}

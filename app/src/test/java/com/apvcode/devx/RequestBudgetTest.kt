package com.apvcode.devx

import com.apvcode.devx.data.RequestBudget
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class RequestBudgetTest {
    @get:Rule val tmp = TemporaryFolder()

    @Test
    fun base64IsAThirdBiggerAndCountedBeforeAnythingIsRead() {
        assertEquals(0, RequestBudget.encoded(0))
        assertEquals(4, RequestBudget.encoded(1))
        assertEquals(4, RequestBudget.encoded(3))
        assertEquals(8, RequestBudget.encoded(4))
        assertEquals(4 * 1024 * 1024, RequestBudget.encoded(3L * 1024 * 1024))
    }

    @Test
    fun saysHowManyMegabytes() {
        assertEquals("0 MB", RequestBudget.mb(999_999))
        assertEquals("1 MB", RequestBudget.mb(1_000_000))
        assertEquals("30 MB", RequestBudget.mb(RequestBudget.MAX_REQUEST_BYTES))
    }

    @Test
    fun aFileOnTheDiskIsMeasuredWithoutOpeningIt() {
        val file = tmp.newFile("photo.jpg")
        file.writeBytes(ByteArray(3000))
        assertEquals(RequestBudget.encoded(3000), RequestBudget.encoded(file))
        assertTrue(RequestBudget.encoded(file) < RequestBudget.MAX_REQUEST_BYTES)
        // A file bigger than the whole request is refused by the number alone: nothing is read into memory for it.
        assertFalse(RequestBudget.encoded(400L * 1024 * 1024) <= RequestBudget.MAX_REQUEST_BYTES)
    }
}

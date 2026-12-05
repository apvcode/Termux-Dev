package com.apvcode.devx

import com.apvcode.devx.data.readUpTo
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.ByteArrayInputStream

class StreamCompatTest {
    @Test fun readUpToHandlesEmptySmallerEqualAndLargerStreams() {
        assertEquals(0, ByteArrayInputStream(ByteArray(0)).readUpTo(10).size)
        assertEquals(0, ByteArrayInputStream(byteArrayOf(1, 2, 3)).readUpTo(0).size)
        assertArrayEquals(byteArrayOf(1, 2, 3), ByteArrayInputStream(byteArrayOf(1, 2, 3)).readUpTo(10))
        assertArrayEquals(byteArrayOf(1, 2, 3), ByteArrayInputStream(byteArrayOf(1, 2, 3)).readUpTo(3))
        val large = ByteArray(25_000) { (it and 0xff).toByte() }
        assertArrayEquals(large.copyOf(10_000), ByteArrayInputStream(large).readUpTo(10_000))
    }
}

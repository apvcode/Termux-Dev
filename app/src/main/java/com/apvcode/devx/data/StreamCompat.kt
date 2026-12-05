package com.apvcode.devx.data

import java.io.ByteArrayOutputStream
import java.io.InputStream

/** Reads at most [maxBytes] bytes from this stream without requiring Android 13 (API 33) `InputStream.readNBytes(int)`. */
fun InputStream.readUpTo(maxBytes: Int): ByteArray {
    if (maxBytes <= 0) return ByteArray(0)
    val out = ByteArrayOutputStream(minOf(maxBytes, 8192))
    val buf = ByteArray(minOf(maxBytes, 8192))
    var remaining = maxBytes
    while (remaining > 0) {
        val n = read(buf, 0, minOf(buf.size, remaining))
        if (n < 0) break
        if (n > 0) {
            out.write(buf, 0, n)
            remaining -= n
        }
    }
    return out.toByteArray()
}

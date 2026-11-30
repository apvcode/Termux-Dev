package com.apvcode.devx.data

import java.io.File

/**
 * How much one request to the model may carry. The size of a file is known before it is read, and base64 makes it a third
 * bigger: adding up that number first means a request that cannot fit is refused with a sentence instead of filling the
 * memory of a phone with hundreds of megabytes.
 */
object RequestBudget {
    /** Anthropic accepts 32 MB per request; stay below it. */
    const val MAX_REQUEST_BYTES = 30_000_000L

    /** What [bytes] of a file take once base64 has been applied (4 characters for every 3 bytes, nothing added for line breaks). */
    fun encoded(bytes: Long): Long = if (bytes <= 0) 0 else ((bytes + 2) / 3) * 4

    /** The same for a file on the disk, without opening it. */
    fun encoded(file: File): Long = encoded(file.length())

    /** "12 MB", for the sentence that is shown when the limit is hit. */
    fun mb(bytes: Long): String = "${bytes / 1_000_000} MB"
}

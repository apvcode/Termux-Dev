package com.apvcode.devx.remote

/**
 * The countdown on an approval card: how long the computer keeps waiting for an answer before it denies the
 * action itself. It is counted from the moment the card arrived on the phone, not from the computer's
 * `deadline`: the two clocks are not the same, while a length survives any difference between them.
 *
 * The card itself is not denied from here. The computer rules at the end (it is the one that remembers a
 * "for this session"), so the phone only shows the number and lets `perm_done` close the card.
 */
object PermissionCountdown {
    /** From here the number is no longer grey: the card is running out. */
    const val WARN_SECONDS = 10L
    /** And here it is red. */
    const val DANGER_SECONDS = 5L

    /** A card of `timeoutMs = 0` waits as long as it takes: there is nothing to count. */
    fun counts(timeoutMs: Long): Boolean = timeoutMs > 0

    /**
     * What is left to show: rounded up, so half a second left reads 1 (an answer is still possible) and never
     * 0 while the card can still be used. It stops at zero and never goes below it.
     */
    fun secondsLeft(timeoutMs: Long, elapsedMs: Long): Long {
        if (timeoutMs <= 0) return 0
        val left = timeoutMs - elapsedMs
        return if (left <= 0) 0 else (left + 999L) / 1000L
    }

    /** `1:00`, `0:58`, `0:09`. */
    fun format(seconds: Long): String {
        val s = seconds.coerceAtLeast(0)
        return "${s / 60}:${(s % 60).toString().padStart(2, '0')}"
    }

    /** How loud the number is: grey, amber, red. */
    fun tone(seconds: Long): Tone = when {
        seconds <= DANGER_SECONDS -> Tone.Danger
        seconds <= WARN_SECONDS -> Tone.Warn
        else -> Tone.Run
    }

    enum class Tone { Run, Warn, Danger }
}

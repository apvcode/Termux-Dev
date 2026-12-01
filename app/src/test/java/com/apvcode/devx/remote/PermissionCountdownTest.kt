package com.apvcode.devx.remote

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The minute the computer waits for an answer, as the phone shows it. */
class PermissionCountdownTest {

    @Test fun aFullMinuteReadsOneZeroZero() {
        assertEquals(60L, PermissionCountdown.secondsLeft(60_000, 0))
        assertEquals("1:00", PermissionCountdown.format(PermissionCountdown.secondsLeft(60_000, 0)))
    }

    @Test fun roundsUpSoTheLastHalfSecondIsStillOne() {
        // Half a second left: the card can still be answered, so it must not say zero.
        assertEquals(1L, PermissionCountdown.secondsLeft(60_000, 59_500))
        assertEquals(2L, PermissionCountdown.secondsLeft(60_000, 58_001))
        assertEquals(2L, PermissionCountdown.secondsLeft(60_000, 58_000))
        assertEquals(1L, PermissionCountdown.secondsLeft(60_000, 59_999))
    }

    @Test fun stopsAtZeroAndNeverGoesBelow() {
        assertEquals(0L, PermissionCountdown.secondsLeft(60_000, 60_000))
        assertEquals(0L, PermissionCountdown.secondsLeft(60_000, 60_500))
        assertEquals(0L, PermissionCountdown.secondsLeft(60_000, 600_000))
        assertEquals("0:00", PermissionCountdown.format(0))
        assertEquals("0:00", PermissionCountdown.format(-3))
    }

    @Test fun aCardWithoutATimeoutHasNothingToCount() {
        assertFalse(PermissionCountdown.counts(0))
        assertTrue(PermissionCountdown.counts(1))
        assertEquals(0L, PermissionCountdown.secondsLeft(0, 5_000))
        assertEquals(0L, PermissionCountdown.secondsLeft(-1, 0))
    }

    @Test fun formatsSecondsWithTwoDigits() {
        assertEquals("0:09", PermissionCountdown.format(9))
        assertEquals("0:10", PermissionCountdown.format(10))
        assertEquals("0:59", PermissionCountdown.format(59))
        assertEquals("1:00", PermissionCountdown.format(60))
        assertEquals("1:05", PermissionCountdown.format(65))
        assertEquals("2:00", PermissionCountdown.format(120))
        // A timeout that is not a whole minute, e.g. eight seconds for a test run.
        assertEquals("0:08", PermissionCountdown.format(PermissionCountdown.secondsLeft(8_000, 0)))
    }

    @Test fun theNumberGrowsLouderAsTheCardRunsOut() {
        assertEquals(PermissionCountdown.Tone.Run, PermissionCountdown.tone(60))
        assertEquals(PermissionCountdown.Tone.Run, PermissionCountdown.tone(11))
        assertEquals(PermissionCountdown.Tone.Warn, PermissionCountdown.tone(10))
        assertEquals(PermissionCountdown.Tone.Warn, PermissionCountdown.tone(6))
        assertEquals(PermissionCountdown.Tone.Danger, PermissionCountdown.tone(5))
        assertEquals(PermissionCountdown.Tone.Danger, PermissionCountdown.tone(0))
    }

    @Test fun readsTheTimeoutTheComputerSends() {
        val p = Permission.from(JSONObject("""
            {"id":"0123abcd","title":"Run a command","lines":["rm -rf build"],"notes":[],"danger":true,
             "offer":{"session":true},"timeoutMs":60000,"deadline":1700000000000}
        """.trimIndent()))
        assertEquals("0123abcd", p.id)
        assertEquals(60_000L, p.timeoutMs)
        assertTrue(p.canSession)
        assertFalse(p.canAlways)
    }

    @Test fun anOlderComputerWithoutTheFieldWaitsForever() {
        val p = Permission.from(JSONObject("""{"id":"ffff","title":"Write","lines":["a.txt"]}"""))
        assertEquals(0L, p.timeoutMs)
        assertFalse(PermissionCountdown.counts(p.timeoutMs))
    }

    @Test fun aZeroOrNegativeTimeoutMeansNoCountdown() {
        assertEquals(0L, Permission.from(JSONObject("""{"id":"a","timeoutMs":0}""")).timeoutMs)
        assertEquals(0L, Permission.from(JSONObject("""{"id":"b","timeoutMs":-5}""")).timeoutMs)
    }
}

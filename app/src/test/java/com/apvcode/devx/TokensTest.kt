package com.apvcode.devx

import com.apvcode.devx.data.ContextUse
import com.apvcode.devx.data.Tokens
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The estimate of what a request carries: the same weights devx uses, so the meter is not three times too small in Russian. */
class TokensTest {
    @Test fun anEmptyTextCostsNothing() {
        assertEquals(0, Tokens.of(""))
        assertEquals(0, Tokens.of("", null))
    }

    @Test fun englishProseIsAboutThreeLettersAToken() {
        // "Four letters a token" under-counts code and JSON; devx weighs each such letter as a third of a token.
        assertEquals(330, Tokens.of("a".repeat(1_000)))
    }

    @Test fun cyrillicCostsMoreThanHalfATokenALetter() {
        assertEquals(800, Tokens.of("ж".repeat(1_000)))
        // The same number of letters in Russian costs more than twice as much as in English.
        assertTrue(Tokens.of("ж".repeat(100)) > Tokens.of("a".repeat(100)) * 2)
    }

    @Test fun cjkCharactersCostMoreThanALetterEach() {
        assertEquals(1_200, Tokens.of("漢".repeat(1_000)))
    }

    @Test fun partsAreCountedAsOneText() {
        assertEquals(Tokens.of("abcdef") + Tokens.of("йй"), Tokens.of("abcdef", "йй"))
    }

    @Test fun thePartsOfTheContextAddUpToTheTotal() {
        val use = ContextUse(system = 1_000, tools = 2_000, chat = 3_000, pictures = 4_000)
        assertEquals(10_000, use.total)
    }
}

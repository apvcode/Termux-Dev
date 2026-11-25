package com.apvcode.devx.data

/**
 * A rough size of a text in tokens, counted the way devx counts it.
 *
 * "Four letters make a token" is true only for English prose. Russian and Ukrainian letters cost about
 * 0.8 of a token each (1.25 letters a token) and CJK characters about 1.2, while code and JSON letters
 * cost 0.33 (three a token). A count made by dividing the length by four therefore shows a Russian chat
 * three times smaller than it really is and code about a fifth smaller: the context meter then says there
 * is room while the request is close to the limit.
 */
object Tokens {
    /** A picture costs about this much, whatever its size (the number devx uses for the same estimate). */
    const val IMAGE = 1_100

    /** A document sent whole (a PDF) costs about this much. */
    const val DOCUMENT = 2_000

    // Weights in hundredths of a token, so the sum is exact: 80 for a Cyrillic letter, 120 for a CJK one, 33 for the rest.
    private const val CYRILLIC = 80
    private const val WIDE = 120
    private const val PLAIN = 33

    fun of(text: String): Int = count(text)

    /** The size of several parts counted as one text (a tool's name, description and schema). */
    fun of(vararg parts: String?): Int = count(*parts)

    private fun count(vararg parts: String?): Int {
        var hundredths = 0
        for (part in parts) {
            if (part.isNullOrEmpty()) continue
            for (ch in part) {
                val code = ch.code
                hundredths += when {
                    code in 0x0400..0x04FF -> CYRILLIC
                    code > 0x07FF -> WIDE
                    else -> PLAIN
                }
            }
        }
        return (hundredths + 99) / 100
    }
}

/**
 * What a chat takes in the window of its model, by kind, as the next request would carry it: the system
 * prompt (with memory, the project and the skills), the schemas of the tools, the conversation (attachments
 * included, as they are sent) and the pictures. The sum is a guide, not the provider's own count.
 */
class ContextUse(
    val system: Int,
    val tools: Int,
    val chat: Int,
    val pictures: Int,
) {
    val total: Int get() = system + tools + chat + pictures
}

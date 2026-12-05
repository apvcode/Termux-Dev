package com.apvcode.devx.data

/** Where a message stands among its alternatives (the answers made again, the messages edited): "2 of 3", or null when it has none. */
fun Chat.branchPosition(msg: Msg): Pair<Int, Int>? {
    val list = siblings(msg).sortedBy { it.createdAt }
    return if (list.size > 1) (list.indexOfFirst { it.id == msg.id } + 1) to list.size else null
}

/** What the model is told after a connection broke in the middle of its answer: what it had already done, and to go on from there. */
fun continuationNote(done: Msg): String {
    val steps = done.steps.joinToString("\n") { st ->
        "- " + st.kind.name.lowercase() + (if (st.detail.isNotBlank()) ": " + st.detail else "") + (if (st.note.isNotBlank()) " (" + st.note + ")" else "")
    }
    return "(The connection broke while you were answering." +
        (if (steps.isNotEmpty()) " The steps you had already taken:\n$steps\n" else " ") +
        "Continue from where you stopped. Do not repeat what is done or what you have already said.)"
}

/** A user turn that tells the model to go on: joined to the last one when that is a user turn too (turns must alternate). */
fun MutableList<WireMessage>.addContinuation(note: String) {
    val last = lastOrNull()
    if (last != null && last.role == "user") {
        this[lastIndex] = WireMessage("user", last.text + "\n\n" + note, last.images, last.documents)
    } else {
        this += WireMessage("user", note)
    }
}

/** How the person asked to redo an answer (the menu under the regenerate button). */
enum class Rewrite { Longer, Shorter, Simpler, Formal, Casual, Impersonal }

/** What the model is told when it has to redo [Rewrite] its previous answer. */
fun rewriteNote(r: Rewrite): String {
    val how = when (r) {
        Rewrite.Longer -> "Make it longer and more detailed: expand the explanations, add useful details and examples."
        Rewrite.Shorter -> "Make it shorter and more concise: keep only the essentials, drop repetition and filler."
        Rewrite.Simpler -> "Make it simpler and easier to understand: plain words, short sentences, explain any jargon."
        Rewrite.Formal -> "Use a more formal, professional tone."
        Rewrite.Casual -> "Use a more casual, friendly, conversational tone."
        Rewrite.Impersonal -> "Do not personalize it: do not address the person by name, do not use anything you know about them from memory or earlier in the conversation, and remove mentions of specific people (names). Keep it general."
    }
    return "(The person asked you to redo your previous answer. $how Keep the same language and the facts that were right. " +
        "Reply with only the new answer: do not mention this request or that it is a rewrite.)"
}

/** The previous answer as the model's own turn, then the request to redo it (turns alternate). */
fun MutableList<WireMessage>.addRewrite(previous: String, r: Rewrite) {
    val text = previous.trim()
    if (text.isNotEmpty()) this += WireMessage("assistant", text)
    addContinuation(rewriteNote(r))
}

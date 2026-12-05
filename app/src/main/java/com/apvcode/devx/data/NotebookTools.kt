package com.apvcode.devx.data

import org.json.JSONArray
import org.json.JSONObject

/** The tools of notebooks and of the library: finding an old file, taking it into a chat, and keeping a study plan. */
class NotebookTools(
    private val notebook: (String) -> ProjectInfo?,
    private val library: () -> List<LibraryEntry>,
    private val useFile: (chatId: String, Attachment) -> Boolean,
    private val changed: () -> Unit,
    /** Changes a project or notebook (its name, look, description, instructions, goal); gives what was done, for the model. */
    private val update: suspend (project: String, JSONObject) -> String = { _, _ -> "Not available." },
    /** Reads web pages and adds them to a notebook as sources; gives how many could not be read. */
    private val addSites: suspend (project: String, List<String>) -> Int = { _, urls -> urls.size },
    /** Makes a notebook or a project from what the assistant proposed (after the person agreed) and puts the chat in it; gives words for the model. */
    private val create: suspend (chatId: String, JSONObject) -> String = { _, _ -> "Not available." },
    /** Texts of the confirmation card, in the app's language. */
    private val askTexts: (kind: String) -> Pair<String, String> = { kind -> "Create it?" to kind },
    /** Sets or clears the reminder to study; gives words for the model. */
    private val remind: (project: String, JSONObject) -> String = { _, _ -> "Not available." },
    /** Takes sources out of a notebook (by their ids). */
    private val removeSources: suspend (project: String, ids: List<String>) -> Unit = { _, _ -> },
    /** Changes one source: its name, or its text (find and replace, or all of it); gives words for the model. */
    private val editSource: suspend (project: String, id: String, JSONObject) -> String = { _, _, _ -> "Not available." },
    /** Keeps a text as a new source (a note, a summary, a table the assistant wrote); gives words for the model. */
    private val addText: suspend (project: String, title: String, text: String) -> String = { _, _, _ -> "Not available." },
    /** Searches across all active text/document sources of a space at once. */
    private val searchSources: suspend (project: String, query: String, limit: Int) -> String = { _, _, _ -> "Not available." },
    /** Updates the space's living cheatsheet / formula sheet (append or replace). */
    private val updateCheatsheet: (project: String, mode: String, text: String) -> String = { _, _, _ -> "Not available." },
) {
    val libraryNames = setOf("library_search", "library_use")
    val studyNames = setOf("study_plan", "study_progress", "cards_add", "cards_due", "cards_review", "study_remind", "study_today", "study_exam", "study_graph")
    val names = libraryNames + studyNames + setOf("project_update", "source_add_sites", "source_remove", "source_edit", "source_add_text", "sources_search", "cheatsheet_update", "space_create")

    /** Offered in an ordinary chat: after the person has decided what to learn or work on, make a place for it. */
    fun createDefinition(): WireTool = tool(
        "space_create",
        "Make a notebook or a project for what the person has decided to do, after they agreed to it, or at once when they ask you outright to make one (the card they confirm is the last check). The person confirms on a card, then it is made and this chat is moved into it. kind: study (a notebook to learn something: a goal, lessons, quizzes, progress), ideas (a notebook of sources and ideas on a topic) or project (ongoing work with its own instructions and knowledge). Give a short good name, a one or two sentence description, for study the goal, a fitting icon and colour.",
        schema(
            "kind" to str("study, ideas or project."),
            "title" to str("The name, short."),
            "description" to str("What it is for, one or two sentences."),
            "goal" to str("For study: the goal in one sentence (optional)."),
            "icon" to str("One of: " + ProjectLook.icons.joinToString(", ") + " (optional)."),
            "color" to str("One of: " + PALETTE.joinToString(", ") + " (optional)."),
            "instructions" to str("How the assistant should behave there (optional)."),
            required = listOf("kind", "title"),
        ),
    )

    fun definitions(inStudy: Boolean, inSpace: Boolean = false, inNotebook: Boolean = false): List<WireTool> = buildList {
        if (inSpace) add(
            tool(
                "project_update",
                "Change this " + (if (inNotebook) "notebook" else "project") + ": its name, icon, colour, description, instructions" + (if (inNotebook) " or goal" else "") +
                    ". Only what you give changes. Do it when the person asks; you may suggest it once when it clearly fits (a vague name, a goal that is now clear).",
                schema(
                    "title" to str("A new name (optional)."),
                    "icon" to str("One of: " + ProjectLook.icons.joinToString(", ") + " (optional)."),
                    "color" to str("One of: " + PALETTE.joinToString(", ") + " (optional)."),
                    "description" to str("What it is for, one or two sentences (optional)."),
                    "instructions" to str("The full new instructions the assistant follows here (optional; replaces the old ones)."),
                    "goal" to str("The goal of a study notebook, one sentence (optional)."),
                    "deadline" to str("A study notebook: the day to reach the goal by, as YYYY-MM-DD, or none to remove it (optional). The plan's pace is counted from it."),
                    required = emptyList(),
                ),
            ),
        )
        if (inSpace) {
            add(
                tool(
                    "source_add_sites",
                    "Add web pages to this space as sources: their visible text is kept and described, and you can read them later with the file tools or sources_search. Use it after searching the web, with the best pages (reliable, on the topic, readable).",
                    JSONObject().put("type", "object")
                        .put("properties", JSONObject().put("urls", JSONObject().put("type", "array").put("items", JSONObject().put("type", "string")).put("description", "Full addresses, 1 to 10.")))
                        .put("required", JSONArray(listOf("urls"))),
                ),
            )
            add(
                tool(
                    "sources_search",
                    "Search across all enabled sources (texts, notes, saved pages, PDFs, Office docs) of this space at once and get the most relevant excerpts. Much faster and lighter than opening each file one by one.",
                    schema(
                        "query" to str("Keywords or question to look for across the sources."),
                        "limit" to int("Maximum number of excerpts to return (default 5, max 12)."),
                        required = listOf("query"),
                    ),
                ),
            )
            add(
                tool(
                    "cheatsheet_update",
                    "Append to or replace this space's living cheatsheet (key formulas, rules, commands, glossary, reference notes shown on its page in Markdown + LaTeX).",
                    schema(
                        "mode" to str("append (add a section or lines) or replace (rewrite the whole cheatsheet)."),
                        "text" to str("Markdown content to append or set."),
                        required = listOf("text"),
                    ),
                ),
            )
            add(
                tool(
                    "source_add_text",
                    "Keep a text of your own as a source of this space: a note, a summary, an outline, a table, what was worked out in the chat. It is saved as a text file that you can read and change later (source_edit), and the person sees it among the sources. Use it when the person asks to save, keep or add something to the sources, not for every answer.",
                    schema("title" to str("A short name for it (a file name without the ending is fine)."), "text" to str("The whole text, up to about 200 000 characters."), required = listOf("title", "text")),
                ),
            )
            add(
                tool(
                    "source_remove",
                    "Take sources out of this space (the person asks to remove, delete or drop a file, photo, page or note from the sources). The person confirms first. A file that nothing else uses is deleted from the phone too.",
                    JSONObject().put("type", "object")
                        .put("properties", JSONObject().put("names", JSONObject().put("type", "array").put("items", JSONObject().put("type", "string")).put("description", "The sources to remove: each by its exact name from the list of sources (or its number in that list).")))
                        .put("required", JSONArray(listOf("names"))),
                ),
            )
            add(
                tool(
                    "source_edit",
                    "Change one source of this space. Rename it (new_name), or, for a text source (a note, a text or Markdown file, a saved web page), change its text: either replace one passage (find and replace) or write all of it anew (content). Pictures, PDFs, videos and Word, Excel or PowerPoint files cannot be changed, only renamed. Read the source first when you change its text.",
                    schema(
                        "name" to str("The source to change: its exact name from the list of sources (or its number in that list)."),
                        "new_name" to str("A new name, keeping the file's ending (optional)."),
                        "find" to str("A passage of the text to replace, exactly as it is written (optional; with replace)."),
                        "replace" to str("What takes its place (optional; may be empty to delete the passage)."),
                        "content" to str("The whole new text, replacing the old one (optional; use find and replace for a small change)."),
                        required = listOf("name"),
                    ),
                ),
            )
        }
        if (inNotebook) {
        add(
            tool(
                "study_graph",
                "Build or change the concept map of this notebook: the key concepts and how they are related, which the person sees as a picture. Add the concepts of what was just taught (a name and one line about it) and the links between them (from, to, and a short label such as \"is a kind of\", \"needs\", \"causes\", \"is used for\"). A concept that is not on the map yet is added by a link. Keep it small and useful: 5 to 12 concepts per topic, only the ideas the others hang on. You can also remove concepts, or reset the whole map.",
                JSONObject().put("type", "object")
                    .put("properties", JSONObject()
                        .put("concepts", JSONObject().put("type", "array").put("description", "Concepts to add or to give a new line.").put("items", JSONObject().put("type", "object")
                            .put("properties", JSONObject().put("name", str("The concept, one to four words.")).put("note", str("One line about it (optional).")))
                            .put("required", JSONArray(listOf("name")))))
                        .put("links", JSONObject().put("type", "array").put("description", "How concepts are related.").put("items", JSONObject().put("type", "object")
                            .put("properties", JSONObject().put("from", str("The concept the link starts at.")).put("to", str("The concept it ends at.")).put("label", str("A short label for the relation (optional).")))
                            .put("required", JSONArray(listOf("from", "to")))))
                        .put("remove", strList("Names of concepts to take off the map (with their links)."))
                        .put("reset", JSONObject().put("type", "boolean").put("description", "true to clear the whole map first.")))
                    .put("required", JSONArray(emptyList<String>())),
            ),
        )
        }
        add(
            tool(
                "library_search",
                "Search the person's library: every file they ever attached in any chat or notebook, and the files you made. By words of the name, the description or the chat. Gives id, name, kind, what it is about and where it was used.",
                schema("query" to str("Words to look for; empty lists the newest."), "limit" to int("How many (default 8, at most 20)."), required = emptyList()),
            ),
        )
        add(
            tool(
                "library_use",
                "Take a file from the library into this conversation, so that you can read it with the file tools (read_pdf_pages, read_text, search_in_file, view_image).",
                schema("id" to str("The id from library_search."), required = listOf("id")),
            ),
        )
        if (inStudy) {
            add(
                tool(
                    "study_plan",
                    "Write or replace the study plan of this notebook: the lessons in the order to learn them (each a short title). Lessons that stay keep their progress. Optionally set the goal too.",
                    JSONObject().put("type", "object")
                        .put("properties", JSONObject()
                            .put("lessons", JSONObject().put("type", "array").put("items", JSONObject().put("type", "string")).put("description", "Lesson titles, 5 to 12, in order."))
                            .put("goal", str("The goal of the person in one sentence (optional).")))
                        .put("required", JSONArray(listOf("lessons"))),
                ),
            )
            add(
                tool(
                    "study_progress",
                    "Mark a lesson of the plan: doing (started) or done (finished), with a short note of how it went (what is solid, what to review).",
                    schema("lesson" to str("The lesson's number (from 1) or words of its title."), "status" to str("todo, doing or done."), "note" to str("A short note (optional)."), required = listOf("lesson", "status")),
                ),
            )
            add(
                tool(
                    "cards_add",
                    "Make cards to learn by heart from what was just taught (facts, terms, formulas, answers worth knowing): a short question and a short answer each. 3 to 12 at a time, only what is worth remembering. They come back for review when they are due.",
                    JSONObject().put("type", "object")
                        .put("properties", JSONObject().put("cards", JSONObject().put("type", "array").put("description", "The cards.").put("items", JSONObject().put("type", "object")
                            .put("properties", JSONObject().put("front", str("The question.")).put("back", str("The answer.")).put("topic", str("What it is about, one or two words (optional, but give it: weak spots are found by topic).")))
                            .put("required", JSONArray(listOf("front", "back"))))))
                        .put("required", JSONArray(listOf("cards"))),
                ),
            )
            add(tool("cards_due", "The cards that are due for review now, with their ids (most overdue first). Ask the person each question, one at a time, and check the answer against the card.", schema("limit" to int("How many (default 8, at most 20)."), required = emptyList())))
            add(
                tool(
                    "cards_review",
                    "Record how the person answered a card, so that it comes back at the right time: again (wrong or forgot), hard (got it with effort), good, easy.",
                    schema("id" to str("The card's id from cards_due."), "result" to str("again, hard, good or easy."), required = listOf("id", "result")),
                ),
            )
            add(
                tool(
                    "study_today",
                    "Where this study notebook stands today: the deadline and how many lessons a day it takes, the next lesson, cards due, the days in a row, the weak topics and the last exam. Call it to plan the day, when the person asks what to do now or what is weak, and before choosing what to practise.",
                    schema(required = emptyList()),
                ),
            )
            add(
                tool(
                    "study_exam",
                    "Record an exam you have just given (a quiz of 5 to 15 questions over what was learned, as a devx-card form or one question at a time, checked by you). Give the score and every question answered wrongly with its right answer and topic: those become cards that are due now, and the weak topics are kept. Do it right after you have told the person the result.",
                    JSONObject().put("type", "object")
                        .put("properties", JSONObject()
                            .put("title", str("What the exam covered, short."))
                            .put("correct", int("How many answers were right."))
                            .put("total", int("How many questions there were."))
                            .put("missed", JSONObject().put("type", "array").put("description", "The questions answered wrongly (or only half right).").put("items", JSONObject().put("type", "object")
                                .put("properties", JSONObject().put("front", str("The question.")).put("back", str("The right answer, short.")).put("topic", str("What it is about, one or two words.")))
                                .put("required", JSONArray(listOf("front", "back"))))))
                        .put("required", JSONArray(listOf("correct", "total"))),
                ),
            )
            add(
                tool(
                    "study_remind",
                    "Set a daily (or weekly) reminder to study: at that time a notification says how many cards are due, and a tap opens them. Ask the person for the time first. With off=true the reminder is removed.",
                    schema("time" to str("HH:mm, 24-hour."), "days" to strList("mon..sun, or daily (default daily)."), "off" to JSONObject().put("type", "boolean").put("description", "true to remove the reminder."), required = emptyList()),
                ),
            )
        }
    }

    suspend fun run(name: String, args: JSONObject, report: ToolReport, chatId: String, project: String?): ToolOutcome {
        val info = project?.let(notebook)
        return when (name) {
            "library_search" -> {
                report.activity(ToolActivity(ToolKind.History, args.optString("query")))
                val found = Library.search(library(), args.optString("query")).take(args.optInt("limit", 8).coerceIn(1, 20))
                if (found.isEmpty()) ToolOutcome("The library has nothing for that.")
                else ToolOutcome(found.joinToString("\n") { e ->
                    "${e.id} | ${e.name} | ${e.kind.name.lowercase()}" + (if (e.summary.isNotBlank()) " | ${e.summary}" else "") +
                        (if (e.uses.isNotEmpty()) " | used in: " + e.uses.map { it.chatTitle }.distinct().take(3).joinToString("; ") else "") +
                        (if (e.notebooks.isNotEmpty()) " | notebook: " + e.notebooks.joinToString(", ") else "")
                })
            }
            "library_use" -> {
                val entry = library().firstOrNull { it.id == args.optString("id").trim() } ?: return ToolOutcome("There is no such file in the library.")
                val a = entry.attachment ?: return ToolOutcome("${entry.name} is a file you made yourself: it was handed over in that chat, there is nothing to read again.")
                report.activity(ToolActivity(ToolKind.File, entry.name))
                if (useFile(chatId, a)) ToolOutcome("${entry.name} is now among the files of this conversation: read it with the file tools by that name.")
                else ToolOutcome("${entry.name} is already among the files of this conversation.")
            }
            "study_plan" -> {
                if (info == null || !info.isStudy) return ToolOutcome("This is not a study notebook.")
                report.activity(ToolActivity(ToolKind.Memory, "plan"))
                val list = args.optJSONArray("lessons") ?: JSONArray()
                val titles = (0 until list.length()).map { list.optString(it) }
                if (titles.none { it.isNotBlank() }) return ToolOutcome("Give the lessons.")
                info.plan.set(titles)
                args.optString("goal").takeIf { it.isNotBlank() }?.let { info.goal = it.trim() }
                changed()
                ToolOutcome("The plan has ${info.plan.total} lessons. It is shown on the notebook's page.")
            }
            "study_progress" -> {
                if (info == null || !info.isStudy) return ToolOutcome("This is not a study notebook.")
                val lesson = info.plan.mark(args.optString("lesson"), args.optString("status"), args.optString("note").takeIf { it.isNotBlank() })
                    ?: return ToolOutcome("There is no such lesson. The plan has ${info.plan.total} lessons; use a number from 1.")
                report.activity(ToolActivity(ToolKind.Memory, lesson.title))
                if (lesson.status == Lesson.DONE) info.plan.log.record()
                changed()
                ToolOutcome("Lesson \"${lesson.title}\" is ${lesson.status}. ${info.plan.done} of ${info.plan.total} done.")
            }
            "cards_add" -> {
                if (info == null || !info.isStudy) return ToolOutcome("This is not a study notebook.")
                val list = args.optJSONArray("cards") ?: JSONArray()
                val drafts = (0 until list.length()).mapNotNull { i -> list.optJSONObject(i)?.let { CardDraft(it.optString("front"), it.optString("back"), it.optString("topic")) } }
                report.activity(ToolActivity(ToolKind.Memory, "cards"))
                val n = info.plan.addDrafts(drafts)
                changed()
                ToolOutcome(if (n == 0) "Nothing new: those cards exist or were empty." else "$n card(s) added; ${info.plan.cards.size} in all. They come up for review tomorrow.")
            }
            "cards_due" -> {
                if (info == null || !info.isStudy) return ToolOutcome("This is not a study notebook.")
                report.activity(ToolActivity(ToolKind.Memory, "cards"))
                val all = info.plan.due()
                val due = all.take(args.optInt("limit", 8).coerceIn(1, 20))
                ToolOutcome(if (due.isEmpty()) "No cards are due (${info.plan.cards.size} in all)." else "${all.size} due:\n" + due.joinToString("\n") { "${it.id} | Q: ${it.front} | A: ${it.back}" })
            }
            "cards_review" -> {
                if (info == null || !info.isStudy) return ToolOutcome("This is not a study notebook.")
                val card = info.plan.cards.firstOrNull { it.id == args.optString("id").trim() } ?: return ToolOutcome("There is no such card.")
                if (!card.review(args.optString("result"))) return ToolOutcome("The result must be again, hard, good or easy.")
                info.plan.log.record()
                changed()
                ToolOutcome("Noted. It comes back " + (if (card.interval == 0) "in a few minutes." else "in ${card.interval} day(s)."))
            }
            "study_today" -> {
                if (info == null || !info.isStudy) return ToolOutcome("This is not a study notebook.")
                report.activity(ToolActivity(ToolKind.Memory, "today"))
                ToolOutcome(StudyToday.text(info.plan, info.deadline))
            }
            "study_exam" -> {
                if (info == null || !info.isStudy) return ToolOutcome("This is not a study notebook.")
                val total = args.optInt("total")
                if (total <= 0) return ToolOutcome("Give how many questions there were (total).")
                report.activity(ToolActivity(ToolKind.Memory, args.optString("title").ifBlank { "exam" }))
                val list = args.optJSONArray("missed") ?: JSONArray()
                val missed = (0 until list.length()).mapNotNull { i -> list.optJSONObject(i)?.let { CardDraft(it.optString("front"), it.optString("back"), it.optString("topic")) } }
                val made = info.plan.recordMisses(missed)
                val exam = info.plan.addExam(args.optString("title"), args.optInt("correct"), total, missed.map { it.topic })
                info.plan.log.record(n = exam.total)
                changed()
                val weak = info.plan.weakSpots(3)
                ToolOutcome(
                    "Exam recorded: ${exam.correct} of ${exam.total} (${exam.percent}%). ${missed.size} wrong answer(s) are cards due now ($made new)." +
                        (if (weak.isNotEmpty()) " Weakest topics now: " + weak.joinToString(", ") { it.topic } + "." else "") +
                        " Offer to go through the cards of the mistakes right away, and say what to review.",
                )
            }
            "study_graph" -> {
                if (info == null || !info.isNotebook) return ToolOutcome("This chat is not in a notebook.")
                report.activity(ToolActivity(ToolKind.Memory, "concept map"))
                val plan = info.plan
                if (args.optBoolean("reset")) plan.clearGraph()
                val removed = plan.removeConcepts(args.optJSONArray("remove")?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty())
                var concepts = 0
                args.optJSONArray("concepts")?.let { a -> for (i in 0 until a.length()) a.optJSONObject(i)?.let { c -> val before = plan.concepts.size; if (plan.upsertConcept(c.optString("name"), c.optString("note")) != null && plan.concepts.size > before) concepts++ } }
                var links = 0
                args.optJSONArray("links")?.let { a -> for (i in 0 until a.length()) a.optJSONObject(i)?.let { l -> if (plan.link(l.optString("from"), l.optString("to"), l.optString("label"))) links++ } }
                changed()
                ToolOutcome("Map: $concepts new concept(s), $links new link(s)" + (if (removed > 0) ", $removed removed" else "") + ". It now has ${plan.concepts.size} concepts and ${plan.links.size} links" +
                    (if (plan.concepts.size >= StudyPlan.MAX_CONCEPTS) " (full: remove some before adding)" else "") + ". The person sees it on the notebook page.")
            }
            "study_remind" -> {
                if (info == null || !info.isStudy || project == null) return ToolOutcome("This is not a study notebook.")
                report.activity(ToolActivity(ToolKind.Memory, "reminder"))
                ToolOutcome(remind(project, args))
            }
            "project_update" -> {
                if (project == null) return ToolOutcome("This chat is not in a project or notebook.")
                report.activity(ToolActivity(ToolKind.Memory, args.optString("title").ifBlank { project }))
                ToolOutcome(update(project, args))
            }
            "space_create" -> {
                val kind = args.optString("kind").trim().lowercase().let { if (it in setOf("study", "ideas", "project")) it else "project" }
                val title = args.optString("title").trim()
                if (title.isEmpty()) return ToolOutcome("Give the name.")
                report.activity(ToolActivity(ToolKind.Memory, title))
                val (header, label) = askTexts(kind)
                val detail = listOfNotNull(
                    args.optString("description").takeIf { it.isNotBlank() },
                    args.optString("goal").takeIf { it.isNotBlank() && kind == "study" }?.let { "→ $it" },
                ).joinToString("\n")
                val decision = report.approve(ToolApproval("devx-space", header, "$label «$title»", detail, changesData = false, plain = true))
                if (decision == ApprovalDecision.Deny) return ToolOutcome("The person declined. Do not make it; ask what they would change (the name, the goal, the kind) and offer again.")
                ToolOutcome(create(chatId, args))
            }
            "source_add_sites" -> {
                if (info == null || project == null) return ToolOutcome("This chat is not in a project or notebook.")
                val list = args.optJSONArray("urls") ?: JSONArray()
                val urls = (0 until list.length()).map { list.optString(it).trim() }.filter { it.startsWith("http") }.take(10)
                if (urls.isEmpty()) return ToolOutcome("Give full addresses starting with https://.")
                report.activity(ToolActivity(ToolKind.Read, urls.size.toString()))
                val before = info.sources.size
                val failed = addSites(project, urls)
                val added = info.sources.size - before
                ToolOutcome("Added $added source(s)" + (if (failed > 0) "; $failed page(s) could not be read (paid, behind a login, or down)" else "") + ". Each is being described; they are on the space's page.")
            }
            "sources_search" -> {
                if (info == null || project == null) return ToolOutcome("This chat is not in a project or notebook.")
                val query = args.optString("query").trim()
                if (query.isEmpty()) return ToolOutcome("Give a query.")
                val limit = args.optInt("limit", 5).coerceIn(1, 12)
                report.activity(ToolActivity(ToolKind.Read, query.take(40)))
                ToolOutcome(searchSources(project, query, limit))
            }
            "cheatsheet_update" -> {
                if (info == null || project == null) return ToolOutcome("This chat is not in a project or notebook.")
                val text = args.optString("text")
                if (text.isBlank()) return ToolOutcome("Give the cheatsheet text.")
                val mode = args.optString("mode", "append").trim().lowercase()
                report.activity(ToolActivity(ToolKind.Memory, "cheatsheet"))
                ToolOutcome(updateCheatsheet(project, mode, text))
            }
            "source_remove" -> {
                if (info == null || project == null) return ToolOutcome("This chat is not in a project or notebook.")
                val list = args.optJSONArray("names") ?: JSONArray()
                val refs = (0 until list.length()).map { list.optString(it).trim() }.filter { it.isNotEmpty() }
                if (refs.isEmpty()) return ToolOutcome("Give the names of the sources to remove.")
                val found = LinkedHashMap<String, Attachment>()
                val problems = ArrayList<String>()
                for (ref in refs) when (val r = findSource(info.sources, ref)) {
                    is SourceMatch.One -> found[r.source.id] = r.source
                    is SourceMatch.None -> problems += "\"$ref\": there is no such source"
                    is SourceMatch.Many -> problems += "\"$ref\": several fit (" + r.names.joinToString("; ") + "), give the exact name"
                }
                if (found.isEmpty()) return ToolOutcome(problems.joinToString(". ") + ".")
                report.activity(ToolActivity(ToolKind.File, found.values.first().name))
                val (header, _) = askTexts("source")
                val decision = report.approve(ToolApproval("devx-space", header, found.values.joinToString(", ") { "«${it.name}»" }, "", changesData = true, plain = true))
                if (decision == ApprovalDecision.Deny) return ToolOutcome("The person declined. Nothing was removed; do not ask again unless they bring it up.")
                removeSources(project, found.keys.toList())
                changed()
                ToolOutcome("Removed ${found.size}: " + found.values.joinToString(", ") { it.name } + "." + (if (problems.isNotEmpty()) " Not removed: " + problems.joinToString("; ") + "." else "") + " The space's page shows it now.")
            }
            "source_add_text" -> {
                if (info == null || project == null) return ToolOutcome("This chat is not in a project or notebook.")
                val title = args.optString("title").trim()
                val text = args.optString("text")
                if (title.isEmpty()) return ToolOutcome("Give a name for the source.")
                if (text.isBlank()) return ToolOutcome("Give the text.")
                report.activity(ToolActivity(ToolKind.File, title))
                val made = addText(project, title, text)
                changed()
                ToolOutcome(made)
            }
            "source_edit" -> {
                if (info == null || project == null) return ToolOutcome("This chat is not in a project or notebook.")
                val ref = args.optString("name").trim()
                val source = when (val r = findSource(info.sources, ref)) {
                    is SourceMatch.One -> r.source
                    is SourceMatch.None -> return ToolOutcome("There is no source \"$ref\" in this space.")
                    is SourceMatch.Many -> return ToolOutcome("Several sources fit \"$ref\": " + r.names.joinToString("; ") + ". Give the exact name.")
                }
                if (args.optString("new_name").isBlank() && !args.has("content") && args.optString("find").isEmpty()) return ToolOutcome("Give what to change: new_name, find and replace, or content.")
                report.activity(ToolActivity(ToolKind.File, source.name))
                ToolOutcome(editSource(project, source.id, args))
            }
            else -> ToolOutcome("Unknown tool: $name")
        }
    }

    companion object {
        /** What a name given by the model points at among the sources. */
        sealed interface SourceMatch {
            class One(val source: Attachment) : SourceMatch
            object None : SourceMatch
            class Many(val names: List<String>) : SourceMatch
        }

        /** A source by its number in the list (from 1), its exact name, its address, or, failing that, words of its name that fit only one. */
        fun findSource(sources: List<Attachment>, ref: String): SourceMatch {
            val key = ref.trim().trim('"', '«', '»').trim()
            if (key.isEmpty()) return SourceMatch.None
            sources.firstOrNull { it.name == key }?.let { return SourceMatch.One(it) }
            sources.filter { it.name.equals(key, true) || (it.url.isNotEmpty() && it.url.equals(key, true)) }.let { if (it.size == 1) return SourceMatch.One(it[0]) else if (it.size > 1) return SourceMatch.Many(it.map { s -> s.name }) }
            key.removeSuffix(".").toIntOrNull()?.let { n -> sources.getOrNull(n - 1)?.let { return SourceMatch.One(it) } }
            val part = sources.filter { it.name.contains(key, true) }
            return when {
                part.size == 1 -> SourceMatch.One(part[0])
                part.isEmpty() -> SourceMatch.None
                else -> SourceMatch.Many(part.take(6).map { it.name })
            }
        }

        /**
         * Searches across named source texts using tokenized keyword scoring and extracts the best snippets.
         */
        fun searchSourcesText(sources: List<Pair<String, String>>, query: String, limit: Int = 5): String {
            val tokens = query.trim().lowercase()
                .split(Regex("[^\\p{L}\\p{N}_-]+"))
                .filter { it.length >= 2 }
                .distinct()
            if (tokens.isEmpty()) return "Give longer keywords to search."
            data class Hit(val name: String, val score: Int, val snippet: String)
            val hits = ArrayList<Hit>()
            for ((name, text) in sources) {
                if (text.isBlank()) continue
                val lines = text.lines()
                var bestScore = 0
                var bestIdx = -1
                val nameHits = tokens.count { name.lowercase().contains(it) }
                for (i in lines.indices) {
                    val lower = lines[i].lowercase()
                    if (lower.isBlank()) continue
                    var sc = 0
                    for (t in tokens) {
                        if (lower.contains(t)) sc += 3
                    }
                    if (sc > 0 && lines[i].lowercase().contains(query.trim().lowercase())) sc += 4
                    if (sc > bestScore) {
                        bestScore = sc
                        bestIdx = i
                    }
                }
                if (bestScore > 0 && bestIdx >= 0) {
                    val from = (bestIdx - 1).coerceAtLeast(0)
                    val to = (bestIdx + 2).coerceAtMost(lines.lastIndex)
                    val excerpt = lines.subList(from, to + 1).joinToString("\n").trim().take(500)
                    hits += Hit(name, bestScore + nameHits, excerpt)
                } else if (nameHits > 0) {
                    val excerpt = text.trim().take(320)
                    hits += Hit(name, nameHits, excerpt)
                }
            }
            if (hits.isEmpty()) return "Nothing matching \"$query\" found in the enabled sources."
            val top = hits.sortedByDescending { it.score }.take(limit.coerceIn(1, 12))
            return top.mapIndexed { i, h -> "${i + 1}. [[${h.name}]]\n${h.snippet}" }.joinToString("\n\n")
        }

        /** The colours of a project, by name, in the order of [ProjectLook.colors]. */
        val PALETTE = listOf("grey", "red", "orange", "yellow", "green", "teal", "blue", "violet", "pink")
    }
}

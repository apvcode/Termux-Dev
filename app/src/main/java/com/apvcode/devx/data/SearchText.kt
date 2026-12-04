package com.apvcode.devx.data

import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder

/** The text side of searching the web: what is asked, and which stretch of a page answers it. No phone needed, so it can be tested. */
object SearchText {
    private val STOP = setOf(
        "the", "and", "for", "with", "why", "how", "what", "that", "this", "from", "are", "was", "does", "not",
        "что", "как", "для", "это", "почему", "или", "при", "над", "под", "про", "его", "ее", "её",
    )

    /** What a search box likes: no quotes, no OR/AND/parentheses, no more than a dozen words. */
    fun tidy(raw: String): String {
        val words = raw.replace(Regex("[\"“”«»()]"), " ")
            .split(Regex("\\s+"))
            .filter { it.isNotBlank() && it != "OR" && it != "AND" && it != "|" && it != "||" }
        return words.take(12).joinToString(" ").ifBlank { raw.trim() }
    }

    /**
     * A query without the operators a search box understands: "site:ozon.ru" is a filter for the engine, not a word the
     * answer has to contain. Left in, it made every shop search look off-topic and threw away the service's answer.
     */
    fun contentOf(query: String): String =
        query.replace(Regex("(?i)\\b(?:site|inurl|intitle|allintitle|filetype|related|link|before|after):\\S*"), " ")

    /** The words of a query that carry meaning (short filler words are left out; numbers like "4.7" stay). */
    fun terms(query: String): List<String> =
        Regex("[\\p{L}\\p{N}][\\p{L}\\p{N}.]*").findAll(contentOf(query).lowercase()).map { it.value.trimEnd('.') }
            .filter { (it.length >= 3 || it.any(Char::isDigit)) && it !in STOP }.distinct().toList()

    /** The stretch of a page (about 650 letters) that talks most about the [terms]; null when nothing there talks about them. */
    fun bestPassage(text: String, terms: List<String>): String? {
        val lines = text.lines().map { it.trim() }.filter { it.length > 20 }
        if (lines.isEmpty() || terms.isEmpty()) return null
        // Prefix match, so that other forms of a word count too ("windows" for "window").
        val stems = terms.map { if (it.length > 5 && !it.any(Char::isDigit)) it.take(it.length - 1) else it }
        var best: String? = null
        var bestScore = 0
        for (i in lines.indices) {
            val window = StringBuilder()
            var j = i
            while (j < lines.size && window.length < 650) { window.append(lines[j]).append(' '); j++ }
            val low = window.toString().lowercase()
            val distinct = stems.count { it in low }
            val score = distinct * 100 + stems.sumOf { t -> low.windowed(t.length, 1).count { it == t }.coerceAtMost(5) }
            if (distinct >= minOf(2, stems.size) && score > bestScore) { bestScore = score; best = window.toString().trim() }
        }
        return best?.replace(Regex("\\s+"), " ")?.take(700)
    }

    /**
     * Whether the answer of a service is about what was asked: at least half of the query words (both, when there are
     * two) show up in the first few titles, addresses and snippets, and there are two results or more. A page of
     * unrelated links is not an answer, and the free search gets its turn instead.
     */
    fun answers(query: String, rows: List<SearchProviders.Row>): Boolean {
        if (rows.size < 2) return false
        val stems = terms(query).map { it.take(5) }.distinct()
        if (stems.isEmpty()) return true
        val need = if (stems.size <= 2) stems.size else (stems.size + 1) / 2
        val seen = HashSet<String>()
        for (row in rows.take(6)) {
            val text = (row.title + " " + row.url + " " + row.snippet).lowercase()
            for (s in stems) if (s in text) seen += s
            if (seen.size >= need) return true
        }
        return false
    }
}

/**
 * The search services a person may choose, as in the devx command line: the free way (DuckDuckGo and the like, no key),
 * Brave, Tavily, Serper, DeepSeek, Exa with a key of the person's own, or a service of their own with an address.
 * Each service keeps its own key, so switching back and forth does not lose one. The replies are read by one reader,
 * [parseRows], which knows where every service hides its list.
 */
object SearchProviders {
    const val AUTO = "auto"
    const val BRAVE = "brave"
    const val TAVILY = "tavily"
    const val SERPER = "serper"
    const val DEEPSEEK = "deepseek"
    const val EXA = "exa"
    const val CUSTOM = "custom"

    /** The id of the one key the app had before there was a choice: it moves to its service on the first start. */
    const val OLD_KEY_ID = "search_api_key"

    class Provider(val id: String, val needsKey: Boolean, val needsUrl: Boolean = false)

    /** In the order the list shows them: the free way first, a service of one's own last. */
    val all = listOf(
        Provider(AUTO, needsKey = false),
        Provider(BRAVE, needsKey = true),
        Provider(TAVILY, needsKey = true),
        Provider(SERPER, needsKey = true),
        Provider(DEEPSEEK, needsKey = true),
        Provider(EXA, needsKey = true),
        Provider(CUSTOM, needsKey = false, needsUrl = true),
    )

    fun ids(): List<String> = all.map { it.id }

    /** An unknown id (a typo, an old setting) means the free way, never a broken search. */
    fun byId(id: String?): Provider = all.firstOrNull { it.id == id } ?: all.first()

    fun isKnown(id: String?): Boolean = all.any { it.id == id }

    /** Where the key of a service lives in the secrets. */
    fun secretId(provider: String): String = "search_key_" + byId(provider).id

    fun needsKey(provider: String): Boolean = byId(provider).needsKey

    fun needsUrl(provider: String): Boolean = byId(provider).needsUrl

    /** Whether the service can be asked at all: the free way never is, the rest need their key (and the own one an address). */
    fun ready(provider: String, key: String?, url: String?): Boolean {
        val p = byId(provider)
        if (p.id == AUTO) return false
        if (p.needsUrl && urlLooksWrong(url.orEmpty())) return false
        if (p.needsKey && key.isNullOrBlank()) return false
        return true
    }

    /** The old single key, guessed from how it begins (only these two tell themselves apart); null for anything else. */
    fun kindOf(key: String): String? = when {
        key.startsWith("tvly-") -> TAVILY
        key.startsWith("BSA") -> BRAVE
        else -> null
    }

    /**
     * A soft check, for the two services whose keys have a known beginning: a warning under the field, never a locked
     * Save button, because a key is not something the app may refuse.
     */
    fun keyLooksWrong(provider: String, key: String): Boolean {
        val k = key.trim()
        if (k.isEmpty()) return false
        return when (byId(provider).id) {
            BRAVE -> !k.startsWith("BSA")
            TAVILY -> !k.startsWith("tvly-")
            else -> false
        }
    }

    fun cleanUrl(raw: String): String = raw.trim().filterNot { it.isWhitespace() }

    /**
     * An address of one's own has to be a full web address. A plain `http://` one is refused: the app's network policy lets
     * only `https` out (a server on this very phone aside), so such an address would be saved and then never answer.
     */
    fun urlLooksWrong(url: String): Boolean {
        val u = cleanUrl(url)
        if (u.length < 12) return true
        if (u.startsWith("https://")) return false
        if (!u.startsWith("http://")) return true
        val host = u.removePrefix("http://").substringBefore('/').substringBefore(':').lowercase()
        return host != "localhost" && host != "127.0.0.1"
    }

    class Row(val title: String, val url: String, val snippet: String)

    class Request(val url: String, val method: String, val headers: Map<String, String>, val body: String?)

    /** The call a service expects; null for the free way and for a service of one's own without an address. */
    fun request(provider: String, query: String, key: String, url: String = "", count: Int = 8): Request? = when (byId(provider).id) {
        BRAVE -> Request(
            "https://api.search.brave.com/res/v1/web/search?q=" + URLEncoder.encode(query, "UTF-8") + "&count=$count",
            "GET", mapOf("X-Subscription-Token" to key, "Accept" to "application/json"), null,
        )
        TAVILY -> Request(
            "https://api.tavily.com/search", "POST", bearer(key),
            JSONObject().put("query", query).put("max_results", count).put("search_depth", "basic").toString(),
        )
        SERPER -> Request(
            "https://google.serper.dev/search", "POST", mapOf("X-API-KEY" to key) + JSON,
            JSONObject().put("q", query).put("num", count).toString(),
        )
        DEEPSEEK -> Request(
            "https://api.deepseek.com/v1/tools/search", "POST", bearer(key),
            JSONObject().put("query", query).put("count", count).toString(),
        )
        EXA -> Request(
            "https://api.exa.ai/search", "POST", mapOf("x-api-key" to key) + JSON,
            JSONObject().put("query", query).put("numResults", count).put("type", "auto")
                .put("contents", JSONObject().put("text", JSONObject().put("maxCharacters", 400))).toString(),
        )
        CUSTOM -> {
            val address = cleanUrl(url)
            if (address.isEmpty()) null else Request(
                address, "POST", (if (key.isBlank()) emptyMap() else bearer(key)) + JSON,
                JSONObject().put("query", query).put("count", count).toString(),
            )
        }
        else -> null
    }

    /**
     * One reader for the replies of every service: Brave hides its list in `web.results`, Serper in `organic`, the rest
     * in `results` (Exa in `results` under `data` on older answers), and a service of one's own may call it `items`,
     * `hits` or `data`. The fields are looked for by several names too, so a service that names things differently works.
     */
    fun parseRows(json: String): List<Row> = runCatching {
        val root = JSONObject(json)
        val lists = listOf(
            root.optJSONObject("web")?.optJSONArray("results"),
            root.optJSONArray("organic"),
            root.optJSONArray("results"),
            root.optJSONObject("data")?.optJSONArray("results"),
            root.optJSONArray("items"),
            root.optJSONArray("data"),
            root.optJSONArray("hits"),
        )
        val items = lists.firstOrNull { it != null && it.length() > 0 } ?: return emptyList()
        (0 until items.length()).mapNotNull { i ->
            val o = items.optJSONObject(i) ?: return@mapNotNull null
            val url = text(o, "url", "link", "href")
            if (!url.startsWith("http://") && !url.startsWith("https://")) return@mapNotNull null
            // DeepSeek sends a short `snippet` for the screen and a long `summary` for a model: the longer one first.
            val snippet = text(o, "summary", "snippet", "description", "text", "content", "excerpt").replace(Regex("\\s+"), " ").trim().take(400)
            Row(text(o, "title", "name", "heading").replace(Regex("\\s+"), " ").trim().take(300).ifBlank { url }, url.trim(), snippet)
        }.take(8)
    }.getOrDefault(emptyList())

    private fun text(o: JSONObject, vararg fields: String): String {
        for (f in fields) {
            val v = o.optString(f)
            if (v.isNotBlank()) return v
        }
        return ""
    }

    private fun bearer(key: String): Map<String, String> = mapOf("Authorization" to "Bearer $key") + JSON

    private val JSON = mapOf("Content-Type" to "application/json")
}

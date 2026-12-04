package com.apvcode.devx

import com.apvcode.devx.data.SearchProviders
import com.apvcode.devx.data.SearchText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Choosing a search service, as the command line does it: the list, the key each service keeps, the calls and the replies. */
class SearchProvidersTest {
    @Test fun theListGoesFromTheFreeWayToOnesOwnService() {
        assertEquals(
            listOf("auto", "brave", "tavily", "serper", "deepseek", "exa", "custom"),
            SearchProviders.ids(),
        )
        assertEquals(SearchProviders.AUTO, SearchProviders.byId(null).id)
        assertEquals(SearchProviders.AUTO, SearchProviders.byId("nonsense").id)
        assertFalse(SearchProviders.isKnown("nonsense"))
        assertTrue(SearchProviders.isKnown("exa"))
    }

    @Test fun aServiceIsReadyOnlyWithWhatItNeeds() {
        assertFalse(SearchProviders.ready("auto", "BSAkey", "https://x.example"))
        assertFalse(SearchProviders.ready("brave", "", ""))
        assertFalse(SearchProviders.ready("brave", "   ", ""))
        assertTrue(SearchProviders.ready("brave", "BSAkey", ""))
        assertFalse(SearchProviders.ready("custom", "", ""))
        assertTrue(SearchProviders.ready("custom", "", "https://search.example/api"))
        assertTrue(SearchProviders.ready("custom", "key", "https://search.example/api"))
    }

    @Test fun eachServiceHasItsOwnKey() {
        assertEquals("search_key_brave", SearchProviders.secretId("brave"))
        assertEquals("search_key_tavily", SearchProviders.secretId("tavily"))
        assertEquals("search_key_custom", SearchProviders.secretId("custom"))
        assertEquals("search_key_auto", SearchProviders.secretId("nonsense"))
    }

    @Test fun onlyTwoKeysHaveAKnownBeginning() {
        assertTrue(SearchProviders.keyLooksWrong("brave", "tvly-abc"))
        assertFalse(SearchProviders.keyLooksWrong("brave", "BSAabc"))
        assertTrue(SearchProviders.keyLooksWrong("tavily", "BSAabc"))
        assertFalse(SearchProviders.keyLooksWrong("tavily", "tvly-abc"))
        // The rest may begin with anything: no warning is guessed for them.
        assertFalse(SearchProviders.keyLooksWrong("serper", "anything"))
        assertFalse(SearchProviders.keyLooksWrong("exa", "anything"))
        assertFalse(SearchProviders.keyLooksWrong("brave", ""))
    }

    @Test fun theFreeWayAndAnEmptyCustomServiceAreNotCalled() {
        assertNull(SearchProviders.request("auto", "kotlin", "key"))
        assertNull(SearchProviders.request("custom", "kotlin", "key", url = ""))
    }

    @Test fun everyServiceGetsTheCallItExpects() {
        val brave = SearchProviders.request("brave", "kotlin coroutines", "BSAkey")!!
        assertEquals("GET", brave.method)
        assertTrue(brave.url.startsWith("https://api.search.brave.com/res/v1/web/search?q="))
        assertTrue(brave.url.contains("kotlin+coroutines") || brave.url.contains("kotlin%20coroutines"))
        assertEquals("BSAkey", brave.headers["X-Subscription-Token"])
        assertNull(brave.body)

        val tavily = SearchProviders.request("tavily", "kotlin", "tvly-key")!!
        assertEquals("POST", tavily.method)
        assertEquals("https://api.tavily.com/search", tavily.url)
        assertEquals("Bearer tvly-key", tavily.headers["Authorization"])
        assertEquals("kotlin", org.json.JSONObject(tavily.body!!).getString("query"))

        val serper = SearchProviders.request("serper", "kotlin", "sk")!!
        assertEquals("https://google.serper.dev/search", serper.url)
        assertEquals("sk", serper.headers["X-API-KEY"])
        assertEquals("kotlin", org.json.JSONObject(serper.body!!).getString("q"))

        val deepseek = SearchProviders.request("deepseek", "kotlin", "ds")!!
        assertEquals("https://api.deepseek.com/v1/tools/search", deepseek.url)
        assertEquals("Bearer ds", deepseek.headers["Authorization"])

        val exa = SearchProviders.request("exa", "kotlin", "ex")!!
        assertEquals("https://api.exa.ai/search", exa.url)
        assertEquals("ex", exa.headers["x-api-key"])
        assertTrue(exa.body!!.contains("maxCharacters"))

        val custom = SearchProviders.request("custom", "kotlin", "ck", url = " https://search.example/api ")!!
        assertEquals("https://search.example/api", custom.url)
        assertEquals("Bearer ck", custom.headers["Authorization"])
        // A service of one's own may need no key at all.
        val open = SearchProviders.request("custom", "kotlin", "", url = "https://search.example/api")!!
        assertNull(open.headers["Authorization"])
    }

    @Test fun everyReplyIsReadByOneReader() {
        // Brave: the list hides in web.results.
        assertEquals("https://a.example", SearchProviders.parseRows("""{"web":{"results":[{"title":"A","url":"https://a.example","description":"one"}]}}""").single().url)
        // Serper: organic.
        assertEquals("https://b.example", SearchProviders.parseRows("""{"organic":[{"title":"B","link":"https://b.example","snippet":"two"}]}""").single().url)
        // Tavily: results with content.
        assertEquals("two", SearchProviders.parseRows("""{"results":[{"title":"B","url":"https://b.example","content":"two"}]}""").single().snippet)
        // DeepSeek: results, and the long summary beats the short snippet.
        assertEquals("a long answer", SearchProviders.parseRows("""{"results":[{"title":"D","url":"https://d.example","snippet":"short","summary":"a long answer"}]}""").single().snippet)
        // Exa: results, with the page text as the snippet.
        assertEquals("page text", SearchProviders.parseRows("""{"results":[{"title":"E","url":"https://e.example","text":"page text"}]}""").single().snippet)
        // An older Exa answer keeps its list under data.results.
        assertEquals("https://f.example", SearchProviders.parseRows("""{"data":{"results":[{"title":"F","url":"https://f.example","text":"x"}]}}""").single().url)
        // A service of one's own may call the list items, hits or data.
        assertEquals("https://g.example", SearchProviders.parseRows("""{"items":[{"name":"G","href":"https://g.example"}]}""").single().url)
        assertEquals("https://h.example", SearchProviders.parseRows("""{"hits":[{"title":"H","url":"https://h.example"}]}""").single().url)
        assertEquals("https://i.example", SearchProviders.parseRows("""{"data":[{"title":"I","url":"https://i.example"}]}""").single().url)
    }

    @Test fun rowsWithoutAnAddressAreDropped() {
        val rows = SearchProviders.parseRows("""{"results":[{"title":"no address","url":""},{"title":"relative","url":"/x"},{"title":"ok","url":"https://ok.example"}]}""")
        assertEquals(1, rows.size)
        assertEquals("https://ok.example", rows.single().url)
        // A row without a title still shows, named by its address.
        assertEquals("https://ok.example", SearchProviders.parseRows("""{"results":[{"url":"https://ok.example"}]}""").single().title)
        assertTrue(SearchProviders.parseRows("not json").isEmpty())
        assertTrue(SearchProviders.parseRows("""{"results":[]}""").isEmpty())
    }

    @Test fun anAnswerAboutSomethingElseIsNotAnAnswer() {
        val aboutKotlin = listOf(
            SearchProviders.Row("Kotlin coroutines guide", "https://kotlinlang.org/coroutines", "suspend functions"),
            SearchProviders.Row("Coroutines in Kotlin", "https://b.example/kotlin", "structured concurrency"),
        )
        assertTrue(SearchText.answers("kotlin coroutines", aboutKotlin))
        // A page of unrelated links is not the answer: the free search gets its turn.
        val offTopic = listOf(
            SearchProviders.Row("Weather today", "https://weather.example", "sunny"),
            SearchProviders.Row("Football results", "https://sport.example", "2:1"),
        )
        assertFalse(SearchText.answers("kotlin coroutines", offTopic))
        // One result is not enough to tell.
        assertFalse(SearchText.answers("kotlin", aboutKotlin.take(1)))
        // Half of the words of a longer query are enough.
        assertTrue(SearchText.answers("kotlin coroutines flow", aboutKotlin))
        // A query of filler words only cannot be judged.
        assertTrue(SearchText.answers("how to", offTopic))
    }

    @Test fun aFilterInTheQueryIsNotAWordTheAnswerMustHave() {
        // The shop tools search with "site:ozon.ru": the engine understands it, the answer never contains it.
        val aboutLaptops = listOf(
            SearchProviders.Row("Ноутбук Lenovo IdeaPad", "https://www.ozon.ru/product/123", "16 ГБ, SSD 512"),
            SearchProviders.Row("Ноутбук ASUS Vivobook", "https://www.ozon.ru/product/456", "15.6 дюйма"),
        )
        assertTrue(SearchText.answers("ноутбук site:ozon.ru", aboutLaptops))
        assertFalse(SearchText.answers("ноутбук site:ozon.ru", listOf(
            SearchProviders.Row("Кроссовки Nike", "https://www.ozon.ru/product/789", "размер 42"),
            SearchProviders.Row("Рюкзак", "https://www.ozon.ru/product/012", "20 литров"),
        )))
        assertEquals(listOf("ноутбук"), SearchText.terms("ноутбук site:ozon.ru"))
        // A colon in an ordinary word is not an operator.
        assertEquals(listOf("kotlin", "coroutines"), SearchText.terms("kotlin: coroutines"))
    }

    @Test fun anAddressOfOnesOwnMustBeAFullWebAddress() {
        assertFalse(SearchProviders.urlLooksWrong("https://search.example/api"))
        assertTrue(SearchProviders.urlLooksWrong("search.example"))
        assertTrue(SearchProviders.urlLooksWrong("ftp://search.example"))
        assertTrue(SearchProviders.urlLooksWrong(""))
        // The release build lets only https out, so a plain http address would be saved and then never answer.
        assertTrue(SearchProviders.urlLooksWrong("http://search.example/api"))
        // A server on this very phone is the one exception the app allows.
        assertFalse(SearchProviders.urlLooksWrong("http://localhost:8080/search"))
        assertFalse(SearchProviders.urlLooksWrong("http://127.0.0.1:8080/search"))
        assertEquals("https://search.example/api", SearchProviders.cleanUrl("  https://search.example/api \n"))
    }

    @Test fun anOldKeyMovesToItsService() {
        // The move itself is done by Prefs on a phone; what it relies on is the guess by the beginning of the key.
        assertEquals(SearchProviders.TAVILY, SearchProviders.kindOf("tvly-abc123"))
        assertEquals(SearchProviders.BRAVE, SearchProviders.kindOf("BSAabc123"))
        assertNull(SearchProviders.kindOf("sk-abc123"))
        assertNotNull(SearchProviders.secretId(SearchProviders.kindOf("BSAabc123")!!))
    }
}

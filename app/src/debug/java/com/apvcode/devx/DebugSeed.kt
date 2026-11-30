package com.apvcode.devx

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.apvcode.devx.data.ModelRef
import com.apvcode.devx.data.Provider
import com.apvcode.devx.data.ProviderKind
import com.apvcode.devx.ui.chat.SharedChat
import kotlinx.coroutines.launch

/** Debug builds only: `adb shell am broadcast -a com.apvcode.devx.DEBUG_PROVIDER --es url http://10.0.2.2:8765/v1 --es model mock` adds a provider and picks its model. */
class DebugSeed : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext as android.app.Application
        if (intent.action == "com.apvcode.devx.DEBUG_SHOP") {
            // `--es q "наушники" --es store wb` searches; `--es url https://... --es part reviews` reads a product. The answer goes to logcat (tag DEVXSHOP).
            val web = com.apvcode.devx.data.WebTools(app)
            val shop = com.apvcode.devx.data.ShopTools(app, web)
            val report = object : com.apvcode.devx.data.ToolReport {
                override fun activity(activity: com.apvcode.devx.data.ToolActivity?) {}
                override fun source(source: com.apvcode.devx.data.Source) {}
                override fun artifact(artifact: com.apvcode.devx.data.Artifact) {}
            }
            intent.getStringExtra("hits")?.let { q ->
                kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Default).launch {
                    val t0 = System.currentTimeMillis()
                    val h = web.findHits(q, 12)
                    android.util.Log.i("DEVXSHOP", "hits ${h.size} in ${(System.currentTimeMillis() - t0)}ms")
                    h.forEach { android.util.Log.i("DEVXSHOP", "  ${it.url} :: ${it.title.take(60)}") }
                    android.util.Log.i("DEVXSHOP", "=== end ===")
                }
                return
            }
            intent.getStringExtra("probe")?.let { probe ->
                // `--es probe https://...` : what a page looks like to the browser (title, text, links), after it has had time to load.
                kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Default).launch {
                    val ua = if (intent.getStringExtra("ua") == "desktop") "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36" else "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
                    val js = "(function(){window.__p=(window.__p||0)+1;if(window.__p<4)window.scrollBy(0,700);var a=[].slice.call(document.querySelectorAll('a[href]'));return JSON.stringify({t:document.title,u:location.href,n:a.length,b:(document.body?document.body.innerText:'').slice(0,500),h:a.map(function(x){return x.href;}).filter(function(h){return h.indexOf(location.host)>=0;}).slice(0,400)});})()"
                    val t0 = System.currentTimeMillis()
                    val raw = web.browse(probe, js, 6000, 25000, ua) { false }
                    val o = runCatching { org.json.JSONObject(raw.orEmpty()) }.getOrNull()
                    android.util.Log.i("DEVXSHOP", "probe ${(System.currentTimeMillis() - t0) / 1000}s title=${o?.optString("t")} url=${o?.optString("u")} anchors=${o?.optInt("n")} body=${o?.optString("b")?.replace("\n", " | ")}")
                    val hs = o?.optJSONArray("h"); val seen = LinkedHashSet<String>()
                    if (hs != null) for (i in 0 until hs.length()) seen += hs.getString(i).substringBefore('?').takeLast(90)
                    seen.take(40).forEach { android.util.Log.i("DEVXSHOP", "  link $it") }
                    android.util.Log.i("DEVXSHOP", "=== end ===")
                }
                return
            }
            kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Default).launch {
                val started = System.currentTimeMillis()
                val args = org.json.JSONObject()
                intent.extras?.keySet()?.forEach { k -> if (k == "q") args.put("query", intent.getStringExtra(k)) else if (k == "limit" || k == "offset") args.put(k, intent.getIntExtra(k, 0)) else intent.getStringExtra(k)?.let { args.put(k, it) } }
                val out = shop.run(if (args.has("url")) "shop_product" else "shop_search", args, report)
                val text = out.text + "\n[took ${(System.currentTimeMillis() - started) / 1000}s]"
                text.chunked(3500).forEach { android.util.Log.i("DEVXSHOP", it) }
                android.util.Log.i("DEVXSHOP", "=== end ===")
            }
            return
        }
        val vm = SharedChat.acquire(app, "debug")
        // Test helpers: put files (paths under the app's own external folder) or web pages into a notebook.
        when (intent.action) {
            "com.apvcode.devx.DEBUG_SOURCE" -> {
                val uris = (intent.getStringExtra("paths") ?: return).split(",").map { android.net.Uri.fromFile(java.io.File(it.trim())) }
                vm.addSources(intent.getStringExtra("notebook") ?: return, uris)
                return
            }
            "com.apvcode.devx.DEBUG_GRAPH" -> {
                // A study notebook with a concept map, to look at the graph screen.
                val name = intent.getStringExtra("notebook") ?: "Biology"
                val ideas = intent.getStringExtra("kind") == "ideas"
                vm.createProject(name, "Cells and genes", kind = if (ideas) com.apvcode.devx.data.ProjectInfo.KIND_IDEAS else com.apvcode.devx.data.ProjectInfo.KIND_STUDY)
                val plan = vm.projectInfo[name]?.plan ?: return
                if (!ideas) { vm.projectInfo[name]?.goal = "Understand how a cell works"; plan.set(listOf("The cell", "DNA and genes", "Energy")) }
                listOf(
                    Triple("Cell", "Nucleus", "has"), Triple("Cell", "Membrane", "is bounded by"), Triple("Cell", "Mitochondria", "has"), Triple("Cell", "Cytoplasm", "is filled with"),
                    Triple("Nucleus", "DNA", "holds"), Triple("DNA", "Gene", "is made of"), Triple("Gene", "Protein", "codes for"), Triple("Protein", "Enzyme", "is a kind of"),
                    Triple("Mitochondria", "ATP", "makes"), Triple("ATP", "Energy", "stores"), Triple("Enzyme", "Metabolism", "drives"), Triple("Metabolism", "ATP", "needs"),
                    Triple("Ribosome", "Protein", "builds"), Triple("Cell", "Ribosome", "has"), Triple("DNA", "RNA", "is copied to"), Triple("RNA", "Ribosome", "is read by"),
                    Triple("Chromosome", "DNA", "is packed from"), Triple("Nucleus", "Chromosome", "has"), Triple("Photosynthesis", "Energy", "gives"), Triple("Photosynthesis", "Chloroplast", "happens in"),
                    Triple("Cell", "Chloroplast", "may have"), Triple("Membrane", "Transport", "controls"), Triple("Transport", "Energy", "may need"),
                ).forEach { (a, b, l) -> plan.link(a, b, l) }
                plan.addDrafts(listOf(com.apvcode.devx.data.CardDraft("q", "a", "Protein"), com.apvcode.devx.data.CardDraft("q2", "a2", "Cell")))
                plan.cards.firstOrNull()?.let { c -> repeat(3) { c.review("good") } }
                return
            }
            "com.apvcode.devx.DEBUG_SITE" -> {
                val name = intent.getStringExtra("notebook") ?: return
                val urls = (intent.getStringExtra("urls") ?: return).split(",")
                kotlinx.coroutines.GlobalScope.launch(kotlinx.coroutines.Dispatchers.Main) { vm.addSites(name, urls) }
                return
            }
        }
        val url = intent.getStringExtra("url") ?: return
        val model = intent.getStringExtra("model") ?: "mock"
        val provider = Provider("debug", "Mock", ProviderKind.OpenAI, url, listOf(model))
        vm.saveProvider(provider, intent.getStringExtra("key") ?: "test")
        vm.selectModel(ModelRef(provider.id, model), remember = true)
    }
}

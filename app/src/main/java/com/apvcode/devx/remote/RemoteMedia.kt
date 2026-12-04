package com.apvcode.devx.remote

import com.apvcode.devx.data.logged
import android.content.Context
import android.util.Base64
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CancellationException

/**
 * The pictures and files that the computer shows in a chat: fetched from it piece by piece (`file.get`) into the cache the
 * first time they are wanted, and kept there. A card that is scrolled away mid-way starts again; the file is never half-used.
 */
object RemoteMedia {
    private val running = ConcurrentHashMap<String, CompletableDeferred<File?>>()

    /** One piece at a time: a megabyte, as the computer cuts it (about 1.4 MB as base64). */
    private const val CHUNK = 1024 * 1024
    /** Below this a file lives in the cache; a bigger one goes to the app's own folder on the storage, where there is room. */
    private const val CACHE_LIMIT = 64L * 1024 * 1024
    /** Room left free on the phone: a phone with no space left breaks everything else too. */
    private const val FREE_RESERVE = 64L * 1024 * 1024

    private fun home(context: Context, size: Long): File =
        if (size > CACHE_LIMIT) (context.getExternalFilesDir("remote-media") ?: File(context.filesDir, "remote-media")).apply { mkdirs() }
        else File(context.cacheDir, "remote-media").apply { mkdirs() }

    private fun cacheFile(context: Context, m: RItem.Media): File = File(home(context, m.size), mediaFileName(m.id, m.name))

    /** The file on the phone, if it is already fetched. */
    fun cached(context: Context, m: RItem.Media): File? = cacheFile(context, m).takeIf { it.exists() && it.length() == m.size }

    /** Fetches it (or waits for the fetch that is already running); null when the computer could not give it. */
    suspend fun fetch(context: Context, session: RemoteSession, m: RItem.Media, onProgress: (Float) -> Unit = {}): File? {
        cached(context, m)?.let { return it }
        val mine = CompletableDeferred<File?>()
        val other = running.putIfAbsent(m.id, mine)
        if (other != null) return other.await()
        return try {
            val result = withContext(Dispatchers.IO) { download(context, session, m, onProgress) }
            mine.complete(result)
            result
        } catch (e: Exception) {
            mine.complete(null)
            if (e is CancellationException) throw e
            null
        } finally {
            running.remove(m.id, mine)
        }
    }

    /** A picture of the computer that an answer names by its path: the computer is asked to make it fetchable, then it is fetched. */
    suspend fun fetchPath(context: Context, session: RemoteSession, path: String): File? {
        val item = withContext(Dispatchers.IO) {
            runCatching {
                session.conn.call("media.resolve", JSONObject().put("s", session.id).put("paths", org.json.JSONArray().put(path)), 20_000).optJSONArray("items")?.optJSONObject(0)
            }.logged("remotemedia").getOrNull()
        } ?: return null
        if (item.has("error") || !item.has("id")) return null
        val media = RItem.Media(0, item.optString("id"), item.optString("name"), item.optString("mime"), item.optLong("size"), false)
        return fetch(context, session, media)
    }

    /**
     * Fetches the file piece by piece. A transfer that broke off leaves its `.part` next to the target and goes on from that
     * byte next time (a 5 GB film is not fetched from the start again), and the phone is asked first whether there is room for
     * it: filling the storage of the phone silently is worse than a card that says it could not be saved.
     */
    private suspend fun download(context: Context, session: RemoteSession, m: RItem.Media, onProgress: (Float) -> Unit): File? {
        val target = cacheFile(context, m)
        val part = File(target.path + ".part")
        if (part.exists() && part.length() > m.size) part.delete()
        val start = if (part.exists()) part.length() else 0L
        val room = target.parentFile?.usableSpace ?: Long.MAX_VALUE
        if (m.size - start + FREE_RESERVE > room) {
            RLog.d("media ${m.id}: not enough room on the phone for ${m.size} bytes")
            return null
        }
        var offset = start
        java.io.FileOutputStream(part, true).use { out ->
            while (offset < m.size) {
                val r: JSONObject = session.conn.call("file.get", JSONObject().put("s", session.id).put("id", m.id).put("offset", offset).put("len", CHUNK), 120_000)
                val bytes = Base64.decode(r.optString("data"), Base64.DEFAULT)
                if (bytes.isEmpty()) break
                out.write(bytes)
                offset += bytes.size
                onProgress((offset.toFloat() / m.size).coerceIn(0f, 1f))
            }
            out.flush()
        }
        if (offset < m.size) return null
        if (!part.renameTo(target)) {
            // Without the rename the file is not where the rest of the app looks for it: say so instead of handing back a path to nothing.
            RLog.d("media ${m.id}: could not put the fetched file in place")
            part.delete()
            return null
        }
        return target
    }
}

/**
 * The name a fetched file gets in the cache, made only of the computer's id and name: no slash, no control marks, nothing that
 * could climb out of the cache folder. Pure, so it can be checked without a phone.
 */
internal fun mediaFileName(id: String, name: String): String {
    val safeId = id.replace(Regex("[^A-Za-z0-9_-]"), "_").take(64).ifBlank { "media" }
    val safeName = name.replace(Regex("[^A-Za-z0-9._ -]"), "_").trim().trim('.').take(80).ifBlank { "file" }
    return "${safeId}_$safeName"
}

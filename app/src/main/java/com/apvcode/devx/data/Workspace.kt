package com.apvcode.devx.data

import android.content.Context
import android.webkit.MimeTypeMap
import org.json.JSONObject
import java.io.File
import java.nio.file.Files
import java.util.UUID

/**
 * Each chat has a folder of its own where the assistant works: the files it makes, the archives it
 * unpacks, the pictures it edits. The attachments of the chat appear in it, under `uploads/`, as links.
 * Nothing outside the folder is reached by the file tools.
 */
class Workspace(context: Context) {
    private val root = File(context.filesDir, "workspace")
    private val attachmentsRoot = File(context.filesDir, "attachments").toPath().toAbsolutePath().normalize()

    fun dirOf(chatId: String): File = File(root, chatId).apply { mkdirs() }

    fun delete(chatId: String) {
        File(root, chatId).deleteRecursively()
    }

    /** Links the chat's attachments into `uploads/`, so that the tools (and the terminal) can work on them. */
    fun syncUploads(chatId: String, files: List<Attachment>, store: AttachmentStore) {
        val uploads = File(dirOf(chatId), "uploads").apply { mkdirs() }
        val wanted = HashMap<String, Attachment>()
        for (a in files) {
            var name = a.name.replace('/', '_').ifBlank { a.id }
            var n = 1
            while (name in wanted) name = a.name.substringBeforeLast('.') + "-${n++}" + (a.name.substringAfterLast('.', "").let { if (it.isEmpty()) "" else ".$it" })
            wanted[name] = a
        }
        uploads.listFiles()?.forEach { if (it.name !in wanted) it.delete() }
        for ((name, a) in wanted) {
            val link = File(uploads, name)
            if (link.exists() || Files.isSymbolicLink(link.toPath())) continue
            val source = store.originalOf(a)
            runCatching { Files.createSymbolicLink(link.toPath(), source.toPath()) }
                .onFailure { runCatching { source.copyTo(link) }.logged("workspace") }
        }
    }

    /** A path as the model wrote it, inside the chat's folder; null if it points anywhere else. */
    fun resolve(chatId: String, relative: String, writable: Boolean = false): File? {
        val base = dirOf(chatId).toPath().toAbsolutePath().normalize()
        val cleaned = relative.trim().removePrefix("./").ifEmpty { "." }
        val target = base.resolve(cleaned).normalize()
        if (!target.startsWith(base)) return null

        val baseReal = runCatching { base.toRealPath() }.getOrNull() ?: return null
        val uploadsBase = base.resolve("uploads")
        // Symlinks inside uploads/ created by syncUploads() point to AttachmentStore originals and are read-only sources.
        if (!writable && target.startsWith(uploadsBase) && target != uploadsBase && Files.isSymbolicLink(target)) {
            val linkReal = runCatching { target.toRealPath() }.getOrNull() ?: return null
            val attachReal = runCatching { attachmentsRoot.toRealPath() }.getOrNull()
            return if (linkReal.startsWith(baseReal) || (attachReal != null && linkReal.startsWith(attachReal))) target.toFile() else null
        }
        // Check that no existing directory or symlink component on the path resolves outside baseReal.
        var probe: java.nio.file.Path? = target
        while (probe != null && !Files.exists(probe, java.nio.file.LinkOption.NOFOLLOW_LINKS)) {
            probe = if (probe == base) null else probe.parent
        }
        if (probe != null) {
            if (Files.isSymbolicLink(probe)) {
                val linkReal = runCatching { probe.toRealPath() }.getOrNull() ?: return null
                if (!linkReal.startsWith(baseReal)) return null
            }
            val probeReal = runCatching { probe.toRealPath() }.getOrNull() ?: return null
            if (!probeReal.startsWith(baseReal)) return null
        }
        return target.toFile()
    }

    fun relative(chatId: String, file: File): String =
        file.toPath().toAbsolutePath().normalize().let { dirOf(chatId).toPath().toAbsolutePath().normalize().relativize(it).toString() }
}

/** What the assistant handed over to the person: a file shown as a card in the answer. */
data class Artifact(val id: String, val name: String, val mime: String, val size: Long) {
    val extension: String get() = name.substringAfterLast('.', "").lowercase()
}

/** The files the assistant attached to its answers. They live in the app's own folder, named by an id. */
class ArtifactStore(context: Context) {
    private val root = File(context.filesDir, "artifacts").apply { mkdirs() }

    fun add(source: File, name: String): Artifact {
        val id = UUID.randomUUID().toString().take(12)
        val safe = withExtension(name.substringAfterLast('/').ifBlank { "file" }, source.name)
        val dir = File(root, id).apply { mkdirs() }
        val target = File(dir, safe)
        source.copyTo(target, overwrite = true)
        val mime = mimeOf(safe)
        File(dir, "meta.json").writeText(JSONObject().put("name", safe).put("mime", mime).put("size", target.length()).toString())
        return Artifact(id, safe, mime, target.length())
    }

    /** The file by its id; null if there is none. Quiet: a card that points at nothing is not an error of the app. */
    fun get(id: String): Artifact? {
        val clean = id.trim()
        if (!ID.matches(clean)) return null
        return runCatching {
            val dir = File(root, clean)
            val meta = JSONObject(File(dir, "meta.json").readText())
            Artifact(clean, meta.getString("name"), meta.optString("mime", "application/octet-stream"), meta.optLong("size"))
        }.getOrNull()
    }

    /**
     * What a card refers to: the id of the file, or — when the assistant wrote the name of the file into the card instead of the id —
     * the file with that name, if there is exactly one.
     */
    fun resolve(ref: String): Artifact? = get(ref) ?: byName(ref)

    /** The id of the file a card refers to, or the reference itself when there is no such file (kept as the model wrote it). */
    fun idOf(ref: String): String = resolve(ref)?.id ?: ref.trim()

    private fun byName(name: String): Artifact? {
        val clean = name.trim()
        if (clean.isEmpty() || clean.length > 200 || !NAME.matches(clean)) return null
        val dirs = root.listFiles() ?: return null
        return dirs.firstNotNullOfOrNull { dir ->
            if (!dir.isDirectory) return@firstNotNullOfOrNull null
            val art = get(dir.name) ?: return@firstNotNullOfOrNull null
            if (art.name == clean || art.name.substringBeforeLast('.') == clean) art else null
        }
    }

    fun fileOf(a: Artifact): File = File(File(root, a.id), a.name)

    fun delete(id: String) {
        File(root, id.trim()).deleteRecursively()
    }

    companion object {
        private val ID = Regex("[A-Za-z0-9_-]{1,64}")
        private val NAME = Regex("[^/\\\\\\n\\u0000]{1,200}")
        private val REAL_EXTENSION = Regex("[A-Za-z0-9]{1,8}")

        /**
         * A name the assistant gave to a file ("Resume") keeps the kind of the file it is ("Resume.pdf"): a name without its
         * extension cannot be opened, and is taken for a broken file. A name that already ends in an extension is left as it is.
         */
        fun withExtension(name: String, sourceName: String): String {
            val sourceExt = sourceName.substringAfterLast('.', "")
            if (sourceExt.isEmpty() || !REAL_EXTENSION.matches(sourceExt)) return name
            val ext = name.substringAfterLast('.', "")
            return if (ext.isNotEmpty() && REAL_EXTENSION.matches(ext)) name else name.trimEnd('.') + "." + sourceExt
        }

        fun mimeOf(name: String): String =
            MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase()) ?: when (name.substringAfterLast('.', "").lowercase()) {
                "py", "kt", "js", "ts", "go", "rs", "java", "c", "cpp", "h", "sh", "md", "yml", "yaml", "toml", "ini", "log", "csv", "json", "xml", "html", "css" -> "text/plain"
                else -> "application/octet-stream"
            }
    }
}

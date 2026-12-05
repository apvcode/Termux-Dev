package com.apvcode.devx.data

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream

/**
 * Portable `.devxbook` archive: packages a notebook/project's plan, flashcards, concept map,
 * instructions, cheatsheet and text/site sources into a single ZIP stream so it can be shared
 * or restored cleanly.
 */
object NotebookPackage {
    private const val FORMAT = 1
    private const val MAX_SOURCE_BYTES = 5 * 1024 * 1024

    class TextSourceEntry(val name: String, val url: String, val text: String)

    class ImportedNotebook(
        val name: String,
        val description: String,
        val instructions: String,
        val icon: String,
        val color: Long,
        val kind: String,
        val goal: String,
        val deadline: Long,
        val cheatsheet: String,
        val plan: StudyPlan,
        val textSources: List<TextSourceEntry>,
    )

    /** Writes a `.devxbook` ZIP archive to [out]. Returns the number of items packed (cards + lessons + sources). */
    fun exportZip(
        name: String,
        info: ProjectInfo,
        fileOf: (Attachment) -> File,
        out: OutputStream,
    ): Int {
        val manifest = JSONObject()
            .put("format", FORMAT)
            .put("name", name)
            .put("description", info.description)
            .put("instructions", info.instructions)
            .put("icon", info.icon)
            .put("color", info.color)
            .put("kind", info.kind)
            .put("goal", info.goal)
            .put("deadline", info.deadline)
            .put("cheatsheet", info.cheatsheet)
            .put("plan", info.plan.template().toJson())

        val packedSources = JSONArray()
        val entryPayloads = ArrayList<Pair<String, ByteArray>>()
        info.sources.forEachIndexed { i, src ->
            if (src.kind != AttachmentKind.Text) return@forEachIndexed
            val file = fileOf(src)
            if (!file.exists() || !file.isFile || file.length() > MAX_SOURCE_BYTES) return@forEachIndexed
            val safeName = src.name.replace(Regex("[^A-Za-z0-9._\\-\\p{L} ]"), "_").ifBlank { "source_$i.txt" }
            val entryPath = "sources/${i}_$safeName"
            val bytes = runCatching { file.readBytes() }.getOrNull() ?: return@forEachIndexed
            packedSources.put(
                JSONObject()
                    .put("entry", entryPath)
                    .put("name", src.name)
                    .put("url", src.url),
            )
            entryPayloads += entryPath to bytes
        }
        manifest.put("sources", packedSources)

        ZipOutputStream(out).use { zip ->
            zip.putNextEntry(ZipEntry("manifest.json"))
            zip.write(manifest.toString(2).toByteArray(Charsets.UTF_8))
            zip.closeEntry()
            for ((entryPath, bytes) in entryPayloads) {
                zip.putNextEntry(ZipEntry(entryPath))
                zip.write(bytes)
                zip.closeEntry()
            }
        }
        return info.plan.lessons.size + info.plan.cards.size + entryPayloads.size + 1
    }

    /** Reads a `.devxbook` ZIP archive from [input] and returns parsed notebook data, or null if invalid. */
    fun importZip(input: InputStream): ImportedNotebook? {
        var manifestBytes: ByteArray? = null
        val files = HashMap<String, ByteArray>()
        ZipInputStream(input).use { zip ->
            while (true) {
                val entry = zip.nextEntry ?: break
                if (!entry.isDirectory) {
                    val data = zip.readBytesLimit(MAX_SOURCE_BYTES)
                    if (data != null) {
                        if (entry.name == "manifest.json") manifestBytes = data
                        else files[entry.name] = data
                    }
                }
                zip.closeEntry()
            }
        }
        val raw = manifestBytes?.decodeToString() ?: return null
        val root = runCatching { JSONObject(raw) }.getOrNull() ?: return null
        val name = root.optString("name").trim().ifEmpty { return null }
        val kind = root.optString("kind").let {
            if (it in setOf(ProjectInfo.KIND_STUDY, ProjectInfo.KIND_IDEAS, ProjectInfo.KIND_PROJECT)) it else ProjectInfo.KIND_STUDY
        }
        val icon = root.optString("icon").takeIf { it in ProjectLook.icons } ?: ProjectLook.DEFAULT_ICON
        val color = root.optLong("color", ProjectLook.colors.first())
        val plan = StudyPlan.fromJson(root.optJSONObject("plan"))

        val sources = ArrayList<TextSourceEntry>()
        val srcArr = root.optJSONArray("sources")
        if (srcArr != null) {
            for (i in 0 until srcArr.length()) {
                val o = srcArr.optJSONObject(i) ?: continue
                val entryPath = o.optString("entry")
                val bytes = files[entryPath] ?: continue
                sources += TextSourceEntry(
                    name = o.optString("name").ifBlank { "note_$i.txt" },
                    url = o.optString("url"),
                    text = bytes.decodeToString(),
                )
            }
        }
        return ImportedNotebook(
            name = name,
            description = root.optString("description"),
            instructions = root.optString("instructions"),
            icon = icon,
            color = color,
            kind = kind,
            goal = root.optString("goal"),
            deadline = root.optLong("deadline", 0L),
            cheatsheet = root.optString("cheatsheet"),
            plan = plan,
            textSources = sources,
        )
    }

    private fun ZipInputStream.readBytesLimit(limit: Int): ByteArray? {
        val buf = ByteArray(8192)
        val out = java.io.ByteArrayOutputStream()
        var total = 0
        while (true) {
            val r = read(buf)
            if (r <= 0) break
            total += r
            if (total > limit) return null
            out.write(buf, 0, r)
        }
        return out.toByteArray()
    }
}

package com.apvcode.devx.ui.remote

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.apvcode.devx.remote.RemoteConnection
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.ByteArrayOutputStream

/** A file on its way to the computer (or already there), waiting for the message that carries it. */
class PendingFile(val name: String, val mime: String) {
    /** Where it came from on the phone: the picture in the composer and in the bubble is drawn from it. */
    var uri: Uri? = null
    val isImage: Boolean get() = mime.startsWith("image/")
    var uid by mutableStateOf<String?>(null)
    var progress by mutableFloatStateOf(0f)
    var error by mutableStateOf<String?>(null)
    val ready: Boolean get() = uid != null && error == null
}

object Uploads {
    /** One piece on the wire: a megabyte is about 1.4 MB as base64, inside what a WebSocket message takes. */
    private const val CHUNK = 1024 * 1024
    private const val MAX_EDGE = 1600

    /** The most one file may be: a film, a project archive, a backup. It is streamed, never held in memory whole. */
    const val MAX_BYTES = 5L * 1024 * 1024 * 1024

    fun describe(context: Context, uri: Uri): Pair<String, String> {
        var name = "file"
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c -> if (c.moveToFirst()) name = c.getString(0) ?: name }
        return name to (context.contentResolver.getType(uri) ?: "application/octet-stream")
    }

    /**
     * Sends the file to the computer piece by piece, straight from the phone's storage: a 5 GB film never sits in the memory
     * of the phone. A picture is made smaller first (a photo of 12 MB becomes a few hundred kilobytes); a picture too large
     * for that is streamed as it is. The result is in `file.uid`.
     *
     * If the send breaks off and is started again, the computer keeps the pieces it got and the reading begins at that byte
     * (see upload.begin's `got`), so a long transfer is not lost to one lost packet.
     */
    suspend fun send(context: Context, conn: RemoteConnection, uri: Uri, file: PendingFile) = withContext(Dispatchers.IO) {
        try {
            val known = runCatching { context.contentResolver.openAssetFileDescriptor(uri, "r")?.use { it.length } }.getOrNull() ?: -1L
            val tooBig = context.getString(com.apvcode.devx.R.string.remote_file_too_big)
            if (known > MAX_BYTES) throw IllegalStateException(tooBig)
            var name = file.name
            var mime = file.mime
            // A picture small enough to fit the memory is shrunk once and sent as one buffer; everything else is streamed.
            var prepared: ByteArray? = null
            if (known in 1..(12L * 1024 * 1024) && mime.startsWith("image/") && mime != "image/gif" && mime != "image/svg+xml") {
                prepared = readSmall(context, uri, 12L * 1024 * 1024)
                if (prepared != null) shrink(prepared)?.let { bytes ->
                    prepared = bytes
                    mime = "image/jpeg"
                    if (!name.lowercase().endsWith(".jpg") && !name.lowercase().endsWith(".jpeg")) name = name.substringBeforeLast('.') + ".jpg"
                }
            }
            // A source that does not say how big it is (a stream from another app) is copied once to a temporary file, so that
            // its size is known before anything is sent and the pieces can be read from a known place.
            var spill: java.io.File? = null
            val size = prepared?.size?.toLong() ?: known.takeIf { it >= 0 } ?: run {
                spill = spillToFile(context, uri, tooBig)
                spill!!.length()
            }
            if (size > MAX_BYTES) throw IllegalStateException(tooBig)
            val begin = conn.call("upload.begin", JSONObject().put("name", name).put("mime", mime).put("size", size))
            val uid = begin.getString("uid")
            var at = begin.optLong("got", 0L).coerceIn(0L, size)
            file.progress = if (size > 0) at.toFloat() / size else 0f
            val buffer = ByteArray(CHUNK)
            if (prepared != null) {
                while (at < size) {
                    val end = minOf(size, at + CHUNK).toInt()
                    conn.call("upload.chunk", JSONObject().put("uid", uid).put("offset", at).put("data", Base64.encodeToString(prepared, at.toInt(), end - at.toInt(), Base64.NO_WRAP)))
                    at = end.toLong()
                    file.progress = at.toFloat() / size
                }
            } else {
                (if (spill != null) java.io.FileInputStream(spill!!) else context.contentResolver.openInputStream(uri))?.use { input ->
                    // What the computer already has is read and dropped: the stream cannot be seeked on every source.
                    var skip = at
                    while (skip > 0) {
                        val n = input.skip(skip)
                        if (n <= 0) break
                        skip -= n
                    }
                    if (skip > 0) throw IllegalStateException("cannot continue the file from where it stopped")
                    while (true) {
                        val n = input.read(buffer)
                        if (n < 0) break
                        if (n > 0) {
                            val piece = if (n == CHUNK) buffer else buffer.copyOf(n)
                            conn.call("upload.chunk", JSONObject().put("uid", uid).put("offset", at).put("data", Base64.encodeToString(piece, Base64.NO_WRAP)))
                            at += n
                            file.progress = at.toFloat() / size
                            if (at > MAX_BYTES) throw IllegalStateException(tooBig)
                        }
                    }
                } ?: throw IllegalStateException("cannot read the file")
            }
            if (at < size) throw IllegalStateException("the file ended early: ${at} of ${size} bytes")
            conn.call("upload.end", JSONObject().put("uid", uid))
            file.progress = 1f
            file.uid = uid
            spill?.delete()
        } catch (e: Exception) {
            file.error = e.message ?: "failed"
        }
    }

    /** Copies a stream of unknown length into the cache (to learn its size), refusing at [MAX_BYTES] while it is still being read. */
    private fun spillToFile(context: Context, uri: Uri, tooBig: String): java.io.File {
        val file = java.io.File(context.cacheDir, "upload-${System.currentTimeMillis()}.part")
        val buffer = ByteArray(256 * 1024)
        var total = 0L
        context.contentResolver.openInputStream(uri)?.use { input ->
            file.outputStream().use { out ->
                while (true) {
                    val n = input.read(buffer)
                    if (n < 0) break
                    out.write(buffer, 0, n)
                    total += n
                    if (total > MAX_BYTES) { file.delete(); throw IllegalStateException(tooBig) }
                }
            }
        } ?: throw IllegalStateException("cannot read the file")
        return file
    }

    /** A file small enough to be worked on in memory (a picture), or null when it is bigger than that. */
    private fun readSmall(context: Context, uri: Uri, limit: Long): ByteArray? {
        val out = ByteArrayOutputStream()
        context.contentResolver.openInputStream(uri)?.use { input ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val n = input.read(buffer)
                if (n < 0) return out.toByteArray()
                out.write(buffer, 0, n)
                if (out.size() > limit) return null
            }
        } ?: return null
        return out.toByteArray()
    }

    private fun shrink(bytes: ByteArray): ByteArray? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        if (bounds.outWidth <= 0) return null
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / sample > MAX_EDGE * 2) sample *= 2
        val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample }) ?: return null
        val scale = MAX_EDGE.toFloat() / maxOf(bmp.width, bmp.height)
        val out = if (scale < 1f) Bitmap.createScaledBitmap(bmp, (bmp.width * scale).toInt(), (bmp.height * scale).toInt(), true) else bmp
        return ByteArrayOutputStream().also { out.compress(Bitmap.CompressFormat.JPEG, 85, it) }.toByteArray()
    }
}

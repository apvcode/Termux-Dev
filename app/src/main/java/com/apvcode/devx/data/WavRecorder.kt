package com.apvcode.devx.data

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import java.io.ByteArrayOutputStream
import kotlin.math.abs

/**
 * The microphone as a file: 16 kHz, one channel, 16 bits, which is what the speech services want and is small enough for a
 * phone (about 32 KB a second). The loudness of each moment is handed over as it comes, so the bars move while recording.
 *
 * A recording is stopped by the person or after [MAX_SECONDS]; a service takes no more than that in one request anyway.
 */
class WavRecorder(private val onLevel: (Float) -> Unit) {
    companion object {
        const val RATE = 16_000
        const val MAX_SECONDS = 120
        /** How loud a moment counts as speech (of 1) in a quiet room. The room's own noise raises the line (see [floor]). */
        const val SPEECH_AT = 0.07f
    }

    /** The room's noise, learned as it goes: speech has to be clearly above it, so a fan or a street is not speech. */
    private var floor = 0f
    private var record: AudioRecord? = null

    /**
     * The rate the microphone really gives. The phone is asked for 16 kHz, but some sound layers keep their own rate (48 kHz on a
     * good many phones) and say so: a file that claims 16 kHz while holding 48 kHz audio plays three times too fast, and a speech
     * service hears a rushed stream and writes the words down without spaces. The header is written with this number.
     */
    @Volatile var rate: Int = RATE
        private set
    private var thread: Thread? = null
    private val pcm = ByteArrayOutputStream()
    @Volatile private var running = false

    /** Seconds recorded so far (whole ones). */
    @Volatile var seconds: Int = 0
        private set

    /** True once something louder than a breath was said: a pause at the very start is not the end of an answer. */
    @Volatile var heardSpeech: Boolean = false
        private set

    /** When speech was last heard (elapsed-realtime milliseconds). */
    @Volatile var lastSpeechAt: Long = 0
        private set

    /** Opens the microphone. False when it is not there or the app may not use it. */
    @SuppressLint("MissingPermission")
    fun start(): Boolean {
        if (running) return true
        val min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        if (min <= 0) return false
        val buffer = maxOf(min, RATE / 5 * 2)
        val recorder = runCatching {
            AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, buffer)
        }.getOrNull() ?: return false
        if (recorder.state != AudioRecord.STATE_INITIALIZED) {
            runCatching { recorder.release() }
            return false
        }
        // What the microphone really gives, not what it was asked for.
        rate = runCatching { recorder.sampleRate }.getOrDefault(RATE).takeIf { it >= 8000 } ?: RATE
        pcm.reset()
        seconds = 0
        heardSpeech = false
        floor = 0f
        lastSpeechAt = android.os.SystemClock.elapsedRealtime()
        record = recorder
        running = true
        runCatching { recorder.startRecording() }.onFailure {
            running = false
            runCatching { recorder.release() }
            record = null
            return false
        }
        val chunk = ByteArray(buffer)
        thread = Thread({
            val r = record ?: return@Thread
            var total = 0
            var zeroReads = 0
            while (running) {
                val read = runCatching { r.read(chunk, 0, chunk.size) }.getOrDefault(-1)
                if (read < 0) {
                    running = false
                    break
                }
                if (read == 0) {
                    if (++zeroReads > 50) { running = false; break }
                    Thread.sleep(20)
                    continue
                }
                zeroReads = 0
                synchronized(pcm) { pcm.write(chunk, 0, read) }
                total += read
                seconds = total / (rate * 2)
                val level = loudness(chunk, read)
                val line = maxOf(SPEECH_AT, floor * 2.2f)
                if (level > line) {
                    heardSpeech = true
                    lastSpeechAt = android.os.SystemClock.elapsedRealtime()
                } else {
                    // While nothing is said, the room is measured; it is followed slowly, so a word does not raise it.
                    floor += (level - floor) * 0.05f
                }
                onLevel(level)
                if (seconds >= MAX_SECONDS) running = false
            }
        }, "devx-recorder").apply { isDaemon = true }
        thread?.start()
        return true
    }

    /** Closes the microphone and gives the recording as a WAV file (empty when nothing was caught). */
    fun stop(): ByteArray {
        running = false
        runCatching { record?.stop() }
        thread?.let { runCatching { it.join(600) } }
        runCatching { record?.release() }
        record = null
        thread = null
        onLevel(0f)
        val bytes = synchronized(pcm) { pcm.toByteArray() }
        return if (bytes.isEmpty()) ByteArray(0) else CloudVoice.wav(bytes, rate)
    }

    /** A pause long enough to be the end of what was said (a hands-free answer ends by itself). */
    fun quietFor(ms: Long): Boolean = heardSpeech && android.os.SystemClock.elapsedRealtime() - lastSpeechAt >= ms

    private fun loudness(chunk: ByteArray, length: Int): Float {
        var sum = 0.0
        var count = 0
        var i = 0
        // Every other sample is enough for a level, and a quarter of the work on a slow phone.
        while (i + 3 < length) {
            val sample = ((chunk[i + 1].toInt() shl 8) or (chunk[i].toInt() and 0xFF)).toShort().toInt()
            sum += (sample * sample).toDouble()
            count++
            i += 4
        }
        if (count == 0) return 0f
        val rms = kotlin.math.sqrt(sum / count) / 32768.0
        // The ear hears loudness close to a logarithm: a whisper is not a tenth of a shout.
        val scaled = (rms * 6.5).coerceIn(0.0, 1.0)
        return (abs(scaled)).toFloat()
    }
}

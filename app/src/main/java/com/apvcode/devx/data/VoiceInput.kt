package com.apvcode.devx.data

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.apvcode.devx.R
import java.util.Locale
import android.os.Build
import android.os.SystemClock
import androidx.annotation.RequiresApi
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Speaking instead of typing, with our own screen. What turns the words into text is either the phone's own recogniser (the
 * words appear as they are said) or a provider's API (the recording is sent when the person is done, and the words come back
 * a moment later): see [Prefs.sttEngine] and [CloudSpeech]. The language is always asked for by name in the first case and
 * passed on to the service in the second. With the phone's recogniser the listening goes on through pauses until the person
 * says it is done; with an API it ends at the first long pause in a quick talk, or when the person is done.
 */
@Stable
class VoiceInput(private val context: Context, private val keepWarm: Boolean = false) {
    enum class State { Idle, Listening, Transcribing, Failed }

    var state by mutableStateOf(State.Idle)
        private set

    /** What has been heard so far, the finished sentences and the one still being said. */
    var heard by mutableStateOf("")
        private set

    /** The same in two parts: the sentences the recognizer has settled on, and the words it is still making up its mind about. */
    var confirmed by mutableStateOf("")
        private set
    var pending by mutableStateOf("")
        private set

    /** A string resource that says what went wrong (null when nothing did). */
    var error by mutableStateOf<Int?>(null)
        private set

    /** The last moments of loudness, oldest first, for the bars; [tick] changes each time they move. */
    val levels = FloatArray(LEVELS)
    var tick by mutableIntStateOf(0)
        private set

    /** In auto mode: the language the recogniser says it hears (a tag like "ru-RU"), when it says. */
    var detected by mutableStateOf("")
        private set

    /** When the listening began (elapsed-realtime milliseconds), for the clock. */
    var startedAt by mutableLongStateOf(0L)
        private set

    private val handler = Handler(Looper.getMainLooper())
    private var recognizer: SpeechRecognizer? = null
    private var tag = "en-US"
    private var committed = ""
    private var partial = ""
    private var loud = 0f
    private var shown = 0f
    private var wanted = false
    private var finishing = false
    private var onFinished: ((String) -> Unit)? = null
    private var quietSince = 0L

    /** Listening by API: the recording and the provider it will be sent to. */
    private var recorder: WavRecorder? = null
    private var cloud: CloudSpeech.Ready? = null
    private var cloudJob: Job? = null
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    /** The provider's own words about a failure (shown under the words in the bar), null when there is nothing to say. */
    var failureText by mutableStateOf<String?>(null)
        private set

    /** Quick mode (the voice assistant): the first finished sentence ends the listening and is handed over by itself. */
    private var quick = false
    private var onHeard: ((String) -> Unit)? = null
    private var idleLimit = IDLE_LIMIT_MS

    /**
     * Whether speaking can be listened to at all. With an API chosen as the way to listen, that is a matter of the provider being
     * set up (the bar says so when it is not), not of what the phone has.
     */
    fun available(): Boolean = if (Prefs.sttEngine == Prefs.ENGINE_CLOUD) true else SpeechRecognizer.isRecognitionAvailable(context)

    /** Listening by API: the recording is sent when the person is done (or after a pause in a quick talk). */
    private fun byApi(): Boolean = Prefs.sttEngine == Prefs.ENGINE_CLOUD

    /**
     * Starts listening. With [onSentence] set the listening is quick: after the first sentence and a short pause it ends and hands
     * the words over (the person does not press anything); [idleMs] is how long nothing at all may be said before it gives up.
     */
    fun start(languageTag: String, onSentence: ((String) -> Unit)? = null, idleMs: Long = IDLE_LIMIT_MS) {
        cleanup()
        quick = onSentence != null
        onHeard = onSentence
        idleLimit = idleMs
        tag = languageTag
        committed = ""
        partial = ""
        heard = ""
        confirmed = ""
        pending = ""
        detected = ""
        error = null
        failureText = null
        wanted = true
        state = State.Listening
        startedAt = now()
        quietSince = now()
        Earcon.start(context)
        if (byApi()) startRecording() else {
            // The recognizer's own beeps go quiet; ours plays instead (it is over before the microphone is open).
            Earcon.quiet(context)
            listen()
        }
        handler.post(ticker)
    }

    /** The language is changed while listening: what was heard stays, the listening starts again in the new one. */
    fun switchLanguage(languageTag: String) {
        if (state == State.Idle) return
        tag = languageTag
        // A recording is written down at the end, so the new language is simply used then.
        if (recorder != null) return
        partial = ""
        publish()
        recognizer?.cancel()
        listen()
    }

    /** The person is done: what is heard is handed over. If the phone is slow to give the last words, what is there is used. */
    fun finish(onResult: (String) -> Unit) {
        if (state == State.Idle) { onResult(""); return }
        finishing = true
        onFinished = onResult
        if (recorder != null) { transcribe(); return }
        runCatching { recognizer?.stopListening() }
        handler.postDelayed(deliver, 1800)
    }

    fun cancel() = cleanup()

    /**
     * The screen went away (the phone was locked, another app came up): a recording that is still running is dropped, but a
     * recording already sent keeps going, so the words are not lost on the way back.
     */
    fun leave() { if (state == State.Listening) cleanup() }

    fun release() = cleanup()

    private val deliver = Runnable {
        val done = onFinished ?: return@Runnable
        val text = join(committed, partial)
        cleanup()
        if (text.isNotBlank()) Earcon.done(context)
        done(text)
    }

    private fun now() = SystemClock.elapsedRealtime()

    private fun intent(): Intent {
        val auto = tag == AUTO
        // In auto mode the first language is the one the person most likely speaks; the others are named as well, and on
        // Android 13 and later the recogniser is asked to find out which one is being spoken (it may or may not be able to).
        val main = if (auto) fallbackTag() else tag
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, main)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, main)
            .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, if (quick) 1300L else 2500L)
            .putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.packageName)
        if (auto) {
            val others = autoLanguages().filter { it != main }
            intent.putExtra("android.speech.extra.EXTRA_ADDITIONAL_LANGUAGES", others.toTypedArray())
            if (Build.VERSION.SDK_INT >= 33) {
                intent.putExtra(RecognizerIntent.EXTRA_ENABLE_LANGUAGE_DETECTION, true)
                intent.putStringArrayListExtra(RecognizerIntent.EXTRA_LANGUAGE_DETECTION_ALLOWED_LANGUAGES, ArrayList(autoLanguages()))
                intent.putExtra(RecognizerIntent.EXTRA_ENABLE_LANGUAGE_SWITCH, RecognizerIntent.LANGUAGE_SWITCH_BALANCED)
            }
        }
        return intent
    }

    private fun listen() {
        // The assistant keeps one recogniser for all its talks (connecting to it again for every turn costs time).
        val r = recognizer ?: (if (keepWarm) shared else null) ?: SpeechRecognizer.createSpeechRecognizer(if (keepWarm) context.applicationContext else context).also { if (keepWarm) shared = it }
        r.setRecognitionListener(listener)
        recognizer = r
        runCatching { r.startListening(intent()) }.onFailure { fail(R.string.voice_err_generic) }
    }

    private fun again(delayMs: Long = 120) {
        if (!wanted || finishing) return
        handler.postDelayed({ if (wanted && !finishing) listen() }, delayMs)
    }

    private fun publish() {
        heard = join(committed, partial)
        confirmed = committed
        pending = partial
    }

    private fun fail(message: Int) {
        error = message
        state = State.Failed
        wanted = false
        runCatching { recorder?.stop() }
        recorder = null
        runCatching { recognizer?.cancel() }
        handler.removeCallbacks(ticker)
        Earcon.restore(context)
    }

    /**
     * Opens the microphone and records. [onFinished] gets the words once the provider has written them down, so the bar stays
     * where it is with a "Transcribing" line until then (see [State.Transcribing]).
     */
    private fun startRecording() {
        val ready = CloudSpeech.ready(context)
        if (ready == null) {
            failureText = null
            fail(R.string.voice_err_cloud_setup)
            return
        }
        cloud = ready
        quietSince = now()
        val recorder = WavRecorder { level -> handler.post { loud = level } }
        this.recorder = recorder
        if (!recorder.start()) {
            this.recorder = null
            fail(R.string.voice_err_audio)
        }
    }

    /** The recording ends here: the microphone closes and the words are asked for. */
    private fun transcribe() {
        val recorder = recorder ?: return
        val ready = cloud
        this.recorder = null
        handler.removeCallbacks(ticker)
        handler.removeCallbacks(deliver)
        Earcon.restore(context)
        loud = 0f
        levels.fill(0f)
        tick++
        val wav = recorder.stop()
        // Asked for in the settings only: what the service was given, kept for looking into a strange transcript.
        if (Prefs.sttKeepAudio && wav.isNotEmpty()) runCatching { keep(wav) }
        val done = onFinished
        onFinished = null
        finishing = false
        onHeard = null
        if (ready == null || wav.isEmpty()) {
            cleanup()
            done?.invoke("")
            return
        }
        state = State.Transcribing
        quietSince = now()
        cloudJob = scope.launch {
            val text = try {
                withContext(Dispatchers.IO) {
                    CloudSpeech.transcribe(CloudSpeech.newClient(), ready.provider, ready.key, ready.model, wav, tag)
                }
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                // The provider refused or could not be reached: its own words say why, so the person can fix the settings.
                error = R.string.voice_err_cloud
                failureText = e.message?.take(300)
                state = State.Failed
                cloudJob = null
                return@launch
            }
            // Whoever waits for the words is called before the bar closes, so nothing is lost.
            cleanup(cancelJob = false)
            if (text.isNotBlank()) Earcon.done(context)
            done?.invoke(text)
        }
    }

    /** Writes the recording into the app's own files (the last three are kept), so the audio can be listened to later. */
    private fun keep(wav: ByteArray) {
        val dir = java.io.File(context.getExternalFilesDir(null) ?: context.filesDir, "recordings").apply { mkdirs() }
        val file = java.io.File(dir, "speech-" + System.currentTimeMillis() + ".wav")
        file.writeBytes(wav)
        dir.listFiles()?.sortedByDescending { it.lastModified() }?.drop(3)?.forEach { runCatching { it.delete() } }
    }

    /** A long pause in a quick talk (the assistant, a card): the recording ends and the words go on by themselves. */
    private fun autoEnd() {
        if (finishing || recorder == null) return
        val heard = onHeard
        finish { words -> heard?.invoke(words) }
    }

    private fun cleanup(cancelJob: Boolean = true) {
        handler.removeCallbacks(deliver)
        handler.removeCallbacks(ticker)
        wanted = false
        finishing = false
        onFinished = null
        onHeard = null
        quick = false
        // A recording that is not sent anywhere is dropped with the microphone.
        runCatching { recorder?.stop() }
        recorder = null
        cloud = null
        if (cancelJob) {
            cloudJob?.cancel()
            cloudJob = null
        }
        runCatching { if (keepWarm) recognizer?.cancel() else recognizer?.destroy() }
        recognizer = null
        heard = ""
        confirmed = ""
        pending = ""
        state = State.Idle
        Earcon.restore(context)
        loud = 0f
        shown = 0f
        levels.fill(0f)
        tick++
    }

    /** Every moment the bars move one step to the left and a new one comes in on the right. */
    private val ticker = object : Runnable {
        override fun run() {
            if (state != State.Listening) return
            shown += (loud - shown) * 0.55f
            System.arraycopy(levels, 1, levels, 0, levels.size - 1)
            levels[levels.size - 1] = shown
            tick++
            val recording = recorder
            if (recording != null) {
                // Nothing is known about the words until the end, so the end is felt: a long pause after speech, or the limit.
                if (quick && recording.quietFor(QUICK_QUIET_MS)) {
                    autoEnd()
                    return
                }
                if (!recording.heardSpeech && now() - quietSince > idleLimit) {
                    cancel()
                    return
                }
                if (recording.seconds >= WavRecorder.MAX_SECONDS) {
                    autoEnd()
                    return
                }
            } else if (committed.isEmpty() && partial.isEmpty() && now() - quietSince > idleLimit) {
                // Long silence with nothing said: the listening is dropped, so that the microphone is not left on.
                cancel()
                return
            }
            handler.postDelayed(this, 55)
        }
    }

    private val listener = object : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) { VoiceTrace.mark("microphone ready") }

        override fun onBeginningOfSpeech() {}

        override fun onRmsChanged(rmsdB: Float) {
            loud = level(rmsdB)
        }

        override fun onBufferReceived(buffer: ByteArray?) {}

        override fun onEndOfSpeech() {}

        override fun onPartialResults(partialResults: Bundle?) {
            val text = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
            if (text.isNotBlank()) {
                partial = text
                quietSince = now()
                publish()
            }
        }

        override fun onResults(results: Bundle?) {
            val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty().trim()
            if (text.isNotEmpty()) committed = join(committed, text)
            partial = ""
            quietSince = now()
            publish()
            if (quick && committed.isNotEmpty() && !finishing) {
                val done = onHeard
                val words = committed
                cleanup()
                Earcon.done(context)
                done?.invoke(words)
            } else if (finishing) deliver.run() else again()
        }

        override fun onEvent(eventType: Int, params: Bundle?) {}

        // Android 13 and later: the recogniser says which language it hears (only when it was asked to find out).
        @RequiresApi(33)
        override fun onLanguageDetection(results: Bundle) {
            val found = results.getString(SpeechRecognizer.DETECTED_LANGUAGE).orEmpty()
            if (found.isNotBlank()) detected = found
        }

        override fun onError(error: Int) {
            when (error) {
                // Nothing was said, or nothing was understood: a pause is not the end, it listens on.
                SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> if (finishing) deliver.run() else again()
                SpeechRecognizer.ERROR_CLIENT -> if (finishing) deliver.run() else again(300)
                SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> {
                    runCatching { recognizer?.destroy() }
                    if (keepWarm) shared = null
                    recognizer = null
                    again(450)
                }
                SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> fail(R.string.voice_err_permission)
                SpeechRecognizer.ERROR_AUDIO -> fail(R.string.voice_err_audio)
                SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT, SpeechRecognizer.ERROR_SERVER -> fail(R.string.voice_err_network)
                ERROR_LANGUAGE_NOT_SUPPORTED, ERROR_LANGUAGE_UNAVAILABLE -> fail(R.string.voice_err_language)
                else -> fail(R.string.voice_err_generic)
            }
        }
    }

    companion object {
        /** The recogniser of the voice assistant, kept between talks. */
        @Volatile private var shared: SpeechRecognizer? = null

        const val LEVELS = 64
        private const val IDLE_LIMIT_MS = 45_000L

        /** A quick talk (the assistant, a card) with an API ends after this much silence: the words come back right after. */
        private const val QUICK_QUIET_MS = 1_300L
        // Added to the platform in API 31; the numbers are the same on every version that reports them.
        private const val ERROR_LANGUAGE_NOT_SUPPORTED = 12
        private const val ERROR_LANGUAGE_UNAVAILABLE = 13

        /** The languages offered for speaking: tag and the name in that language. */
        val LANGUAGES = listOf(
            "ru-RU" to "Русский", "en-US" to "English", "uk-UA" to "Українська", "de-DE" to "Deutsch", "fr-FR" to "Français",
            "es-ES" to "Español", "it-IT" to "Italiano", "pt-BR" to "Português", "tr-TR" to "Türkçe", "pl-PL" to "Polski",
            "zh-CN" to "中文", "ja-JP" to "日本語", "ko-KR" to "한국어",
        )

        /** The setting that lets the recogniser pick among the languages the person is likely to speak. */
        const val AUTO = "auto"

        /** What the app's own language says the person speaks, else the phone's. */
        fun fallbackTag(): String = when (Prefs.language) {
            AppLanguage.Russian -> "ru-RU"
            AppLanguage.English -> "en-US"
            AppLanguage.German -> "de-DE"
            AppLanguage.Spanish -> "es-ES"
            AppLanguage.French -> "fr-FR"
            AppLanguage.Japanese -> "ja-JP"
            AppLanguage.Portuguese -> "pt-BR"
            AppLanguage.Ukrainian -> "uk-UA"
            AppLanguage.Chinese -> "zh-CN"
            AppLanguage.System -> Locale.getDefault().toLanguageTag()
        }

        /** The languages auto mode chooses among: the app's, the phone's, Russian and English. */
        fun autoLanguages(): List<String> = listOf(fallbackTag(), Locale.getDefault().toLanguageTag(), "ru-RU", "en-US").distinct()

        /** The name of a choice of speaking language, for the settings and the chip's menu. */
        fun nameOf(tag: String, appDefault: String, auto: String): String = when {
            tag.isBlank() -> appDefault
            tag == AUTO -> auto
            else -> LANGUAGES.firstOrNull { it.first == tag }?.second ?: tag
        }

        /** The loudness the recognizer reports (about -2 to 10 dB) as 0 to 1. */
        fun level(rmsdB: Float): Float = ((rmsdB + 2f) / 12f).coerceIn(0f, 1f)

        fun join(a: String, b: String): String = listOf(a, b).filter { it.isNotBlank() }.joinToString(" ") { it.trim() }

        /**
         * The language to listen for: the one the person chose for speaking, else the language chosen for the app, else the
         * phone's. (The app's own choice matters: the phone may be in English while the person speaks Russian.)
         */
        fun currentTag(): String = Prefs.voiceLanguage.ifBlank { fallbackTag() }

        /** "ru-RU" as "RU". */
        fun shortName(tag: String): String = if (tag == AUTO) "AUTO" else tag.substringBefore('-').uppercase()
    }
}

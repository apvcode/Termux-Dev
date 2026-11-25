package com.apvcode.devx.data

import android.content.Context
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.util.Base64
import java.util.concurrent.TimeUnit

/**
 * Speech to text by a provider's API, for when the phone's own recogniser is not wanted (it is missing, it hears badly in a
 * language, or a provider does better). The audio is recorded on the phone (see [WavRecorder]) and sent whole: none of these
 * services accept a stream, so the words appear when the person is done, not as they speak.
 *
 * Three shapes of API, all with the key the person already gave that provider:
 *   - DeepSeek: `POST /v1/tools/asr` with the file in `file`, the language found by itself, up to two minutes of audio.
 *   - OpenAI and the servers that copy it: `POST /audio/transcriptions` with the file and a speech model.
 *   - Gemini: an audio part in `generateContent` and a short instruction to write what is said.
 *
 * The audio goes to that provider and nowhere else.
 */
object CloudSpeech {
    enum class Backend { DeepSeek, OpenAi, Gemini }

    class Failure(message: String, val code: Int? = null) : Exception(message)

    private const val GEMINI_HOST = "generativelanguage.googleapis.com"
    const val GEMINI_NATIVE = "https://$GEMINI_HOST/v1beta"

    /** The providers that can turn speech into text, the best first: DeepSeek, then the OpenAI-shaped ones, then Gemini. */
    fun backendOf(p: Provider): Backend? = when {
        "deepseek" in p.baseUrl.lowercase() -> Backend.DeepSeek
        GEMINI_HOST in p.baseUrl -> Backend.Gemini
        p.kind == ProviderKind.OpenAI -> Backend.OpenAi
        else -> null
    }

    /** A DeepSeek-shaped API takes no model: the app says nothing to it. */
    fun needsModel(backend: Backend): Boolean = backend != Backend.DeepSeek

    /** The speech models a provider lists itself ("whisper", "transcribe"), best first. */
    fun models(p: Provider): List<String> {
        val found = p.allModels().filter { id ->
            val t = id.lowercase()
            ("whisper" in t || "transcribe" in t || "asr" in t) && "tts" !in t && "realtime" !in t
        }
        return found.sortedWith(CloudVoice.NEWEST_FIRST)
    }

    /**
     * The model to use when the person chose none: their choice, else the provider's newest speech model, else the usual name
     * of the plain OpenAI endpoint. A gateway (OpenRouter and the like) takes its own ids, so nothing is guessed for it: the
     * person types one, and until then the bar says what is missing instead of sending a request that cannot work.
     */
    fun modelFor(p: Provider): String = Prefs.sttModel.takeIf { it.isNotBlank() && p.id == Prefs.sttProvider }
        ?: models(p).firstOrNull()
        ?: when {
            backendOf(p) == Backend.Gemini -> "gemini-2.5-flash"
            backendOf(p) == Backend.OpenAi && "api.openai.com" in p.baseUrl -> "whisper-1"
            else -> ""
        }

    /** The provider chosen for listening, opened with its key, or null when none is ready. */
    class Ready(val provider: Provider, val key: String, val backend: Backend, val model: String)

    fun ready(context: Context): Ready? {
        if (Prefs.sttEngine != Prefs.ENGINE_CLOUD) return null
        val providers = runCatching { Store(context).loadProviders() }.getOrNull().orEmpty()
        val secrets = runCatching { Secrets(context) }.getOrNull() ?: return null
        val provider = choose(providers) { !secrets.get(it.id).isNullOrBlank() } ?: return null
        val key = secrets.get(provider.id).orEmpty()
        return Ready(provider, key, backendOf(provider) ?: return null, modelFor(provider))
    }

    /**
     * The provider to listen with: the one chosen, else the first that can (DeepSeek before the rest). Without [hasKey]
     * every provider is taken; with it, only those whose key is set, so a chosen provider without a key does not hide one
     * that has it.
     */
    fun choose(providers: List<Provider>, hasKey: (Provider) -> Boolean = { true }): Provider? {
        val usable = providers.filter { backendOf(it) != null && hasKey(it) }
            .sortedBy {
                when (backendOf(it)) {
                    Backend.DeepSeek -> 0
                    Backend.OpenAi -> 1
                    else -> 2
                }
            }
        return usable.firstOrNull { it.id == Prefs.sttProvider } ?: usable.firstOrNull()
    }

    /** Whether listening by API is set up (a provider with a key): then the phone's recogniser is not needed at all. */
    fun configured(context: Context): Boolean = ready(context) != null

    private val AUDIO = "audio/wav".toMediaType()

    /**
     * Writes down what is said in [wav] (a 16-bit mono WAV). [languageTag] is a tag like "ru-RU"; services that find the
     * language by themselves (DeepSeek) ignore it. Throws [Failure] with the provider's own words when it refuses.
     */
    fun transcribe(
        client: OkHttpClient, provider: Provider, key: String, model: String, wav: ByteArray, languageTag: String,
        geminiBase: String = GEMINI_NATIVE,
    ): String {
        if (wav.isEmpty()) throw Failure("Nothing was recorded.")
        return when (val backend = backendOf(provider) ?: throw Failure("This provider cannot listen.")) {
            Backend.DeepSeek -> deepSeek(client, provider.baseUrl, key, wav)
            Backend.OpenAi -> openAi(client, provider.baseUrl, key, model, wav, languageTag)
            Backend.Gemini -> gemini(client, geminiBase, key, model, wav, languageTag)
        }
    }

    /** DeepSeek's own address, whether the provider was saved as "https://api.deepseek.com" or with a path at the end. */
    fun deepSeekUrl(baseUrl: String): String {
        val clean = baseUrl.trim().trimEnd('/')
        val host = runCatching { java.net.URI(clean).let { "${it.scheme}://${it.host}" } }.getOrNull()?.takeIf { it.length > 8 } ?: clean
        return "$host/v1/tools/asr"
    }

    private fun deepSeek(client: OkHttpClient, baseUrl: String, key: String, wav: ByteArray): String {
        val body = MultipartBody.Builder().setType(MultipartBody.FORM)
            .addFormDataPart("file", "speech.wav", wav.toRequestBody(AUDIO))
            .build()
        val request = Request.Builder().url(deepSeekUrl(baseUrl)).header("Authorization", "Bearer $key").post(body).build()
        return answer(client, request) { json -> json.optString("text") }
    }

    private fun openAi(client: OkHttpClient, baseUrl: String, key: String, model: String, wav: ByteArray, languageTag: String): String {
        if (model.isBlank()) throw Failure("No speech model is chosen for this provider. Choose one in Settings → Voice.")
        val builder = MultipartBody.Builder().setType(MultipartBody.FORM)
            .addFormDataPart("file", "speech.wav", wav.toRequestBody(AUDIO))
            .addFormDataPart("response_format", "json")
            .addFormDataPart("model", model)
        // The two-letter code makes the result better when the speech is short; a service that dislikes it ignores it.
        iso639(languageTag)?.let { builder.addFormDataPart("language", it) }
        val request = Request.Builder().url(baseUrl.trimEnd('/') + "/audio/transcriptions").header("Authorization", "Bearer $key").post(builder.build()).build()
        return answer(client, request) { json -> json.optString("text") }
    }

    private fun gemini(client: OkHttpClient, base: String, key: String, model: String, wav: ByteArray, languageTag: String): String {
        val speech = languageTag.takeIf { it.isNotBlank() && it != VoiceInput.AUTO }?.let { " The speech is in the language of the tag \"$it\"." }.orEmpty()
        val prompt = "Write down exactly what is said in this recording, word for word, in the language spoken.$speech " +
            "Do not translate, do not describe the sound, do not add anything: answer with the words only."
        val body = JSONObject().put(
            "contents", JSONArray().put(
                JSONObject().put(
                    "parts", JSONArray()
                        .put(JSONObject().put("text", prompt))
                        .put(JSONObject().put("inlineData", JSONObject().put("mimeType", "audio/wav").put("data", Base64.getEncoder().encodeToString(wav)))),
                ),
            ),
        )
        val request = Request.Builder().url("${base.trimEnd('/')}/models/$model:generateContent")
            .header("x-goog-api-key", key).post(body.toString().toRequestBody("application/json".toMediaType())).build()
        return answer(client, request) { json ->
            val parts = json.getJSONArray("candidates").getJSONObject(0).getJSONObject("content").getJSONArray("parts")
            (0 until parts.length()).joinToString(" ") { parts.getJSONObject(it).optString("text") }.trim()
        }
    }

    /** Sends one request and reads the words out of it; any refusal is [Failure] with the provider's reason. */
    private fun answer(client: OkHttpClient, request: Request, read: (JSONObject) -> String): String {
        client.newCall(request).execute().use { r ->
            val bytes = r.body?.bytes() ?: ByteArray(0)
            if (!r.isSuccessful) throw Failure(reason(bytes, r.code), r.code)
            val json = runCatching { JSONObject(bytes.decodeToString()) }.getOrNull()
                ?: throw Failure("The provider sent no text.")
            val text = runCatching { read(json) }.getOrNull().orEmpty().trim()
            if (text.isEmpty()) throw Failure("The provider heard nothing in the recording.")
            return text
        }
    }

    /** What the provider said went wrong, in its own words when it gave any. */
    internal fun reason(body: ByteArray, code: Int): String {
        val text = body.decodeToString()
        val said = runCatching {
            JSONObject(text).let { o ->
                o.optJSONObject("error")?.optString("message")?.takeIf { it.isNotBlank() }
                    ?: o.optString("error").takeIf { it.isNotBlank() && !it.startsWith("{") }
                    ?: o.optString("message").takeIf { it.isNotBlank() }
            }
        }.getOrNull()
        return (said ?: text.take(160).takeIf { it.isNotBlank() })?.let { "HTTP $code: $it" } ?: "HTTP $code"
    }

    /** "ru-RU" as "ru" (the two-letter code the speech APIs take), or null when it is not known. */
    fun iso639(tag: String): String? {
        val short = tag.substringBefore('-').lowercase()
        return short.takeIf { it.length == 2 && it.all { c -> c in 'a'..'z' } }
    }

    /** Recording is sent whole, so a request waits longer than a chat one. */
    fun newClient(): OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .writeTimeout(120, TimeUnit.SECONDS)
        .readTimeout(120, TimeUnit.SECONDS)
        .build()
}

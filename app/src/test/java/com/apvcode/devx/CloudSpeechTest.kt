package com.apvcode.devx

import com.apvcode.devx.data.CloudSpeech
import com.apvcode.devx.data.Provider
import com.apvcode.devx.data.ProviderKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.json.JSONObject

/** Listening by API: which provider can do it, at which address, and what is taken out of an answer. */
class CloudSpeechTest {
    private fun provider(name: String, url: String, kind: ProviderKind = ProviderKind.OpenAI, models: List<String> = emptyList()) =
        Provider(id = name.lowercase(), name = name, kind = kind, baseUrl = url, models = models, listedModels = models)

    @Test fun deepSeekIsFoundByNameOrAddress() {
        assertEquals(CloudSpeech.Backend.DeepSeek, CloudSpeech.backendOf(provider("DeepSeek", "https://api.deepseek.com")))
        assertEquals(CloudSpeech.Backend.DeepSeek, CloudSpeech.backendOf(provider("My gateway", "https://gateway.example/deepseek/v1")))
    }

    @Test fun geminiAndOpenAiAreToldApart() {
        assertEquals(CloudSpeech.Backend.Gemini, CloudSpeech.backendOf(provider("Google", "https://generativelanguage.googleapis.com/v1beta")))
        assertEquals(CloudSpeech.Backend.OpenAi, CloudSpeech.backendOf(provider("OpenAI", "https://api.openai.com/v1")))
        // An Anthropic-format endpoint has no speech: nothing is offered for it.
        assertNull(CloudSpeech.backendOf(provider("Anthropic", "https://api.anthropic.com/v1", ProviderKind.Anthropic)))
    }

    @Test fun deepSeekAddressIsTheSameWhateverWasSaved() {
        // The endpoint lives under /v1 whether the provider was saved with it, without it, or with a path of its own.
        assertEquals("https://api.deepseek.com/v1/tools/asr", CloudSpeech.deepSeekUrl("https://api.deepseek.com"))
        assertEquals("https://api.deepseek.com/v1/tools/asr", CloudSpeech.deepSeekUrl("https://api.deepseek.com/v1"))
        assertEquals("https://api.deepseek.com/v1/tools/asr", CloudSpeech.deepSeekUrl("https://api.deepseek.com/beta/"))
    }

    @Test fun onlyDeepSeekTakesNoModel() {
        assertTrue(!CloudSpeech.needsModel(CloudSpeech.Backend.DeepSeek))
        assertTrue(CloudSpeech.needsModel(CloudSpeech.Backend.OpenAi))
    }

    @Test fun speechModelsArePickedFromTheList() {
        val p = provider("OpenAI", "https://api.openai.com/v1", models = listOf("gpt-5.5", "whisper-1", "tts-1", "gpt-4o-transcribe", "gpt-realtime"))
        val models = CloudSpeech.models(p)
        assertTrue("whisper-1" in models)
        assertTrue("gpt-4o-transcribe" in models)
        assertTrue("tts-1" !in models)
        assertTrue("gpt-realtime" !in models)
    }

    @Test fun aLanguageTagBecomesATwoLetterCode() {
        assertEquals("ru", CloudSpeech.iso639("ru-RU"))
        assertEquals("en", CloudSpeech.iso639("en"))
        // Auto and anything odd say nothing: the service finds the language by itself.
        assertNull(CloudSpeech.iso639("auto"))
        assertNull(CloudSpeech.iso639(""))
        assertNull(CloudSpeech.iso639("рус"))
    }

    @Test fun theProvidersReasonIsKeptInTheFailure() {
        val body = JSONObject().put("error", JSONObject().put("message", "Audio is too long")).toString().toByteArray()
        assertEquals("HTTP 400: Audio is too long", CloudSpeech.reason(body, 400))
    }

    @Test fun aFailureWithoutJsonStillSaysTheStatus() {
        assertEquals("HTTP 503: busy", CloudSpeech.reason("busy".toByteArray(), 503))
        assertEquals("HTTP 500", CloudSpeech.reason(ByteArray(0), 500))
    }
}

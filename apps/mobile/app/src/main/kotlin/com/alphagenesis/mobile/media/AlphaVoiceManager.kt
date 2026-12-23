package com.alphagenesis.mobile.media

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import com.alphagenesis.mobile.core.SpeechSanitizer
import com.alphagenesis.mobile.core.VoicePreferences
import java.util.Locale
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

interface VoiceController {
  val speakingMessageId: StateFlow<String?>
  val isListening: StateFlow<Boolean>
  val voiceNotice: StateFlow<String?>

  fun speak(messageId: String, rawText: String, prefs: VoicePreferences)
  fun stopSpeaking()
  fun startListening(onResult: (String) -> Unit, onError: (String) -> Unit)
  fun stopListening()
  fun clearNotice()
  fun release()
}

class NoopVoiceController : VoiceController {
  private val _speaking = MutableStateFlow<String?>(null)
  private val _listening = MutableStateFlow(false)
  private val _notice = MutableStateFlow<String?>(null)

  override val speakingMessageId: StateFlow<String?> = _speaking.asStateFlow()
  override val isListening: StateFlow<Boolean> = _listening.asStateFlow()
  override val voiceNotice: StateFlow<String?> = _notice.asStateFlow()

  override fun speak(messageId: String, rawText: String, prefs: VoicePreferences) {
    _speaking.value = messageId
  }

  override fun stopSpeaking() {
    _speaking.value = null
  }

  override fun startListening(onResult: (String) -> Unit, onError: (String) -> Unit) {
    _listening.value = true
  }

  override fun stopListening() {
    _listening.value = false
  }

  override fun clearNotice() {
    _notice.value = null
  }

  override fun release() {}
}

class AndroidVoiceController(context: Context) : VoiceController {
  private val appContext = context.applicationContext
  private val mainHandler = Handler(Looper.getMainLooper())

  private val _speakingMessageId = MutableStateFlow<String?>(null)
  override val speakingMessageId: StateFlow<String?> = _speakingMessageId.asStateFlow()

  private val _isListening = MutableStateFlow(false)
  override val isListening: StateFlow<Boolean> = _isListening.asStateFlow()

  private val _voiceNotice = MutableStateFlow<String?>(null)
  override val voiceNotice: StateFlow<String?> = _voiceNotice.asStateFlow()

  private var ttsReady = false
  private var pendingUtterance: Pair<String, String>? = null
  private var tts: TextToSpeech? = null
  private var recognizer: SpeechRecognizer? = null

  init {
    tts =
      TextToSpeech(appContext) { status ->
        if (status == TextToSpeech.SUCCESS) {
          val spanish = Locale.forLanguageTag("es-ES")
          val result = tts?.setLanguage(spanish)
          if (result == TextToSpeech.LANG_MISSING_DATA || result == TextToSpeech.LANG_NOT_SUPPORTED) {
            tts?.language = Locale.getDefault()
          }
          tts?.setSpeechRate(1.03f)
          tts?.setPitch(1.0f)
          tts?.setOnUtteranceProgressListener(
            object : UtteranceProgressListener() {
              override fun onStart(utteranceId: String?) {
                _speakingMessageId.value = utteranceId
              }

              override fun onDone(utteranceId: String?) {
                if (_speakingMessageId.value == utteranceId) {
                  _speakingMessageId.value = null
                }
              }

              @Deprecated("Deprecated in Java")
              override fun onError(utteranceId: String?) {
                if (_speakingMessageId.value == utteranceId) {
                  _speakingMessageId.value = null
                }
              }
            }
          )
          ttsReady = true
          pendingUtterance?.let { (id, text) ->
            pendingUtterance = null
            speakPreparedText(id, text)
          }
        }
      }
  }

  override fun speak(messageId: String, rawText: String, prefs: VoicePreferences) {
    val cleanSpeech = SpeechSanitizer.sanitizeTextForSpeech(rawText, prefs)
    if (cleanSpeech.isBlank()) {
      _voiceNotice.value = "No hay texto legible para reproducir en voz."
      return
    }
    if (!ttsReady) {
      pendingUtterance = messageId to cleanSpeech
      _speakingMessageId.value = messageId
      return
    }
    speakPreparedText(messageId, cleanSpeech)
  }

  private fun speakPreparedText(messageId: String, cleanText: String) {
    _speakingMessageId.value = messageId
    val bounded = cleanText.take(3600)
    tts?.speak(bounded, TextToSpeech.QUEUE_FLUSH, null, messageId)
  }

  override fun stopSpeaking() {
    pendingUtterance = null
    tts?.stop()
    _speakingMessageId.value = null
  }

  override fun startListening(onResult: (String) -> Unit, onError: (String) -> Unit) {
    mainHandler.post {
      if (!SpeechRecognizer.isRecognitionAvailable(appContext)) {
        _isListening.value = false
        onError("Este dispositivo no tiene servicio de dictado de voz activo.")
        return@post
      }

      stopSpeaking()
      recognizer?.destroy()
      val activeRecognizer =
        SpeechRecognizer.createSpeechRecognizer(appContext).also { recognizer = it }

      activeRecognizer.setRecognitionListener(
        object : RecognitionListener {
          override fun onReadyForSpeech(params: Bundle?) {
            _isListening.value = true
          }

          override fun onBeginningOfSpeech() {}

          override fun onRmsChanged(rmsdB: Float) {}

          override fun onBufferReceived(buffer: ByteArray?) {}

          override fun onEndOfSpeech() {
            _isListening.value = false
          }

          override fun onError(error: Int) {
            _isListening.value = false
            val friendly =
              when (error) {
                SpeechRecognizer.ERROR_AUDIO -> "No se pudo acceder al micrófono."
                SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Falta permiso de micrófono."
                SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT ->
                  "No se detectó voz clara. Inténtalo de nuevo."
                SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT ->
                  "El reconocimiento de voz necesita conexión."
                else -> "Error de micrófono ($error)."
              }
            onError(friendly)
          }

          override fun onResults(results: Bundle?) {
            _isListening.value = false
            val matches = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
            val best = matches?.firstOrNull()?.trim().orEmpty()
            if (best.isNotBlank()) {
              onResult(best)
            } else {
              onError("No se entendió el dictado.")
            }
          }

          override fun onPartialResults(partialResults: Bundle?) {}

          override fun onEvent(eventType: Int, params: Bundle?) {}
        }
      )

      val intent =
        Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
          putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
          putExtra(RecognizerIntent.EXTRA_LANGUAGE, "es-ES")
          putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
          putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
        }
      _isListening.value = true
      activeRecognizer.startListening(intent)
    }
  }

  override fun stopListening() {
    mainHandler.post {
      _isListening.value = false
      recognizer?.stopListening()
    }
  }

  override fun clearNotice() {
    _voiceNotice.value = null
  }

  override fun release() {
    pendingUtterance = null
    tts?.stop()
    tts?.shutdown()
    tts = null
    mainHandler.post {
      recognizer?.destroy()
      recognizer = null
    }
  }
}

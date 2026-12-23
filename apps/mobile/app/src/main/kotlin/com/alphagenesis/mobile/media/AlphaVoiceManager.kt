package com.alphagenesis.mobile.media

import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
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
import java.util.ArrayDeque
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

interface VoiceController {
  val speakingMessageId: StateFlow<String?>
  val isListening: StateFlow<Boolean>
  val pausedByExternalCall: StateFlow<Boolean>
  val voiceNotice: StateFlow<String?>
  val speechTurnCompleted: SharedFlow<Unit>

  fun speak(messageId: String, rawText: String, prefs: VoicePreferences, flush: Boolean = true)
  fun enqueueStreamChunk(messageId: String, chunkText: String, prefs: VoicePreferences)
  fun speakCloudPcm(messageId: String, pcmBytes: ByteArray, sampleRateHz: Int)
  fun stopSpeaking()
  fun startListening(
    onResult: (String) -> Unit,
    onError: (String) -> Unit,
    onSilenceTimeout: () -> Unit = {},
  )
  fun stopListening()
  fun clearExternalPause()
  fun clearNotice()
  fun release()
}

class NoopVoiceController : VoiceController {
  private val _speaking = MutableStateFlow<String?>(null)
  private val _listening = MutableStateFlow(false)
  private val _pausedByCall = MutableStateFlow(false)
  private val _notice = MutableStateFlow<String?>(null)
  private val _completed = MutableSharedFlow<Unit>(extraBufferCapacity = 8)

  override val speakingMessageId: StateFlow<String?> = _speaking.asStateFlow()
  override val isListening: StateFlow<Boolean> = _listening.asStateFlow()
  override val pausedByExternalCall: StateFlow<Boolean> = _pausedByCall.asStateFlow()
  override val voiceNotice: StateFlow<String?> = _notice.asStateFlow()
  override val speechTurnCompleted: SharedFlow<Unit> = _completed.asSharedFlow()

  override fun speak(messageId: String, rawText: String, prefs: VoicePreferences, flush: Boolean) {
    _speaking.value = messageId
    _completed.tryEmit(Unit)
    _speaking.value = null
  }

  override fun enqueueStreamChunk(messageId: String, chunkText: String, prefs: VoicePreferences) {
    _speaking.value = messageId
  }

  override fun speakCloudPcm(messageId: String, pcmBytes: ByteArray, sampleRateHz: Int) {
    _speaking.value = messageId
    _completed.tryEmit(Unit)
    _speaking.value = null
  }

  override fun stopSpeaking() {
    _speaking.value = null
  }

  override fun startListening(
    onResult: (String) -> Unit,
    onError: (String) -> Unit,
    onSilenceTimeout: () -> Unit,
  ) {
    _listening.value = true
  }

  override fun stopListening() {
    _listening.value = false
  }

  override fun clearExternalPause() {
    _pausedByCall.value = false
  }

  override fun clearNotice() {
    _notice.value = null
  }

  override fun release() {}
}

class AndroidVoiceController(context: Context) : VoiceController {
  private val appContext = context.applicationContext
  private val mainHandler = Handler(Looper.getMainLooper())
  private val audioScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private val audioManager = appContext.getSystemService(AudioManager::class.java)

  private val _speakingMessageId = MutableStateFlow<String?>(null)
  override val speakingMessageId: StateFlow<String?> = _speakingMessageId.asStateFlow()

  private val _isListening = MutableStateFlow(false)
  override val isListening: StateFlow<Boolean> = _isListening.asStateFlow()

  private val _pausedByExternalCall = MutableStateFlow(false)
  override val pausedByExternalCall: StateFlow<Boolean> = _pausedByExternalCall.asStateFlow()

  private val _voiceNotice = MutableStateFlow<String?>(null)
  override val voiceNotice: StateFlow<String?> = _voiceNotice.asStateFlow()

  private val _speechTurnCompleted = MutableSharedFlow<Unit>(extraBufferCapacity = 8)
  override val speechTurnCompleted: SharedFlow<Unit> = _speechTurnCompleted.asSharedFlow()

  private var ttsReady = false
  private val pendingQueue = ArrayDeque<Triple<String, String, Float>>()
  private var activeQueuedCount = 0
  private var tts: TextToSpeech? = null
  private var recognizer: SpeechRecognizer? = null
  private var listeningGeneration = 0L
  private var pendingListenRunnable: Runnable? = null
  private var activePcmJob: Job? = null
  private var activeTrack: AudioTrack? = null
  private val pcmStopFlag = AtomicBoolean(false)

  private val focusListener =
    AudioManager.OnAudioFocusChangeListener { change ->
      val currentAudioMode = runCatching { audioManager?.mode }.getOrNull() ?: AudioManager.MODE_NORMAL
      if (classifyAudioFocusLossAsCall(currentAudioMode, change)) {
        // Llamada telefónica o VoIP real (WhatsApp/Telegram): Alpha se pausa al instante.
        _pausedByExternalCall.value = true
        stopSpeakingInternal(emitTurnComplete = false)
        stopListening()
      } else if (change == AudioManager.AUDIOFOCUS_LOSS && _speakingMessageId.value != null) {
        // Otra app de multimedia pidió audio permanente: callamos la locución sin marcar llamada falsa.
        stopSpeakingInternal(emitTurnComplete = false)
      } else if (change == AudioManager.AUDIOFOCUS_GAIN) {
        _pausedByExternalCall.value = false
      }
    }

  private val audioFocusRequest: AudioFocusRequest? =
    audioManager?.let {
      AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
        .setAudioAttributes(
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ASSISTANT)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build(),
        )
        .setOnAudioFocusChangeListener(focusListener)
        .build()
    }

  init {
    tts =
      TextToSpeech(appContext) { status ->
        if (status == TextToSpeech.SUCCESS) {
          val spanish = Locale.forLanguageTag("es-ES")
          val result = tts?.setLanguage(spanish)
          if (result == TextToSpeech.LANG_MISSING_DATA || result == TextToSpeech.LANG_NOT_SUPPORTED) {
            tts?.language = Locale.getDefault()
          }
          tts?.setPitch(1.0f)
          tts?.setOnUtteranceProgressListener(
            object : UtteranceProgressListener() {
              override fun onStart(utteranceId: String?) {
                _speakingMessageId.value = utteranceId?.substringBefore("#")
              }

              override fun onDone(utteranceId: String?) {
                synchronized(this@AndroidVoiceController) {
                  activeQueuedCount = (activeQueuedCount - 1).coerceAtLeast(0)
                  if (activeQueuedCount == 0 && activePcmJob?.isActive != true) {
                    _speakingMessageId.value = null
                    abandonAudioFocusSafe()
                    _speechTurnCompleted.tryEmit(Unit)
                  }
                }
              }

              @Deprecated("Deprecated in Java")
              override fun onError(utteranceId: String?) {
                synchronized(this@AndroidVoiceController) {
                  activeQueuedCount = (activeQueuedCount - 1).coerceAtLeast(0)
                  if (activeQueuedCount == 0) {
                    _speakingMessageId.value = null
                    abandonAudioFocusSafe()
                  }
                }
              }
            }
          )
          ttsReady = true
          flushPendingQueue()
        }
      }
  }

  override fun speak(messageId: String, rawText: String, prefs: VoicePreferences, flush: Boolean) {
    val cleanSpeech = SpeechSanitizer.sanitizeTextForSpeech(rawText, prefs)
    if (cleanSpeech.isBlank()) {
      if (flush) _voiceNotice.value = "No hay texto legible para reproducir en voz."
      return
    }
    if (flush) {
      stopSpeakingInternal(emitTurnComplete = false)
    }
    enqueueCleanSpeech(messageId, cleanSpeech, prefs.speechRate, flushNow = flush)
  }

  override fun enqueueStreamChunk(messageId: String, chunkText: String, prefs: VoicePreferences) {
    val cleanSpeech = SpeechSanitizer.sanitizeTextForSpeech(chunkText, prefs)
    if (cleanSpeech.isBlank()) return
    enqueueCleanSpeech(messageId, cleanSpeech, prefs.speechRate, flushNow = false)
  }

  private fun enqueueCleanSpeech(messageId: String, cleanText: String, rate: Float, flushNow: Boolean) {
    val bounded = cleanText.take(3600)
    if (!ttsReady) {
      synchronized(this) {
        if (flushNow) pendingQueue.clear()
        pendingQueue.addLast(Triple(messageId, bounded, rate))
      }
      _speakingMessageId.value = messageId
      return
    }

    requestAudioFocusSafe()
    synchronized(this) {
      val mode = if (flushNow && activeQueuedCount == 0) TextToSpeech.QUEUE_FLUSH else TextToSpeech.QUEUE_ADD
      activeQueuedCount += 1
      tts?.setSpeechRate(rate.coerceIn(0.75f, 1.5f))
      _speakingMessageId.value = messageId
      tts?.speak(bounded, mode, null, "$messageId#${System.nanoTime()}")
    }
  }

  private fun flushPendingQueue() {
    val items =
      synchronized(this) {
        val list = pendingQueue.toList()
        pendingQueue.clear()
        list
      }
    items.forEachIndexed { idx, (msgId, txt, rate) ->
      enqueueCleanSpeech(msgId, txt, rate, flushNow = idx == 0)
    }
  }

  override fun speakCloudPcm(messageId: String, pcmBytes: ByteArray, sampleRateHz: Int) {
    stopSpeakingInternal(emitTurnComplete = false)
    if (pcmBytes.isEmpty()) return

    pcmStopFlag.set(false)
    _speakingMessageId.value = messageId
    requestAudioFocusSafe()

    activePcmJob =
      audioScope.launch {
        val minBuf =
          AudioTrack.getMinBufferSize(
            sampleRateHz,
            AudioFormat.CHANNEL_OUT_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
          ).coerceAtLeast(4096)

        val track =
          AudioTrack.Builder()
            .setAudioAttributes(
              AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ASSISTANT)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build(),
            )
            .setAudioFormat(
              AudioFormat.Builder()
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setSampleRate(sampleRateHz)
                .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                .build(),
            )
            .setBufferSizeInBytes(minBuf * 2)
            .setTransferMode(AudioTrack.MODE_STREAM)
            .build()

        activeTrack = track
        try {
          track.play()
          var offset = 0
          val step = minBuf
          while (offset < pcmBytes.size && !pcmStopFlag.get()) {
            val len = minOf(step, pcmBytes.size - offset)
            val written = track.write(pcmBytes, offset, len)
            if (written <= 0) break
            offset += written
          }
          if (!pcmStopFlag.get()) {
            runCatching { track.stop() }
          }
        } catch (_: Exception) {
        } finally {
          runCatching {
            track.pause()
            track.flush()
            track.release()
          }
          if (activeTrack === track) activeTrack = null
          val wasStoppedManually = pcmStopFlag.get()
          _speakingMessageId.value = null
          abandonAudioFocusSafe()
          if (!wasStoppedManually) {
            _speechTurnCompleted.tryEmit(Unit)
          }
        }
      }
  }

  override fun stopSpeaking() {
    stopSpeakingInternal(emitTurnComplete = false)
  }

  private fun stopSpeakingInternal(emitTurnComplete: Boolean) {
    pcmStopFlag.set(true)
    activePcmJob?.cancel()
    activePcmJob = null
    runCatching {
      activeTrack?.pause()
      activeTrack?.flush()
    }
    synchronized(this) {
      pendingQueue.clear()
      activeQueuedCount = 0
    }
    tts?.stop()
    _speakingMessageId.value = null
    abandonAudioFocusSafe()
    if (emitTurnComplete) {
      _speechTurnCompleted.tryEmit(Unit)
    }
  }

  override fun startListening(
    onResult: (String) -> Unit,
    onError: (String) -> Unit,
    onSilenceTimeout: () -> Unit,
  ) {
    mainHandler.post {
      pendingListenRunnable?.let { mainHandler.removeCallbacks(it) }
      pendingListenRunnable = null
      val generation = ++listeningGeneration

      _pausedByExternalCall.value = false
      stopSpeakingInternal(emitTurnComplete = false)

      startRecognizerAttempt(
        generation = generation,
        retryAttempt = 0,
        languageTag = "es-ES",
        onResult = onResult,
        onError = onError,
        onSilenceTimeout = onSilenceTimeout,
      )
    }
  }

  private fun startRecognizerAttempt(
    generation: Long,
    retryAttempt: Int,
    languageTag: String,
    onResult: (String) -> Unit,
    onError: (String) -> Unit,
    onSilenceTimeout: () -> Unit,
  ) {
    if (generation != listeningGeneration) return

    val serviceAvailable =
      runCatching { SpeechRecognizer.isRecognitionAvailable(appContext) }.getOrDefault(false)

    val existing = recognizer
    if (existing != null) {
      runCatching { existing.cancel() }
    }

    val activeRecognizer =
      existing ?: runCatching { SpeechRecognizer.createSpeechRecognizer(appContext) }.getOrNull()

    if (activeRecognizer == null) {
      _isListening.value = false
      onError(
        if (!serviceAvailable) {
          "Este móvil no tiene activo el servicio de dictado de Google."
        } else {
          "No se pudo iniciar el micrófono de dictado."
        },
      )
      return
    }
    recognizer = activeRecognizer

    activeRecognizer.setRecognitionListener(
      object : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) {
          if (generation != listeningGeneration) return
          _isListening.value = true
        }

        override fun onBeginningOfSpeech() {}

        override fun onRmsChanged(rmsdB: Float) {}

        override fun onBufferReceived(buffer: ByteArray?) {}

        override fun onEndOfSpeech() {
          if (generation != listeningGeneration) return
          _isListening.value = false
        }

        override fun onError(error: Int) {
          if (generation != listeningGeneration) return
          _isListening.value = false

          if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
            onSilenceTimeout()
            return
          }

          if (
            retryAttempt == 0 &&
              (error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE ||
                error == SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED)
          ) {
            scheduleRetry(
              generation = generation,
              retryAttempt = 1,
              delayMs = 150L,
              languageTag = Locale.getDefault().toLanguageTag().ifBlank { "es-ES" },
              destroyFirst = false,
              onResult = onResult,
              onError = onError,
              onSilenceTimeout = onSilenceTimeout,
            )
            return
          }

          val isRecoverableBinderError =
            error == SpeechRecognizer.ERROR_CLIENT ||
              error == SpeechRecognizer.ERROR_SERVER_DISCONNECTED ||
              error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY ||
              error == SpeechRecognizer.ERROR_AUDIO

          if (isRecoverableBinderError && retryAttempt < 1) {
            scheduleRetry(
              generation = generation,
              retryAttempt = retryAttempt + 1,
              delayMs = 320L,
              languageTag = languageTag,
              destroyFirst = true,
              onResult = onResult,
              onError = onError,
              onSilenceTimeout = onSilenceTimeout,
            )
            return
          }

          if (isRecoverableBinderError) {
            runCatching { recognizer?.destroy() }
            recognizer = null
          }

          val friendly =
            when (error) {
              SpeechRecognizer.ERROR_AUDIO -> "No se pudo acceder al micrófono."
              SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Falta permiso de micrófono."
              SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT ->
                "El reconocimiento de voz necesita conexión."
              SpeechRecognizer.ERROR_CLIENT, 11 ->
                "El servicio de voz del teléfono tardó en responder ($error). Toca el orbe de nuevo."
              else -> "Error de micrófono ($error)."
            }
          onError(friendly)
        }

        override fun onResults(results: Bundle?) {
          if (generation != listeningGeneration) return
          _isListening.value = false
          val matches = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
          val best = matches?.firstOrNull()?.trim().orEmpty()
          if (best.isNotBlank()) {
            onResult(best)
          } else {
            onSilenceTimeout()
          }
        }

        override fun onPartialResults(partialResults: Bundle?) {}

        override fun onEvent(eventType: Int, params: Bundle?) {}
      },
    )

    val intent =
      Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
        putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        putExtra(RecognizerIntent.EXTRA_LANGUAGE, languageTag)
        putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, appContext.packageName)
        putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
        putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
      }
    _isListening.value = true
    runCatching { activeRecognizer.startListening(intent) }
      .onFailure {
        if (generation != listeningGeneration) return@onFailure
        _isListening.value = false
        if (retryAttempt < 1) {
          scheduleRetry(
            generation = generation,
            retryAttempt = retryAttempt + 1,
            delayMs = 320L,
            languageTag = languageTag,
            destroyFirst = true,
            onResult = onResult,
            onError = onError,
            onSilenceTimeout = onSilenceTimeout,
          )
        } else {
          onError("No se pudo abrir el reconocimiento de voz en este momento.")
        }
      }
  }

  private fun scheduleRetry(
    generation: Long,
    retryAttempt: Int,
    delayMs: Long,
    languageTag: String,
    destroyFirst: Boolean,
    onResult: (String) -> Unit,
    onError: (String) -> Unit,
    onSilenceTimeout: () -> Unit,
  ) {
    if (destroyFirst) {
      runCatching { recognizer?.destroy() }
      recognizer = null
    }
    pendingListenRunnable?.let { mainHandler.removeCallbacks(it) }
    val runnable =
      Runnable {
        pendingListenRunnable = null
        startRecognizerAttempt(
          generation = generation,
          retryAttempt = retryAttempt,
          languageTag = languageTag,
          onResult = onResult,
          onError = onError,
          onSilenceTimeout = onSilenceTimeout,
        )
      }
    pendingListenRunnable = runnable
    mainHandler.postDelayed(runnable, delayMs)
  }

  override fun stopListening() {
    mainHandler.post {
      listeningGeneration += 1
      pendingListenRunnable?.let { mainHandler.removeCallbacks(it) }
      pendingListenRunnable = null
      _isListening.value = false
      runCatching { recognizer?.cancel() }
    }
  }

  override fun clearExternalPause() {
    _pausedByExternalCall.value = false
  }

  override fun clearNotice() {
    _voiceNotice.value = null
  }

  private fun requestAudioFocusSafe() {
    val req = audioFocusRequest ?: return
    runCatching { audioManager?.requestAudioFocus(req) }
  }

  private fun abandonAudioFocusSafe() {
    val req = audioFocusRequest ?: return
    runCatching { audioManager?.abandonAudioFocusRequest(req) }
  }

  override fun release() {
    stopSpeakingInternal(emitTurnComplete = false)
    tts?.shutdown()
    tts = null
    audioScope.cancel()
    mainHandler.post {
      listeningGeneration += 1
      pendingListenRunnable?.let { mainHandler.removeCallbacks(it) }
      pendingListenRunnable = null
      recognizer?.destroy()
      recognizer = null
    }
  }
}

internal fun classifyAudioFocusLossAsCall(audioMode: Int, focusChange: Int): Boolean {
  val isFocusLost =
    focusChange == AudioManager.AUDIOFOCUS_LOSS ||
      focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT
  if (!isFocusLost) return false
  return audioMode == AudioManager.MODE_IN_CALL ||
    audioMode == AudioManager.MODE_RINGTONE ||
    audioMode == AudioManager.MODE_IN_COMMUNICATION
}

package com.alphagenesis.mobile.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.alphagenesis.mobile.core.AlphaMobilePrompt
import com.alphagenesis.mobile.core.ChatMessage
import com.alphagenesis.mobile.core.CloudPlanSnapshot
import com.alphagenesis.mobile.core.MessageRole
import com.alphagenesis.mobile.core.MobileActionItem
import com.alphagenesis.mobile.core.MobileActionTags
import com.alphagenesis.mobile.core.PendingAttachment
import com.alphagenesis.mobile.core.PendingCallConfirmation
import com.alphagenesis.mobile.core.SentenceStreamChunker
import com.alphagenesis.mobile.core.SessionConfig
import com.alphagenesis.mobile.core.SpeechSanitizer
import com.alphagenesis.mobile.core.VoicePreferences
import com.alphagenesis.mobile.core.VoiceStageState
import com.alphagenesis.mobile.media.NoopVoiceController
import com.alphagenesis.mobile.media.VoiceController
import com.alphagenesis.mobile.network.GatewayException
import com.alphagenesis.mobile.network.GatewayService
import com.alphagenesis.mobile.security.SessionStorage
import com.alphagenesis.mobile.service.AlphaBackgroundBridge
import com.alphagenesis.mobile.service.BackgroundServiceCommand
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

enum class AlphaRoute {
  SPLASH,
  ACTIVATION,
  BIOMETRIC_LOCK,
  HUB,
}

sealed interface MobileUiEffect {
  data object RequestMicAndStartVoice : MobileUiEffect
  data class ResolveCallAction(val action: MobileActionItem.CallAction) : MobileUiEffect
  data class ScheduleReminder(val action: MobileActionItem.ReminderAction) : MobileUiEffect
  data class SetBackgroundService(val enabled: Boolean) : MobileUiEffect
}

data class AlphaUiState(
  val route: AlphaRoute = AlphaRoute.SPLASH,
  val splashProgress: Float = 0.16f,
  val splashStatus: String = "Germinando núcleo móvil...",
  val session: SessionConfig,
  val isVoiceMode: Boolean = true,
  val previewPlan: CloudPlanSnapshot? = null,
  val isActivating: Boolean = false,
  val isVerifyingPreview: Boolean = false,
  val activationError: String? = null,
  val activationNotice: String? = null,
  val messages: List<ChatMessage> = emptyList(),
  val liveSubtitleText: String = "",
  val composerText: String = "",
  val pendingAttachment: PendingAttachment? = null,
  val isSending: Boolean = false,
  val pendingCallConfirmation: PendingCallConfirmation? = null,
  val hubBannerError: String? = null,
  val hubBannerSuccess: String? = null,
  val showControlSheet: Boolean = false,
  val emergencyBusy: Boolean = false,
  val biometricError: String? = null,
)

class AlphaAppViewModel(
  private val storage: SessionStorage,
  private val gateway: GatewayService,
  private val voice: VoiceController = NoopVoiceController(),
  private val deviceModelLabel: String = "Android Mobile",
  private val appVersion: String = "0.1.6",
  private val splashDelayMs: Long = 1200L,
  private val startVoiceImmediately: Boolean = false,
) : ViewModel() {

  private val initialSession = storage.load()

  private val _uiState = MutableStateFlow(AlphaUiState(session = initialSession))
  val uiState: StateFlow<AlphaUiState> = _uiState.asStateFlow()

  private val _effects = MutableSharedFlow<MobileUiEffect>(extraBufferCapacity = 16)
  val effects: SharedFlow<MobileUiEffect> = _effects.asSharedFlow()

  val speakingMessageId: StateFlow<String?> = voice.speakingMessageId
  val isListeningVoice: StateFlow<Boolean> = voice.isListening
  val pausedByExternalCall: StateFlow<Boolean> = voice.pausedByExternalCall

  private var autoListenPending = false
  private var continuousPausedByUser = false
  private var pendingShareVoiceStart = false

  init {
    bootstrapSession()
    observeVoiceLoopAndBackground()
  }

  private fun observeVoiceLoopAndBackground() {
    viewModelScope.launch {
      voice.speechTurnCompleted.collect {
        val st = _uiState.value
        val shouldContinue =
          st.route == AlphaRoute.HUB &&
            st.isVoiceMode &&
            st.session.voicePrefs.continuousLoop &&
            !continuousPausedByUser &&
            !voice.pausedByExternalCall.value &&
            st.pendingCallConfirmation == null
        if (shouldContinue) {
          delay(220L)
          if (_uiState.value.route == AlphaRoute.HUB &&
            _uiState.value.isVoiceMode &&
            speakingMessageId.value == null &&
            !_uiState.value.isSending
          ) {
            _effects.tryEmit(MobileUiEffect.RequestMicAndStartVoice)
          }
        }
      }
    }

    viewModelScope.launch {
      AlphaBackgroundBridge.commands.collect { cmd ->
        when (cmd) {
          BackgroundServiceCommand.Stop -> {
            continuousPausedByUser = true
            voice.stopListening()
            voice.stopSpeaking()
            updateVoicePreferences { it.copy(backgroundListeningConsent = false) }
          }
          BackgroundServiceCommand.TogglePause -> {
            if (isListeningVoice.value || speakingMessageId.value != null) {
              continuousPausedByUser = true
              voice.stopListening()
              voice.stopSpeaking()
            } else {
              continuousPausedByUser = false
              _effects.tryEmit(MobileUiEffect.RequestMicAndStartVoice)
            }
          }
          BackgroundServiceCommand.ToggleVoiceFromMediaButton -> {
            handleOrbTapped()
          }
        }
      }
    }
  }

  private fun bootstrapSession() {
    viewModelScope.launch {
      _uiState.update {
        it.copy(
          route = AlphaRoute.SPLASH,
          splashProgress = 0.35f,
          splashStatus = "Inicializando bóveda segura...",
        )
      }
      val stored = storage.load()
      val restoredHistory =
        if (stored.voicePrefs.saveHistoryLocally) storage.loadHistory() else emptyList()

      if (splashDelayMs > 0) delay(splashDelayMs / 2)

      if (!stored.hasToken) {
        _uiState.update { it.copy(splashProgress = 1f, splashStatus = "Activación requerida") }
        if (splashDelayMs > 0) delay(splashDelayMs / 3)
        _uiState.update {
          it.copy(
            route = AlphaRoute.ACTIVATION,
            session = stored,
            messages = emptyList(),
          )
        }
        return@launch
      }

      _uiState.update {
        it.copy(splashProgress = 0.72f, splashStatus = "Verificando licencia en Gateway...")
      }

      val verification =
        gateway.verifyToken(
          gatewayUrl = stored.gatewayUrl,
          token = stored.token,
          deviceId = stored.deviceId,
        )

      verification.fold(
        onSuccess = { snapshot ->
          val updated = stored.copy(planSnapshot = snapshot)
          storage.save(updated)
          val nextRoute =
            if (updated.voicePrefs.biometricLockEnabled) AlphaRoute.BIOMETRIC_LOCK else AlphaRoute.HUB
          _uiState.update {
            it.copy(
              route = nextRoute,
              splashProgress = 1f,
              session = updated,
              messages = restoredHistory,
              isVoiceMode = true,
            )
          }
          if (nextRoute == AlphaRoute.HUB) {
            onHubEntered(updated)
          }
        },
        onFailure = { error ->
          val gw = error as? GatewayException
          if (gw?.locksSession == true) {
            val locked = storage.clearToken()
            _uiState.update {
              it.copy(
                route = AlphaRoute.ACTIVATION,
                session = locked,
                messages = emptyList(),
                activationError = gw.message,
              )
            }
          } else {
            val hasVerifiedSnapshot = stored.planSnapshot != null
            val nextRoute =
              when {
                !hasVerifiedSnapshot -> AlphaRoute.ACTIVATION
                stored.voicePrefs.biometricLockEnabled -> AlphaRoute.BIOMETRIC_LOCK
                else -> AlphaRoute.HUB
              }
            _uiState.update {
              it.copy(
                route = nextRoute,
                session = stored,
                messages = if (hasVerifiedSnapshot) restoredHistory else emptyList(),
                hubBannerError =
                  if (hasVerifiedSnapshot) "Modo sin conexión temporal: algunas consultas requieren red."
                  else null,
                activationError =
                  if (!hasVerifiedSnapshot) (error.message ?: "No se pudo validar tu token.") else null,
              )
            }
          }
        },
      )
    }
  }

  private fun onHubEntered(session: SessionConfig) {
    if (session.voicePrefs.backgroundListeningConsent) {
      _effects.tryEmit(MobileUiEffect.SetBackgroundService(true))
    }
    if (startVoiceImmediately || autoListenPending) {
      autoListenPending = false
      _effects.tryEmit(MobileUiEffect.RequestMicAndStartVoice)
    }
  }

  fun onBiometricUnlockSuccess() {
    val current = _uiState.value.session
    _uiState.update { it.copy(route = AlphaRoute.HUB, biometricError = null) }
    onHubEntered(current)
  }

  fun onBiometricUnlockError(message: String) {
    _uiState.update { it.copy(biometricError = message) }
  }

  fun reportRecoveredCrash(message: String, stack: String) {
    val active = _uiState.value.session
    _uiState.update {
      it.copy(hubBannerError = "Recuperado tras cierre previo: ${message.take(140)}")
    }
    if (active.telemetryEnabled && active.hasToken) {
      viewModelScope.launch {
        gateway.reportTelemetryError(
          gatewayUrl = active.gatewayUrl,
          token = active.token,
          deviceId = active.deviceId,
          appVersion = appVersion,
          source = "android-crash-box",
          message = message,
          stack = stack,
        )
      }
    }
  }

  fun handleSharedContent(text: String?, attachment: PendingAttachment?) {
    if (attachment != null) {
      _uiState.update {
        it.copy(
          pendingAttachment = attachment,
          hubBannerSuccess = "Recibido: ${attachment.displayName}",
        )
      }
      if (!text.isNullOrBlank()) {
        _uiState.update { it.copy(composerText = text) }
      }
    } else if (!text.isNullOrBlank()) {
      val st = _uiState.value
      if (st.route == AlphaRoute.HUB) {
        sendMessage("Resume o ayúdame con esto que acabo de compartir:\n\n${text.trim()}")
      } else {
        _uiState.update { it.copy(composerText = text.trim()) }
      }
    }
  }

  fun resolveVoiceStageState(): VoiceStageState {
    if (pausedByExternalCall.value) return VoiceStageState.PAUSED_CALL
    if (isListeningVoice.value) return VoiceStageState.LISTENING
    if (_uiState.value.isSending) return VoiceStageState.THINKING
    if (speakingMessageId.value != null) return VoiceStageState.SPEAKING
    return VoiceStageState.IDLE
  }

  fun toggleVoiceChatMode() {
    val nextVoice = !_uiState.value.isVoiceMode
    if (!nextVoice) {
      continuousPausedByUser = true
      voice.stopListening()
    } else {
      continuousPausedByUser = false
    }
    _uiState.update { it.copy(isVoiceMode = nextVoice) }
  }

  fun handleOrbTapped() {
    voice.clearExternalPause()
    if (_uiState.value.isSending) return

    // Barge-in real: si Alpha está hablando, cortar al instante y pasar a escuchar.
    if (speakingMessageId.value != null) {
      continuousPausedByUser = false
      voice.stopSpeaking()
      _effects.tryEmit(MobileUiEffect.RequestMicAndStartVoice)
      return
    }

    if (isListeningVoice.value) {
      continuousPausedByUser = true
      voice.stopListening()
    } else {
      continuousPausedByUser = false
      _effects.tryEmit(MobileUiEffect.RequestMicAndStartVoice)
    }
  }

  fun previewToken(gatewayUrl: String, token: String) {
    val cleanToken = token.trim()
    if (cleanToken.isBlank()) {
      _uiState.update { it.copy(activationError = "Introduce primero un token Alpha.") }
      return
    }
    viewModelScope.launch {
      _uiState.update {
        it.copy(isVerifyingPreview = true, activationError = null, activationNotice = null)
      }
      val deviceId = _uiState.value.session.deviceId.ifBlank { storage.getOrCreateDeviceId() }
      val result = gateway.verifyToken(gatewayUrl, cleanToken, deviceId)
      result.fold(
        onSuccess = { snapshot ->
          val devicesInfo =
            snapshot.maxDevices?.let { max -> "${snapshot.devicesUsed}/$max dispositivos" }
              ?: "dispositivos ilimitados"
          _uiState.update {
            it.copy(
              isVerifyingPreview = false,
              previewPlan = snapshot,
              activationNotice = "Token válido: ${snapshot.planName} · $devicesInfo",
            )
          }
        },
        onFailure = { err ->
          _uiState.update {
            it.copy(
              isVerifyingPreview = false,
              previewPlan = null,
              activationError = err.message ?: "No se pudo comprobar el token.",
            )
          }
        },
      )
    }
  }

  fun activateDevice(
    username: String,
    email: String,
    token: String,
    gatewayUrl: String,
  ) {
    val cleanName = username.trim()
    val cleanEmail = email.trim()
    val cleanToken = token.trim()

    if (cleanName.isBlank()) {
      _uiState.update { it.copy(activationError = "Escribe tu nombre para personalizar a Alpha.") }
      return
    }
    if (cleanToken.isBlank()) {
      _uiState.update {
        it.copy(activationError = "Necesitas un token de acceso válido para activar Alpha en el móvil.")
      }
      return
    }

    viewModelScope.launch {
      _uiState.update {
        it.copy(isActivating = true, activationError = null, activationNotice = null)
      }
      val currentSession = _uiState.value.session
      val deviceId = currentSession.deviceId.ifBlank { storage.getOrCreateDeviceId() }
      val normalizedUrl = gatewayUrl.trim().ifBlank { currentSession.gatewayUrl }

      val result =
        gateway.redeemActivation(
          gatewayUrl = normalizedUrl,
          token = cleanToken,
          username = cleanName,
          email = cleanEmail,
          deviceId = deviceId,
          deviceName = deviceModelLabel,
        )

      result.fold(
        onSuccess = { snapshot ->
          val saved =
            currentSession.copy(
              gatewayUrl = normalizedUrl,
              token = cleanToken,
              username = cleanName,
              email = cleanEmail,
              deviceId = deviceId,
              planSnapshot = snapshot,
            )
          storage.save(saved)
          _uiState.update {
            it.copy(
              isActivating = false,
              route = AlphaRoute.HUB,
              isVoiceMode = true,
              session = saved,
              previewPlan = null,
              activationError = null,
              activationNotice = null,
              hubBannerError = null,
            )
          }
          onHubEntered(saved)
        },
        onFailure = { err ->
          _uiState.update {
            it.copy(
              isActivating = false,
              activationError = err.message ?: "No se pudo activar este dispositivo.",
            )
          }
        },
      )
    }
  }

  fun updateComposer(text: String) {
    _uiState.update { it.copy(composerText = text) }
  }

  fun setAttachment(attachment: PendingAttachment?, autoAskInVoice: Boolean = false) {
    _uiState.update { it.copy(pendingAttachment = attachment, hubBannerError = null) }
    if (attachment != null && autoAskInVoice && _uiState.value.isVoiceMode) {
      pendingShareVoiceStart = true
      val hint =
        if (attachment.isPdf) "He cargado el PDF. ¿Qué necesitas saber de él?"
        else "Tengo la imagen lista. Dime qué quieres revisar."
      _uiState.update { it.copy(liveSubtitleText = hint) }
      _effects.tryEmit(MobileUiEffect.RequestMicAndStartVoice)
    }
  }

  fun showHubError(message: String) {
    _uiState.update { it.copy(hubBannerError = message) }
  }

  fun showHubSuccess(message: String) {
    _uiState.update { it.copy(hubBannerSuccess = message) }
  }

  fun dismissHubBanners() {
    _uiState.update { it.copy(hubBannerError = null, hubBannerSuccess = null) }
  }

  fun setPendingCallConfirmation(call: PendingCallConfirmation?) {
    _uiState.update { it.copy(pendingCallConfirmation = call) }
  }

  fun updatePendingCallSim(simAccountId: String?, simLabel: String) {
    _uiState.update { st ->
      st.copy(
        pendingCallConfirmation =
          st.pendingCallConfirmation?.copy(
            selectedAccountHandleId = simAccountId,
            detectedSimLabel = simLabel,
            detectionSource = "Seleccionada manualmente",
          ),
      )
    }
  }

  fun sendMessage(overrideText: String? = null) {
    val state = _uiState.value
    val textToSend = (overrideText ?: state.composerText).trim()
    val attachment = state.pendingAttachment
    if ((textToSend.isBlank() && attachment == null) || state.isSending) return
    if (!state.session.hasToken) {
      _uiState.update {
        it.copy(route = AlphaRoute.ACTIVATION, activationError = "Activa un token para continuar.")
      }
      return
    }

    voice.stopSpeaking()
    val effectivePrompt =
      textToSend.ifBlank {
        if (attachment?.isPdf == true) "Resume brevemente este documento PDF."
        else "Analiza esta imagen de forma clara y útil."
      }

    val userMessage =
      ChatMessage(
        id = UUID.randomUUID().toString(),
        role = MessageRole.USER,
        text = effectivePrompt,
        timestampLabel = nowHourLabel(),
        attachedFileName = attachment?.displayName,
      )
    val assistantId = UUID.randomUUID().toString()
    val streamingPlaceholder =
      ChatMessage(
        id = assistantId,
        role = MessageRole.ASSISTANT,
        text = "",
        timestampLabel = nowHourLabel(),
      )

    val historyBeforeSend = state.messages
    _uiState.update {
      it.copy(
        messages = it.messages + userMessage + streamingPlaceholder,
        composerText = if (overrideText == null) "" else it.composerText,
        pendingAttachment = null,
        isSending = true,
        liveSubtitleText = "",
        hubBannerError = null,
        hubBannerSuccess = null,
      )
    }

    viewModelScope.launch {
      val activeSession = _uiState.value.session
      val systemPrompt =
        AlphaMobilePrompt.buildSystemInstruction(
          username = activeSession.username,
          planSnapshot = activeSession.planSnapshot,
          responseStyle = activeSession.voicePrefs.responseStyle,
        )
      val model = activeSession.planSnapshot?.preferredChatModel() ?: "gemini-2.5-flash"

      val shouldAutoSpeak =
        activeSession.voicePrefs.speakReplies || _uiState.value.isVoiceMode
      val useCloudHd =
        shouldAutoSpeak &&
          activeSession.voicePrefs.useCloudHdVoice &&
          (activeSession.planSnapshot?.supportsCloudHdTts() == true)

      val chunker = SentenceStreamChunker()

      val result =
        gateway.streamChat(
          gatewayUrl = activeSession.gatewayUrl,
          token = activeSession.token,
          deviceId = activeSession.deviceId,
          model = model,
          systemPrompt = systemPrompt,
          history = historyBeforeSend,
          userText = effectivePrompt,
          attachment = attachment,
          onPartialText = { partialRaw ->
            val visiblePreview = MobileActionTags.stripForStreamingPreview(partialRaw)
            _uiState.update { curr ->
              val updatedMsgs =
                curr.messages.map { m ->
                  if (m.id == assistantId) m.copy(text = visiblePreview) else m
                }
              curr.copy(messages = updatedMsgs, liveSubtitleText = visiblePreview)
            }
            if (shouldAutoSpeak && !useCloudHd) {
              val ready = chunker.drainCompletedSentences(visiblePreview)
              for (sentence in ready) {
                voice.enqueueStreamChunk(assistantId, sentence, activeSession.voicePrefs)
              }
            }
          },
        )

      result.fold(
        onSuccess = { reply ->
          val parsed = MobileActionTags.parseResponse(reply.text)
          val finalVisible = parsed.visibleText.ifBlank { reply.text.trim() }

          val updatedPlan =
            reply.remainingToday?.let { rem ->
              activeSession.planSnapshot?.copy(remainingToday = rem)
            } ?: activeSession.planSnapshot
          val updatedSession = activeSession.copy(planSnapshot = updatedPlan)
          storage.save(updatedSession)

          _uiState.update { curr ->
            val finalMsgs =
              curr.messages.map { m ->
                if (m.id == assistantId) {
                  m.copy(text = finalVisible, actions = parsed.actions)
                } else m
              }
            if (updatedSession.voicePrefs.saveHistoryLocally) {
              storage.saveHistory(finalMsgs)
            }
            curr.copy(
              isSending = false,
              session = updatedSession,
              messages = finalMsgs,
              liveSubtitleText = finalVisible,
            )
          }

          dispatchParsedMobileActions(parsed.actions)

          if (shouldAutoSpeak) {
            if (useCloudHd) {
              speakWithCloudHdOrFallback(assistantId, finalVisible, updatedSession)
            } else {
              val tail = chunker.drainRemaining(finalVisible)
              if (tail.isNotBlank()) {
                voice.enqueueStreamChunk(assistantId, tail, updatedSession.voicePrefs)
              }
            }
          }
        },
        onFailure = { err ->
          val gw = err as? GatewayException
          if (gw?.locksSession == true) {
            voice.stopSpeaking()
            val locked = storage.clearToken()
            _uiState.update {
              it.copy(
                isSending = false,
                route = AlphaRoute.ACTIVATION,
                session = locked,
                messages = emptyList(),
                liveSubtitleText = "",
                activationError = gw.message,
              )
            }
          } else {
            if (activeSession.telemetryEnabled && (gw == null || gw.statusCode >= 500)) {
              gateway.reportTelemetryError(
                gatewayUrl = activeSession.gatewayUrl,
                token = activeSession.token,
                deviceId = activeSession.deviceId,
                appVersion = appVersion,
                source = "android-chat",
                message = err.message ?: "Error desconocido en chat móvil",
                stack = err.stackTraceToString(),
              )
            }
            val errMsg = err.message ?: "No se pudo completar la respuesta."
            _uiState.update { curr ->
              val updatedMsgs =
                curr.messages.map { m ->
                  if (m.id == assistantId) m.copy(text = errMsg, isError = true) else m
                }
              curr.copy(
                isSending = false,
                messages = updatedMsgs,
                liveSubtitleText = errMsg,
              )
            }
          }
        },
      )
    }
  }

  private suspend fun speakWithCloudHdOrFallback(
    messageId: String,
    visibleText: String,
    session: SessionConfig,
  ) {
    val cleanForSpeech = SpeechSanitizer.sanitizeTextForSpeech(visibleText, session.voicePrefs)
    if (cleanForSpeech.isBlank()) return
    val hdResult =
      gateway.synthesizeCloudTts(
        gatewayUrl = session.gatewayUrl,
        token = session.token,
        deviceId = session.deviceId,
        text = cleanForSpeech,
        voiceName = session.voicePrefs.cloudHdVoiceName,
      )
    hdResult.fold(
      onSuccess = { audio ->
        voice.speakCloudPcm(messageId, audio.pcmBytes, audio.sampleRateHz)
      },
      onFailure = {
        voice.speak(messageId, visibleText, session.voicePrefs, flush = true)
      },
    )
  }

  private fun dispatchParsedMobileActions(actions: List<MobileActionItem>) {
    for (act in actions) {
      when (act) {
        is MobileActionItem.CallAction -> _effects.tryEmit(MobileUiEffect.ResolveCallAction(act))
        is MobileActionItem.ReminderAction -> _effects.tryEmit(MobileUiEffect.ScheduleReminder(act))
        else -> Unit // WhatsApp / Calendar se muestran en botones interactivos de confirmación.
      }
    }
  }

  fun toggleSpeakMessage(message: ChatMessage) {
    if (speakingMessageId.value == message.id) {
      voice.stopSpeaking()
    } else {
      val s = _uiState.value.session
      if (s.voicePrefs.useCloudHdVoice && s.planSnapshot?.supportsCloudHdTts() == true) {
        viewModelScope.launch { speakWithCloudHdOrFallback(message.id, message.text, s) }
      } else {
        voice.speak(message.id, message.text, s.voicePrefs, flush = true)
      }
    }
  }

  fun stopSpeaking() {
    continuousPausedByUser = true
    voice.stopSpeaking()
  }

  fun startDictation(autoSendFromVoiceMode: Boolean = _uiState.value.isVoiceMode) {
    voice.startListening(
      onResult = { spoken ->
        if (autoSendFromVoiceMode || pendingShareVoiceStart) {
          pendingShareVoiceStart = false
          sendMessage(spoken)
        } else {
          _uiState.update { current ->
            val merged =
              if (current.composerText.isBlank()) spoken
              else "${current.composerText.trimEnd()} $spoken"
            current.copy(composerText = merged, hubBannerError = null)
          }
        }
      },
      onError = { msg ->
        pendingShareVoiceStart = false
        _uiState.update { it.copy(hubBannerError = msg) }
      },
    )
  }

  fun stopDictation() {
    continuousPausedByUser = true
    voice.stopListening()
  }

  fun setControlSheetVisible(visible: Boolean) {
    _uiState.update { it.copy(showControlSheet = visible) }
  }

  fun updateVoicePreferences(transform: (VoicePreferences) -> VoicePreferences) {
    val current = _uiState.value.session
    val prevPrefs = current.voicePrefs
    val nextPrefs = transform(prevPrefs)
    if (!nextPrefs.speakReplies && !_uiState.value.isVoiceMode) {
      voice.stopSpeaking()
    }
    if (!nextPrefs.saveHistoryLocally) {
      storage.clearHistory()
    } else if (_uiState.value.messages.isNotEmpty()) {
      storage.saveHistory(_uiState.value.messages)
    }
    if (prevPrefs.backgroundListeningConsent != nextPrefs.backgroundListeningConsent) {
      _effects.tryEmit(MobileUiEffect.SetBackgroundService(nextPrefs.backgroundListeningConsent))
    }
    val nextSession = current.copy(voicePrefs = nextPrefs)
    storage.save(nextSession)
    _uiState.update { it.copy(session = nextSession) }
  }

  fun setTelemetryEnabled(enabled: Boolean) {
    val next = _uiState.value.session.copy(telemetryEnabled = enabled)
    storage.save(next)
    _uiState.update { it.copy(session = next) }
  }

  fun clearConversation() {
    voice.stopSpeaking()
    storage.clearHistory()
    _uiState.update {
      it.copy(
        messages = emptyList(),
        liveSubtitleText = "",
        pendingCallConfirmation = null,
        hubBannerSuccess = "Conversación limpiada de este teléfono.",
        showControlSheet = false,
      )
    }
  }

  fun refreshPlanStatus() {
    val current = _uiState.value.session
    if (!current.hasToken) return
    viewModelScope.launch {
      val result = gateway.verifyToken(current.gatewayUrl, current.token, current.deviceId)
      result.fold(
        onSuccess = { snapshot ->
          val updated = current.copy(planSnapshot = snapshot)
          storage.save(updated)
          _uiState.update {
            it.copy(
              session = updated,
              hubBannerSuccess = "Licencia actualizada (${snapshot.planName}).",
            )
          }
        },
        onFailure = { err ->
          val gw = err as? GatewayException
          if (gw?.locksSession == true) {
            voice.stopSpeaking()
            val locked = storage.clearToken()
            _uiState.update {
              it.copy(
                route = AlphaRoute.ACTIVATION,
                session = locked,
                showControlSheet = false,
                activationError = gw.message,
              )
            }
          } else {
            _uiState.update { it.copy(hubBannerError = err.message ?: "No se pudo actualizar estado.") }
          }
        },
      )
    }
  }

  fun unlinkThisDevice() {
    executeSelfRevokeOrUnlink(revokeWholeToken = false)
  }

  fun triggerEmergencyKillSwitch() {
    executeSelfRevokeOrUnlink(revokeWholeToken = true)
  }

  private fun executeSelfRevokeOrUnlink(revokeWholeToken: Boolean) {
    val current = _uiState.value.session
    continuousPausedByUser = true
    voice.stopSpeaking()
    voice.stopListening()
    _effects.tryEmit(MobileUiEffect.SetBackgroundService(false))

    viewModelScope.launch {
      _uiState.update { it.copy(emergencyBusy = true) }

      val remoteResult =
        if (current.hasToken) {
          gateway.selfRevoke(
            gatewayUrl = current.gatewayUrl,
            token = current.token,
            deviceId = current.deviceId,
            deviceOnly = !revokeWholeToken,
          )
        } else {
          Result.failure(IllegalStateException("Sin token"))
        }

      val wiped = storage.clearToken()
      val feedback =
        remoteResult.fold(
          onSuccess = { outcome ->
            when {
              outcome.revoked ->
                "Modo de emergencia ejecutado: sesión bloqueada en este móvil y token revocado en Alpha Cloud Gateway."
              outcome.deviceUnlinked ->
                "Dispositivo desvinculado del Gateway y sesión eliminada de este teléfono."
              !outcome.reason.isNullOrBlank() ->
                "Sesión bloqueada en este teléfono. Nota del Gateway: ${outcome.reason}"
              else ->
                "Sesión y token eliminados de este teléfono."
            }
          },
          onFailure = { err ->
            "Sesión y token borrados de este teléfono. No se pudo confirmar con el Gateway (${err.message ?: "sin conexión"})."
          },
        )

      _uiState.update {
        it.copy(
          emergencyBusy = false,
          route = AlphaRoute.ACTIVATION,
          session = wiped,
          messages = emptyList(),
          liveSubtitleText = "",
          pendingAttachment = null,
          pendingCallConfirmation = null,
          showControlSheet = false,
          activationError = null,
          activationNotice = feedback,
        )
      }
    }
  }

  override fun onCleared() {
    voice.release()
    super.onCleared()
  }

  private fun nowHourLabel(): String =
    SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date())

  class Factory(
    private val storage: SessionStorage,
    private val gateway: GatewayService,
    private val voice: VoiceController,
    private val deviceModelLabel: String,
    private val appVersion: String,
    private val startVoiceImmediately: Boolean,
  ) : ViewModelProvider.Factory {
    @Suppress("UNCHECKED_CAST")
    override fun <T : ViewModel> create(modelClass: Class<T>): T {
      return AlphaAppViewModel(
        storage = storage,
        gateway = gateway,
        voice = voice,
        deviceModelLabel = deviceModelLabel,
        appVersion = appVersion,
        startVoiceImmediately = startVoiceImmediately,
      ) as T
    }
  }
}

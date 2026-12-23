package com.alphagenesis.mobile.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.alphagenesis.mobile.core.AlphaMobilePrompt
import com.alphagenesis.mobile.core.ChatMessage
import com.alphagenesis.mobile.core.CloudPlanSnapshot
import com.alphagenesis.mobile.core.MessageRole
import com.alphagenesis.mobile.core.PendingImageAttachment
import com.alphagenesis.mobile.core.SessionConfig
import com.alphagenesis.mobile.core.VoicePreferences
import com.alphagenesis.mobile.media.NoopVoiceController
import com.alphagenesis.mobile.media.VoiceController
import com.alphagenesis.mobile.network.GatewayException
import com.alphagenesis.mobile.network.GatewayService
import com.alphagenesis.mobile.security.SessionStorage
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

enum class AlphaRoute {
  SPLASH,
  ACTIVATION,
  HUB,
}

data class AlphaUiState(
  val route: AlphaRoute = AlphaRoute.SPLASH,
  val splashProgress: Float = 0.16f,
  val splashStatus: String = "Germinando núcleo móvil...",
  val session: SessionConfig,
  val previewPlan: CloudPlanSnapshot? = null,
  val isActivating: Boolean = false,
  val isVerifyingPreview: Boolean = false,
  val activationError: String? = null,
  val activationNotice: String? = null,
  val messages: List<ChatMessage> = emptyList(),
  val composerText: String = "",
  val pendingAttachment: PendingImageAttachment? = null,
  val isSending: Boolean = false,
  val hubBannerError: String? = null,
  val hubBannerSuccess: String? = null,
  val showControlSheet: Boolean = false,
  val emergencyBusy: Boolean = false,
  val emergencyResultMessage: String? = null,
)

class AlphaAppViewModel(
  private val storage: SessionStorage,
  private val gateway: GatewayService,
  private val voice: VoiceController = NoopVoiceController(),
  private val deviceModelLabel: String = "Android Mobile",
  private val appVersion: String = "0.1.0-mobile",
  private val splashDelayMs: Long = 1350L,
) : ViewModel() {

  private val initialSession = storage.load()

  private val _uiState =
    MutableStateFlow(
      AlphaUiState(
        session = initialSession,
      )
    )
  val uiState: StateFlow<AlphaUiState> = _uiState.asStateFlow()

  val speakingMessageId: StateFlow<String?> = voice.speakingMessageId
  val isListeningVoice: StateFlow<Boolean> = voice.isListening

  init {
    bootstrapSession()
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
      if (splashDelayMs > 0) delay(splashDelayMs / 2)

      if (!stored.hasToken) {
        _uiState.update {
          it.copy(
            splashProgress = 1f,
            splashStatus = "Activación requerida",
          )
        }
        if (splashDelayMs > 0) delay(splashDelayMs / 3)
        _uiState.update {
          it.copy(
            route = AlphaRoute.ACTIVATION,
            session = stored,
          )
        }
        return@launch
      }

      _uiState.update {
        it.copy(
          splashProgress = 0.72f,
          splashStatus = "Verificando licencia en Gateway...",
        )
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
          _uiState.update {
            it.copy(
              route = AlphaRoute.HUB,
              splashProgress = 1f,
              session = updated,
            )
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
                activationError = gw.message,
              )
            }
          } else {
            // Sin conexión temporal: si ya tiene licencia previamente verificada en Keystore, permite entrar y re-verifica luego.
            val hasVerifiedSnapshot = stored.planSnapshot != null
            _uiState.update {
              it.copy(
                route = if (hasVerifiedSnapshot) AlphaRoute.HUB else AlphaRoute.ACTIVATION,
                session = stored,
                hubBannerError =
                  if (hasVerifiedSnapshot) {
                    "Modo sin conexión temporal: algunas consultas requieren red."
                  } else null,
                activationError =
                  if (!hasVerifiedSnapshot) (error.message ?: "No se pudo validar tu token.") else null,
              )
            }
          }
        },
      )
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
        it.copy(
          isVerifyingPreview = true,
          activationError = null,
          activationNotice = null,
        )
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
        it.copy(
          isActivating = true,
          activationError = null,
          activationNotice = null,
        )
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
              session = saved,
              previewPlan = null,
              activationError = null,
              activationNotice = null,
              hubBannerError = null,
            )
          }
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

  fun setAttachment(attachment: PendingImageAttachment?) {
    _uiState.update { it.copy(pendingAttachment = attachment, hubBannerError = null) }
  }

  fun showHubError(message: String) {
    _uiState.update { it.copy(hubBannerError = message) }
  }

  fun dismissHubBanners() {
    _uiState.update {
      it.copy(hubBannerError = null, hubBannerSuccess = null, emergencyResultMessage = null)
    }
  }

  fun sendMessage(overrideText: String? = null) {
    val state = _uiState.value
    val textToSend = (overrideText ?: state.composerText).trim()
    val attachment = state.pendingAttachment
    if ((textToSend.isBlank() && attachment == null) || state.isSending) return
    if (!state.session.hasToken) {
      _uiState.update { it.copy(route = AlphaRoute.ACTIVATION, activationError = "Activa un token para continuar.") }
      return
    }

    val effectivePrompt = textToSend.ifBlank { "Analiza esta imagen de forma clara y útil." }
    val userMessage =
      ChatMessage(
        id = UUID.randomUUID().toString(),
        role = MessageRole.USER,
        text = effectivePrompt,
        timestampLabel = nowHourLabel(),
        attachedImageName = attachment?.displayName,
      )

    val historyBeforeSend = state.messages
    _uiState.update {
      it.copy(
        messages = it.messages + userMessage,
        composerText = if (overrideText == null) "" else it.composerText,
        pendingAttachment = null,
        isSending = true,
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

      val result =
        gateway.sendChat(
          gatewayUrl = activeSession.gatewayUrl,
          token = activeSession.token,
          deviceId = activeSession.deviceId,
          model = model,
          systemPrompt = systemPrompt,
          history = historyBeforeSend,
          userText = effectivePrompt,
          attachment = attachment,
        )

      result.fold(
        onSuccess = { reply ->
          val assistantMsg =
            ChatMessage(
              id = UUID.randomUUID().toString(),
              role = MessageRole.ASSISTANT,
              text = reply.text,
              timestampLabel = nowHourLabel(),
            )
          val updatedPlan =
            reply.remainingToday?.let { rem ->
              activeSession.planSnapshot?.copy(remainingToday = rem)
            } ?: activeSession.planSnapshot
          val updatedSession = activeSession.copy(planSnapshot = updatedPlan)
          storage.save(updatedSession)

          _uiState.update {
            it.copy(
              isSending = false,
              session = updatedSession,
              messages = it.messages + assistantMsg,
            )
          }

          if (updatedSession.voicePrefs.speakReplies) {
            voice.speak(assistantMsg.id, assistantMsg.text, updatedSession.voicePrefs)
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
            val noticeMsg =
              ChatMessage(
                id = UUID.randomUUID().toString(),
                role = MessageRole.ASSISTANT,
                text = err.message ?: "No se pudo completar la respuesta.",
                timestampLabel = nowHourLabel(),
                isError = true,
              )
            _uiState.update {
              it.copy(
                isSending = false,
                messages = it.messages + noticeMsg,
              )
            }
          }
        },
      )
    }
  }

  fun toggleSpeakMessage(message: ChatMessage) {
    if (speakingMessageId.value == message.id) {
      voice.stopSpeaking()
    } else {
      voice.speak(message.id, message.text, _uiState.value.session.voicePrefs)
    }
  }

  fun stopSpeaking() {
    voice.stopSpeaking()
  }

  fun startDictation() {
    voice.startListening(
      onResult = { spoken ->
        _uiState.update { current ->
          val merged =
            if (current.composerText.isBlank()) spoken
            else "${current.composerText.trimEnd()} $spoken"
          current.copy(composerText = merged, hubBannerError = null)
        }
      },
      onError = { msg ->
        _uiState.update { it.copy(hubBannerError = msg) }
      },
    )
  }

  fun stopDictation() {
    voice.stopListening()
  }

  fun setControlSheetVisible(visible: Boolean) {
    _uiState.update {
      it.copy(
        showControlSheet = visible,
        emergencyResultMessage = if (!visible) null else it.emergencyResultMessage,
      )
    }
  }

  fun updateVoicePreferences(transform: (VoicePreferences) -> VoicePreferences) {
    val current = _uiState.value.session
    val nextPrefs = transform(current.voicePrefs)
    if (!nextPrefs.speakReplies) {
      voice.stopSpeaking()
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
    _uiState.update {
      it.copy(
        messages = emptyList(),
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
    voice.stopSpeaking()
    voice.stopListening()
    viewModelScope.launch {
      _uiState.update { it.copy(emergencyBusy = true, emergencyResultMessage = null) }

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
          pendingAttachment = null,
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
  ) : ViewModelProvider.Factory {
    @Suppress("UNCHECKED_CAST")
    override fun <T : ViewModel> create(modelClass: Class<T>): T {
      return AlphaAppViewModel(
        storage = storage,
        gateway = gateway,
        voice = voice,
        deviceModelLabel = deviceModelLabel,
        appVersion = appVersion,
      ) as T
    }
  }
}

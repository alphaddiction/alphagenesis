package com.alphagenesis.mobile.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.alphagenesis.mobile.core.AffectiveSafetyPatterns
import com.alphagenesis.mobile.core.AffectiveSessionTracker
import com.alphagenesis.mobile.core.AffectiveTurnInput
import com.alphagenesis.mobile.core.AlphaMobilePrompt
import com.alphagenesis.mobile.core.ExplicitConversationContext
import com.alphagenesis.mobile.core.ChatMessage
import com.alphagenesis.mobile.core.CloudPlanSnapshot
import com.alphagenesis.mobile.core.LocalVoiceCommand
import com.alphagenesis.mobile.core.LocalVoiceCommandRouter
import com.alphagenesis.mobile.core.MessageRole
import com.alphagenesis.mobile.core.MobileActionItem
import com.alphagenesis.mobile.core.MobileActionTags
import com.alphagenesis.mobile.core.PcBridgeStatus
import com.alphagenesis.mobile.core.PcRemoteApproval
import com.alphagenesis.mobile.core.PcRemoteCreatedFile
import com.alphagenesis.mobile.core.PcRemoteFile
import com.alphagenesis.mobile.core.PendingAttachment
import com.alphagenesis.mobile.core.PendingCallConfirmation
import com.alphagenesis.mobile.core.PendingCallVoiceReply
import com.alphagenesis.mobile.core.SentenceStreamChunker
import com.alphagenesis.mobile.core.SessionConfig
import com.alphagenesis.mobile.core.SharedMemoryItem
import com.alphagenesis.mobile.core.SpanishPhoneNumberParser
import com.alphagenesis.mobile.core.SpeechSanitizer
import com.alphagenesis.mobile.core.VoicePreferences
import com.alphagenesis.mobile.core.VoiceProsodySignals
import com.alphagenesis.mobile.core.VoiceStageState
import com.alphagenesis.mobile.core.WakeWordHelper
import com.alphagenesis.mobile.core.WakeWordMatch
import com.alphagenesis.mobile.media.NoopVoiceController
import com.alphagenesis.mobile.media.VoiceController
import com.alphagenesis.mobile.network.GatewayException
import com.alphagenesis.mobile.network.GatewayService
import com.alphagenesis.mobile.security.SessionStorage
import com.alphagenesis.mobile.service.AlphaBackgroundBridge
import com.alphagenesis.mobile.service.BackgroundServiceCommand
import com.alphagenesis.mobile.update.InstallLaunchOutcome
import com.alphagenesis.mobile.update.NoopUpdateController
import com.alphagenesis.mobile.update.ReleaseUpdateInfo
import com.alphagenesis.mobile.update.UpdateCheckOutcome
import com.alphagenesis.mobile.update.UpdateController
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID
import kotlinx.coroutines.Job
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
  data class PlaceCallDirect(val phoneNumber: String, val accountHandleId: String?) : MobileUiEffect
  data class OpenSaveContact(val phoneNumber: String, val suggestedName: String? = null) : MobileUiEffect
  data class LookupUpdatedPhoneNumber(val phoneNumber: String) : MobileUiEffect
  data class ScheduleReminder(val action: MobileActionItem.ReminderAction) : MobileUiEffect
  data class SetBackgroundService(val enabled: Boolean) : MobileUiEffect
  data class OpenLocalDocument(val filePath: String, val mimeType: String) : MobileUiEffect
  data class ShareLocalDocument(val filePath: String, val mimeType: String, val title: String) : MobileUiEffect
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
  val currentAppVersion: String = "0.4.0",
  val availableUpdate: ReleaseUpdateInfo? = null,
  val updateBusy: Boolean = false,
  val updateDownloadProgress: Int? = null,
  val updateStatusMessage: String? = null,
  val sharedMemories: List<SharedMemoryItem> = emptyList(),
  val sharedMemoryBusy: Boolean = false,
  val isBatteryOptimizationExempt: Boolean = false,
  val pcBridgeStatus: PcBridgeStatus = PcBridgeStatus(),
  val pcBridgeBusy: Boolean = false,
  val pcBridgeStatusBusy: Boolean = false,
  val pendingPcApproval: PcRemoteApproval? = null,
  val showPcSheet: Boolean = false,
  val pcRemoteStatusNote: String? = null,
  val showMeetingsBriefingSheet: Boolean = false,
  val meetingsSheetTab: Int = 0,
  val activeMeetingTitle: String = "",
  val meetingNotes: List<String> = emptyList(),
  val meetingDraftNote: String = "",
  val meetingVoiceCapturing: Boolean = false,
  val dailyBriefingSpeakAloud: Boolean = true,
  val dailyBriefingTimeHHmm: String = "08:30",
  val postCallDurationSeconds: Int? = null,
)

class AlphaAppViewModel(
  private val storage: SessionStorage,
  private val gateway: GatewayService,
  private val voice: VoiceController = NoopVoiceController(),
  private val updater: UpdateController = NoopUpdateController(),
  private val deviceModelLabel: String = "Android Mobile",
  private val appVersion: String = "0.4.0",
  private val splashDelayMs: Long = 1200L,
  private val startVoiceImmediately: Boolean = false,
  private val pcDocsCacheDir: File? = null,
) : ViewModel() {

  private val initialSession = storage.load()
  private val initialMemories =
    if (initialSession.voicePrefs.sharedMemorySyncEnabled) storage.loadSharedMemories() else emptyList()

  private val _uiState =
    MutableStateFlow(
      AlphaUiState(
        session = initialSession,
        currentAppVersion = appVersion,
        sharedMemories = initialMemories,
      ),
    )
  val uiState: StateFlow<AlphaUiState> = _uiState.asStateFlow()

  private val _effects = MutableSharedFlow<MobileUiEffect>(extraBufferCapacity = 16)
  val effects: SharedFlow<MobileUiEffect> = _effects.asSharedFlow()

  val speakingMessageId: StateFlow<String?> = voice.speakingMessageId
  val isListeningVoice: StateFlow<Boolean> = voice.isListening
  val pausedByExternalCall: StateFlow<Boolean> = voice.pausedByExternalCall

  private var autoListenPending = false
  private var continuousPausedByUser = false
  private var pendingShareVoiceStart = false
  private var isAppInForeground = true
  private var hasMicPermission = false
  private var awaitingWakeFollowUp = false
  private var awaitingCallVoiceConfirm = false
  private var capturingMeetingVoiceNote = false
  private val affectiveTracker = AffectiveSessionTracker()
  private var recentGatewayErrorsCount = 0
  private var foregroundSilenceRetries = 0
  private var backgroundConsecutiveErrors = 0
  private var backgroundReArmJob: Job? = null
  private var startupUpdateChecked = false
  private var postCallAutoDismissJob: Job? = null

  init {
    bootstrapSession()
    observeVoiceLoopAndBackground()
  }

  fun setAppRuntimeState(
    inForeground: Boolean,
    micGranted: Boolean,
    batteryExempt: Boolean = _uiState.value.isBatteryOptimizationExempt,
  ) {
    val wasForeground = isAppInForeground
    isAppInForeground = inForeground
    hasMicPermission = micGranted
    if (_uiState.value.isBatteryOptimizationExempt != batteryExempt) {
      _uiState.update { it.copy(isBatteryOptimizationExempt = batteryExempt) }
    }
    if (wasForeground && !inForeground) {
      if (shouldKeepBackgroundListening() && !isListeningVoice.value) {
        scheduleReArmListening(delayMs = 300L, autoSend = true)
      }
    } else if (!wasForeground && inForeground) {
      awaitingWakeFollowUp = false
      backgroundConsecutiveErrors = 0
    }
  }

  private fun shouldKeepBackgroundListening(): Boolean {
    val st = _uiState.value
    return st.route == AlphaRoute.HUB &&
      st.session.voicePrefs.backgroundListeningConsent &&
      AlphaBackgroundBridge.serviceRunning.value &&
      !AlphaBackgroundBridge.isPaused.value &&
      !continuousPausedByUser &&
      !voice.pausedByExternalCall.value &&
      (st.pendingCallConfirmation == null || awaitingCallVoiceConfirm) &&
      !st.isSending &&
      speakingMessageId.value == null &&
      hasMicPermission
  }

  private fun scheduleReArmListening(delayMs: Long, autoSend: Boolean) {
    backgroundReArmJob?.cancel()
    backgroundReArmJob =
      viewModelScope.launch {
        delay(delayMs)
        val st = _uiState.value
        val allowCallVoiceLoop = st.pendingCallConfirmation != null && awaitingCallVoiceConfirm
        val allowContinue =
          st.route == AlphaRoute.HUB &&
            !continuousPausedByUser &&
            !voice.pausedByExternalCall.value &&
            (st.pendingCallConfirmation == null || allowCallVoiceLoop) &&
            !st.isSending &&
            speakingMessageId.value == null &&
            !isListeningVoice.value &&
            (
              (!isAppInForeground && shouldKeepBackgroundListening()) ||
                (isAppInForeground && (allowCallVoiceLoop || (st.isVoiceMode && st.session.voicePrefs.continuousLoop)))
              )
        if (!allowContinue) return@launch
        if (hasMicPermission) {
          startDictation(autoSendFromVoiceMode = autoSend, resetSilenceRetries = false)
        } else if (isAppInForeground) {
          _effects.tryEmit(MobileUiEffect.RequestMicAndStartVoice)
        }
      }
  }

  private fun observeVoiceLoopAndBackground() {
    viewModelScope.launch {
      voice.speechTurnCompleted.collect {
        delay(240L)
        val st = _uiState.value
        val allowCallVoiceLoop = st.pendingCallConfirmation != null && awaitingCallVoiceConfirm
        val backgroundLoopReady = !isAppInForeground && shouldKeepBackgroundListening()
        val foregroundLoopReady =
          isAppInForeground &&
            st.route == AlphaRoute.HUB &&
            !continuousPausedByUser &&
            !voice.pausedByExternalCall.value &&
            speakingMessageId.value == null &&
            !st.isSending &&
            (
              allowCallVoiceLoop ||
                (st.isVoiceMode && st.session.voicePrefs.continuousLoop && st.pendingCallConfirmation == null)
              )

        if (backgroundLoopReady) {
          startDictation(autoSendFromVoiceMode = true, resetSilenceRetries = true)
        } else if (foregroundLoopReady) {
          if (hasMicPermission) {
            startDictation(autoSendFromVoiceMode = true, resetSilenceRetries = true)
          } else {
            _effects.tryEmit(MobileUiEffect.RequestMicAndStartVoice)
          }
        }
      }
    }

    viewModelScope.launch {
      AlphaBackgroundBridge.commands.collect { cmd ->
        when (cmd) {
          BackgroundServiceCommand.Stop -> {
            backgroundReArmJob?.cancel()
            continuousPausedByUser = true
            awaitingWakeFollowUp = false
            voice.stopListening()
            voice.stopSpeaking()
            updateVoicePreferences { it.copy(backgroundListeningConsent = false) }
          }
          BackgroundServiceCommand.TogglePause -> {
            val pausedNow = AlphaBackgroundBridge.isPaused.value
            if (pausedNow) {
              backgroundReArmJob?.cancel()
              continuousPausedByUser = true
              awaitingWakeFollowUp = false
              voice.stopListening()
              voice.stopSpeaking()
            } else {
              continuousPausedByUser = false
              voice.clearExternalPause()
              if (hasMicPermission) {
                scheduleReArmListening(delayMs = 200L, autoSend = true)
              } else {
                _effects.tryEmit(MobileUiEffect.RequestMicAndStartVoice)
              }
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
    syncCloudSttConfig(session)
    if (session.voicePrefs.backgroundListeningConsent) {
      _effects.tryEmit(MobileUiEffect.SetBackgroundService(true))
    }
    if (!startupUpdateChecked) {
      startupUpdateChecked = true
      checkAppUpdate(silent = true)
    }
    if (session.voicePrefs.sharedMemorySyncEnabled) {
      syncSharedMemories(silent = true)
    }
    refreshPcBridgeStatus(silent = true)
    if (startVoiceImmediately || autoListenPending) {
      autoListenPending = false
      _effects.tryEmit(MobileUiEffect.RequestMicAndStartVoice)
    }
  }

  fun syncSharedMemories(silent: Boolean = false) {
    val active = _uiState.value.session
    if (!active.hasToken || !active.voicePrefs.sharedMemorySyncEnabled) return
    viewModelScope.launch {
      if (!silent) _uiState.update { it.copy(sharedMemoryBusy = true) }
      val res = gateway.fetchSharedMemories(active.gatewayUrl, active.token, active.deviceId)
      res.fold(
        onSuccess = { remoteItems ->
          storage.saveSharedMemories(remoteItems)
          _uiState.update {
            it.copy(
              sharedMemories = remoteItems,
              sharedMemoryBusy = false,
              hubBannerSuccess = if (silent) it.hubBannerSuccess else "Memoria sincronizada (${remoteItems.size} recuerdos).",
            )
          }
          syncCloudSttConfig()
        },
        onFailure = { err ->
          _uiState.update {
            it.copy(
              sharedMemoryBusy = false,
              hubBannerError = if (silent) it.hubBannerError else (err.message ?: "No se pudo sincronizar la memoria."),
            )
          }
        },
      )
    }
  }

  fun deleteSharedMemoryItem(memoryId: String) {
    val active = _uiState.value.session
    val prev = _uiState.value.sharedMemories
    val optimistic = prev.filterNot { it.id == memoryId }
    storage.saveSharedMemories(optimistic)
    _uiState.update { it.copy(sharedMemories = optimistic) }

    if (!active.hasToken) return
    viewModelScope.launch {
      gateway.deleteSharedMemory(active.gatewayUrl, active.token, active.deviceId, memoryId)
        .onSuccess { synced ->
          storage.saveSharedMemories(synced)
          _uiState.update { it.copy(sharedMemories = synced) }
        }
    }
  }

  fun clearAllSharedMemories() {
    val active = _uiState.value.session
    storage.clearSharedMemories()
    _uiState.update {
      it.copy(
        sharedMemories = emptyList(),
        hubBannerSuccess = "Recuerdos compartidos eliminados.",
      )
    }
    if (!active.hasToken) return
    viewModelScope.launch {
      gateway.deleteSharedMemory(active.gatewayUrl, active.token, active.deviceId, memoryId = null)
    }
  }

  fun checkAppUpdate(silent: Boolean = false) {
    if (_uiState.value.updateBusy) return
    viewModelScope.launch {
      _uiState.update {
        it.copy(
          updateBusy = !silent,
          updateStatusMessage = if (silent) it.updateStatusMessage else "Buscando nueva versión...",
        )
      }
      val res = updater.checkLatest(appVersion)
      res.fold(
        onSuccess = { outcome ->
          when (outcome) {
            is UpdateCheckOutcome.Available -> {
              _uiState.update {
                it.copy(
                  updateBusy = false,
                  availableUpdate = outcome.info,
                  updateStatusMessage =
                    "Disponible v${outcome.info.versionName} (${formatApkSize(outcome.info.sizeBytes)})",
                )
              }
            }
            is UpdateCheckOutcome.UpToDate -> {
              _uiState.update {
                it.copy(
                  updateBusy = false,
                  availableUpdate = null,
                  updateStatusMessage =
                    if (silent) it.updateStatusMessage
                    else "Tienes la última versión (v${outcome.currentVersion}).",
                )
              }
            }
          }
        },
        onFailure = { err ->
          _uiState.update {
            it.copy(
              updateBusy = false,
              updateStatusMessage =
                if (silent) it.updateStatusMessage
                else (err.message ?: "No se pudo comprobar actualizaciones."),
            )
          }
        },
      )
    }
  }

  fun installAvailableUpdate() {
    val target = _uiState.value.availableUpdate ?: return
    if (_uiState.value.updateBusy) return
    viewModelScope.launch {
      _uiState.update {
        it.copy(
          updateBusy = true,
          updateDownloadProgress = 0,
          updateStatusMessage = "Descargando Alpha v${target.versionName}...",
        )
      }
      val res =
        updater.downloadAndInstall(target) { pct ->
          _uiState.update { it.copy(updateDownloadProgress = pct) }
        }
      res.fold(
        onSuccess = { launch ->
          when (launch) {
            InstallLaunchOutcome.InstallerOpened -> {
              _uiState.update {
                it.copy(
                  updateBusy = false,
                  updateDownloadProgress = null,
                  updateStatusMessage = "Instalador abierto: acepta Actualizar para conservar tus datos.",
                )
              }
            }
            InstallLaunchOutcome.NeedsInstallPermissionSetting -> {
              _uiState.update {
                it.copy(
                  updateBusy = false,
                  updateDownloadProgress = null,
                  updateStatusMessage =
                    "Activa 'Permitir de esta fuente' en Ajustes y vuelve a pulsar Instalar v${target.versionName}.",
                )
              }
            }
          }
        },
        onFailure = { err ->
          _uiState.update {
            it.copy(
              updateBusy = false,
              updateDownloadProgress = null,
              updateStatusMessage = err.message ?: "Error al descargar la actualización.",
            )
          }
        },
      )
    }
  }

  fun dismissUpdateBanner() {
    _uiState.update { it.copy(availableUpdate = null) }
  }

  private fun formatApkSize(bytes: Long): String {
    if (bytes <= 0L) return "APK"
    val mb = bytes.toDouble() / (1024.0 * 1024.0)
    return String.format(Locale.US, "%.1f MB", mb)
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
          deviceName = deviceModelLabel,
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
    if (call == null) awaitingCallVoiceConfirm = false
    _uiState.update { it.copy(pendingCallConfirmation = call) }
  }

  fun presentCallConfirmationAndSpeak(call: PendingCallConfirmation) {
    awaitingCallVoiceConfirm = true
    continuousPausedByUser = false
    val st = _uiState.value
    val spokenNumber = SpanishPhoneNumberParser.formatForSpeech(call.phoneNumber)
    val promptLine =
      if (!call.isSavedContact) {
        "El número $spokenNumber no está guardado en tu agenda ni cuentas. ¿Llamo por ${call.detectedSimLabel}, quieres guardarlo en contactos o cancelas?"
      } else {
        "Ese número está guardado como ${call.displayName}. ¿Llamo por ${call.detectedSimLabel}?"
      }
    _uiState.update {
      it.copy(
        pendingCallConfirmation = call,
        liveSubtitleText = promptLine,
        hubBannerError = null,
      )
    }
    voice.speak(
      messageId = "call-confirm-${System.nanoTime()}",
      rawText = promptLine,
      prefs = st.session.voicePrefs,
      flush = true,
    )
  }

  fun announceDirectSavedCall(call: PendingCallConfirmation) {
    awaitingCallVoiceConfirm = false
    val st = _uiState.value
    val line = "Ese número está guardado como ${call.displayName}. Llamando por ${call.detectedSimLabel}."
    _uiState.update {
      it.copy(
        pendingCallConfirmation = null,
        liveSubtitleText = line,
        hubBannerSuccess = line,
      )
    }
    voice.speak(
      messageId = "call-direct-${System.nanoTime()}",
      rawText = line,
      prefs = st.session.voicePrefs,
      flush = true,
    )
  }

  fun announceCallNotFound(contactName: String) {
    awaitingCallVoiceConfirm = false
    val st = _uiState.value
    val msg =
      if (contactName.isNotBlank()) "No encontré ningún contacto llamado '$contactName' con teléfono en tu agenda."
      else "No encontré un número de teléfono válido para llamar."
    _uiState.update {
      it.copy(
        hubBannerError = msg,
        liveSubtitleText = msg,
      )
    }
    if (st.isVoiceMode || !isAppInForeground) {
      voice.speak(
        messageId = "call-missing-${System.nanoTime()}",
        rawText = msg,
        prefs = st.session.voicePrefs,
        flush = true,
      )
    }
  }

  fun updatePendingCallNumber(rawDigits: String) {
    val clean = rawDigits.filter { it.isDigit() || it == '+' }
    _uiState.update { st ->
      val current = st.pendingCallConfirmation ?: return@update st
      st.copy(
        pendingCallConfirmation =
          current.copy(
            phoneNumber = clean,
            displayName = SpanishPhoneNumberParser.formatForDisplay(clean).ifBlank { clean },
            detectionSource = "Editado manualmente",
            isSavedContact = false,
          ),
      )
    }
    if (clean.filter { it.isDigit() }.length >= 6) {
      _effects.tryEmit(MobileUiEffect.LookupUpdatedPhoneNumber(clean))
    }
  }

  fun applyLivePhoneLookupMatch(matched: PendingCallConfirmation) {
    val st = _uiState.value
    val current = st.pendingCallConfirmation ?: return
    if (!matched.isSavedContact) return
    val currentDigits = current.phoneNumber.filter { it.isDigit() }
    val matchedDigits = matched.phoneNumber.filter { it.isDigit() }
    if (currentDigits.isEmpty() || !matchedDigits.endsWith(currentDigits.takeLast(minOf(9, currentDigits.length)))) {
      return
    }
    _uiState.update { curr ->
      curr.copy(
        pendingCallConfirmation =
          current.copy(
            displayName = matched.displayName,
            detectionSource = matched.detectionSource,
            selectedAccountHandleId = current.selectedAccountHandleId ?: matched.selectedAccountHandleId,
            detectedSimLabel =
              if (current.detectionSource.startsWith("Elegida") || current.detectionSource.startsWith("Seleccionada"))
                current.detectedSimLabel
              else matched.detectedSimLabel,
            isSavedContact = true,
          ),
        liveSubtitleText = "Guardado como ${matched.displayName} (${matched.detectionSource}).",
      )
    }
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

  fun sendMessage(
    overrideText: String? = null,
    forceAutoSpeak: Boolean = false,
    voiceSignals: VoiceProsodySignals? = null,
  ) {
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

    if (attachment == null) {
      val localDirect = LocalVoiceCommandRouter.routeDirectCommand(effectivePrompt)
      if (localDirect is LocalVoiceCommand.PlaceCall) {
        _uiState.update {
          it.copy(composerText = if (overrideText == null) "" else it.composerText)
        }
        _effects.tryEmit(
          MobileUiEffect.ResolveCallAction(
            MobileActionItem.CallAction(
              contactName = localDirect.contactName,
              phoneNumber = localDirect.phoneNumber,
              simPreference = localDirect.simPreference,
            ),
          ),
        )
        return
      }
      if (localDirect is LocalVoiceCommand.ScheduleReminder) {
        handleLocalReminderCommand(localDirect, clearComposer = (overrideText == null), speakConfirmation = state.isVoiceMode || state.session.voicePrefs.speakReplies)
        return
      }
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
      val memoriesToInject =
        if (activeSession.voicePrefs.sharedMemorySyncEnabled) _uiState.value.sharedMemories
        else emptyList()
      val affectiveEnabled = activeSession.voicePrefs.emotionalAdaptationEnabled
      val prosodyEnabled = affectiveEnabled && activeSession.voicePrefs.voiceProsodyAnalysisEnabled
      val affectiveAdaptation =
        if (affectiveEnabled) {
          affectiveTracker.evaluateTurn(
            sessionKey = "mobile",
            input =
              AffectiveTurnInput(
                text = effectivePrompt,
                recentUserMessages =
                  historyBeforeSend.filter { it.role == MessageRole.USER }.takeLast(4).map { it.text },
                explicitContext = ExplicitConversationContext(recentToolErrors = recentGatewayErrorsCount),
                voiceSignals = if (prosodyEnabled) voiceSignals else null,
              ),
            enabled = true,
            enableVoiceProsody = prosodyEnabled,
          )
        } else {
          affectiveTracker.clearSession("mobile")
          null
        }
      val promptGuidance =
        if (affectiveAdaptation != null && affectiveAdaptation.active && affectiveAdaptation.promptBlock.isNotBlank()) {
          affectiveAdaptation.promptBlock
        } else {
          null
        }
      val turnVoicePrefs =
        if (
          affectiveEnabled &&
            affectiveAdaptation != null &&
            affectiveAdaptation.active &&
            affectiveAdaptation.ttsRateMultiplier != 1.0f
        ) {
          activeSession.voicePrefs.copy(
            speechRate =
              (activeSession.voicePrefs.speechRate * affectiveAdaptation.ttsRateMultiplier)
                .coerceIn(0.75f, 1.45f),
          )
        } else {
          activeSession.voicePrefs
        }
      val systemPrompt =
        AlphaMobilePrompt.buildSystemInstruction(
          username = activeSession.username,
          planSnapshot = activeSession.planSnapshot,
          responseStyle = activeSession.voicePrefs.responseStyle,
          sharedMemories = memoriesToInject,
          affectiveGuidanceBlock = promptGuidance,
          pcBridgeStatus = _uiState.value.pcBridgeStatus,
        )
      val model = activeSession.planSnapshot?.preferredChatModel() ?: "gemini-2.5-flash"

      val shouldAutoSpeak =
        forceAutoSpeak || activeSession.voicePrefs.speakReplies || _uiState.value.isVoiceMode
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
                voice.enqueueStreamChunk(assistantId, sentence, turnVoicePrefs)
              }
            }
          },
        )

      result.fold(
        onSuccess = { reply ->
          recentGatewayErrorsCount = 0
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
              speakWithCloudHdOrFallback(assistantId, finalVisible, turnVoicePrefs)
            } else {
              val tail = chunker.drainRemaining(finalVisible)
              if (tail.isNotBlank()) {
                voice.enqueueStreamChunk(assistantId, tail, turnVoicePrefs)
              }
            }
          }
        },
        onFailure = { err ->
          val gw = err as? GatewayException
          if (gw?.locksSession != true) {
            recentGatewayErrorsCount = (recentGatewayErrorsCount + 1).coerceAtMost(5)
          }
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
                deviceName = deviceModelLabel,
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
    prefsOverride: VoicePreferences,
  ) {
    val activeSession = _uiState.value.session
    val cleanForSpeech = SpeechSanitizer.sanitizeTextForSpeech(visibleText, prefsOverride)
    if (cleanForSpeech.isBlank()) return
    val hdResult =
      gateway.synthesizeCloudTts(
        gatewayUrl = activeSession.gatewayUrl,
        token = activeSession.token,
        deviceId = activeSession.deviceId,
        text = cleanForSpeech,
        voiceName = prefsOverride.cloudHdVoiceName,
      )
    hdResult.fold(
      onSuccess = { audio ->
        voice.speakCloudPcm(messageId, audio.pcmBytes, audio.sampleRateHz)
      },
      onFailure = {
        voice.speak(messageId, visibleText, prefsOverride, flush = true)
      },
    )
  }

  private fun dispatchParsedMobileActions(actions: List<MobileActionItem>) {
    for (act in actions) {
      when (act) {
        is MobileActionItem.CallAction -> _effects.tryEmit(MobileUiEffect.ResolveCallAction(act))
        is MobileActionItem.ReminderAction -> _effects.tryEmit(MobileUiEffect.ScheduleReminder(act))
        is MobileActionItem.MemorySaveAction -> saveSharedMemoryFromAction(act)
        is MobileActionItem.PcBridgeAction ->
          executePcRemoteCommand(prompt = act.prompt, kind = act.kind, addUserBubble = false)
        else -> Unit // WhatsApp / Calendar se muestran en botones interactivos de confirmación.
      }
    }
  }

  private fun handleLocalReminderCommand(
    localCmd: LocalVoiceCommand.ScheduleReminder,
    clearComposer: Boolean,
    speakConfirmation: Boolean,
  ) {
    val active = _uiState.value.session
    val firstName = active.username.trim().substringBefore(' ').ifBlank { "amigo" }
    val whenText =
      when {
        localCmd.minutesFromNow != null ->
          if (localCmd.minutesFromNow == 1) "en 1 minuto" else "en ${localCmd.minutesFromNow} minutos"
        !localCmd.targetTimeHHmm.isNullOrBlank() -> "a las ${localCmd.targetTimeHHmm}"
        else -> "pronto"
      }
    val replyLine = "Vale $firstName, te aviso $whenText: ${localCmd.title}."
    val assistantMsg =
      ChatMessage(
        id = UUID.randomUUID().toString(),
        role = MessageRole.ASSISTANT,
        text = replyLine,
        timestampLabel = nowHourLabel(),
        actions =
          listOf(
            MobileActionItem.ReminderAction(
              title = localCmd.title,
              minutesFromNow = localCmd.minutesFromNow,
              targetTimeHHmm = localCmd.targetTimeHHmm,
            ),
          ),
      )
    _uiState.update { curr ->
      val nextMsgs = curr.messages + assistantMsg
      if (active.voicePrefs.saveHistoryLocally) storage.saveHistory(nextMsgs)
      curr.copy(
        messages = nextMsgs,
        composerText = if (clearComposer) "" else curr.composerText,
        liveSubtitleText = replyLine,
      )
    }
    _effects.tryEmit(
      MobileUiEffect.ScheduleReminder(
        MobileActionItem.ReminderAction(
          title = localCmd.title,
          minutesFromNow = localCmd.minutesFromNow,
          targetTimeHHmm = localCmd.targetTimeHHmm,
        ),
      ),
    )
    if (speakConfirmation) {
      voice.speak("rem-ok-${System.nanoTime()}", replyLine, active.voicePrefs, flush = true)
    }
  }

  private fun saveSharedMemoryFromAction(act: MobileActionItem.MemorySaveAction) {
    val active = _uiState.value.session
    if (!active.voicePrefs.sharedMemorySyncEnabled) return
    val cleanContent = act.content.trim().take(500)
    if (cleanContent.isBlank()) return
    if (
      AffectiveSafetyPatterns.isEmotionalLabelOrDiagnosis(act.title) ||
        AffectiveSafetyPatterns.isEmotionalLabelOrDiagnosis(cleanContent)
    ) {
      return
    }

    val item =
      SharedMemoryItem(
        id = "mem_${UUID.randomUUID().toString().replace("-", "").take(12)}",
        category = act.category.ifBlank { "Knowledge" },
        title = act.title.ifBlank { cleanContent.take(60) },
        content = cleanContent,
        source = "android",
        importance = 7,
      )
    val mergedLocal =
      (listOf(item) + _uiState.value.sharedMemories.filterNot { it.content.equals(cleanContent, ignoreCase = true) })
        .take(60)
    storage.saveSharedMemories(mergedLocal)
    _uiState.update { it.copy(sharedMemories = mergedLocal) }

    if (!active.hasToken) return
    viewModelScope.launch {
      gateway.saveSharedMemory(active.gatewayUrl, active.token, active.deviceId, item)
        .onSuccess { synced ->
          storage.saveSharedMemories(synced)
          _uiState.update { it.copy(sharedMemories = synced) }
        }
    }
  }

  fun toggleSpeakMessage(message: ChatMessage) {
    if (speakingMessageId.value == message.id) {
      voice.stopSpeaking()
    } else {
      val s = _uiState.value.session
      if (s.voicePrefs.useCloudHdVoice && s.planSnapshot?.supportsCloudHdTts() == true) {
        viewModelScope.launch { speakWithCloudHdOrFallback(message.id, message.text, s.voicePrefs) }
      } else {
        voice.speak(message.id, message.text, s.voicePrefs, flush = true)
      }
    }
  }

  fun stopSpeaking() {
    continuousPausedByUser = true
    voice.stopSpeaking()
  }

  fun startDictation(
    autoSendFromVoiceMode: Boolean = _uiState.value.isVoiceMode,
    resetSilenceRetries: Boolean = true,
  ) {
    backgroundReArmJob?.cancel()
    if (resetSilenceRetries) {
      foregroundSilenceRetries = 0
    }
    val launchPrefs = _uiState.value.session.voicePrefs
    voice.startListening(
      onResult = { spoken ->
        val rawTurnSignals = voice.consumeLastTurnVoiceSignals()
        foregroundSilenceRetries = 0
        backgroundConsecutiveErrors = 0
        val st = _uiState.value
        val prefs = st.session.voicePrefs
        val turnVoiceSignals =
          if (prefs.emotionalAdaptationEnabled && prefs.voiceProsodyAnalysisEnabled) rawTurnSignals
          else null

        if (capturingMeetingVoiceNote) {
          capturingMeetingVoiceNote = false
          val cleanNote = spoken.trim()
          _uiState.update { it.copy(meetingVoiceCapturing = false) }
          if (cleanNote.isNotBlank()) {
            appendMeetingNote(cleanNote)
            _uiState.update { it.copy(liveSubtitleText = "Apuntado en reunión: $cleanNote") }
          }
          return@startListening
        }

        // 1. Si hay una confirmación de llamada abierta (número no guardado), atender respuesta por voz al instante (0 cuota).
        val pendingCall = st.pendingCallConfirmation
        if (pendingCall != null) {
          when (val reply = LocalVoiceCommandRouter.routePendingCallReply(spoken, pendingCall.phoneNumber)) {
            PendingCallVoiceReply.Confirm -> {
              awaitingCallVoiceConfirm = false
              val callLine = "Llamando al ${SpanishPhoneNumberParser.formatForSpeech(pendingCall.phoneNumber)}."
              _uiState.update {
                it.copy(pendingCallConfirmation = null, liveSubtitleText = callLine, hubBannerSuccess = callLine)
              }
              voice.speak("call-ok-${System.nanoTime()}", callLine, prefs, flush = true)
              _effects.tryEmit(MobileUiEffect.PlaceCallDirect(pendingCall.phoneNumber, pendingCall.selectedAccountHandleId))
              return@startListening
            }
            PendingCallVoiceReply.Cancel -> {
              awaitingCallVoiceConfirm = false
              _uiState.update { it.copy(pendingCallConfirmation = null, liveSubtitleText = "Llamada cancelada.") }
              voice.speak("call-cancel-${System.nanoTime()}", "Llamada cancelada.", prefs, flush = true)
              return@startListening
            }
            is PendingCallVoiceReply.SaveContact -> {
              awaitingCallVoiceConfirm = true
              val msg = "Abriendo ficha para guardar el contacto."
              _uiState.update { it.copy(liveSubtitleText = msg) }
              _effects.tryEmit(MobileUiEffect.OpenSaveContact(pendingCall.phoneNumber, reply.suggestedName))
              voice.speak("call-save-${System.nanoTime()}", msg, prefs, flush = true)
              return@startListening
            }
            is PendingCallVoiceReply.SelectSim -> {
              val simMatch = pendingCall.availableSims.firstOrNull { it.slotIndex == reply.slot }
              val simLabel = simMatch?.displayLabel ?: "SIM ${reply.slot}"
              val updated =
                pendingCall.copy(
                  selectedAccountHandleId = simMatch?.accountHandleId ?: pendingCall.selectedAccountHandleId,
                  detectedSimLabel = simLabel,
                  detectionSource = "Elegida por voz (SIM ${reply.slot})",
                )
              awaitingCallVoiceConfirm = true
              val msg = "Cambiado a $simLabel. ¿Llamo ahora?"
              _uiState.update { it.copy(pendingCallConfirmation = updated, liveSubtitleText = msg) }
              voice.speak("call-sim-${System.nanoTime()}", msg, prefs, flush = true)
              return@startListening
            }
            is PendingCallVoiceReply.UpdateNumber -> {
              val formattedDisplay = SpanishPhoneNumberParser.formatForDisplay(reply.newNumber)
              val formattedSpeech = SpanishPhoneNumberParser.formatForSpeech(reply.newNumber)
              val updated =
                pendingCall.copy(
                  phoneNumber = reply.newNumber,
                  displayName = formattedDisplay,
                  detectionSource = "Editado por voz",
                  isSavedContact = false,
                )
              awaitingCallVoiceConfirm = true
              val msg = "Actualizado al $formattedSpeech por ${updated.detectedSimLabel}. ¿Llamo así, lo guardamos o cancelas?"
              _uiState.update { it.copy(pendingCallConfirmation = updated, liveSubtitleText = msg) }
              _effects.tryEmit(MobileUiEffect.LookupUpdatedPhoneNumber(reply.newNumber))
              voice.speak("call-edit-${System.nanoTime()}", msg, prefs, flush = true)
              return@startListening
            }
            null -> {
              // No encajó como confirmación ni modificación clara: pedir aclaración sin salir del cuadro ni gastar cuota.
              awaitingCallVoiceConfirm = true
              val retryLine =
                "No entendí si quieres confirmar. Di 'sí llama', 'guárdalo', 'cancela', 'por la SIM 2' o corrige los últimos dígitos."
              _uiState.update { it.copy(liveSubtitleText = retryLine) }
              voice.speak("call-clarify-${System.nanoTime()}", retryLine, prefs, flush = true)
              return@startListening
            }
          }
        }

        // 2. Filtro de palabra clave en segundo plano cuando el móvil está minimizado.
        val applyWakeFilter =
          !isAppInForeground &&
            prefs.backgroundListeningConsent &&
            prefs.wakeWordInBackground &&
            !awaitingWakeFollowUp &&
            !pendingShareVoiceStart

        val processedText: String =
          if (applyWakeFilter) {
            when (val match = WakeWordHelper.evaluate(spoken)) {
              WakeWordMatch.Ignored -> {
                scheduleReArmListening(delayMs = 300L, autoSend = true)
                return@startListening
              }
              WakeWordMatch.WakeOnly -> {
                awaitingWakeFollowUp = true
                voice.speak(
                  messageId = "wake-ack-${System.nanoTime()}",
                  rawText = "Dime.",
                  prefs = prefs,
                  flush = true,
                )
                return@startListening
              }
              is WakeWordMatch.Command -> {
                awaitingWakeFollowUp = false
                match.cleanPrompt
              }
            }
          } else {
            awaitingWakeFollowUp = false
            spoken
          }

        // 3. Comandos locales instantáneos y llamadas directas (0 cuota y búsqueda local garantizada en agenda).
        when (val localCmd = LocalVoiceCommandRouter.routeDirectCommand(processedText)) {
          LocalVoiceCommand.StopVoice -> {
            continuousPausedByUser = true
            voice.stopSpeaking()
            voice.stopListening()
            return@startListening
          }
          LocalVoiceCommand.SwitchToChat -> {
            continuousPausedByUser = true
            voice.stopListening()
            _uiState.update { it.copy(isVoiceMode = false) }
            return@startListening
          }
          LocalVoiceCommand.SwitchToVoice -> {
            continuousPausedByUser = false
            _uiState.update { it.copy(isVoiceMode = true) }
            return@startListening
          }
          is LocalVoiceCommand.PlaceCall -> {
            pendingShareVoiceStart = false
            _effects.tryEmit(
              MobileUiEffect.ResolveCallAction(
                MobileActionItem.CallAction(
                  contactName = localCmd.contactName,
                  phoneNumber = localCmd.phoneNumber,
                  simPreference = localCmd.simPreference,
                ),
              ),
            )
            return@startListening
          }
          is LocalVoiceCommand.ScheduleReminder -> {
            pendingShareVoiceStart = false
            handleLocalReminderCommand(
              localCmd = localCmd,
              clearComposer = false,
              speakConfirmation = true,
            )
            return@startListening
          }
          null -> Unit
        }

        if (autoSendFromVoiceMode || pendingShareVoiceStart || !isAppInForeground) {
          pendingShareVoiceStart = false
          sendMessage(
            overrideText = processedText,
            forceAutoSpeak = !isAppInForeground || autoSendFromVoiceMode,
            voiceSignals = turnVoiceSignals,
          )
        } else {
          _uiState.update { current ->
            val merged =
              if (current.composerText.isBlank()) processedText
              else "${current.composerText.trimEnd()} $processedText"
            current.copy(composerText = merged, hubBannerError = null)
          }
        }
      },
      onError = { msg ->
        pendingShareVoiceStart = false
        awaitingWakeFollowUp = false
        if (!isAppInForeground && shouldKeepBackgroundListening() && backgroundConsecutiveErrors < 2) {
          backgroundConsecutiveErrors += 1
          scheduleReArmListening(delayMs = 1800L, autoSend = true)
        } else {
          _uiState.update { it.copy(hubBannerError = msg) }
        }
      },
      onSilenceTimeout = {
        pendingShareVoiceStart = false
        val st = _uiState.value
        if (!isAppInForeground) {
          awaitingWakeFollowUp = false
          if (shouldKeepBackgroundListening()) {
            scheduleReArmListening(delayMs = 650L, autoSend = true)
          }
        } else if (
          shouldKeepBackgroundListening() &&
          st.isVoiceMode &&
          st.session.voicePrefs.continuousLoop
        ) {
          scheduleReArmListening(delayMs = 750L, autoSend = true)
          _uiState.update { curr ->
            if (curr.liveSubtitleText.isBlank()) {
              curr.copy(liveSubtitleText = "Escucha continua activa · Di 'Alpha...' o habla cuando quieras")
            } else {
              curr
            }
          }
        } else if (
          st.isVoiceMode &&
          st.session.voicePrefs.continuousLoop &&
          !continuousPausedByUser &&
          !voice.pausedByExternalCall.value &&
          foregroundSilenceRetries < 1
        ) {
          foregroundSilenceRetries += 1
          scheduleReArmListening(delayMs = 450L, autoSend = true)
        } else if (st.isVoiceMode) {
          _uiState.update { curr ->
            if (curr.liveSubtitleText.isBlank()) {
              curr.copy(liveSubtitleText = "En espera · Pulsa el orbe cuando quieras hablar")
            } else {
              curr
            }
          }
        }
      },
      pauseDelayMs = launchPrefs.pauseToleranceMs,
      filterBackgroundVoices = launchPrefs.filterBackgroundVoices,
    )
  }

  fun stopDictation() {
    backgroundReArmJob?.cancel()
    awaitingWakeFollowUp = false
    continuousPausedByUser = true
    voice.stopListening()
  }

  fun setControlSheetVisible(visible: Boolean) {
    _uiState.update { it.copy(showControlSheet = visible) }
  }

  fun setPcSheetVisible(visible: Boolean) {
    _uiState.update { it.copy(showPcSheet = visible) }
    if (visible) {
      refreshPcBridgeStatus(silent = true)
    }
  }

  fun refreshPcBridgeStatus(silent: Boolean = false) {
    val active = _uiState.value.session
    if (!active.hasToken) return
    viewModelScope.launch {
      if (!silent) _uiState.update { it.copy(pcBridgeStatusBusy = true) }
      val res = gateway.fetchPcBridgeStatus(active.gatewayUrl, active.token, active.deviceId)
      res.fold(
        onSuccess = { status ->
          _uiState.update {
            it.copy(
              pcBridgeStatus = status,
              pcBridgeStatusBusy = false,
              hubBannerSuccess =
                if (!silent && status.pcOnline) "PC conectado: ${status.pcHostname}"
                else it.hubBannerSuccess,
              hubBannerError =
                if (!silent && !status.pcOnline) "Tu PC aparece desconectado ahora mismo."
                else it.hubBannerError,
            )
          }
        },
        onFailure = { err ->
          _uiState.update {
            it.copy(
              pcBridgeStatusBusy = false,
              hubBannerError = if (silent) it.hubBannerError else (err.message ?: "No se pudo consultar el PC."),
            )
          }
        },
      )
    }
  }

  fun executePcRemoteCommand(
    prompt: String,
    kind: String = "chat_task",
    addUserBubble: Boolean = true,
    path: String? = null,
    openOrShareOnReceive: Boolean? = null,
  ) {
    val active = _uiState.value.session
    val cleanPrompt = prompt.trim()
    if (!active.hasToken || cleanPrompt.isBlank() || _uiState.value.pcBridgeBusy) return

    voice.stopSpeaking()
    val statusMsgId = UUID.randomUUID().toString()
    val optionalUserMsg =
      if (addUserBubble) {
        listOf(
          ChatMessage(
            id = UUID.randomUUID().toString(),
            role = MessageRole.USER,
            text = cleanPrompt,
            timestampLabel = nowHourLabel(),
          ),
        )
      } else {
        emptyList()
      }

    val initialPlaceholder =
      ChatMessage(
        id = statusMsgId,
        role = MessageRole.ASSISTANT,
        text = "Conectando con tu PC...",
        timestampLabel = nowHourLabel(),
      )

    _uiState.update {
      val nextMsgs = it.messages + optionalUserMsg + initialPlaceholder
      it.copy(
        pcBridgeBusy = true,
        showPcSheet = false,
        pendingPcApproval = null,
        pcRemoteStatusNote = "Enviando orden a tu PC...",
        messages = nextMsgs,
        liveSubtitleText = "Conectando con tu PC...",
      )
    }

    viewModelScope.launch {
      val startRes =
        gateway.sendPcBridgeCommand(
          gatewayUrl = active.gatewayUrl,
          token = active.token,
          deviceId = active.deviceId,
          prompt = cleanPrompt,
          kind = kind,
          path = path,
        )

      startRes.fold(
        onFailure = { err ->
          val errText = err.message ?: "Tu PC no está conectado en este momento."
          _uiState.update { curr ->
            val updated =
              curr.messages.map { m -> if (m.id == statusMsgId) m.copy(text = errText, isError = true) else m }
            curr.copy(
              pcBridgeBusy = false,
              pendingPcApproval = null,
              pcRemoteStatusNote = null,
              messages = updated,
              liveSubtitleText = errText,
            )
          }
          if (_uiState.value.isVoiceMode || active.voicePrefs.speakReplies) {
            voice.speak("pc-err-${System.nanoTime()}", errText, active.voicePrefs, flush = true)
          }
        },
        onSuccess = { initialCmd ->
          val cmdId = initialCmd.id
          val shouldAutoSpeak = _uiState.value.isVoiceMode || active.voicePrefs.speakReplies
          val useCloudHd =
            shouldAutoSpeak &&
              active.voicePrefs.useCloudHdVoice &&
              (active.planSnapshot?.supportsCloudHdTts() == true)
          val chunker = SentenceStreamChunker()
          var latestImageBase64: String? = null

          val awaitRes =
            gateway.awaitPcBridgeCommand(
              gatewayUrl = active.gatewayUrl,
              token = active.token,
              deviceId = active.deviceId,
              commandId = cmdId,
              onSnapshot = { snap ->
                val img = snap.attachments.firstOrNull()?.base64
                if (!img.isNullOrBlank()) {
                  latestImageBase64 = img
                }
                when (snap.status) {
                  "needs_approval" -> {
                    val note = snap.pendingApproval?.summary ?: "Confirma la acción en tu PC"
                    _uiState.update { curr ->
                      val updated =
                        curr.messages.map { m ->
                          if (m.id == statusMsgId) {
                            m.copy(
                              text = "🔐 $note",
                              attachedImageBase64 = latestImageBase64 ?: m.attachedImageBase64,
                            )
                          } else m
                        }
                      curr.copy(
                        pendingPcApproval = snap.pendingApproval,
                        pcRemoteStatusNote = note,
                        messages = updated,
                        liveSubtitleText = note,
                      )
                    }
                  }
                  "completed", "failed", "denied" -> Unit
                  else -> {
                    val streamedText = snap.responseText
                    val previewText =
                      when {
                        streamedText.isNotBlank() -> streamedText
                        snap.progressText.isNotBlank() -> snap.progressText
                        else -> ""
                      }
                    if (previewText.isNotBlank() || latestImageBase64 != null) {
                      _uiState.update { curr ->
                        val updated =
                          curr.messages.map { m ->
                            if (m.id == statusMsgId) {
                              m.copy(
                                text = previewText.ifBlank { m.text },
                                attachedImageBase64 = latestImageBase64 ?: m.attachedImageBase64,
                              )
                            } else m
                          }
                        curr.copy(
                          pendingPcApproval = null,
                          pcRemoteStatusNote = snap.progressText.ifBlank { curr.pcRemoteStatusNote },
                          messages = updated,
                          liveSubtitleText = previewText.ifBlank { curr.liveSubtitleText },
                        )
                      }
                    }
                    if (streamedText.isNotBlank() && shouldAutoSpeak && !useCloudHd) {
                      val ready = chunker.drainCompletedSentences(streamedText)
                      for (sentence in ready) {
                        voice.enqueueStreamChunk(statusMsgId, sentence, active.voicePrefs)
                      }
                    }
                  }
                }
              },
            )

          var finalText = ""
          var finalImageBase64: String? = latestImageBase64
          var finalFiles = emptyList<PcRemoteCreatedFile>()
          var failed = false

          awaitRes.fold(
            onSuccess = { finalSnap ->
              if (finalSnap.status == "completed") {
                finalText = finalSnap.responseText.ifBlank { "Completado en tu PC." }
                finalImageBase64 = finalSnap.attachments.firstOrNull()?.base64 ?: latestImageBase64
                finalFiles = finalSnap.createdFiles
              } else {
                failed = true
                finalText = finalSnap.error ?: "No se pudo completar la orden en el PC."
              }
            },
            onFailure = { err ->
              failed = true
              finalText = err.message ?: "Tu PC tardó demasiado en responder. Comprueba si Alpha sigue abierta en Windows."
            },
          )

          if (!failed && finalFiles.any { it.fileId.isNotBlank() && it.localCachedPath.isBlank() }) {
            finalFiles = cacheRemoteFilesLocally(active, finalFiles)
          }

          val currentSession = _uiState.value.session
          _uiState.update { curr ->
            val updated =
              curr.messages.map { m ->
                if (m.id == statusMsgId) {
                  m.copy(
                    text = finalText,
                    attachedImageBase64 = finalImageBase64,
                    pcCreatedFiles = finalFiles,
                    isError = failed,
                  )
                } else m
              }
            if (currentSession.voicePrefs.saveHistoryLocally) {
              storage.saveHistory(updated)
            }
            curr.copy(
              pcBridgeBusy = false,
              pendingPcApproval = null,
              pcRemoteStatusNote = null,
              messages = updated,
              liveSubtitleText = finalText,
            )
          }

          if (!failed && openOrShareOnReceive != null) {
            val readyFile = finalFiles.firstOrNull { it.localCachedPath.isNotBlank() }
            if (readyFile != null) {
              emitDocumentActionEffect(readyFile, share = openOrShareOnReceive)
            } else {
              _uiState.update {
                it.copy(hubBannerError = "El PC terminó, pero no se pudo descargar el archivo temporalmente.")
              }
            }
          }

          refreshPcBridgeStatus(silent = true)
          if (shouldAutoSpeak) {
            if (failed) {
              voice.speak("pc-err-${System.nanoTime()}", finalText, currentSession.voicePrefs, flush = true)
            } else if (useCloudHd) {
              speakWithCloudHdOrFallback(statusMsgId, finalText, currentSession.voicePrefs)
            } else {
              val tail = chunker.drainRemaining(finalText)
              if (tail.isNotBlank()) {
                voice.enqueueStreamChunk(statusMsgId, tail, currentSession.voicePrefs)
              }
            }
          }
        },
      )
    }
  }

  fun openOrSharePcFile(
    messageId: String,
    file: PcRemoteCreatedFile,
    share: Boolean,
  ) {
    val cachedPath = file.localCachedPath.trim()
    if (cachedPath.isNotBlank() && File(cachedPath).exists()) {
      emitDocumentActionEffect(file, share = share)
      return
    }

    val active = _uiState.value.session
    if (file.fileId.isNotBlank() && active.hasToken) {
      viewModelScope.launch {
        _uiState.update { it.copy(pcBridgeBusy = true, pcRemoteStatusNote = "Descargando ${file.fileName}...") }
        val resolvedList = cacheRemoteFilesLocally(active, listOf(file))
        val updatedFile = resolvedList.firstOrNull() ?: file
        _uiState.update { curr ->
          val nextMessages =
            curr.messages.map { msg ->
              if (msg.id == messageId) {
                msg.copy(
                  pcCreatedFiles =
                    msg.pcCreatedFiles.map { f ->
                      if (f.fileName == file.fileName && f.filePath == file.filePath) updatedFile else f
                    },
                )
              } else msg
            }
          if (curr.session.voicePrefs.saveHistoryLocally) {
            storage.saveHistory(nextMessages)
          }
          curr.copy(pcBridgeBusy = false, pcRemoteStatusNote = null, messages = nextMessages)
        }
        if (updatedFile.localCachedPath.isNotBlank()) {
          emitDocumentActionEffect(updatedFile, share = share)
        } else if (updatedFile.filePath.isNotBlank()) {
          executePcRemoteCommand(
            prompt = "Enviar ${updatedFile.fileName} al móvil",
            kind = "fetch_file",
            path = updatedFile.filePath,
            addUserBubble = false,
            openOrShareOnReceive = share,
          )
        } else {
          showHubError("El archivo expiró en la nube. Vuelve a pedirle a Alpha que lo envíe desde tu PC.")
        }
      }
      return
    }

    val target = file.filePath.ifBlank { file.fileName }.trim()
    if (target.isBlank()) {
      showHubError("No se encontró la ruta del archivo en tu PC.")
      return
    }
    executePcRemoteCommand(
      prompt = "Enviar ${file.fileName} al móvil",
      kind = "fetch_file",
      path = target,
      addUserBubble = false,
      openOrShareOnReceive = share,
    )
  }

  fun fetchAndSharePcWorkspaceFile(
    file: PcRemoteFile,
    share: Boolean = true,
  ) {
    if (file.isDir) return
    val target = file.relPath.ifBlank { file.name }.trim()
    if (target.isBlank()) return
    executePcRemoteCommand(
      prompt = "Enviar ${file.name} al móvil",
      kind = "fetch_file",
      path = target,
      addUserBubble = false,
      openOrShareOnReceive = share,
    )
  }

  private fun emitDocumentActionEffect(file: PcRemoteCreatedFile, share: Boolean) {
    val mime = resolveSafeDocumentMimeType(file.fileName, file.mimeType)
    if (share) {
      _effects.tryEmit(MobileUiEffect.ShareLocalDocument(file.localCachedPath, mime, file.fileName))
    } else {
      _effects.tryEmit(MobileUiEffect.OpenLocalDocument(file.localCachedPath, mime))
    }
  }

  private suspend fun cacheRemoteFilesLocally(
    session: SessionConfig,
    files: List<PcRemoteCreatedFile>,
  ): List<PcRemoteCreatedFile> {
    val targetDir = resolvePcDocsCacheDirectory()
    runCatching {
      if (!targetDir.exists()) targetDir.mkdirs()
      val staleCutoffMs = System.currentTimeMillis() - 24L * 60L * 60L * 1000L
      targetDir.listFiles()?.forEach { old ->
        if (old.isFile && old.lastModified() < staleCutoffMs) {
          old.delete()
        }
      }
    }

    return files.map { item ->
      val fid = item.fileId.trim()
      if (fid.isBlank()) return@map item
      if (item.localCachedPath.isNotBlank() && File(item.localCachedPath).exists()) return@map item
      val downloaded = gateway.downloadBridgeFile(session.gatewayUrl, session.token, session.deviceId, fid).getOrNull()
      if (downloaded == null || downloaded.isEmpty()) {
        return@map item
      }
      val safeName =
        item.fileName
          .replace(Regex("[^a-zA-Z0-9._-]+"), "_")
          .trim('_')
          .ifBlank { "documento" }
          .take(96)
      val outFile = File(targetDir, "${System.currentTimeMillis()}_$safeName")
      val written =
        runCatching {
          outFile.writeBytes(downloaded)
          outFile.absolutePath
        }.getOrNull()
      if (written != null) {
        gateway.deleteBridgeFile(session.gatewayUrl, session.token, session.deviceId, fid)
        item.copy(
          localCachedPath = written,
          fileId = "",
          mimeType = resolveSafeDocumentMimeType(item.fileName, item.mimeType),
          sizeBytes = item.sizeBytes ?: downloaded.size.toLong(),
        )
      } else {
        item
      }
    }
  }

  private fun resolvePcDocsCacheDirectory(): File =
    pcDocsCacheDir ?: File(System.getProperty("java.io.tmpdir") ?: ".", "alpha-pc-docs")

  private fun resolveSafeDocumentMimeType(fileName: String, rawMime: String): String {
    val cleanRaw = rawMime.trim().lowercase()
    if (cleanRaw.isNotBlank() && cleanRaw != "application/octet-stream" && cleanRaw != "*/*") {
      return cleanRaw
    }
    val lower = fileName.trim().lowercase()
    return when {
      lower.endsWith(".pdf") -> "application/pdf"
      lower.endsWith(".docx") -> "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      lower.endsWith(".doc") -> "application/msword"
      lower.endsWith(".xlsx") || lower.endsWith(".xlsm") ->
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      lower.endsWith(".xls") -> "application/vnd.ms-excel"
      lower.endsWith(".csv") -> "text/csv"
      lower.endsWith(".txt") || lower.endsWith(".md") -> "text/plain"
      lower.endsWith(".png") -> "image/png"
      lower.endsWith(".jpg") || lower.endsWith(".jpeg") -> "image/jpeg"
      else -> "application/octet-stream"
    }
  }

  fun respondPcRemoteApproval(decision: String) {
    val active = _uiState.value.session
    val pending = _uiState.value.pendingPcApproval ?: return
    _uiState.update {
      it.copy(
        pendingPcApproval = null,
        pcRemoteStatusNote =
          if (decision == "deny") "Acción denegada en el PC." else "Autorizado · ejecutando en el PC...",
      )
    }
    if (!active.hasToken) return
    viewModelScope.launch {
      gateway.submitPcBridgeApproval(
        gatewayUrl = active.gatewayUrl,
        token = active.token,
        deviceId = active.deviceId,
        commandId = pending.commandId,
        approvalId = pending.approvalId,
        decision = decision,
      )
    }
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
      if (!nextPrefs.backgroundListeningConsent) {
        backgroundReArmJob?.cancel()
        awaitingWakeFollowUp = false
        if (!isAppInForeground) voice.stopListening()
      } else {
        continuousPausedByUser = false
      }
      _effects.tryEmit(MobileUiEffect.SetBackgroundService(nextPrefs.backgroundListeningConsent))
    }
    if (!nextPrefs.sharedMemorySyncEnabled) {
      storage.clearSharedMemories()
      _uiState.update { it.copy(sharedMemories = emptyList()) }
    } else if (!prevPrefs.sharedMemorySyncEnabled && nextPrefs.sharedMemorySyncEnabled) {
      syncSharedMemories(silent = true)
    }
    if (!nextPrefs.emotionalAdaptationEnabled) {
      affectiveTracker.clearSession("mobile")
      recentGatewayErrorsCount = 0
    }
    val nextSession = current.copy(voicePrefs = nextPrefs)
    storage.save(nextSession)
    _uiState.update { it.copy(session = nextSession) }
    syncCloudSttConfig(nextSession)
  }

  private fun syncCloudSttConfig(session: SessionConfig = _uiState.value.session) {
    val active = session
    val enabled = active.hasToken && active.voicePrefs.highPrecisionCloudStt
    if (!enabled) {
      voice.configureCloudStt(enabled = false, glossaryPrompt = "", transcriber = null)
      return
    }
    val glossaryTerms = buildList {
      add("Alpha")
      add("Notion")
      add("Gmail")
      add("Google Calendar")
      add("Groq")
      add("workspace")
      if (active.username.isNotBlank()) add(active.username.trim())
      _uiState.value.sharedMemories.take(6).forEach { m ->
        val t = m.title.trim()
        if (t.isNotBlank() && t.length <= 32) add(t)
      }
    }
    val glossaryPrompt = "Vocabulario frecuente: ${glossaryTerms.distinct().joinToString(", ")}."
    voice.configureCloudStt(
      enabled = true,
      glossaryPrompt = glossaryPrompt,
      transcriber = { audioBase64, mimeType, prompt, isolateSpeaker ->
        gateway.transcribeCloudStt(
          gatewayUrl = active.gatewayUrl,
          token = active.token,
          deviceId = active.deviceId,
          audioBase64 = audioBase64,
          mimeType = mimeType,
          language = "es-ES",
          prompt = prompt,
          isolatePrimarySpeaker = isolateSpeaker,
        )
      },
    )
  }

  fun setTelemetryEnabled(enabled: Boolean) {
    val next = _uiState.value.session.copy(telemetryEnabled = enabled)
    storage.save(next)
    _uiState.update { it.copy(session = next) }
  }

  fun clearConversation() {
    affectiveTracker.clearSession("mobile")
    recentGatewayErrorsCount = 0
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
    affectiveTracker.clearSession("mobile")
    recentGatewayErrorsCount = 0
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
          sharedMemories = emptyList(),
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

  fun setMeetingsBriefingSheetVisible(visible: Boolean, initialTab: Int = 0) {
    if (!visible) {
      capturingMeetingVoiceNote = false
    }
    _uiState.update {
      it.copy(
        showMeetingsBriefingSheet = visible,
        meetingsSheetTab = initialTab.coerceIn(0, 1),
        meetingVoiceCapturing = if (visible) it.meetingVoiceCapturing else false,
      )
    }
  }

  fun selectMeetingsSheetTab(tab: Int) {
    _uiState.update { it.copy(meetingsSheetTab = tab.coerceIn(0, 1)) }
  }

  fun updateActiveMeetingTitle(title: String) {
    _uiState.update { it.copy(activeMeetingTitle = title.take(120)) }
  }

  fun updateMeetingDraftNote(note: String) {
    _uiState.update { it.copy(meetingDraftNote = note.take(2000)) }
  }

  fun appendMeetingNote(note: String = _uiState.value.meetingDraftNote) {
    val clean = note.trim()
    if (clean.isBlank()) return
    val entry = "[${nowHourLabel()}] $clean"
    _uiState.update {
      it.copy(
        meetingNotes = (it.meetingNotes + entry).take(80),
        meetingDraftNote = if (note == it.meetingDraftNote) "" else it.meetingDraftNote,
      )
    }
  }

  fun removeMeetingNoteAt(index: Int) {
    _uiState.update { st ->
      if (index !in st.meetingNotes.indices) return@update st
      val next = st.meetingNotes.toMutableList().also { it.removeAt(index) }
      st.copy(meetingNotes = next)
    }
  }

  fun clearMeetingSession() {
    capturingMeetingVoiceNote = false
    _uiState.update {
      it.copy(
        activeMeetingTitle = "",
        meetingNotes = emptyList(),
        meetingDraftNote = "",
        meetingVoiceCapturing = false,
      )
    }
  }

  fun requestMeetingNoteDictation() {
    capturingMeetingVoiceNote = true
    _uiState.update { it.copy(meetingVoiceCapturing = true) }
    _effects.tryEmit(MobileUiEffect.RequestMicAndStartVoice)
  }

  fun updateDailyBriefingSpeakAloud(enabled: Boolean) {
    _uiState.update { it.copy(dailyBriefingSpeakAloud = enabled) }
  }

  fun updateDailyBriefingTime(timeHHmm: String) {
    val clean = timeHHmm.trim().take(5)
    _uiState.update { it.copy(dailyBriefingTimeHHmm = clean) }
  }

  fun finalizeMobileMeeting(saveOnPcIfOnline: Boolean) {
    val st = _uiState.value
    val combined = buildList {
      addAll(st.meetingNotes)
      val draft = st.meetingDraftNote.trim()
      if (draft.isNotBlank()) add("[${nowHourLabel()}] $draft")
    }
    if (combined.isEmpty()) {
      showHubError("Añade o dicta al menos un punto antes de generar el acta.")
      return
    }
    val title = st.activeMeetingTitle.trim().ifBlank { "Reunión ${nowHourLabel()}" }
    val rawTranscript = combined.joinToString("\n")
    val pcReady = saveOnPcIfOnline && st.pcBridgeStatus.pcOnline && st.pcBridgeStatus.remoteEnabled
    capturingMeetingVoiceNote = false

    _uiState.update {
      it.copy(
        showMeetingsBriefingSheet = false,
        meetingDraftNote = "",
        meetingVoiceCapturing = false,
      )
    }

    if (pcReady) {
      val safeTranscript = rawTranscript.replace("\"", "'").take(4500)
      executePcRemoteCommand(
        prompt =
          "Ejecuta la herramienta meeting_minutes con operation='analyze_and_export', format='word', title='$title' y transcript con estas notas literales para generar el acta en Word/PDF y extraer decisiones y tareas:\n$safeTranscript",
        kind = "chat_task",
        addUserBubble = true,
      )
    } else {
      sendMessage(
        overrideText =
          "Modo Reunión ($title) · Analiza estas notas y devuélveme: 1) Resumen ejecutivo, 2) Decisiones clave, 3) Tareas asignadas y 4) Seguimiento. Para cada tarea o cita con fecha/hora clara añade al final [ACTION_REMINDER|...] o [ACTION_CALENDAR|...].\n\nNotas:\n$rawTranscript",
      )
    }
  }

  fun runMobileDailyBriefing(speakAloud: Boolean = _uiState.value.dailyBriefingSpeakAloud) {
    val st = _uiState.value
    _uiState.update {
      it.copy(
        dailyBriefingSpeakAloud = speakAloud,
        showMeetingsBriefingSheet = false,
      )
    }
    val pcReady = st.pcBridgeStatus.pcOnline && st.pcBridgeStatus.remoteEnabled
    if (pcReady) {
      executePcRemoteCommand(
        prompt =
          "Ejecuta la herramienta routine_briefing con operation='run_now' para recopilar mi agenda de Google Calendar, correos sin leer de Gmail, tareas de Notion y recordatorios locales, y devuélveme el briefing diario claro con guion corto para voz.",
        kind = "chat_task",
        addUserBubble = true,
      )
    } else {
      val todayLabel = SimpleDateFormat("EEEE d 'de' MMMM, HH:mm", Locale.forLanguageTag("es-ES")).format(Date())
      sendMessage(
        overrideText =
          "Briefing Diario de Pocket Mobile ($todayLabel): Organiza mi jornada en 3 puntos concretos usando mis recuerdos compartidos y prioridades pendientes, y termina con un guion hablado natural de menos de 30 segundos listo para escuchar.",
        forceAutoSpeak = speakAloud,
      )
    }
  }

  fun triggerPostCallCapsule(durationSeconds: Int, autoDismissDelayMs: Long = 15_000L) {
    val st = _uiState.value
    if (!st.session.voicePrefs.callsModuleEnabled || !st.session.voicePrefs.postCallCapsuleEnabled) return
    postCallAutoDismissJob?.cancel()
    _uiState.update { it.copy(postCallDurationSeconds = durationSeconds) }
    if (autoDismissDelayMs > 0L) {
      postCallAutoDismissJob =
        viewModelScope.launch {
          delay(autoDismissDelayMs)
          _uiState.update { current ->
            if (current.postCallDurationSeconds == durationSeconds) {
              current.copy(postCallDurationSeconds = null)
            } else {
              current
            }
          }
        }
    }
  }

  fun dismissPostCallCapsule() {
    postCallAutoDismissJob?.cancel()
    postCallAutoDismissJob = null
    _uiState.update { it.copy(postCallDurationSeconds = null) }
  }

  fun startPostCallDictation(durationSeconds: Int) {
    postCallAutoDismissJob?.cancel()
    postCallAutoDismissJob = null
    _uiState.update {
      it.copy(
        postCallDurationSeconds = null,
        hubBannerSuccess = "Llamada (${durationSeconds}s) lista: dicta qué acordaste para pasarlo a tu agenda o PC.",
      )
    }
    startDictation()
  }

  fun sendTicketExpenseToPc(attachment: PendingAttachment) {
    val pcReady = _uiState.value.pcBridgeStatus.pcOnline && _uiState.value.pcBridgeStatus.remoteEnabled
    if (!pcReady) {
      showHubError("Tu PC debe estar conectado para apuntar este gasto directo en Excel.")
      return
    }
    val basePrompt =
      "Analiza este ticket o factura adjunta ('${attachment.displayName}'), extrae fecha, proveedor, concepto, base imponible e IVA, y luego apúntalo automáticamente en el PC usando el puente [ACTION_PC|kind=chat_task|prompt=Ejecuta office_append_expense_row con los datos extraídos del ticket en Gastos_Alpha.xlsx]."
    sendMessage(overrideText = basePrompt)
  }

  fun createPhotoDossierPdfOnPc(attachment: PendingAttachment) {
    val pcReady = _uiState.value.pcBridgeStatus.pcOnline && _uiState.value.pcBridgeStatus.remoteEnabled
    if (!pcReady) {
      showHubError("Tu PC debe estar conectado para crear el Dossier PDF.")
      return
    }
    val notes = _uiState.value.composerText.trim().ifBlank { "Informe rápido capturado desde el móvil." }
    val prompt =
      "Resume esta foto o parte ('${attachment.displayName}') con estas notas: '$notes', y genera en el PC un PDF corporativo limpio pidiendo confirmar si sobreescribe mediante [ACTION_PC|kind=chat_task|prompt=Crea un PDF resumen corporativo usando office_create_photo_dossier_pdf o office_create_pdf con estas observaciones y envíamelo con send_file_to_mobile]."
    sendMessage(overrideText = prompt)
  }

  override fun onCleared() {
    capturingMeetingVoiceNote = false
    postCallAutoDismissJob?.cancel()
    postCallAutoDismissJob = null
    affectiveTracker.clearAllSessions()
    voice.release()
    super.onCleared()
  }

  private fun nowHourLabel(): String =
    SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date())

  class Factory(
    private val storage: SessionStorage,
    private val gateway: GatewayService,
    private val voice: VoiceController,
    private val updater: UpdateController = NoopUpdateController(),
    private val deviceModelLabel: String,
    private val appVersion: String,
    private val startVoiceImmediately: Boolean,
    private val pcDocsCacheDir: File? = null,
  ) : ViewModelProvider.Factory {
    @Suppress("UNCHECKED_CAST")
    override fun <T : ViewModel> create(modelClass: Class<T>): T {
      return AlphaAppViewModel(
        storage = storage,
        gateway = gateway,
        voice = voice,
        updater = updater,
        deviceModelLabel = deviceModelLabel,
        appVersion = appVersion,
        startVoiceImmediately = startVoiceImmediately,
        pcDocsCacheDir = pcDocsCacheDir,
      ) as T
    }
  }
}

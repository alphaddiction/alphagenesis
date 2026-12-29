package com.alphagenesis.mobile

import android.Manifest
import android.content.ClipData
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.CalendarContract
import android.provider.Settings
import androidx.activity.SystemBarStyle
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.compose.animation.Crossfade
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import com.alphagenesis.mobile.core.MobileActionItem
import com.alphagenesis.mobile.core.VoiceStageState
import com.alphagenesis.mobile.media.AndroidVoiceController
import com.alphagenesis.mobile.media.ImageUtils
import com.alphagenesis.mobile.network.AlphaGatewayClient
import com.alphagenesis.mobile.phone.DualSimCaller
import com.alphagenesis.mobile.phone.PostCallWatcher
import com.alphagenesis.mobile.security.AlphaCrashBox
import com.alphagenesis.mobile.security.AndroidKeyStoreSessionStorage
import com.alphagenesis.mobile.service.AlphaReminderScheduler
import com.alphagenesis.mobile.service.AlphaVoiceService
import com.alphagenesis.mobile.service.AlphaWhatsAppAccessibilityService
import com.alphagenesis.mobile.ui.AlphaAppViewModel
import com.alphagenesis.mobile.ui.AlphaRoute
import com.alphagenesis.mobile.ui.MobileUiEffect
import com.alphagenesis.mobile.ui.activation.ActivationScreen
import com.alphagenesis.mobile.ui.components.AlphaStartupSplash
import com.alphagenesis.mobile.ui.hub.AlphaMobileScreen
import com.alphagenesis.mobile.ui.hub.BiometricLockScreen
import com.alphagenesis.mobile.ui.theme.AlphaTheme
import com.alphagenesis.mobile.update.AndroidAppUpdater
import java.io.File
import java.net.URLEncoder
import kotlinx.coroutines.launch

class MainActivity : FragmentActivity() {
  private var viewModelRef: AlphaAppViewModel? = null
  private var pendingShareIntent: Intent? = null
  private var pendingBriefingFromWidget: Boolean = false

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    enableEdgeToEdge(
      statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
      navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
    )

    val appContext = applicationContext
    AlphaCrashBox.install(appContext)
    val pendingRecoveredCrash = AlphaCrashBox.consumePendingCrash(appContext)
    val storage = AndroidKeyStoreSessionStorage(appContext)
    val gateway = AlphaGatewayClient()
    val voice = AndroidVoiceController(appContext)
    val updater = AndroidAppUpdater(appContext)
    val deviceLabel = "${Build.MANUFACTURER ?: "Android"} ${Build.MODEL ?: "Phone"}".trim()
    val startVoiceImmediately =
      intent?.action == "com.alphagenesis.mobile.ACTION_QUICK_VOICE"

    val factory =
      AlphaAppViewModel.Factory(
        storage = storage,
        gateway = gateway,
        voice = voice,
        updater = updater,
        deviceModelLabel = deviceLabel,
        appVersion = BuildConfig.VERSION_NAME,
        startVoiceImmediately = startVoiceImmediately,
        pcDocsCacheDir = File(appContext.cacheDir, "pc-docs"),
      )
    val vm = ViewModelProvider(this, factory)[AlphaAppViewModel::class.java]
    viewModelRef = vm
    pendingShareIntent = intent
    pendingBriefingFromWidget =
      intent?.action == "com.alphagenesis.mobile.ACTION_DAILY_BRIEFING"

    val biometricAuthenticators =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        BiometricManager.Authenticators.BIOMETRIC_WEAK or
          BiometricManager.Authenticators.DEVICE_CREDENTIAL
      } else {
        BiometricManager.Authenticators.BIOMETRIC_WEAK
      }

    val biometricAvailable =
      runCatching {
        BiometricManager.from(this).canAuthenticate(biometricAuthenticators) ==
          BiometricManager.BIOMETRIC_SUCCESS
      }.getOrDefault(false)

    setContent {
      AlphaTheme {
        val uiState by vm.uiState.collectAsStateWithLifecycle()
        val speakingId by vm.speakingMessageId.collectAsStateWithLifecycle()
        val isListening by vm.isListeningVoice.collectAsStateWithLifecycle()
        val pausedByCall by vm.pausedByExternalCall.collectAsStateWithLifecycle()
        val scope = rememberCoroutineScope()

        var pendingCameraUri by remember { mutableStateOf<Uri?>(null) }
        var autoSpeakAfterPhoto by remember { mutableStateOf(false) }
        var pendingCallActionAfterPermission by remember { mutableStateOf<MobileActionItem.CallAction?>(null) }
        var launchCallPermissionsPicker by remember { mutableStateOf<(() -> Unit)?>(null) }
        var requestReminderNotifPerm by remember { mutableStateOf<(() -> Unit)?>(null) }

        val voiceStageState =
          when {
            pausedByCall -> VoiceStageState.PAUSED_CALL
            isListening -> VoiceStageState.LISTENING
            uiState.isSending -> VoiceStageState.THINKING
            speakingId != null -> VoiceStageState.SPEAKING
            else -> VoiceStageState.IDLE
          }

        val micPermissionLauncher =
          rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            vm.setAppRuntimeState(inForeground = true, micGranted = granted)
            if (granted) {
              vm.startDictation(uiState.isVoiceMode)
            } else {
              vm.showHubError("Permiso de micrófono necesario para hablar con Alpha.")
            }
          }

        val bgPermissionLauncher =
          rememberLauncherForActivityResult(
            ActivityResultContracts.RequestMultiplePermissions(),
          ) { grants ->
            val hasMic =
              ContextCompat.checkSelfPermission(appContext, Manifest.permission.RECORD_AUDIO) ==
                PackageManager.PERMISSION_GRANTED
            vm.setAppRuntimeState(inForeground = true, micGranted = hasMic)
            val hasNotif =
              Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
                ContextCompat.checkSelfPermission(appContext, Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED
            if (hasMic && hasNotif) {
              val started = AlphaVoiceService.start(appContext)
              vm.updateVoicePreferences { it.copy(backgroundListeningConsent = started) }
              if (!started) {
                vm.showHubError("El sistema restringió el inicio del servicio de micrófono en este momento.")
              }
            } else if (grants.isNotEmpty()) {
              vm.updateVoicePreferences { it.copy(backgroundListeningConsent = false) }
              vm.showHubError("Se necesitan permisos de micrófono y notificación para la escucha en segundo plano.")
            }
          }

        fun triggerMobileAction(action: MobileActionItem) {
          when (action) {
            is MobileActionItem.CallAction -> {
              if (!DualSimCaller.hasBasicSimDetectionPermissions(appContext)) {
                pendingCallActionAfterPermission = action
                runCatching {
                  launchCallPermissionsPicker?.invoke()
                    ?: throw IllegalStateException("Selector de permisos no inicializado.")
                }.onFailure { err ->
                  pendingCallActionAfterPermission = null
                  vm.showHubError(err.message ?: "No se pudieron solicitar los permisos de llamada.")
                }
                return
              }

              val resolved = DualSimCaller.resolveCallConfirmation(appContext, action)
              if (resolved == null) {
                vm.announceCallNotFound(action.contactName)
                return
              }

              val shouldAutoDial =
                resolved.isSavedContact &&
                  vm.uiState.value.session.voicePrefs.autoDialSavedContacts &&
                  DualSimCaller.hasCallingPermissions(appContext)
              if (shouldAutoDial) {
                vm.announceDirectSavedCall(resolved)
                val started =
                  DualSimCaller.placeDirectOrDialCall(
                    appContext,
                    resolved.phoneNumber,
                    resolved.selectedAccountHandleId,
                  )
                if (!started) {
                  vm.showHubError("No se pudo iniciar la llamada en este dispositivo.")
                }
              } else {
                vm.presentCallConfirmationAndSpeak(resolved)
              }
            }
            is MobileActionItem.ReminderAction -> {
              val summary =
                AlphaReminderScheduler.scheduleReminder(
                  appContext,
                  action.title,
                  action.minutesFromNow,
                  action.targetTimeHHmm,
                )
              vm.showHubSuccess(summary)
              if (
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                ContextCompat.checkSelfPermission(appContext, Manifest.permission.POST_NOTIFICATIONS) !=
                  PackageManager.PERMISSION_GRANTED
              ) {
                runCatching { requestReminderNotifPerm?.invoke() }
              }
            }
            is MobileActionItem.WhatsAppAction ->
              if (action.autoSend && uiState.session.voicePrefs.autoSendWhatsAppAccessibility) {
                triggerAutoWhatsAppSend(action)
              } else {
                openWhatsAppDraft(action.phone, action.text)
              }
            is MobileActionItem.ChainAction -> {
              val chainSummary = action.steps.joinToString("; ")
              if (uiState.pcBridgeStatus.pcOnline && uiState.pcBridgeStatus.remoteEnabled) {
                vm.executePcRemoteCommand(
                  prompt = "Ejecuta esta cadena aprobada por el usuario ('${action.title}') usando chain_plan_execute: $chainSummary",
                  kind = "chat_task",
                  addUserBubble = true,
                )
              } else {
                vm.sendMessage("Cadena aprobada (${action.title}): ejecuta los pasos posibles aquí: $chainSummary")
              }
            }
            is MobileActionItem.CalendarAction -> openCalendarInsert(action.title, action.notes)
            is MobileActionItem.MemorySaveAction -> Unit
            is MobileActionItem.PcBridgeAction ->
              vm.executePcRemoteCommand(
                prompt = action.prompt,
                kind = action.kind,
                addUserBubble = false,
              )
          }
        }

        val callPermissionLauncher =
          rememberLauncherForActivityResult(
            ActivityResultContracts.RequestMultiplePermissions(),
          ) { _ ->
            val hasBasicSim = DualSimCaller.hasBasicSimDetectionPermissions(appContext)
            val hasFullCall = DualSimCaller.hasCallingPermissions(appContext)
            vm.updateVoicePreferences { it.copy(callsModuleEnabled = hasBasicSim) }
            val deferred = pendingCallActionAfterPermission
            pendingCallActionAfterPermission = null
            if (hasBasicSim && deferred != null) {
              triggerMobileAction(deferred)
            } else {
              when {
                hasFullCall -> vm.showHubSuccess("Módulo Dual-SIM activado.")
                hasBasicSim ->
                  vm.showHubSuccess("Detección Dual-SIM activada (se abrirá el marcador al confirmar llamadas).")
                else ->
                  vm.showHubError("Para usar la detección Dual-SIM se necesitan permisos de Contactos y Teléfono.")
              }
            }
          }
        launchCallPermissionsPicker = {
          callPermissionLauncher.launch(
            arrayOf(
              Manifest.permission.READ_CONTACTS,
              Manifest.permission.CALL_PHONE,
              Manifest.permission.READ_PHONE_STATE,
            ),
          )
        }

        val reminderNotifLauncher =
          rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (!granted) {
              vm.showHubError("Sin permiso de notificaciones no verás el aviso visual del recordatorio.")
            }
          }
        requestReminderNotifPerm = {
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            reminderNotifLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
          }
        }

        val galleryPicker =
          rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
            if (uri != null) {
              scope.launch {
                ImageUtils.loadCompressedAttachment(appContext, uri, "imagen.jpg")
                  .onSuccess { vm.setAttachment(it, autoAskInVoice = uiState.isVoiceMode) }
                  .onFailure { vm.showHubError(it.message ?: "No se pudo leer esa imagen.") }
              }
            }
          }

        val pdfPicker =
          rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
            if (uri != null) {
              scope.launch {
                ImageUtils.loadPdfAttachment(appContext, uri, "documento.pdf")
                  .onSuccess { vm.setAttachment(it, autoAskInVoice = uiState.isVoiceMode) }
                  .onFailure { vm.showHubError(it.message ?: "No se pudo leer ese PDF.") }
              }
            }
          }

        val cameraLauncher =
          rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { captured ->
            val targetUri = pendingCameraUri
            val askVoice = autoSpeakAfterPhoto
            pendingCameraUri = null
            autoSpeakAfterPhoto = false
            if (captured && targetUri != null) {
              scope.launch {
                ImageUtils.loadCompressedAttachment(appContext, targetUri, "foto_camara.jpg")
                  .onSuccess { vm.setAttachment(it, autoAskInVoice = askVoice) }
                  .onFailure { vm.showHubError(it.message ?: "No se pudo procesar la foto.") }
              }
            }
          }

        fun ensureMicAndStartVoice() {
          val hasMic =
            ContextCompat.checkSelfPermission(appContext, Manifest.permission.RECORD_AUDIO) ==
              PackageManager.PERMISSION_GRANTED
          if (hasMic) {
            vm.startDictation(uiState.isVoiceMode)
          } else {
            micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
          }
        }

        fun launchBiometricPrompt() {
          runCatching {
            val executor = ContextCompat.getMainExecutor(this@MainActivity)
            val prompt =
              BiometricPrompt(
                this@MainActivity,
                executor,
                object : BiometricPrompt.AuthenticationCallback() {
                  override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    vm.onBiometricUnlockSuccess()
                  }

                  override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    vm.onBiometricUnlockError(errString.toString())
                  }
                },
              )
            val info =
              BiometricPrompt.PromptInfo.Builder()
                .setTitle("Alpha Móvil")
                .setSubtitle("Verifica tu identidad para continuar")
                .apply {
                  if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    setAllowedAuthenticators(biometricAuthenticators)
                  } else {
                    setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK)
                    setNegativeButtonText("Cancelar")
                  }
                }
                .build()
            prompt.authenticate(info)
          }.onFailure { err ->
            vm.onBiometricUnlockError(err.message ?: "No se pudo abrir la biometría del sistema.")
          }
        }

        LaunchedEffect(Unit) {
          vm.effects.collect { eff ->
            when (eff) {
              MobileUiEffect.RequestMicAndStartVoice -> ensureMicAndStartVoice()
              is MobileUiEffect.ResolveCallAction -> triggerMobileAction(eff.action)
              is MobileUiEffect.PlaceCallDirect -> {
                val started =
                  DualSimCaller.placeDirectOrDialCall(
                    appContext,
                    eff.phoneNumber,
                    eff.accountHandleId,
                  )
                if (!started) {
                  vm.showHubError("No se pudo iniciar la llamada en este dispositivo.")
                }
              }
              is MobileUiEffect.OpenSaveContact -> {
                val opened =
                  DualSimCaller.openSaveContactIntent(
                    appContext,
                    eff.phoneNumber,
                    eff.suggestedName,
                  )
                if (!opened) {
                  vm.showHubError("No se pudo abrir la aplicación de Contactos para guardar.")
                }
              }
              is MobileUiEffect.LookupUpdatedPhoneNumber -> {
                val lookedUp =
                  DualSimCaller.resolveCallConfirmation(
                    appContext,
                    MobileActionItem.CallAction(phoneNumber = eff.phoneNumber),
                  )
                if (lookedUp != null && lookedUp.isSavedContact) {
                  vm.applyLivePhoneLookupMatch(lookedUp)
                }
              }
              is MobileUiEffect.ScheduleReminder -> triggerMobileAction(eff.action)
              is MobileUiEffect.OpenLocalDocument -> openLocalDocument(eff.filePath, eff.mimeType)
              is MobileUiEffect.ShareLocalDocument -> shareLocalDocument(eff.filePath, eff.mimeType, eff.title)
              is MobileUiEffect.SetBackgroundService -> {
                if (eff.enabled) {
                  val perms =
                    buildList {
                      add(Manifest.permission.RECORD_AUDIO)
                      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        add(Manifest.permission.POST_NOTIFICATIONS)
                      }
                    }
                  val missing =
                    perms.any {
                      ContextCompat.checkSelfPermission(appContext, it) != PackageManager.PERMISSION_GRANTED
                    }
                  if (missing) {
                    bgPermissionLauncher.launch(perms.toTypedArray())
                  } else {
                    val started = AlphaVoiceService.start(appContext)
                    if (!started) {
                      vm.updateVoicePreferences { it.copy(backgroundListeningConsent = false) }
                      vm.showHubError("No se pudo iniciar la escucha en segundo plano en este dispositivo.")
                    }
                  }
                } else {
                  AlphaVoiceService.stop(appContext)
                }
              }
            }
          }
        }

        // Observador ligero de fin de llamada para cápsula post-llamada (15s) y accesibilidad WhatsApp
        LaunchedEffect(Unit) {
          AlphaWhatsAppAccessibilityService.dispatchEvents.collect { msg ->
            vm.showHubSuccess(msg)
          }
        }

        DisposableEffect(
          uiState.route,
          uiState.session.voicePrefs.callsModuleEnabled,
          uiState.session.voicePrefs.postCallCapsuleEnabled,
        ) {
          val watcher =
            if (
              uiState.route == AlphaRoute.HUB &&
                uiState.session.voicePrefs.callsModuleEnabled &&
                uiState.session.voicePrefs.postCallCapsuleEnabled
            ) {
              PostCallWatcher(appContext) { dur ->
                vm.triggerPostCallCapsule(dur)
              }.also { it.start() }
            } else {
              null
            }
          onDispose { watcher?.stop() }
        }

        // Efecto de arranque por ruta (mantenido después de triggerMobileAction)
        LaunchedEffect(uiState.route) {
          if (uiState.route == AlphaRoute.BIOMETRIC_LOCK) {
            launchBiometricPrompt()
          }
          if (uiState.route == AlphaRoute.HUB && pendingRecoveredCrash != null) {
            vm.reportRecoveredCrash(pendingRecoveredCrash.message, pendingRecoveredCrash.stack)
          }
          if (uiState.route == AlphaRoute.HUB && pendingBriefingFromWidget) {
            pendingBriefingFromWidget = false
            vm.runMobileDailyBriefing(speakAloud = true)
          }
          if (uiState.route == AlphaRoute.HUB && pendingShareIntent != null) {
            val shared = pendingShareIntent
            pendingShareIntent = null
            if (shared?.action == Intent.ACTION_SEND) {
              scope.launch { handleIncomingShareIntent(shared, vm) }
            }
          }
        }

        Crossfade(targetState = uiState.route, label = "rootRoute") { route ->
          when (route) {
            AlphaRoute.SPLASH ->
              AlphaStartupSplash(
                progress = uiState.splashProgress,
                statusLabel = uiState.splashStatus,
              )

            AlphaRoute.ACTIVATION ->
              ActivationScreen(
                session = uiState.session,
                isActivating = uiState.isActivating,
                isVerifyingPreview = uiState.isVerifyingPreview,
                errorMessage = uiState.activationError,
                noticeMessage = uiState.activationNotice,
                onPreviewToken = vm::previewToken,
                onActivate = vm::activateDevice,
              )

            AlphaRoute.BIOMETRIC_LOCK ->
              BiometricLockScreen(
                username = uiState.session.username,
                errorMessage = uiState.biometricError,
                onRequestUnlock = { launchBiometricPrompt() },
              )

            AlphaRoute.HUB ->
              AlphaMobileScreen(
                uiState = uiState,
                voiceStageState = voiceStageState,
                speakingMessageId = speakingId,
                isListeningVoice = isListening,
                biometricHardwareAvailable = biometricAvailable,
                onOrbTapped = vm::handleOrbTapped,
                onToggleVoiceChatMode = vm::toggleVoiceChatMode,
                onToggleContinuous = {
                  vm.updateVoicePreferences { it.copy(continuousLoop = !it.continuousLoop) }
                },
                onToggleSubtitles = {
                  vm.updateVoicePreferences { it.copy(showLiveSubtitles = !it.showLiveSubtitles) }
                },
                onStopSpeaking = vm::stopSpeaking,
                onUpdateComposer = vm::updateComposer,
                onSendMessage = vm::sendMessage,
                onPickGallery = {
                  galleryPicker.launch(
                    PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly),
                  )
                },
                onTakePhoto = {
                  runCatching {
                    val uri = ImageUtils.createTempCameraUri(appContext)
                    pendingCameraUri = uri
                    autoSpeakAfterPhoto = uiState.isVoiceMode
                    cameraLauncher.launch(uri)
                  }.onFailure {
                    vm.showHubError("No se pudo abrir la cámara en este dispositivo.")
                  }
                },
                onPickPdf = { pdfPicker.launch(arrayOf("application/pdf")) },
                onRemoveAttachment = { vm.setAttachment(null) },
                onToggleListening = {
                  if (isListening) vm.stopDictation() else ensureMicAndStartVoice()
                },
                onToggleAutoSpeak = {
                  vm.updateVoicePreferences { prefs -> prefs.copy(speakReplies = !prefs.speakReplies) }
                },
                onToggleSpeakMessage = vm::toggleSpeakMessage,
                onExecuteMobileAction = ::triggerMobileAction,
                onSelectCallSim = vm::updatePendingCallSim,
                onUpdateCallNumber = vm::updatePendingCallNumber,
                onSaveUnsavedContact = { call ->
                  val opened = DualSimCaller.openSaveContactIntent(appContext, call.phoneNumber)
                  if (!opened) {
                    vm.showHubError("No se pudo abrir la app de Contactos en este dispositivo.")
                  }
                },
                onConfirmPlaceCall = { call ->
                  vm.setPendingCallConfirmation(null)
                  val started =
                    DualSimCaller.placeDirectOrDialCall(
                      appContext,
                      call.phoneNumber,
                      call.selectedAccountHandleId,
                    )
                  if (!started) {
                    vm.showHubError("No se pudo iniciar la llamada en este dispositivo.")
                  }
                },
                onDismissCallConfirmation = { vm.setPendingCallConfirmation(null) },
                onDismissBanners = vm::dismissHubBanners,
                onOpenControls = { vm.setControlSheetVisible(true) },
                onDismissControls = { vm.setControlSheetVisible(false) },
                onRefreshPlan = vm::refreshPlanStatus,
                onUpdateVoicePrefs = vm::updateVoicePreferences,
                onToggleBackgroundConsent = { enable ->
                  vm.updateVoicePreferences { it.copy(backgroundListeningConsent = enable) }
                },
                onToggleCallsConsent = { enable ->
                  if (enable && !DualSimCaller.hasBasicSimDetectionPermissions(appContext)) {
                    runCatching {
                      callPermissionLauncher.launch(
                        arrayOf(
                          Manifest.permission.READ_CONTACTS,
                          Manifest.permission.CALL_PHONE,
                          Manifest.permission.READ_PHONE_STATE,
                        ),
                      )
                    }.onFailure { err ->
                      vm.showHubError(err.message ?: "No se pudo abrir el diálogo de permisos.")
                    }
                  } else {
                    vm.updateVoicePreferences { it.copy(callsModuleEnabled = enable) }
                  }
                },
                onSetTelemetryEnabled = vm::setTelemetryEnabled,
                onRequestBatteryOptimization = { openBatteryOptimizationSettings() },
                onSyncSharedMemories = { vm.syncSharedMemories(silent = false) },
                onDeleteSharedMemory = vm::deleteSharedMemoryItem,
                onClearSharedMemories = vm::clearAllSharedMemories,
                onCheckAppUpdate = { vm.checkAppUpdate(silent = false) },
                onInstallAppUpdate = vm::installAvailableUpdate,
                onDismissUpdateBanner = vm::dismissUpdateBanner,
                onClearChat = vm::clearConversation,
                onUnlinkDeviceOnly = vm::unlinkThisDevice,
                onEmergencyRevokeToken = vm::triggerEmergencyKillSwitch,
                onOpenPcSheet = { vm.setPcSheetVisible(true) },
                onDismissPcSheet = { vm.setPcSheetVisible(false) },
                onRefreshPcStatus = { vm.refreshPcBridgeStatus(silent = false) },
                onSendPcCommand = { prompt, kind ->
                  vm.executePcRemoteCommand(prompt = prompt, kind = kind, addUserBubble = true)
                },
                onRespondPcApproval = vm::respondPcRemoteApproval,
                onPcFileAction = { msgId, file, share ->
                  vm.openOrSharePcFile(messageId = msgId, file = file, share = share)
                },
                onFetchPcWorkspaceFile = { file, share ->
                  vm.fetchAndSharePcWorkspaceFile(file = file, share = share)
                },
                onOpenMeetingsBriefing = { tab -> vm.setMeetingsBriefingSheetVisible(true, tab) },
                onDismissMeetingsBriefing = { vm.setMeetingsBriefingSheetVisible(false) },
                onSelectMeetingsTab = vm::selectMeetingsSheetTab,
                onUpdateMeetingTitle = vm::updateActiveMeetingTitle,
                onUpdateMeetingDraftNote = vm::updateMeetingDraftNote,
                onAddMeetingNote = { note -> vm.appendMeetingNote(note) },
                onRemoveMeetingNote = vm::removeMeetingNoteAt,
                onDictateMeetingNote = vm::requestMeetingNoteDictation,
                onClearMeetingSession = vm::clearMeetingSession,
                onFinalizeMeeting = vm::finalizeMobileMeeting,
                onToggleBriefingSpeakAloud = vm::updateDailyBriefingSpeakAloud,
                onUpdateBriefingTime = vm::updateDailyBriefingTime,
                onRunDailyBriefing = { speak -> vm.runMobileDailyBriefing(speak) },
                onDismissPostCall = vm::dismissPostCallCapsule,
                onStartPostCallDictation = vm::startPostCallDictation,
                onSendTicketExpenseToPc = {
                  uiState.pendingAttachment?.let(vm::sendTicketExpenseToPc)
                },
                onCreatePhotoDossierPdfOnPc = {
                  uiState.pendingAttachment?.let(vm::createPhotoDossierPdfOnPc)
                },
                onSendWhatsAppAuto = { act ->
                  val autoAllowed = uiState.session.voicePrefs.autoSendWhatsAppAccessibility
                  if (autoAllowed && AlphaWhatsAppAccessibilityService.isEnabledInSettings(appContext)) {
                    AlphaWhatsAppAccessibilityService.armAutoSend(act.phone, act.text)
                    openWhatsAppDraft(act.phone, act.text)
                  } else {
                    if (!autoAllowed) {
                      vm.updateVoicePreferences { it.copy(autoSendWhatsAppAccessibility = true) }
                    }
                    vm.showHubSuccess("Activa 'Alpha · Envío Automático WhatsApp' en Accesibilidad y vuelve a pulsar Envío auto.")
                    runCatching { startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }
                  }
                },
              )
          }
        }
      }
    }
  }

  private fun hasRecordAudioPermission(): Boolean =
    ContextCompat.checkSelfPermission(applicationContext, Manifest.permission.RECORD_AUDIO) ==
      PackageManager.PERMISSION_GRANTED

  private fun isIgnoringBatteryOptimizations(): Boolean {
    val pm = runCatching { getSystemService(PowerManager::class.java) }.getOrNull() ?: return false
    return runCatching { pm.isIgnoringBatteryOptimizations(packageName) }.getOrDefault(false)
  }

  private fun openBatteryOptimizationSettings() {
    val direct =
      Intent(
        Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
        Uri.parse("package:$packageName"),
      )
    val fallbackList = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
    val fallbackApp =
      Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))
    runCatching { startActivity(direct) }
      .onFailure {
        runCatching { startActivity(fallbackList) }
          .onFailure { runCatching { startActivity(fallbackApp) } }
      }
  }

  override fun onStart() {
    super.onStart()
    val vm = viewModelRef
    vm?.setAppRuntimeState(
      inForeground = true,
      micGranted = hasRecordAudioPermission(),
      batteryExempt = isIgnoringBatteryOptimizations(),
    )
    val pending = vm?.uiState?.value?.pendingCallConfirmation
    if (pending != null && !pending.isSavedContact && DualSimCaller.hasBasicSimDetectionPermissions(applicationContext)) {
      val refreshed =
        DualSimCaller.resolveCallConfirmation(
          applicationContext,
          MobileActionItem.CallAction(phoneNumber = pending.phoneNumber),
        )
      if (refreshed != null && refreshed.isSavedContact) {
        vm.applyLivePhoneLookupMatch(refreshed)
      }
    }
  }

  override fun onStop() {
    viewModelRef?.setAppRuntimeState(
      inForeground = false,
      micGranted = hasRecordAudioPermission(),
      batteryExempt = isIgnoringBatteryOptimizations(),
    )
    super.onStop()
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    val vm = viewModelRef ?: return
    if (intent.action == "com.alphagenesis.mobile.ACTION_QUICK_VOICE") {
      if (!vm.uiState.value.isVoiceMode) vm.toggleVoiceChatMode()
      vm.handleOrbTapped()
      return
    }
    if (intent.action == "com.alphagenesis.mobile.ACTION_DAILY_BRIEFING") {
      if (vm.uiState.value.route == AlphaRoute.HUB) {
        vm.runMobileDailyBriefing(speakAloud = true)
      } else {
        pendingBriefingFromWidget = true
      }
      return
    }
    if (intent.action == Intent.ACTION_SEND) {
      pendingShareIntent = intent
      if (vm.uiState.value.route == AlphaRoute.HUB) {
        pendingShareIntent = null
        lifecycleScope.launch {
          handleIncomingShareIntent(intent, vm)
        }
      }
    }
  }

  private suspend fun handleIncomingShareIntent(intent: Intent, vm: AlphaAppViewModel) {
    val mime = intent.type.orEmpty().lowercase()
    val sharedText = intent.getStringExtra(Intent.EXTRA_TEXT)
    @Suppress("DEPRECATION")
    val streamUri: Uri? =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
      } else {
        intent.getParcelableExtra(Intent.EXTRA_STREAM)
      }

    when {
      mime.startsWith("image/") && streamUri != null -> {
        ImageUtils.loadCompressedAttachment(applicationContext, streamUri, "imagen_compartida.jpg")
          .onSuccess { vm.handleSharedContent(sharedText, it) }
          .onFailure { vm.showHubError(it.message ?: "No se pudo importar la imagen compartida.") }
      }
      mime == "application/pdf" && streamUri != null -> {
        ImageUtils.loadPdfAttachment(applicationContext, streamUri, "documento_compartido.pdf")
          .onSuccess { vm.handleSharedContent(sharedText, it) }
          .onFailure { vm.showHubError(it.message ?: "No se pudo leer el PDF compartido.") }
      }
      !sharedText.isNullOrBlank() -> {
        vm.handleSharedContent(sharedText, null)
      }
    }
  }

  private fun triggerAutoWhatsAppSend(action: MobileActionItem.WhatsAppAction) {
    if (AlphaWhatsAppAccessibilityService.isEnabledInSettings(applicationContext)) {
      AlphaWhatsAppAccessibilityService.armAutoSend(action.phone, action.text)
      openWhatsAppDraft(action.phone, action.text)
    } else {
      viewModelRef?.showHubSuccess("Activa el servicio de Accesibilidad de Alpha para envío automático.")
      runCatching { startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }
    }
  }

  private fun openWhatsAppDraft(phone: String, text: String) {
    val encodedText = URLEncoder.encode(text, "UTF-8")
    val cleanPhone = phone.filter { it.isDigit() }
    val url =
      if (cleanPhone.isNotBlank()) "https://wa.me/$cleanPhone?text=$encodedText"
      else "https://wa.me/?text=$encodedText"
    val waIntent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
    runCatching { startActivity(waIntent) }
      .onFailure {
        val share =
          Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, text)
          }
        startActivity(Intent.createChooser(share, "Enviar mensaje"))
      }
  }

  private fun openCalendarInsert(title: String, notes: String) {
    val calIntent =
      Intent(Intent.ACTION_INSERT).apply {
        data = CalendarContract.Events.CONTENT_URI
        putExtra(CalendarContract.Events.TITLE, title)
        if (notes.isNotBlank()) {
          putExtra(CalendarContract.Events.DESCRIPTION, notes)
        }
      }
    runCatching { startActivity(calIntent) }
      .onFailure { viewModelRef?.showHubError("No se encontró aplicación de Calendario en este dispositivo.") }
  }

  private fun openLocalDocument(filePath: String, mimeType: String) {
    val target = File(filePath)
    if (!target.exists() || !target.isFile) {
      viewModelRef?.showHubError("El documento ya no está en caché; vuelve a pedirlo al PC.")
      return
    }
    val contentUri =
      FileProvider.getUriForFile(applicationContext, "${applicationContext.packageName}.fileprovider", target)
    val resolvedMime = mimeType.ifBlank { "*/*" }
    val viewIntent =
      Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(contentUri, resolvedMime)
        clipData = ClipData.newRawUri(target.name, contentUri)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
    runCatching {
      startActivity(viewIntent)
    }.onFailure {
      shareLocalDocument(filePath, resolvedMime, target.name)
    }
  }

  private fun shareLocalDocument(filePath: String, mimeType: String, title: String) {
    val target = File(filePath)
    if (!target.exists() || !target.isFile) {
      viewModelRef?.showHubError("El documento ya no está en caché; vuelve a pedirlo al PC.")
      return
    }
    val contentUri =
      FileProvider.getUriForFile(applicationContext, "${applicationContext.packageName}.fileprovider", target)
    val resolvedMime = mimeType.ifBlank { "application/octet-stream" }
    val sendIntent =
      Intent(Intent.ACTION_SEND).apply {
        type = resolvedMime
        putExtra(Intent.EXTRA_STREAM, contentUri)
        putExtra(Intent.EXTRA_SUBJECT, title.ifBlank { target.name })
        clipData = ClipData.newRawUri(target.name, contentUri)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
    runCatching {
      startActivity(Intent.createChooser(sendIntent, "Compartir ${target.name}"))
    }.onFailure {
      viewModelRef?.showHubError("No se encontró ninguna aplicación para compartir este documento.")
    }
  }
}

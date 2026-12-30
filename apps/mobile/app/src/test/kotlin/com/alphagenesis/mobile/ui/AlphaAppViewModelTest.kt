package com.alphagenesis.mobile.ui

import com.alphagenesis.mobile.core.ChatMessage
import com.alphagenesis.mobile.core.CloudPlanSnapshot
import com.alphagenesis.mobile.core.PcBridgeStatus
import com.alphagenesis.mobile.core.PcCommandSnapshot
import com.alphagenesis.mobile.core.PcRemoteApproval
import com.alphagenesis.mobile.core.PcRemoteAttachment
import com.alphagenesis.mobile.core.PcRemoteChat
import com.alphagenesis.mobile.core.PcRemoteCreatedFile
import com.alphagenesis.mobile.core.PcRemoteFile
import com.alphagenesis.mobile.core.PendingAttachment
import com.alphagenesis.mobile.core.PendingCallConfirmation
import com.alphagenesis.mobile.core.SessionConfig
import com.alphagenesis.mobile.core.SharedMemoryItem
import com.alphagenesis.mobile.core.SimSlotInfo
import com.alphagenesis.mobile.core.VoicePreferences
import com.alphagenesis.mobile.core.VoiceProsodySignals
import com.alphagenesis.mobile.media.NoopVoiceController
import com.alphagenesis.mobile.media.VoiceController
import com.alphagenesis.mobile.network.GatewayChatReply
import com.alphagenesis.mobile.network.GatewayException
import com.alphagenesis.mobile.network.GatewayService
import com.alphagenesis.mobile.network.SelfRevokeOutcome
import com.alphagenesis.mobile.security.InMemorySessionStorage
import com.alphagenesis.mobile.service.AlphaBackgroundBridge
import com.alphagenesis.mobile.update.InstallLaunchOutcome
import com.alphagenesis.mobile.update.ReleaseUpdateInfo
import com.alphagenesis.mobile.update.UpdateCheckOutcome
import com.alphagenesis.mobile.update.UpdateController
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class AlphaAppViewModelTest {
  private val testDispatcher = StandardTestDispatcher()

  @Before
  fun setUp() {
    Dispatchers.setMain(testDispatcher)
  }

  @After
  fun tearDown() {
    Dispatchers.resetMain()
  }

  @Test
  fun coldLaunchWithoutTokenRequiresActivation() = runTest {
    val storage = InMemorySessionStorage()
    val vm =
      AlphaAppViewModel(
        storage = storage,
        gateway = FakeGatewayService(),
        voice = NoopVoiceController(),
        splashDelayMs = 0L,
      )
    advanceUntilIdle()
    assertEquals(AlphaRoute.ACTIVATION, vm.uiState.value.route)
    assertFalse(vm.uiState.value.session.hasToken)
  }

  @Test
  fun activationOpensVoiceModeFirstAndSavesEncryptedHistory() = runTest {
    val storage = InMemorySessionStorage()
    val fakeGateway = FakeGatewayService()
    val vm =
      AlphaAppViewModel(
        storage = storage,
        gateway = fakeGateway,
        voice = NoopVoiceController(),
        splashDelayMs = 0L,
      )
    advanceUntilIdle()

    vm.activateDevice(
      username = "Marta",
      email = "marta@alpha.test",
      token = "ALPHA-PULSE-01",
      gatewayUrl = "https://alpha-cloud-gateway.alphagenesis.workers.dev",
    )
    advanceUntilIdle()

    assertEquals(AlphaRoute.HUB, vm.uiState.value.route)
    assertTrue(vm.uiState.value.isVoiceMode)
    assertTrue(storage.load().hasToken)

    vm.sendMessage("Oye Alpha")
    advanceUntilIdle()
    assertEquals(2, vm.uiState.value.messages.size)
    assertEquals("Sí, Marta.", vm.uiState.value.messages.last().text)
    assertEquals(2, storage.loadHistory().size)

    vm.toggleVoiceChatMode()
    assertFalse(vm.uiState.value.isVoiceMode)

    vm.triggerEmergencyKillSwitch()
    advanceUntilIdle()
    assertEquals(AlphaRoute.ACTIVATION, vm.uiState.value.route)
    assertFalse(storage.load().hasToken)
    assertTrue(storage.loadHistory().isEmpty())
    assertTrue(fakeGateway.selfRevokeCalled)
  }

  @Test
  fun biometricLockProtectsLaunchUntilVerified() = runTest {
    val lockedSession =
      SessionConfig(
        gatewayUrl = "https://alpha-cloud-gateway.alphagenesis.workers.dev",
        token = "ALPHA-BIO-01",
        username = "Marta",
        deviceId = "andr_bio",
        planSnapshot = CloudPlanSnapshot(planName = "Alpha Pulse", maxDevices = 2),
        voicePrefs = VoicePreferences(biometricLockEnabled = true),
      )
    val storage = InMemorySessionStorage(lockedSession)
    val vm =
      AlphaAppViewModel(
        storage = storage,
        gateway = FakeGatewayService(),
        voice = NoopVoiceController(),
        splashDelayMs = 0L,
      )
    advanceUntilIdle()
    assertEquals(AlphaRoute.BIOMETRIC_LOCK, vm.uiState.value.route)

    vm.onBiometricUnlockSuccess()
    assertEquals(AlphaRoute.HUB, vm.uiState.value.route)
    assertTrue(vm.uiState.value.isVoiceMode)
  }

  @Test
  fun revokedTokenDuringChatLocksSessionImmediately() = runTest {
    val initial =
      SessionConfig(
        gatewayUrl = "https://alpha-cloud-gateway.alphagenesis.workers.dev",
        token = "ALPHA-REVOKED",
        username = "Carlos",
        deviceId = "andr_carlos",
        planSnapshot = CloudPlanSnapshot(planName = "Alpha Seed", maxDevices = 1),
      )
    val storage = InMemorySessionStorage(initial)
    val fakeGateway = FakeGatewayService(chatFailure = GatewayException(403, "DEVICE_NOT_AUTHORIZED", "Token revocado", locksSession = true))

    val vm =
      AlphaAppViewModel(
        storage = storage,
        gateway = fakeGateway,
        voice = NoopVoiceController(),
        splashDelayMs = 0L,
      )
    advanceUntilIdle()
    assertEquals(AlphaRoute.HUB, vm.uiState.value.route)

    vm.sendMessage("Hola")
    advanceUntilIdle()
    assertEquals(AlphaRoute.ACTIVATION, vm.uiState.value.route)
    assertFalse(storage.load().hasToken)
    assertEquals("Token revocado", vm.uiState.value.activationError)
  }

  @Test
  fun recoveredCrashUploadsToTelemetryAndShowsNotice() = runTest {
    val active =
      SessionConfig(
        gatewayUrl = "https://alpha-cloud-gateway.alphagenesis.workers.dev",
        token = "ALPHA-VALID-01",
        username = "Marta",
        deviceId = "andr_marta",
        planSnapshot = CloudPlanSnapshot(planName = "Alpha Pulse", maxDevices = 2),
        telemetryEnabled = true,
      )
    val storage = InMemorySessionStorage(active)
    val fakeGateway = FakeGatewayService()
    val vm =
      AlphaAppViewModel(
        storage = storage,
        gateway = fakeGateway,
        voice = NoopVoiceController(),
        splashDelayMs = 0L,
      )
    advanceUntilIdle()

    vm.reportRecoveredCrash("IllegalStateException: Test crash", "at MainActivity.kt:42")
    advanceUntilIdle()

    assertTrue(fakeGateway.lastTelemetrySource == "android-crash-box")
    assertTrue(vm.uiState.value.hubBannerError?.contains("Test crash") == true)
  }

  @Test
  fun backgroundLoopFiltersNoiseRearmsOnSilenceAndAnswersWakeWord() = runTest {
    val active =
      SessionConfig(
        gatewayUrl = "https://alpha-cloud-gateway.alphagenesis.workers.dev",
        token = "ALPHA-BG-01",
        username = "Alberto",
        deviceId = "andr_bg",
        planSnapshot = CloudPlanSnapshot(planName = "Alpha Pulse", maxDevices = 2),
        voicePrefs = VoicePreferences(backgroundListeningConsent = true, wakeWordInBackground = true),
      )
    val fakeVoice = FakeControllableVoiceController()
    AlphaBackgroundBridge.setRunning(running = true, paused = false)
    val vm =
      AlphaAppViewModel(
        storage = InMemorySessionStorage(active),
        gateway = FakeGatewayService(),
        voice = fakeVoice,
        splashDelayMs = 0L,
      )
    advanceUntilIdle()

    vm.setAppRuntimeState(inForeground = true, micGranted = true)
    vm.setAppRuntimeState(inForeground = false, micGranted = true)
    advanceTimeBy(400L)
    advanceUntilIdle()
    assertEquals(1, fakeVoice.startListeningCalls)

    // Silencio normal -> NO muestra banner de error y vuelve a armarse en 2o plano
    fakeVoice.triggerSilenceTimeout()
    assertEquals(null, vm.uiState.value.hubBannerError)
    advanceTimeBy(750L)
    advanceUntilIdle()
    assertEquals(2, fakeVoice.startListeningCalls)

    // Frase de fondo sin decir "Alpha" -> ignorada sin llamar al Gateway, re-armando micro
    fakeVoice.triggerResult("hola buenas tardes qué calor hace hoy")
    assertTrue(vm.uiState.value.messages.isEmpty())
    advanceTimeBy(400L)
    advanceUntilIdle()
    assertEquals(3, fakeVoice.startListeningCalls)

    // Con palabra "Alpha" + orden -> limpia prefijo y responde en voz
    fakeVoice.triggerResult("Oye Alpha dime el resumen de hoy")
    advanceUntilIdle()
    assertEquals(2, vm.uiState.value.messages.size)
    assertEquals("dime el resumen de hoy", vm.uiState.value.messages.first().text)
    assertTrue(fakeVoice.spokenTexts.isNotEmpty())
  }

  @Test
  fun updaterDetectsAvailableVersionAndKeepsSessionOnInstall() = runTest {
    val active =
      SessionConfig(
        gatewayUrl = "https://alpha-cloud-gateway.alphagenesis.workers.dev",
        token = "ALPHA-UPD-01",
        username = "Marta",
        deviceId = "andr_upd",
        planSnapshot = CloudPlanSnapshot(planName = "Alpha Pulse", maxDevices = 2),
      )
    val fakeUpdater =
      FakeUpdateController(
        available =
          ReleaseUpdateInfo(
            versionName = "0.1.9",
            releaseTag = "v0.1.9",
            downloadUrl = "https://github.com/alphaddiction/alphagenesis/releases/download/v0.1.9/Alpha-Mobile-0.1.9.apk",
            assetName = "Alpha-Mobile-0.1.9.apk",
            sizeBytes = 21_500_000L,
          ),
      )
    val vm =
      AlphaAppViewModel(
        storage = InMemorySessionStorage(active),
        gateway = FakeGatewayService(),
        voice = NoopVoiceController(),
        updater = fakeUpdater,
        appVersion = "0.1.8",
        splashDelayMs = 0L,
      )
    advanceUntilIdle()

    assertEquals("0.1.9", vm.uiState.value.availableUpdate?.versionName)
    vm.installAvailableUpdate()
    advanceUntilIdle()
    assertTrue(fakeUpdater.installCalled)
    assertEquals(AlphaRoute.HUB, vm.uiState.value.route)
  }

  @Test
  fun pendingCallVoiceAllowsNumberEditAndConfirmWithoutQuota() = runTest {
    val active =
      SessionConfig(
        gatewayUrl = "https://alpha-cloud-gateway.alphagenesis.workers.dev",
        token = "ALPHA-CALL-01",
        username = "Alberto",
        deviceId = "andr_call",
        planSnapshot = CloudPlanSnapshot(planName = "Alpha Pulse", maxDevices = 2),
      )
    val fakeVoice = FakeControllableVoiceController()
    val fakeGateway = FakeGatewayService()
    val vm =
      AlphaAppViewModel(
        storage = InMemorySessionStorage(active),
        gateway = fakeGateway,
        voice = fakeVoice,
        splashDelayMs = 0L,
      )
    advanceUntilIdle()
    val collectedEffects = mutableListOf<MobileUiEffect>()
    val job = launch { vm.effects.collect { collectedEffects.add(it) } }

    vm.setAppRuntimeState(inForeground = true, micGranted = true)
    vm.presentCallConfirmationAndSpeak(
      PendingCallConfirmation(
        displayName = "642 35 12 08",
        phoneNumber = "642351208",
        detectedSimLabel = "SIM 1",
        detectionSource = "SIM predeterminada",
        selectedAccountHandleId = "sim1_handle",
        availableSims = listOf(SimSlotInfo(1, "SIM 1", "sim1_handle", 1)),
        isSavedContact = false,
      ),
    )
    advanceTimeBy(300L)
    advanceUntilIdle()
    assertTrue(fakeVoice.startListeningCalls >= 1)

    fakeVoice.triggerResult("no, termina en 99")
    assertEquals("642351299", vm.uiState.value.pendingCallConfirmation?.phoneNumber)

    fakeVoice.triggerResult("sí, te lo confirmo")
    advanceUntilIdle()
    assertEquals(null, vm.uiState.value.pendingCallConfirmation)
    assertTrue(
      collectedEffects.any {
        it is MobileUiEffect.PlaceCallDirect && it.phoneNumber == "642351299" && it.accountHandleId == "sim1_handle"
      },
    )
    job.cancel()
  }

  @Test
  fun unsavedCallSupportsVoiceSaveLiveMatchAndTypedCallRouting() = runTest {
    val active =
      SessionConfig(
        gatewayUrl = "https://alpha-cloud-gateway.alphagenesis.workers.dev",
        token = "ALPHA-SAVE-01",
        username = "Alberto",
        deviceId = "andr_save",
        planSnapshot = CloudPlanSnapshot(planName = "Alpha Pulse", maxDevices = 2),
      )
    val fakeVoice = FakeControllableVoiceController()
    val vm =
      AlphaAppViewModel(
        storage = InMemorySessionStorage(active),
        gateway = FakeGatewayService(),
        voice = fakeVoice,
        splashDelayMs = 0L,
      )
    advanceUntilIdle()
    val collectedEffects = mutableListOf<MobileUiEffect>()
    val job = launch { vm.effects.collect { collectedEffects.add(it) } }

    vm.setAppRuntimeState(inForeground = true, micGranted = true)
    vm.presentCallConfirmationAndSpeak(
      PendingCallConfirmation(
        displayName = "642 35 12 08",
        phoneNumber = "642351208",
        detectedSimLabel = "SIM 1",
        detectionSource = "No guardado en agenda ni cuentas",
        selectedAccountHandleId = "sim1_handle",
        availableSims = listOf(SimSlotInfo(1, "SIM 1", "sim1_handle", 1)),
        isSavedContact = false,
      ),
    )
    advanceTimeBy(300L)
    advanceUntilIdle()

    fakeVoice.triggerResult("guárdalo como Juan Taller")
    advanceUntilIdle()
    assertTrue(
      collectedEffects.any {
        it is MobileUiEffect.OpenSaveContact && it.phoneNumber == "642351208" && it.suggestedName == "Juan Taller"
      },
    )

    // Si el número coincide tras guardarlo/editarlo, se actualiza al nombre real guardado
    vm.applyLivePhoneLookupMatch(
      PendingCallConfirmation(
        displayName = "Juan Taller",
        phoneNumber = "642351208",
        detectedSimLabel = "SIM 1",
        detectionSource = "Guardado en Google (alberto@gmail.com)",
        selectedAccountHandleId = "sim1_handle",
        availableSims = listOf(SimSlotInfo(1, "SIM 1", "sim1_handle", 1)),
        isSavedContact = true,
      ),
    )
    assertTrue(vm.uiState.value.pendingCallConfirmation?.isSavedContact == true)
    assertEquals("Juan Taller", vm.uiState.value.pendingCallConfirmation?.displayName)

    // Teclear un número directo en chat también dispara ResolveCallAction local
    vm.sendMessage("llama al 612 34 56 78")
    advanceUntilIdle()
    assertTrue(
      collectedEffects.any {
        it is MobileUiEffect.ResolveCallAction && it.action.phoneNumber == "612345678"
      },
    )

    // Pedir un recordatorio relativo lo programa al instante localmente y lo confirma en voz
    vm.sendMessage("avísame en 5 minutos de revisar contrato")
    advanceUntilIdle()
    assertTrue(
      collectedEffects.any {
        it is MobileUiEffect.ScheduleReminder && it.action.minutesFromNow == 5 && it.action.title.contains("Revisar contrato", ignoreCase = true)
      },
    )
    job.cancel()
  }

  @Test
  fun sharedMemorySyncLoadsFromGatewayAndSavesActionMemoryTag() = runTest {
    val active =
      SessionConfig(
        gatewayUrl = "https://alpha-cloud-gateway.alphagenesis.workers.dev",
        token = "ALPHA-MEM-01",
        username = "Marta",
        deviceId = "andr_mem",
        planSnapshot = CloudPlanSnapshot(planName = "Alpha Pulse", maxDevices = 2),
      )
    val storage = InMemorySessionStorage(active)
    val fakeGateway =
      FakeGatewayService(
        chatReply = "Apuntado, Marta. [ACTION_MEMORY|category=Preference|text=Prefiere SIM 2 para trabajo]",
        initialMemories =
          mutableListOf(
            SharedMemoryItem(
              id = "pc_mem_1",
              category = "Project",
              content = "Cliente Norte S.L. quiere facturas los lunes.",
              source = "desktop",
            ),
          ),
      )
    val vm =
      AlphaAppViewModel(
        storage = storage,
        gateway = fakeGateway,
        voice = NoopVoiceController(),
        splashDelayMs = 0L,
      )
    advanceUntilIdle()

    assertTrue(vm.uiState.value.sharedMemories.any { it.id == "pc_mem_1" })

    vm.sendMessage("Recuerda que prefiero SIM 2 para trabajo")
    advanceUntilIdle()
    assertTrue(vm.uiState.value.sharedMemories.any { it.content.contains("Prefiere SIM 2") })
    assertTrue(fakeGateway.memories.any { it.content.contains("Prefiere SIM 2") })
  }

  @Test
  fun emotionalAdaptationDefaultsOffModulatesOnlyWhenEnabledAndNeverPersistsLabels() = runTest {
    // 1. Por defecto viene desactivado y no altera ni prompt ni ritmo TTS
    assertFalse(VoicePreferences().emotionalAdaptationEnabled)

    val storageOff =
      InMemorySessionStorage(
        SessionConfig(
          gatewayUrl = "https://alpha-cloud-gateway.alphagenesis.workers.dev",
          token = "ALPHA-TEST-0001",
          username = "Marta",
          deviceId = "dev_m",
          planSnapshot = CloudPlanSnapshot(planName = "Alpha Pulse"),
          voicePrefs = VoicePreferences(speakReplies = true, speechRate = 1.0f),
        ),
      )
    val voiceOff = FakeControllableVoiceController()
    val gatewayOff = FakeGatewayService(chatReply = "Listo Marta.")
    val vmOff = AlphaAppViewModel(storageOff, gatewayOff, voiceOff, splashDelayMs = 0L)
    advanceUntilIdle()

    vmOff.sendMessage("Estoy agotado, no puedo más", forceAutoSpeak = true)
    advanceUntilIdle()
    assertFalse(gatewayOff.lastSystemPrompt.orEmpty().contains("CALIBRACIÓN CONVERSACIONAL DE SESIÓN"))
    assertEquals(1.0f, voiceOff.lastPrefsUsed?.speechRate)

    // 2. Activado: calibra prompt discretamente y ajusta ritmo temporal sin persistir etiqueta ni cambiar speechRate guardado
    val storageOn =
      InMemorySessionStorage(
        SessionConfig(
          gatewayUrl = "https://alpha-cloud-gateway.alphagenesis.workers.dev",
          token = "ALPHA-TEST-0001",
          username = "Marta",
          deviceId = "dev_m",
          planSnapshot = CloudPlanSnapshot(planName = "Alpha Pulse"),
          voicePrefs = VoicePreferences(speakReplies = true, speechRate = 1.0f, emotionalAdaptationEnabled = true),
        ),
      )
    val voiceOn = FakeControllableVoiceController()
    val gatewayOn =
      FakeGatewayService(
        chatReply =
          "Aquí tienes lo esencial.\n[ACTION_MEMORY|category=Preference|text=El usuario está frustrado y agotado]",
      )
    val vmOn = AlphaAppViewModel(storageOn, gatewayOn, voiceOn, splashDelayMs = 0L)
    advanceUntilIdle()

    vmOn.sendMessage("Estoy agotado, llevo demasiadas horas", forceAutoSpeak = true)
    advanceUntilIdle()
    assertTrue(gatewayOn.lastSystemPrompt.orEmpty().contains("CALIBRACIÓN CONVERSACIONAL DE SESIÓN"))
    assertEquals(0.92f, voiceOn.lastPrefsUsed?.speechRate ?: 0f, 0.001f)
    assertEquals(1.0f, storageOn.load().voicePrefs.speechRate, 0.001f)
    assertTrue(vmOn.uiState.value.sharedMemories.isEmpty())
    assertTrue(gatewayOn.memories.isEmpty())

    // 3. Corrección del usuario descarta inmediatamente la calibración
    vmOn.sendMessage("Malinterpretaste, no estoy cansado", forceAutoSpeak = true)
    advanceUntilIdle()
    assertFalse(gatewayOn.lastSystemPrompt.orEmpty().contains("CALIBRACIÓN CONVERSACIONAL DE SESIÓN"))
    assertEquals(1.0f, voiceOn.lastPrefsUsed?.speechRate ?: 0f, 0.001f)
  }

  @Test
  fun startDictationPassesPauseToleranceBackgroundShieldAndGatesPhase2Prosody() = runTest {
    val storage =
      InMemorySessionStorage(
        SessionConfig(
          gatewayUrl = "https://alpha-cloud-gateway.alphagenesis.workers.dev",
          token = "ALPHA-TEST-0001",
          username = "Marta",
          deviceId = "dev_m",
          planSnapshot = CloudPlanSnapshot(planName = "Alpha Pulse"),
          voicePrefs =
            VoicePreferences(
              speakReplies = true,
              pauseToleranceMs = 4500L,
              filterBackgroundVoices = true,
              emotionalAdaptationEnabled = true,
              voiceProsodyAnalysisEnabled = true,
            ),
        ),
      )
    val voice = FakeControllableVoiceController()
    val gateway = FakeGatewayService(chatReply = "Anotado Marta.")
    val vm = AlphaAppViewModel(storage, gateway, voice, splashDelayMs = 0L)
    advanceUntilIdle()

    // Sembrar base vocal en turno 1
    voice.nextTurnVoiceSignals =
      VoiceProsodySignals(
        speakingRateWordsPerSec = 3.2f,
        pauseRatio = 0.08f,
        rmsEnergyMean = 0.30f,
        utteranceDurationMs = 2400L,
        estimatedSnrDb = 15f,
      )
    vm.startDictation(autoSendFromVoiceMode = true)
    assertEquals(4500L, voice.lastPauseDelayMs)
    assertTrue(voice.lastFilterBackgroundVoices)
    voice.triggerResult("Vamos a revisar los ingresos de este mes")
    advanceUntilIdle()
    assertFalse(gateway.lastSystemPrompt.orEmpty().contains("CALIBRACIÓN CONVERSACIONAL DE SESIÓN"))

    // Turno 2 con caída vocal sostenida -> activa calibración discreta por Fase 2
    voice.nextTurnVoiceSignals =
      VoiceProsodySignals(
        speakingRateWordsPerSec = 1.9f,
        pauseRatio = 0.38f,
        rmsEnergyMean = 0.14f,
        utteranceDurationMs = 3100L,
        estimatedSnrDb = 15f,
      )
    vm.startDictation(autoSendFromVoiceMode = true)
    voice.triggerResult("Necesito terminar estas líneas antes de cerrar")
    advanceUntilIdle()
    assertTrue(gateway.lastSystemPrompt.orEmpty().contains("CALIBRACIÓN CONVERSACIONAL DE SESIÓN"))
  }

  @Test
  fun pcBridgeInjectsLiveContextAndExecutesRemoteActionWithApprovalAndScreenshot() = runTest {
    val storage =
      InMemorySessionStorage(
        SessionConfig(
          gatewayUrl = "https://alpha-cloud-gateway.alphagenesis.workers.dev",
          token = "ALPHA-PC-BRIDGE",
          username = "Alberto",
          deviceId = "andr_pc_1",
          planSnapshot = CloudPlanSnapshot(planName = "Alpha Pulse"),
        ),
      )
    val fakeGateway =
      FakeGatewayService(
        chatReply = "Mirando tu ordenador ahora mismo. [ACTION_PC|kind=screen_capture|prompt=Captura pantalla PC]",
        pcStatus =
          PcBridgeStatus(
            pcOnline = true,
            remoteEnabled = true,
            pcHostname = "DESKTOP-MAIN",
            workspacePath = "C:\\AlphaWorkspace",
            workspaceFilesCount = 3,
            recentFiles = listOf(PcRemoteFile(name = "notas.md", relPath = "notas.md")),
            recentChats = listOf(PcRemoteChat(title = "Diseño App", summary = "Todo en orden")),
            activeWindows = listOf("Visual Studio Code"),
          ),
        pollSnapshots =
          ArrayDeque(
            listOf(
              PcCommandSnapshot(
                id = "rpc_test_99",
                kind = "screen_capture",
                status = "needs_approval",
                progressText = "Esperando tu confirmación en el móvil...",
                pendingApproval =
                  PcRemoteApproval(
                    commandId = "rpc_test_99",
                    approvalId = "apr_test_99",
                    toolName = "screen_capture_analyze",
                    summary = "Capturar pantalla actual de tu PC",
                    allowSession = true,
                  ),
              ),
              PcCommandSnapshot(
                id = "rpc_test_99",
                kind = "screen_capture",
                status = "completed",
                responseText = "En tu PC tienes Visual Studio Code abierto.",
                attachments =
                  listOf(PcRemoteAttachment(name = "desktop.jpg", mimeType = "image/jpeg", base64 = "ZmFrZV9qcGVn")),
                createdFiles =
                  listOf(PcRemoteCreatedFile(kind = "markdown", fileName = "resumen.md", filePath = "C:\\AlphaWorkspace\\resumen.md")),
              ),
            ),
          ),
      )

    val vm = AlphaAppViewModel(storage, fakeGateway, NoopVoiceController(), splashDelayMs = 0L)
    advanceUntilIdle()

    assertTrue(vm.uiState.value.pcBridgeStatus.pcOnline)
    assertEquals("DESKTOP-MAIN", vm.uiState.value.pcBridgeStatus.pcHostname)

    vm.sendMessage("Oye mira qué hay en mi PC")
    advanceTimeBy(200L)

    val sysPrompt = fakeGateway.lastSystemPrompt.orEmpty()
    assertTrue(sysPrompt.contains("DESKTOP-MAIN"))
    assertTrue(sysPrompt.contains("notas.md"))
    assertTrue(sysPrompt.contains("Visual Studio Code"))
    assertFalse(sysPrompt.contains("Alpha Móvil NO tiene acceso directo al sistema de archivos"))

    val pending = vm.uiState.value.pendingPcApproval
    assertNotNull(pending)
    assertEquals("apr_test_99", pending?.approvalId)

    vm.respondPcRemoteApproval("allow_once")
    advanceUntilIdle()

    assertEquals("allow_once", fakeGateway.lastSubmittedApprovalDecision)
    val completedMsg = vm.uiState.value.messages.lastOrNull { it.attachedImageBase64 != null }
    assertNotNull(completedMsg)
    assertEquals("ZmFrZV9qcGVn", completedMsg?.attachedImageBase64)
    assertEquals("resumen.md", completedMsg?.pcCreatedFiles?.firstOrNull()?.fileName)
  }

  @Test
  fun pcBridgeStreamsPartialResponseAndSpeaksSentenceChunksLive() = runTest {
    val storage =
      InMemorySessionStorage(
        SessionConfig(
          gatewayUrl = "https://alpha-cloud-gateway.alphagenesis.workers.dev",
          token = "ALPHA-PC-STREAM",
          username = "Alberto",
          deviceId = "andr_pc_2",
          voicePrefs = VoicePreferences(speakReplies = true),
          planSnapshot = CloudPlanSnapshot(planName = "Alpha Pulse"),
        ),
      )
    val voice = FakeControllableVoiceController()
    val streamingGateway =
      FakeGatewayService(
        pcStatus = PcBridgeStatus(pcOnline = true, remoteEnabled = true, pcHostname = "WS-PC"),
        streamSnapshots =
          listOf(
            PcCommandSnapshot(
              id = "rpc_stream_1",
              status = "running",
              progressText = "Respondiendo...",
              responseText = "Primera frase desde el ordenador. ",
            ),
            PcCommandSnapshot(
              id = "rpc_stream_1",
              status = "completed",
              responseText = "Primera frase desde el ordenador. Segunda frase final.",
            ),
          ),
      )

    val vm = AlphaAppViewModel(storage, streamingGateway, voice, splashDelayMs = 0L)
    advanceUntilIdle()
    vm.executePcRemoteCommand("Comprueba el informe", kind = "chat_task")
    advanceUntilIdle()

    assertFalse(vm.uiState.value.pcBridgeBusy)
    assertEquals(
      "Primera frase desde el ordenador. Segunda frase final.",
      vm.uiState.value.messages.last().text,
    )
    assertEquals(
      listOf("Primera frase desde el ordenador.", "Segunda frase final."),
      voice.spokenTexts,
    )
  }

  @Test
  fun mobileMeetingCaptureAndPcExportDispatchesStructuredPrompt() = runTest {
    val storage =
      InMemorySessionStorage(
        SessionConfig(
          gatewayUrl = "https://alpha-cloud-gateway.alphagenesis.workers.dev",
          token = "ALPHA-MTG-PC",
          username = "Alberto",
          deviceId = "andr_mtg_1",
          planSnapshot = CloudPlanSnapshot(planName = "Alpha Pulse"),
        ),
      )
    val voice = FakeControllableVoiceController()
    val gw =
      FakeGatewayService(
        pcStatus = PcBridgeStatus(pcOnline = true, remoteEnabled = true, pcHostname = "WS-MAIN"),
        streamSnapshots =
          listOf(
            PcCommandSnapshot(
              id = "rpc_mtg_1",
              status = "completed",
              responseText = "Acta guardada en Reuniones/comite_q1.docx",
            ),
          ),
      )
    val vm = AlphaAppViewModel(storage, gw, voice, splashDelayMs = 0L)
    advanceUntilIdle()

    vm.setMeetingsBriefingSheetVisible(true, initialTab = 0)
    assertTrue(vm.uiState.value.showMeetingsBriefingSheet)
    vm.updateActiveMeetingTitle("Comité Q1")
    vm.requestMeetingNoteDictation()
    vm.startDictation(autoSendFromVoiceMode = false)
    voice.triggerResult("Aprobamos despliegue")
    assertEquals(1, vm.uiState.value.meetingNotes.size)
    assertTrue(vm.uiState.value.meetingNotes.first().contains("Aprobamos despliegue"))

    vm.appendMeetingNote("Carlos revisa pruebas")
    assertEquals(2, vm.uiState.value.meetingNotes.size)

    vm.finalizeMobileMeeting(saveOnPcIfOnline = true)
    advanceUntilIdle()

    assertFalse(vm.uiState.value.showMeetingsBriefingSheet)
    assertTrue(vm.uiState.value.messages.any { it.text.contains("comite_q1.docx") })
  }

  @Test
  fun dailyBriefingRunsLocallyWithVoiceWhenPcOffline() = runTest {
    val storage =
      InMemorySessionStorage(
        SessionConfig(
          gatewayUrl = "https://alpha-cloud-gateway.alphagenesis.workers.dev",
          token = "ALPHA-BRF-LOCAL",
          username = "Marta",
          deviceId = "andr_brf_1",
          voicePrefs = VoicePreferences(speakReplies = false),
          planSnapshot = CloudPlanSnapshot(planName = "Alpha Seed", maxDevices = 1),
        ),
      )
    val voice = FakeControllableVoiceController()
    val gw =
      FakeGatewayService(
        pcStatus = PcBridgeStatus(pcOnline = false, remoteEnabled = false),
        chatReply = "Buenos días Marta. Hoy tienes revisión a las diez y dos recordatorios pendientes.",
      )
    val vm = AlphaAppViewModel(storage, gw, voice, splashDelayMs = 0L)
    advanceUntilIdle()

    vm.runMobileDailyBriefing(speakAloud = true)
    advanceUntilIdle()

    assertTrue(vm.uiState.value.messages.last().text.contains("Buenos días Marta"))
    assertTrue(voice.spokenTexts.any { it.contains("Buenos días Marta") })
  }

  @Test
  fun planSnapshotIdentifiesEnterpriseOrCoreForFullSettingsVsEssentialSeedPulse() {
    val seed = CloudPlanSnapshot(plan = "free", planId = "free", planName = "Alpha Seed", role = "user")
    val pulse = CloudPlanSnapshot(plan = "pro", planId = "pro", planName = "Alpha Pulse", role = "user")
    val enterprise = CloudPlanSnapshot(plan = "enterprise", planId = "enterprise", planName = "Alpha Enterprise", role = "user")
    val owner = CloudPlanSnapshot(plan = "owner", planId = "owner", planName = "Alpha Core", role = "admin")

    assertFalse(seed.isEnterpriseOrCore())
    assertFalse(pulse.isEnterpriseOrCore())
    assertTrue(enterprise.isEnterpriseOrCore())
    assertTrue(owner.isEnterpriseOrCore())
  }

  @Test
  fun pcBridgeCreatedFileWithFileIdAutoCachesLocallyDeletesCloudCopyAndOpensOrShares() = runTest {
    val tmpCacheDir = kotlin.io.path.createTempDirectory("alpha_pc_docs_test_").toFile()
    try {
      val storage =
        InMemorySessionStorage(
          SessionConfig(
            gatewayUrl = "https://alpha-cloud-gateway.alphagenesis.workers.dev",
            token = "ALPHA-FILE-1",
            username = "Alberto",
            deviceId = "andr_file_1",
            planSnapshot = CloudPlanSnapshot(planName = "Alpha Pulse"),
          ),
        )
      val gw =
        FakeGatewayService(
          pcStatus = PcBridgeStatus(pcOnline = true, remoteEnabled = true, pcHostname = "WORK-PC"),
          streamSnapshots =
            listOf(
              PcCommandSnapshot(
                id = "rpc_pdf_1",
                status = "completed",
                responseText = "Archivo presupuesto.pdf enviado.",
                createdFiles =
                  listOf(
                    PcRemoteCreatedFile(
                      kind = "pdf",
                      fileName = "presupuesto.pdf",
                      filePath = "C:\\AlphaWorkspace\\presupuesto.pdf",
                      fileId = "bf_pdf_99",
                      mimeType = "application/pdf",
                      sizeBytes = 18L,
                    ),
                  ),
              ),
            ),
        )
      val vm = AlphaAppViewModel(storage, gw, NoopVoiceController(), splashDelayMs = 0L, pcDocsCacheDir = tmpCacheDir)
      val collectedEffects = mutableListOf<MobileUiEffect>()
      val job = launch { vm.effects.collect { collectedEffects.add(it) } }
      advanceUntilIdle()

      vm.executePcRemoteCommand("Pásame presupuesto.pdf al móvil", kind = "chat_task")
      advanceUntilIdle()

      assertEquals("bf_pdf_99", gw.lastDownloadedFileId)
      assertEquals(listOf("bf_pdf_99"), gw.deletedFileIds)

      val msg = vm.uiState.value.messages.last()
      val cachedFile = msg.pcCreatedFiles.first()
      assertTrue(cachedFile.localCachedPath.isNotBlank())
      assertEquals("", cachedFile.fileId)
      assertTrue(File(cachedFile.localCachedPath).exists())

      vm.openOrSharePcFile(msg.id, cachedFile, share = true)
      vm.openOrSharePcFile(msg.id, cachedFile, share = false)
      advanceUntilIdle()

      assertTrue(
        collectedEffects.any {
          it is MobileUiEffect.ShareLocalDocument && it.mimeType == "application/pdf" && it.title == "presupuesto.pdf"
        },
      )
      assertTrue(
        collectedEffects.any {
          it is MobileUiEffect.OpenLocalDocument && it.mimeType == "application/pdf"
        },
      )
      job.cancel()
    } finally {
      tmpCacheDir.deleteRecursively()
    }
  }

  @Test
  fun fetchWorkspaceFileDispatchesFetchFileWithPathAndEmitsShareEffect() = runTest {
    val tmpCacheDir = kotlin.io.path.createTempDirectory("alpha_pc_ws_test_").toFile()
    try {
      val storage =
        InMemorySessionStorage(
          SessionConfig(
            gatewayUrl = "https://alpha-cloud-gateway.alphagenesis.workers.dev",
            token = "ALPHA-FILE-2",
            username = "Alberto",
            deviceId = "andr_file_2",
            planSnapshot = CloudPlanSnapshot(planName = "Alpha Pulse"),
          ),
        )
      val gw =
        FakeGatewayService(
          pcStatus = PcBridgeStatus(pcOnline = true, remoteEnabled = true, pcHostname = "WORK-PC"),
          streamSnapshots =
            listOf(
              PcCommandSnapshot(
                id = "rpc_fetch_2",
                kind = "fetch_file",
                status = "completed",
                responseText = "Listo",
                createdFiles =
                  listOf(
                    PcRemoteCreatedFile(
                      kind = "pdf",
                      fileName = "contrato.pdf",
                      filePath = "C:\\AlphaWorkspace\\docs\\contrato.pdf",
                      fileId = "bf_ws_2",
                      mimeType = "application/pdf",
                      sizeBytes = 12L,
                    ),
                  ),
              ),
            ),
        )
      val vm = AlphaAppViewModel(storage, gw, NoopVoiceController(), splashDelayMs = 0L, pcDocsCacheDir = tmpCacheDir)
      val collectedEffects = mutableListOf<MobileUiEffect>()
      val job = launch { vm.effects.collect { collectedEffects.add(it) } }
      advanceUntilIdle()

      vm.fetchAndSharePcWorkspaceFile(
        PcRemoteFile(name = "contrato.pdf", relPath = "docs/contrato.pdf", isDir = false, sizeBytes = 4096L),
        share = true,
      )
      advanceUntilIdle()

      assertEquals("fetch_file", gw.lastSendPcKind)
      assertEquals("docs/contrato.pdf", gw.lastSendPcPath)
      assertTrue(
        collectedEffects.any {
          it is MobileUiEffect.ShareLocalDocument && it.title == "contrato.pdf" && it.mimeType == "application/pdf"
        },
      )
      job.cancel()
    } finally {
      tmpCacheDir.deleteRecursively()
    }
  }

  @Test
  fun enablingHighPrecisionCloudSttConfiguresGlossaryAndDisablesCleanly() = runTest {
    val storage =
      InMemorySessionStorage(
        SessionConfig(
          gatewayUrl = "https://alpha-cloud-gateway.alphagenesis.workers.dev",
          token = "ALPHA-STT-01",
          username = "Alberto",
          deviceId = "andr_stt_1",
          planSnapshot = CloudPlanSnapshot(planName = "Alpha Pulse"),
        ),
      )
    val seeded = SharedMemoryItem(id = "m1", title = "Primal Evolved", content = "Servidor juego")
    storage.saveSharedMemories(listOf(seeded))
    val voice = FakeControllableVoiceController()
    val vm =
      AlphaAppViewModel(
        storage,
        FakeGatewayService(initialMemories = mutableListOf(seeded)),
        voice,
        splashDelayMs = 0L,
      )
    advanceUntilIdle()

    assertEquals(false, voice.lastCloudSttEnabled)
    vm.updateVoicePreferences { it.copy(highPrecisionCloudStt = true) }
    assertEquals(true, voice.lastCloudSttEnabled)
    assertTrue(voice.lastCloudSttGlossary.contains("Alberto"))
    assertTrue(voice.lastCloudSttGlossary.contains("Primal Evolved"))

    vm.updateVoicePreferences { it.copy(highPrecisionCloudStt = false) }
    assertEquals(false, voice.lastCloudSttEnabled)
  }

  @Test
  fun postCallCapsuleDrivingModeAndTicketExpenseToPcWorkCleanly() = runTest {
    val storage =
      InMemorySessionStorage(
        SessionConfig(
          gatewayUrl = "https://alpha-cloud-gateway.alphagenesis.workers.dev",
          token = "ALPHA-T123-01",
          username = "Marta",
          deviceId = "andr_t123",
          planSnapshot = CloudPlanSnapshot(planName = "Alpha Pulse"),
          voicePrefs = VoicePreferences(callsModuleEnabled = true, postCallCapsuleEnabled = true),
        ),
      )
    val gw =
      FakeGatewayService(
        pcStatus = PcBridgeStatus(pcOnline = true, remoteEnabled = true, pcHostname = "WORK-PC"),
      )
    val vm = AlphaAppViewModel(storage, gw, NoopVoiceController(), splashDelayMs = 0L)
    advanceUntilIdle()

    // 1. Cápsula post-llamada aparece tras finalizar llamada
    vm.triggerPostCallCapsule(42)
    assertEquals(42, vm.uiState.value.postCallDurationSeconds)
    vm.startPostCallDictation(42)
    assertEquals(null, vm.uiState.value.postCallDurationSeconds)
    assertTrue(vm.uiState.value.hubBannerSuccess.orEmpty().contains("42s"))

    // 2. Modo conducción activa speakReplies y persiste
    vm.updateVoicePreferences { it.copy(drivingModeEnabled = true) }
    assertTrue(vm.uiState.value.session.voicePrefs.drivingModeEnabled)

    // 3. Enviar ticket al Excel del PC usa el asistente + [ACTION_PC|...]
    vm.sendTicketExpenseToPc(
      PendingAttachment(displayName = "ticket_cafeteria.jpg", mimeType = "image/jpeg", base64Data = "ZmFrZQ=="),
    )
    advanceUntilIdle()
    assertTrue(vm.uiState.value.messages.any { it.text.contains("ticket_cafeteria.jpg") })
  }

  @Test
  fun postCallCapsuleAutoDismissesAfter15Seconds() = runTest {
    val storage =
      InMemorySessionStorage(
        SessionConfig(
          gatewayUrl = "https://alpha-cloud-gateway.alphagenesis.workers.dev",
          token = "ALPHA-T-POSTCALL-15S",
          username = "Lucía",
          deviceId = "andr_postcall",
          voicePrefs = VoicePreferences(callsModuleEnabled = true, postCallCapsuleEnabled = true),
        ),
      )
    val vm = AlphaAppViewModel(storage, FakeGatewayService(), NoopVoiceController(), splashDelayMs = 0L)
    runCurrent()

    vm.triggerPostCallCapsule(38)
    assertEquals(38, vm.uiState.value.postCallDurationSeconds)

    advanceTimeBy(14_500L)
    runCurrent()
    assertEquals(38, vm.uiState.value.postCallDurationSeconds)

    advanceTimeBy(600L)
    runCurrent()
    assertEquals(null, vm.uiState.value.postCallDurationSeconds)
  }

  @Test
  fun easyModePreferencePersistsAndTogglesCleanly() = runTest {
    val storage =
      InMemorySessionStorage(
        SessionConfig(
          gatewayUrl = "https://alpha-cloud-gateway.alphagenesis.workers.dev",
          token = "ALPHA-T6-EASY",
          username = "Carmen",
          deviceId = "andr_t6",
          voicePrefs = VoicePreferences(easyModeEnabled = false),
        ),
      )
    val vm = AlphaAppViewModel(storage, FakeGatewayService(), NoopVoiceController(), splashDelayMs = 0L)
    advanceUntilIdle()

    assertFalse(vm.uiState.value.session.voicePrefs.easyModeEnabled)
    vm.updateVoicePreferences { it.copy(easyModeEnabled = true) }
    assertTrue(vm.uiState.value.session.voicePrefs.easyModeEnabled)
    assertTrue(storage.load().voicePrefs.easyModeEnabled)

    vm.updateVoicePreferences { it.copy(easyModeEnabled = false) }
    assertFalse(vm.uiState.value.session.voicePrefs.easyModeEnabled)
    assertFalse(storage.load().voicePrefs.easyModeEnabled)
  }

  private class FakeControllableVoiceController : VoiceController {
    private val _speaking = MutableStateFlow<String?>(null)
    private val _listening = MutableStateFlow(false)
    private val _paused = MutableStateFlow(false)
    private val _notice = MutableStateFlow<String?>(null)
    private val _completed = MutableSharedFlow<Unit>(extraBufferCapacity = 8)

    override val speakingMessageId: StateFlow<String?> = _speaking.asStateFlow()
    override val isListening: StateFlow<Boolean> = _listening.asStateFlow()
    override val pausedByExternalCall: StateFlow<Boolean> = _paused.asStateFlow()
    override val voiceNotice: StateFlow<String?> = _notice.asStateFlow()
    override val speechTurnCompleted: SharedFlow<Unit> = _completed.asSharedFlow()

    var startListeningCalls = 0
    val spokenTexts = mutableListOf<String>()
    var lastPrefsUsed: VoicePreferences? = null
    var lastPauseDelayMs: Long = 0L
    var lastFilterBackgroundVoices: Boolean = false
    var nextTurnVoiceSignals: VoiceProsodySignals? = null
    var lastCloudSttEnabled: Boolean? = null
    var lastCloudSttGlossary: String = ""
    private var lastOnResult: ((String) -> Unit)? = null
    private var lastOnSilence: (() -> Unit)? = null

    override fun configureCloudStt(
      enabled: Boolean,
      glossaryPrompt: String,
      transcriber: (suspend (audioBase64: String, mimeType: String, prompt: String, isolateSpeaker: Boolean) -> Result<String>)?,
    ) {
      lastCloudSttEnabled = enabled
      lastCloudSttGlossary = glossaryPrompt
    }

    override fun consumeLastTurnVoiceSignals(): VoiceProsodySignals? {
      val s = nextTurnVoiceSignals
      nextTurnVoiceSignals = null
      return s
    }

    override fun speak(messageId: String, rawText: String, prefs: VoicePreferences, flush: Boolean) {
      lastPrefsUsed = prefs
      spokenTexts.add(rawText)
      _speaking.value = messageId
      _speaking.value = null
      _completed.tryEmit(Unit)
    }

    override fun enqueueStreamChunk(messageId: String, chunkText: String, prefs: VoicePreferences) {
      lastPrefsUsed = prefs
      spokenTexts.add(chunkText)
      _speaking.value = messageId
      _speaking.value = null
    }

    override fun speakCloudPcm(messageId: String, pcmBytes: ByteArray, sampleRateHz: Int) {
      _completed.tryEmit(Unit)
    }

    override fun stopSpeaking() {
      _speaking.value = null
    }

    override fun startListening(
      onResult: (String) -> Unit,
      onError: (String) -> Unit,
      onSilenceTimeout: () -> Unit,
      pauseDelayMs: Long,
      filterBackgroundVoices: Boolean,
    ) {
      startListeningCalls += 1
      lastPauseDelayMs = pauseDelayMs
      lastFilterBackgroundVoices = filterBackgroundVoices
      _listening.value = true
      lastOnResult = onResult
      lastOnSilence = onSilenceTimeout
    }

    fun triggerResult(text: String) {
      _listening.value = false
      lastOnResult?.invoke(text)
    }

    fun triggerSilenceTimeout() {
      _listening.value = false
      lastOnSilence?.invoke()
    }

    override fun stopListening() {
      _listening.value = false
    }

    override fun clearExternalPause() {
      _paused.value = false
    }

    override fun clearNotice() {
      _notice.value = null
    }

    override fun release() {}
  }

  private class FakeUpdateController(
    private val available: ReleaseUpdateInfo?,
  ) : UpdateController {
    var installCalled = false

    override suspend fun checkLatest(currentVersion: String): Result<UpdateCheckOutcome> =
      Result.success(
        if (available != null) UpdateCheckOutcome.Available(available)
        else UpdateCheckOutcome.UpToDate(currentVersion, "v$currentVersion"),
      )

    override suspend fun downloadAndInstall(
      info: ReleaseUpdateInfo,
      onProgress: (Int) -> Unit,
    ): Result<InstallLaunchOutcome> {
      installCalled = true
      onProgress(100)
      return Result.success(InstallLaunchOutcome.InstallerOpened)
    }
  }

  private class FakeGatewayService(
    private val chatFailure: Throwable? = null,
    private val chatReply: String = "Sí, Marta.",
    initialMemories: MutableList<SharedMemoryItem> = mutableListOf(),
    private val pcStatus: PcBridgeStatus = PcBridgeStatus(),
    private val pollSnapshots: ArrayDeque<PcCommandSnapshot> = ArrayDeque(),
    private val streamSnapshots: List<PcCommandSnapshot>? = null,
  ) : GatewayService {
    var selfRevokeCalled = false
    var lastTelemetrySource: String? = null
    var lastSystemPrompt: String? = null
    var lastSubmittedApprovalDecision: String? = null
    var lastSendPcKind: String? = null
    var lastSendPcPath: String? = null
    var lastDownloadedFileId: String? = null
    val deletedFileIds = mutableListOf<String>()
    val memories = initialMemories

    override suspend fun fetchPcBridgeStatus(gatewayUrl: String, token: String, deviceId: String) =
      Result.success(pcStatus)

    override suspend fun sendPcBridgeCommand(
      gatewayUrl: String,
      token: String,
      deviceId: String,
      prompt: String,
      kind: String,
      path: String?,
    ): Result<PcCommandSnapshot> {
      lastSendPcKind = kind
      lastSendPcPath = path
      return Result.success(PcCommandSnapshot(id = "rpc_test_99", kind = kind, status = "queued", progressText = "Enviando..."))
    }

    override suspend fun downloadBridgeFile(
      gatewayUrl: String,
      token: String,
      deviceId: String,
      fileId: String,
    ): Result<ByteArray> {
      lastDownloadedFileId = fileId
      return Result.success("%PDF-1.4 mock doc".toByteArray())
    }

    override suspend fun deleteBridgeFile(
      gatewayUrl: String,
      token: String,
      deviceId: String,
      fileId: String,
    ): Result<Unit> {
      deletedFileIds.add(fileId)
      return Result.success(Unit)
    }

    override suspend fun awaitPcBridgeCommand(
      gatewayUrl: String,
      token: String,
      deviceId: String,
      commandId: String,
      onSnapshot: suspend (PcCommandSnapshot) -> Unit,
    ): Result<PcCommandSnapshot> {
      val custom = streamSnapshots
      if (custom != null && custom.isNotEmpty()) {
        for (snap in custom) {
          onSnapshot(snap.copy(id = commandId))
        }
        return Result.success(custom.last().copy(id = commandId))
      }
      return super.awaitPcBridgeCommand(gatewayUrl, token, deviceId, commandId, onSnapshot)
    }

    override suspend fun pollPcBridgeCommand(
      gatewayUrl: String,
      token: String,
      deviceId: String,
      commandId: String,
    ): Result<PcCommandSnapshot> {
      if (pollSnapshots.isEmpty()) {
        return Result.success(PcCommandSnapshot(id = commandId, status = "completed", responseText = "Hecho."))
      }
      val snap =
        if (lastSubmittedApprovalDecision == null && pollSnapshots.size > 1) {
          pollSnapshots.first()
        } else {
          pollSnapshots.last()
        }
      return Result.success(snap)
    }

    override suspend fun submitPcBridgeApproval(
      gatewayUrl: String,
      token: String,
      deviceId: String,
      commandId: String,
      approvalId: String,
      decision: String,
    ): Result<Unit> {
      lastSubmittedApprovalDecision = decision
      return Result.success(Unit)
    }

    override suspend fun verifyToken(gatewayUrl: String, token: String, deviceId: String) =
      Result.success(CloudPlanSnapshot(plan = "pro", planName = "Alpha Pulse", maxDevices = 2, devicesUsed = 1, remainingToday = 249))

    override suspend fun redeemActivation(
      gatewayUrl: String,
      token: String,
      username: String,
      email: String,
      deviceId: String,
      deviceName: String,
    ) =
      Result.success(CloudPlanSnapshot(plan = "pro", planName = "Alpha Pulse", maxDevices = 2, devicesUsed = 2, remainingToday = 250))

    override suspend fun sendChat(
      gatewayUrl: String,
      token: String,
      deviceId: String,
      model: String,
      systemPrompt: String,
      history: List<ChatMessage>,
      userText: String,
      attachment: PendingAttachment?,
    ): Result<GatewayChatReply> {
      lastSystemPrompt = systemPrompt
      chatFailure?.let { return Result.failure(it) }
      return Result.success(GatewayChatReply(text = chatReply, remainingToday = 249))
    }

    override suspend fun fetchSharedMemories(gatewayUrl: String, token: String, deviceId: String) =
      Result.success(memories.toList())

    override suspend fun saveSharedMemory(gatewayUrl: String, token: String, deviceId: String, item: SharedMemoryItem): Result<List<SharedMemoryItem>> {
      memories.removeAll { it.id == item.id || it.content.equals(item.content, ignoreCase = true) }
      memories.add(0, item)
      return Result.success(memories.toList())
    }

    override suspend fun deleteSharedMemory(gatewayUrl: String, token: String, deviceId: String, memoryId: String?): Result<List<SharedMemoryItem>> {
      if (memoryId == null) memories.clear() else memories.removeAll { it.id == memoryId }
      return Result.success(memories.toList())
    }

    override suspend fun selfRevoke(gatewayUrl: String, token: String, deviceId: String, deviceOnly: Boolean): Result<SelfRevokeOutcome> {
      selfRevokeCalled = true
      return Result.success(SelfRevokeOutcome(ok = true, revoked = !deviceOnly, deviceUnlinked = deviceOnly))
    }

    override suspend fun reportTelemetryError(
      gatewayUrl: String,
      token: String,
      deviceId: String,
      appVersion: String,
      source: String,
      message: String,
      stack: String?,
      deviceName: String?,
    ) {
      lastTelemetrySource = source
    }
  }
}

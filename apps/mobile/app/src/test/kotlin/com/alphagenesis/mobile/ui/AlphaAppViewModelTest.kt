package com.alphagenesis.mobile.ui

import com.alphagenesis.mobile.core.ChatMessage
import com.alphagenesis.mobile.core.CloudPlanSnapshot
import com.alphagenesis.mobile.core.PendingAttachment
import com.alphagenesis.mobile.core.SessionConfig
import com.alphagenesis.mobile.core.VoicePreferences
import com.alphagenesis.mobile.media.NoopVoiceController
import com.alphagenesis.mobile.network.GatewayChatReply
import com.alphagenesis.mobile.network.GatewayException
import com.alphagenesis.mobile.network.GatewayService
import com.alphagenesis.mobile.network.SelfRevokeOutcome
import com.alphagenesis.mobile.security.InMemorySessionStorage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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

  private class FakeGatewayService(
    private val chatFailure: Throwable? = null,
  ) : GatewayService {
    var selfRevokeCalled = false
    var lastTelemetrySource: String? = null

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
      chatFailure?.let { return Result.failure(it) }
      return Result.success(GatewayChatReply(text = "Sí, Marta.", remainingToday = 249))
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
    ) {
      lastTelemetrySource = source
    }
  }
}

package com.alphagenesis.mobile.media

import com.alphagenesis.mobile.core.VoicePreferences
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class VoiceAcousticAndPauseTest {
  @Test
  fun defaultPauseToleranceAndVoiceConsentsAreSafe() {
    val defaults = VoicePreferences()
    assertEquals(3300L, defaults.pauseToleranceMs)
    assertTrue(defaults.filterBackgroundVoices)
    assertFalse(defaults.emotionalAdaptationEnabled)
    assertFalse(defaults.voiceProsodyAnalysisEnabled)
  }

  @Test
  fun backgroundVoiceFilterDropsWeakDistantChatterAndPreservesForegroundSpeech() {
    val weakBackground =
      buildTurnProsodyAndShieldCheck(
        transcriptText = "oye eso",
        readyAtMs = 1000L,
        speechStartedAtMs = 1100L,
        speechEndedAtMs = 2000L,
        noiseFloorSamplesDb = listOf(1.0f, 1.2f, 1.1f),
        speechRmsSamplesDb = listOf(2.0f, 2.3f, 2.1f, 1.9f, 2.2f),
        filterBackgroundVoices = true,
      )
    assertTrue(weakBackground.blockedAsBackgroundNoise)
    assertNull(weakBackground.voiceSignals)

    val clearForeground =
      buildTurnProsodyAndShieldCheck(
        transcriptText = "Alpha avísame en diez minutos de revisar el correo por favor",
        readyAtMs = 1000L,
        speechStartedAtMs = 1150L,
        speechEndedAtMs = 4650L,
        noiseFloorSamplesDb = listOf(0.5f, 0.7f, 0.6f),
        speechRmsSamplesDb = listOf(6.2f, 7.5f, 8.1f, 0.8f, 0.9f, 7.2f, 6.8f),
        filterBackgroundVoices = true,
        isBluetoothScoActive = false,
      )
    assertFalse(clearForeground.blockedAsBackgroundNoise)
    assertNotNull(clearForeground.voiceSignals)
    assertTrue((clearForeground.voiceSignals?.utteranceDurationMs ?: 0L) >= 3400L)
    assertTrue((clearForeground.voiceSignals?.pauseRatio ?: 0f) > 0.2f)
    assertTrue(clearForeground.voiceSignals?.speakerQualityOk == true)
  }
}

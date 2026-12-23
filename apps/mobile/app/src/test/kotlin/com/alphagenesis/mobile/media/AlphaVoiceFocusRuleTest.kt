package com.alphagenesis.mobile.media

import android.media.AudioManager
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AlphaVoiceFocusRuleTest {
  @Test
  fun doesNotTreatNormalSpeechChimeFocusLossAsExternalCall() {
    assertFalse(classifyAudioFocusLossAsCall(AudioManager.MODE_NORMAL, AudioManager.AUDIOFOCUS_LOSS_TRANSIENT))
    assertFalse(classifyAudioFocusLossAsCall(AudioManager.MODE_NORMAL, AudioManager.AUDIOFOCUS_LOSS))
  }

  @Test
  fun detectsRealCellularAndVoipCallsOnly() {
    assertTrue(classifyAudioFocusLossAsCall(AudioManager.MODE_IN_CALL, AudioManager.AUDIOFOCUS_LOSS_TRANSIENT))
    assertTrue(classifyAudioFocusLossAsCall(AudioManager.MODE_RINGTONE, AudioManager.AUDIOFOCUS_LOSS_TRANSIENT))
    assertTrue(classifyAudioFocusLossAsCall(AudioManager.MODE_IN_COMMUNICATION, AudioManager.AUDIOFOCUS_LOSS))
    assertFalse(classifyAudioFocusLossAsCall(AudioManager.MODE_IN_CALL, AudioManager.AUDIOFOCUS_GAIN))
  }
}

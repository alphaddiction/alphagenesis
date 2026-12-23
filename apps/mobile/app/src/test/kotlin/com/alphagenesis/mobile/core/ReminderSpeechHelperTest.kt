package com.alphagenesis.mobile.core

import android.app.NotificationManager
import android.media.AudioManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ReminderSpeechHelperTest {
  @Test
  fun respectsSilentOnSpeakerWhileAllowingHeadsetOrBluetoothOption1() {
    assertTrue(
      ReminderSpeechHelper.shouldSpeakReminder(
        speakRemindersEnabled = true,
        ringerMode = AudioManager.RINGER_MODE_NORMAL,
        interruptionFilter = NotificationManager.INTERRUPTION_FILTER_ALL,
        audioMode = AudioManager.MODE_NORMAL,
        hasHeadsetOrBluetooth = false,
      ),
    )

    // Silencio / vibración sin auriculares -> no suena por altavoz
    assertFalse(
      ReminderSpeechHelper.shouldSpeakReminder(
        speakRemindersEnabled = true,
        ringerMode = AudioManager.RINGER_MODE_SILENT,
        interruptionFilter = NotificationManager.INTERRUPTION_FILTER_ALL,
        audioMode = AudioManager.MODE_NORMAL,
        hasHeadsetOrBluetooth = false,
      ),
    )
    assertFalse(
      ReminderSpeechHelper.shouldSpeakReminder(
        speakRemindersEnabled = true,
        ringerMode = AudioManager.RINGER_MODE_VIBRATE,
        interruptionFilter = NotificationManager.INTERRUPTION_FILTER_ALL,
        audioMode = AudioManager.MODE_NORMAL,
        hasHeadsetOrBluetooth = false,
      ),
    )

    // Con auriculares / Bluetooth en modo silencio -> sí habla por los cascos (Opción 1)
    assertTrue(
      ReminderSpeechHelper.shouldSpeakReminder(
        speakRemindersEnabled = true,
        ringerMode = AudioManager.RINGER_MODE_SILENT,
        interruptionFilter = NotificationManager.INTERRUPTION_FILTER_NONE,
        audioMode = AudioManager.MODE_NORMAL,
        hasHeadsetOrBluetooth = true,
      ),
    )

    // En llamada telefónica en curso -> nunca interrumpe ni siquiera con cascos
    assertFalse(
      ReminderSpeechHelper.shouldSpeakReminder(
        speakRemindersEnabled = true,
        ringerMode = AudioManager.RINGER_MODE_NORMAL,
        interruptionFilter = NotificationManager.INTERRUPTION_FILTER_ALL,
        audioMode = AudioManager.MODE_IN_CALL,
        hasHeadsetOrBluetooth = true,
      ),
    )
  }

  @Test
  fun buildsPersonalizedNaturalSpokenReminderPhrase() {
    assertEquals(
      "Oye Alberto: sacar la pizza.",
      ReminderSpeechHelper.buildSpokenReminderMessage("Alberto García", "recuérdame sacar la pizza."),
    )
    assertEquals(
      "Oye Marta: llamar a Carlos.",
      ReminderSpeechHelper.buildSpokenReminderMessage("Marta", "llamar a Carlos"),
    )
  }

  @Test
  fun parsesLocalReminderPhrasesAcrossMinutesAndTimes() {
    val r1 = ReminderSpeechHelper.parseLocalReminderCommand("Avísame en 5 minutos de sacar la pizza")
    assertEquals(5, r1?.minutesFromNow)
    assertEquals("Sacar la pizza", r1?.title)

    val r2 = ReminderSpeechHelper.parseLocalReminderCommand("Oye Alpha recuérdame en quince minutos llamar a Carlos")
    assertEquals(15, r2?.minutesFromNow)
    assertEquals("Llamar a Carlos", r2?.title)

    val r3 = ReminderSpeechHelper.parseLocalReminderCommand("avísame en media hora de revisar el horno")
    assertEquals(30, r3?.minutesFromNow)
    assertEquals("Revisar el horno", r3?.title)

    val r4 = ReminderSpeechHelper.parseLocalReminderCommand("Recuérdame a las 18:30 comprar pan")
    assertEquals("18:30", r4?.targetTimeHHmm)
    assertEquals("Comprar pan", r4?.title)
  }
}

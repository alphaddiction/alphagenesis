package com.alphagenesis.mobile.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MobileActionAndChunkerTest {
  @Test
  fun parsesCallReminderWhatsAppAndCalendarStrippingTags() {
    val raw =
      """
      Perfecto, te dejo preparada la llamada con Carlos por tu SIM 2 y el recordatorio.
      [ACTION_CALL|name=Carlos|number=+34600111222|sim=2]
      [ACTION_REMINDER|title=Revisar contrato|minutes=20]
      [ACTION_WHATSAPP|phone=34600111222|text=Hola Carlos, te llamo ahora]
      [ACTION_CALENDAR|title=Reunión Carlos|start=2026-12-23T17:00|notes=Por vídeo]
      """.trimIndent()

    val parsed = MobileActionTags.parseResponse(raw)
    assertFalse(parsed.visibleText.contains("[ACTION_"))
    assertEquals(4, parsed.actions.size)

    val call = parsed.actions[0] as MobileActionItem.CallAction
    assertEquals("Carlos", call.contactName)
    assertEquals("+34600111222", call.phoneNumber)
    assertEquals("2", call.simPreference)

    val reminder = parsed.actions[1] as MobileActionItem.ReminderAction
    assertEquals("Revisar contrato", reminder.title)
    assertEquals(20, reminder.minutesFromNow)

    val wa = parsed.actions[2] as MobileActionItem.WhatsAppAction
    assertEquals("Hola Carlos, te llamo ahora", wa.text)

    val cal = parsed.actions[3] as MobileActionItem.CalendarAction
    assertEquals("Reunión Carlos", cal.title)

    val speech = SpeechSanitizer.sanitizeTextForSpeech(raw)
    assertFalse(speech.contains("ACTION_CALL"))
    assertTrue(speech.contains("Perfecto, te dejo preparada la llamada"))
  }

  @Test
  fun stripsPartialTrailingActionTagDuringStreaming() {
    val preview = MobileActionTags.stripForStreamingPreview("Vale, preparando llamada ahora mismo. [ACTION_CALL|name=Car")
    assertEquals("Vale, preparando llamada ahora mismo.", preview)
  }

  @Test
  fun sentenceChunkerDrainsCompletedSentencesLeavingPartialTail() {
    val chunker = SentenceStreamChunker()
    val firstPass = chunker.drainCompletedSentences("Hola Alberto, todo marcha bien. Estoy revisando tu nota")
    assertEquals(1, firstPass.size)
    assertEquals("Hola Alberto, todo marcha bien.", firstPass[0])

    val secondPass = chunker.drainCompletedSentences("Hola Alberto, todo marcha bien. Estoy revisando tu nota y ya tengo 1.5 euros claros.")
    assertEquals(1, secondPass.size)
    assertEquals("Estoy revisando tu nota y ya tengo 1.5 euros claros.", secondPass[0])

    val tail = chunker.drainRemaining("Hola Alberto, todo marcha bien. Estoy revisando tu nota y ya tengo 1.5 euros claros. ¿Seguimos?")
    assertEquals("¿Seguimos?", tail)
  }
}

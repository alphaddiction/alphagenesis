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

  @Test
  fun parsesChainAndAutoWhatsappAndStripsAlphaWidgetFromSpeech() {
    val raw =
      """
      Aquí tienes tu plan y la calculadora interactiva.
      [ACTION_CHAIN|title=Cerrar mes|steps=Leer gastos;Apuntar Excel;Enviar PDF]
      [ACTION_WHATSAPP|phone=+34600999888|text=Factura enviada|auto=true]
      [ALPHA_WIDGET|{"type":"calculator","title":"IVA 21%","inputs":[{"id":"base","label":"Base","value":1000,"min":0,"max":5000,"step":50,"unit":"€"}],"formula":{"label":"Total","expr":"base * 1.21","unit":"€"}}]
      """.trimIndent()

    val parsed = MobileActionTags.parseResponse(raw)
    assertEquals(2, parsed.actions.size)
    val chain = parsed.actions[0] as MobileActionItem.ChainAction
    assertEquals("Cerrar mes", chain.title)
    assertEquals(3, chain.steps.size)
    val wa = parsed.actions[1] as MobileActionItem.WhatsAppAction
    assertTrue(wa.autoSend)

    val speech = SpeechSanitizer.sanitizeTextForSpeech(raw)
    assertFalse(speech.contains("ALPHA_WIDGET"))
    assertFalse(speech.contains("ACTION_CHAIN"))

    val widgetRes = MobileWidgetParser.stripAndParse(parsed.visibleText)
    assertEquals(1, widgetRes.widgets.size)
    assertEquals("calculator", widgetRes.widgets[0].type)
    assertEquals(1210.0, MobileWidgetParser.evaluateSafeArithmetic(widgetRes.widgets[0].formulaExpr, mapOf("base" to 1000.0)) ?: 0.0, 0.01)
  }
}

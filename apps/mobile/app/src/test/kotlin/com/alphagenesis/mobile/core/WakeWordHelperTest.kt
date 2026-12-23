package com.alphagenesis.mobile.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class WakeWordHelperTest {
  @Test
  fun ignoresSpeechWithoutWakeWord() {
    assertEquals(WakeWordMatch.Ignored, WakeWordHelper.evaluate("Bueno pues vamos viendo luego qué hacemos"))
    assertEquals(WakeWordMatch.Ignored, WakeWordHelper.evaluate("   "))
  }

  @Test
  fun recognizesWakeOnlyVariants() {
    assertEquals(WakeWordMatch.WakeOnly, WakeWordHelper.evaluate("Oye Alpha"))
    assertEquals(WakeWordMatch.WakeOnly, WakeWordHelper.evaluate("Alfa"))
    assertEquals(WakeWordMatch.WakeOnly, WakeWordHelper.evaluate("Hola Alpha!"))
  }

  @Test
  fun extractsCleanCommandAfterWakeWord() {
    val cmd1 = WakeWordHelper.evaluate("Oye Alpha, recuérdame llamar a Marta a las seis")
    assertEquals(WakeWordMatch.Command("recuérdame llamar a Marta a las seis"), cmd1)

    val cmd2 = WakeWordHelper.evaluate("ÁLPHA: dime qué tiempo hace hoy")
    assertEquals(WakeWordMatch.Command("dime qué tiempo hace hoy"), cmd2)

    val cmd3 = WakeWordHelper.evaluate("Por favor alfa añade pan a la lista")
    assertTrue(cmd3 is WakeWordMatch.Command)
    assertEquals("añade pan a la lista", (cmd3 as WakeWordMatch.Command).cleanPrompt)
  }
}

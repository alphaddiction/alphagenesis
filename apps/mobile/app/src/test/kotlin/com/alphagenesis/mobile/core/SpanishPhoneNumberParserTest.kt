package com.alphagenesis.mobile.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SpanishPhoneNumberParserTest {
  @Test
  fun parsesMixedDigitsAndSpokenSpanishChunks() {
    assertEquals(
      "642351208",
      SpanishPhoneNumberParser.extractPhoneNumber("seis cuatro dos treinta y cinco doce cero ocho"),
    )
    assertEquals(
      "642351208",
      SpanishPhoneNumberParser.extractPhoneNumber("6 42 35 12 cero 8"),
    )
    assertEquals(
      "642351200",
      SpanishPhoneNumberParser.extractPhoneNumber("seiscientos cuarenta y dos, treinta y cinco, doce, doble cero"),
    )
    assertEquals(
      "+34612345678",
      SpanishPhoneNumberParser.extractPhoneNumber("más treinta y cuatro 612 34 56 78"),
    )
    assertNull(SpanishPhoneNumberParser.extractPhoneNumber("hola buenas tardes"))
  }

  @Test
  fun formatsNumbersCleanlyForDisplayAndSpeech() {
    assertEquals("642 35 12 08", SpanishPhoneNumberParser.formatForDisplay("642351208"))
    assertEquals("+34 612 34 56 78", SpanishPhoneNumberParser.formatForDisplay("+34612345678"))
    assertEquals("6 4 2, 35, 12, cero 8", SpanishPhoneNumberParser.formatForSpeech("642351208"))
    assertEquals("6 0 0, 11, 22, doble cero", SpanishPhoneNumberParser.formatForSpeech("600112200"))
  }

  @Test
  fun appliesVoiceDigitCorrections() {
    assertEquals(
      "642351209",
      SpanishPhoneNumberParser.applyVoiceModification("642351208", "no, termina en cero nueve"),
    )
    assertEquals(
      "+34642351207",
      SpanishPhoneNumberParser.applyVoiceModification("+34642351208", "el último es 7"),
    )
  }
}

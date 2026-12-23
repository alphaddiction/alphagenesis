package com.alphagenesis.mobile.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SpeechSanitizerTest {
  @Test
  fun removesEmojisMarkdownAndActionOsTraces() {
    val raw =
      """
      ⚙️ *[ActionOS]: Ejecutando herramienta...*
      ¡Hola Alberto! 🚀 **Todo listo** en [Alpha](https://alphagenesis.workers.dev) ✅.
      ```kotlin
      println("secret")
      ```
      """.trimIndent()

    val clean = SpeechSanitizer.sanitizeTextForSpeech(raw)

    assertFalse(clean.contains("ActionOS"))
    assertFalse(clean.contains("🚀"))
    assertFalse(clean.contains("✅"))
    assertFalse(clean.contains("**"))
    assertFalse(clean.contains("https://"))
    assertTrue(clean.contains("¡Hola Alberto!"))
    assertTrue(clean.contains("Todo listo en Alpha."))
    assertTrue(clean.contains("Bloque de código omitido"))
  }

  @Test
  fun omitsParenthesesAndPreservesDatesWhileConvertingSlashes() {
    val prefs =
      VoicePreferences(
        speakReplies = true,
        omitParentheses = true,
        slashMode = SpeechSlashMode.BARRA,
      )
    val raw = "Revisión el 23/12/2026 en ruta A/B (confirmado por sistema)."
    val clean = SpeechSanitizer.sanitizeTextForSpeech(raw, prefs)

    assertTrue(clean.contains("23/12/2026"))
    assertTrue(clean.contains("A barra B"))
    assertFalse(clean.contains("confirmado por sistema"))
  }
}

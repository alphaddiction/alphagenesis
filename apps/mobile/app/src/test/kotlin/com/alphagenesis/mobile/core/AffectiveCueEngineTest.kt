package com.alphagenesis.mobile.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AffectiveCueEngineTest {
  @Test
  fun phase2RequiresExplicitProsodyConsentIgnoresShortNoiseAndUsesRelativeBaseline() {
    val tracker = AffectiveSessionTracker()
    val prosodyIgnoredWhenOff =
      tracker.evaluateTurn(
        sessionKey = "m_voice",
        input =
          AffectiveTurnInput(
            text = "Hola qué tal",
            voiceSignals =
              VoiceProsodySignals(
                speakingRateWordsPerSec = 1.2f,
                pauseRatio = 0.5f,
                rmsEnergyMean = 0.08f,
                utteranceDurationMs = 2400L,
                estimatedSnrDb = 15f,
              ),
          ),
        enabled = true,
        enableVoiceProsody = false,
      )
    assertFalse(prosodyIgnoredWhenOff.active)
    assertFalse(prosodyIgnoredWhenOff.voiceChannelUsed)

    // Sembrar línea base relativa en turno 1
    val baseTurn =
      tracker.evaluateTurn(
        sessionKey = "m_p2",
        input =
          AffectiveTurnInput(
            text = "Vamos a revisar el calendario de mañana",
            voiceSignals =
              VoiceProsodySignals(
                speakingRateWordsPerSec = 3.1f,
                pauseRatio = 0.1f,
                rmsEnergyMean = 0.28f,
                utteranceDurationMs = 2500L,
                estimatedSnrDb = 14f,
              ),
          ),
        enabled = true,
        enableVoiceProsody = true,
      )
    assertFalse(baseTurn.active)

    // Audio corto (< 1300 ms) o Bluetooth SCO de baja calidad -> no infiere
    val scoIgnored =
      tracker.evaluateTurn(
        sessionKey = "m_p2",
        input =
          AffectiveTurnInput(
            text = "Revisa la agenda",
            voiceSignals =
              VoiceProsodySignals(
                speakingRateWordsPerSec = 1.4f,
                pauseRatio = 0.45f,
                rmsEnergyMean = 0.12f,
                utteranceDurationMs = 2100L,
                estimatedSnrDb = 12f,
                speakerQualityOk = false,
              ),
          ),
        enabled = true,
        enableVoiceProsody = true,
      )
    assertFalse(scoIgnored.voiceChannelUsed)

    // Desviación clara relativa frente a su propia base -> activa suavemente voz + texto
    val slowFatigued =
      tracker.evaluateTurn(
        sessionKey = "m_p2",
        input =
          AffectiveTurnInput(
            text = "Necesito dejar esto cerrado antes de descansar un poco",
            voiceSignals =
              VoiceProsodySignals(
                speakingRateWordsPerSec = 1.9f,
                pauseRatio = 0.36f,
                rmsEnergyMean = 0.15f,
                utteranceDurationMs = 3100L,
                estimatedSnrDb = 15f,
              ),
          ),
        enabled = true,
        enableVoiceProsody = true,
      )
    assertTrue(slowFatigued.active)
    assertTrue(slowFatigued.voiceChannelUsed)
    assertEquals(AffectiveSignal.TIREDNESS, slowFatigued.candidateSignal)

    // Negación explícita en texto anula cualquier señal acústica
    val negatedOverrides =
      tracker.evaluateTurn(
        sessionKey = "m_p2",
        input =
          AffectiveTurnInput(
            text = "No estoy cansado ni agobiado, solo dame los importes",
            voiceSignals =
              VoiceProsodySignals(
                speakingRateWordsPerSec = 1.8f,
                pauseRatio = 0.4f,
                rmsEnergyMean = 0.12f,
                utteranceDurationMs = 2800L,
                estimatedSnrDb = 15f,
              ),
          ),
        enabled = true,
        enableVoiceProsody = true,
      )
    assertFalse(negatedOverrides.active)
    assertFalse(negatedOverrides.voiceChannelUsed)
  }

  @Test
  fun recognizesAllSevenSignalsDiscreetly() {
    val tracker = AffectiveSessionTracker()
    val cases =
      listOf(
        Triple("Estoy agotado, necesito descansar", AffectiveSignal.TIREDNESS, 0.92f),
        Triple("Me siento muy triste hoy, qué bajón tengo", AffectiveSignal.SADNESS, 0.92f),
        Triple("Qué rabia me da esto, estoy furioso", AffectiveSignal.ANGER, 0.95f),
        Triple("Estoy muy frustrado, llevo horas atascado", AffectiveSignal.FRUSTRATION, 0.95f),
        Triple("Estoy hecho un lío, no me entero de nada", AffectiveSignal.CONFUSION, 0.94f),
        Triple("Estoy saturado, tengo la cabeza a mil con demasiada información", AffectiveSignal.MENTAL_OVERLOAD, 0.91f),
        Triple("Qué ilusión, me encanta la idea y qué ganas tengo de empezar", AffectiveSignal.ENTHUSIASM, 1.06f),
      )
    cases.forEachIndexed { idx, (text, expectedSignal, expectedRate) ->
      val res = tracker.evaluateTurn("c_$idx", AffectiveTurnInput(text = text), enabled = true)
      assertTrue("Expected active for $expectedSignal", res.active)
      assertEquals(expectedSignal, res.candidateSignal)
      assertEquals(expectedRate, res.ttsRateMultiplier)
      assertTrue(res.promptBlock.contains("NO lo verbalices como etiqueta"))
    }
  }

  @Test
  fun handlesNegationIronyQuotesAmbiguityCorrectionAndExplicitOverride() {
    val tracker = AffectiveSessionTracker()

    // Negación
    val negated =
      tracker.evaluateTurn(
        "neg",
        AffectiveTurnInput(text = "No estoy cansado ni frustrado, solo dame el resumen."),
        enabled = true,
      )
    assertFalse(negated.active)
    assertNull(negated.candidateSignal)
    assertEquals(AdaptationSuppressionReason.NEGATED, negated.suppressionReason)

    // Ironía
    val irony =
      tracker.evaluateTurn(
        "irony",
        AffectiveTurnInput(text = "Claro jaja estoy súper enfadado 😂 qué drama jajaja"),
        enabled = true,
      )
    assertFalse(irony.active)
    assertEquals(AdaptationSuppressionReason.IRONY_OR_JOKING, irony.suppressionReason)

    // Citas y terceros
    val quoted =
      tracker.evaluateTurn(
        "quote",
        AffectiveTurnInput(text = "El cliente me escribió: \"estoy agotado y furioso con esto\""),
        enabled = true,
      )
    assertFalse(quoted.active)
    assertEquals(AdaptationSuppressionReason.QUOTED_OR_THIRD_PARTY, quoted.suppressionReason)

    val thirdParty =
      tracker.evaluateTurn(
        "tp",
        AffectiveTurnInput(text = "Mi jefe dice que está furioso"),
        enabled = true,
      )
    assertFalse(thirdParty.active)

    // Ambigüedad (puntuación, texto corto, preguntas definicionales, mezcla opuesta)
    listOf(
      "Hola???",
      "VALE!!!",
      "ok",
      "¿Qué significa saturación mental?",
      "Estoy súper emocionado pero también saturado y hecho un lío",
    ).forEachIndexed { idx, sample ->
      val res = tracker.evaluateTurn("amb_$idx", AffectiveTurnInput(text = sample), enabled = true)
      assertFalse("Expected neutral for $sample", res.active)
      assertNull(res.candidateSignal)
    }

    // Corrección del usuario descarta inmediatamente la hipótesis previa
    val initial =
      tracker.evaluateTurn(
        "corr",
        AffectiveTurnInput(text = "Estoy furioso con este fallo"),
        enabled = true,
      )
    assertTrue(initial.active)
    val corrected =
      tracker.evaluateTurn(
        "corr",
        AffectiveTurnInput(text = "Malinterpretaste, no estoy enfadado, solo voy con prisa"),
        enabled = true,
      )
    assertFalse(corrected.active)
    assertEquals(AdaptationSuppressionReason.USER_CORRECTED, corrected.suppressionReason)
    assertNull(tracker.getSessionSnapshotForTests("corr"))

    // Instrucciones explícitas del usuario tienen prioridad absoluta
    tracker.evaluateTurn("ovr", AffectiveTurnInput(text = "Estoy agotado"), enabled = true)
    val overridden =
      tracker.evaluateTurn(
        "ovr",
        AffectiveTurnInput(text = "Explícamelo paso a paso con todo detalle y sin resumir"),
        enabled = true,
      )
    assertTrue(overridden.active)
    assertTrue(overridden.respectUserExplicitInstruction)
    assertEquals(ResponseLengthDirective.USER_OVERRIDE, overridden.lengthDirective)
  }

  @Test
  fun safetyPatternsBlockEmotionalLabelsAndDiagnoses() {
    assertTrue(AffectiveSafetyPatterns.isEmotionalLabelOrDiagnosis("El usuario está frustrado y agotado"))
    assertTrue(AffectiveSafetyPatterns.isEmotionalLabelOrDiagnosis("El usuario está muy triste hoy"))
    assertTrue(AffectiveSafetyPatterns.isEmotionalLabelOrDiagnosis("Diagnóstico de burnout"))
    assertFalse(AffectiveSafetyPatterns.isEmotionalLabelOrDiagnosis("Llamar siempre por SIM 2 a papá"))
  }
}

package com.alphagenesis.mobile.core

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AlphaMobilePromptTest {
  @Test
  fun publicPlansNeverExposeAlphaCore() {
    val names = AlphaPlanCatalog.publicPlans().map { it.name }
    assertTrue(names.contains("Alpha Seed"))
    assertTrue(names.contains("Alpha Pulse"))
    assertTrue(names.contains("Alpha Enterprise"))
    assertFalse(names.any { it.contains("Core", ignoreCase = true) })
  }

  @Test
  fun creatorRoleRecognizedOnlyExplicitly() {
    val normal = CloudPlanSnapshot(plan = "pro", role = "user", planName = "Alpha Pulse")
    val owner = CloudPlanSnapshot(plan = "enterprise", role = "admin", planName = "Alpha Core")
    assertFalse(normal.isCreatorCore())
    assertTrue(owner.isCreatorCore())
  }

  @Test
  fun adaptivePromptPersonalizesByFirstNameAndAdaptiveLength() {
    val prompt =
      AlphaMobilePrompt.buildSystemInstruction(
        username = "Marta López",
        planSnapshot = CloudPlanSnapshot(planName = "Alpha Pulse"),
        responseStyle = ResponseStyle.ADAPTIVE,
      )
    assertTrue(prompt.contains("Marta"))
    assertTrue(prompt.contains("Sí, Marta"))
    assertTrue(prompt.contains("1 a 3 líneas"))
    assertTrue(prompt.contains("Nunca afirmes que puedes editar archivos del PC"))
    assertFalse(prompt.contains("CALIBRACIÓN CONVERSACIONAL DE SESIÓN"))

    val adaptedPrompt =
      AlphaMobilePrompt.buildSystemInstruction(
        username = "Marta López",
        planSnapshot = CloudPlanSnapshot(planName = "Alpha Pulse"),
        responseStyle = ResponseStyle.ADAPTIVE,
        affectiveGuidanceBlock = "- Calibración discreta sin diagnósticos.",
      )
    assertTrue(adaptedPrompt.contains("CALIBRACIÓN CONVERSACIONAL DE SESIÓN"))
    assertTrue(adaptedPrompt.contains("sin diagnósticos"))
  }
}

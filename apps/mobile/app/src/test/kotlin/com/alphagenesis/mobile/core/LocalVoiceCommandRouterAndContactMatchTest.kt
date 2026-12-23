package com.alphagenesis.mobile.core

import com.alphagenesis.mobile.phone.DualSimCaller
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class LocalVoiceCommandRouterAndContactMatchTest {
  @Test
  fun routesDirectCallByNameAndSimWithoutGateway() {
    val cmd = LocalVoiceCommandRouter.routeDirectCommand("Oye llama a papá trabajo por la SIM 2")
    assertTrue(cmd is LocalVoiceCommand.PlaceCall)
    val call = cmd as LocalVoiceCommand.PlaceCall
    assertEquals("papa trabajo", call.contactName)
    assertEquals("", call.phoneNumber)
    assertEquals("2", call.simPreference)
  }

  @Test
  fun routesDictatedUnsavedNumberIntoPhoneDigits() {
    val cmd =
      LocalVoiceCommandRouter.routeDirectCommand(
        "marca este número seis cuatro dos treinta y cinco doce cero ocho y llámalo",
      )
    assertTrue(cmd is LocalVoiceCommand.PlaceCall)
    val call = cmd as LocalVoiceCommand.PlaceCall
    assertEquals("", call.contactName)
    assertEquals("642351208", call.phoneNumber)
    assertEquals("auto", call.simPreference)
  }

  @Test
  fun handlesPendingCallVoiceRepliesCorrectly() {
    assertEquals(
      PendingCallVoiceReply.Confirm,
      LocalVoiceCommandRouter.routePendingCallReply("Te lo confirmo", "642351208"),
    )
    assertEquals(
      PendingCallVoiceReply.Confirm,
      LocalVoiceCommandRouter.routePendingCallReply("Sí, llama", "642351208"),
    )
    assertEquals(
      PendingCallVoiceReply.Cancel,
      LocalVoiceCommandRouter.routePendingCallReply("Cancela", "642351208"),
    )
    assertEquals(
      PendingCallVoiceReply.SelectSim(2),
      LocalVoiceCommandRouter.routePendingCallReply("por la sim dos", "642351208"),
    )
    assertEquals(
      PendingCallVoiceReply.UpdateNumber("642351299"),
      LocalVoiceCommandRouter.routePendingCallReply("termina en 99", "642351208"),
    )
  }

  @Test
  fun matchesSavedContactsDespitePunctuationAccentsAndWordOrder() {
    assertTrue(DualSimCaller.scoreContactNameMatch("papá trabajo", "Papá (Trabajo)") >= 68)
    assertTrue(DualSimCaller.scoreContactNameMatch("papa trabajo", "Trabajo - Papá") >= 65)
    assertEquals(0, DualSimCaller.scoreContactNameMatch("papá trabajo", "Carlos Taller"))
  }
}

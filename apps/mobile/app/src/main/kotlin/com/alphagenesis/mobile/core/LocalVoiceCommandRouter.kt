package com.alphagenesis.mobile.core

import java.text.Normalizer

sealed interface LocalVoiceCommand {
  data object StopVoice : LocalVoiceCommand
  data object SwitchToChat : LocalVoiceCommand
  data object SwitchToVoice : LocalVoiceCommand
  data class PlaceCall(
    val contactName: String,
    val phoneNumber: String,
    val simPreference: String,
  ) : LocalVoiceCommand
  data class ScheduleReminder(
    val title: String,
    val minutesFromNow: Int?,
    val targetTimeHHmm: String?,
  ) : LocalVoiceCommand
}

sealed interface PendingCallVoiceReply {
  data object Confirm : PendingCallVoiceReply
  data object Cancel : PendingCallVoiceReply
  data class SelectSim(val slot: Int) : PendingCallVoiceReply
  data class UpdateNumber(val newNumber: String) : PendingCallVoiceReply
  data class SaveContact(val suggestedName: String? = null) : PendingCallVoiceReply
}

object LocalVoiceCommandRouter {
  private val simExtractRegex =
    Regex("""(?:\b(?:por\s+la|con\s+la|en\s+la|usa\s+la|desde\s+la)?\s*sim\s*(uno|1|dos|2)\b|\b(primera|segunda)\s+sim\b)""")

  private val callTriggerRegex =
    Regex(
      """^(?:(?:oye|hola|hey|ey|alpha|alfa|buenas|dime)\s+)*(?:por\s+favor\s+)?""" +
        """(?:puedes\s+|quiero\s+que\s+|me\s+puedes\s+)?""" +
        """(?:llamame|llama|llamar|haz\s+una\s+llamada|marca(?:me)?)\s+(?:por\s+telefono\s+)?""" +
        """(?:al\s+numero|este\s+numero|el\s+numero|al|a)?\s*(.+)$""",
    )

  fun routePendingCallReply(
    rawSpoken: String,
    currentPhoneNumber: String,
  ): PendingCallVoiceReply? {
    val norm = normalize(rawSpoken)
    if (norm.isBlank()) return null

    if (
      norm in setOf("no", "no llames", "cancela", "cancelar", "anula", "anular", "dejalo", "olvidalo", "para", "quita") ||
      norm.startsWith("cancel") ||
      norm.startsWith("no llam")
    ) {
      return PendingCallVoiceReply.Cancel
    }

    if (
      norm.contains("guarda") ||
      norm.contains("anade") ||
      norm.contains("agenda") ||
      norm.startsWith("guardar")
    ) {
      val nameMatch = Regex("""(?:como|nombre|llamado)\s+(.+)$""").find(rawSpoken.trim())
      val suggestedName =
        nameMatch?.groupValues?.getOrNull(1)?.trim()?.trim('.', ',', '!', '?')?.takeIf { it.isNotBlank() }
      return PendingCallVoiceReply.SaveContact(suggestedName)
    }

    val simSlot = extractSimSlot(norm)
    if (
      simSlot != null &&
      !norm.contains("confir") &&
      !norm.contains("si ") &&
      !norm.startsWith("llama")
    ) {
      return PendingCallVoiceReply.SelectSim(simSlot)
    }

    val modifiedNumber =
      if (looksLikeNumberEdit(norm)) {
        SpanishPhoneNumberParser.applyVoiceModification(currentPhoneNumber, rawSpoken)
      } else null
    if (!modifiedNumber.isNullOrBlank() && modifiedNumber != currentPhoneNumber) {
      return PendingCallVoiceReply.UpdateNumber(modifiedNumber)
    }

    if (
      norm in setOf("si", "si llama", "llama", "llamalo", "llamale", "confirmo", "te lo confirmo", "confirmar", "adelante", "vale", "dale", "marca", "marca ya", "correcto", "exacto", "eso es", "perfecto", "venga") ||
      norm.startsWith("si ") ||
      norm.contains("te lo confirmo") ||
      norm.contains("confirmo") ||
      norm.startsWith("llama")
    ) {
      return PendingCallVoiceReply.Confirm
    }

    return null
  }

  fun routeDirectCommand(rawSpoken: String): LocalVoiceCommand? {
    val norm = normalize(rawSpoken)
    if (norm.isBlank()) return null

    if (norm in setOf("para", "para alpha", "para ya", "callate", "silencio", "detente", "stop")) {
      return LocalVoiceCommand.StopVoice
    }
    if (norm in setOf("modo chat", "pasa a chat", "abre el chat", "abre chat", "ir al chat")) {
      return LocalVoiceCommand.SwitchToChat
    }
    if (norm in setOf("modo voz", "pasa a voz", "vuelve a voz", "volver a voz")) {
      return LocalVoiceCommand.SwitchToVoice
    }

    ReminderSpeechHelper.parseLocalReminderCommand(rawSpoken)?.let { return it }

    val callMatch = callTriggerRegex.find(norm) ?: return null
    val simSlot = extractSimSlot(norm)
    val simPref = simSlot?.toString() ?: "auto"

    var target = callMatch.groupValues[1]
    target = simExtractRegex.replace(target, " ")
    target =
      target
        .replace(Regex("""\b(?:y\s+)?(?:llamalo|llamale|llama|marcalo|por\s+favor|ahora)\b"""), " ")
        .replace(Regex("""\s+"""), " ")
        .trim()
        .trim(',', '.', '!', '?')

    if (target.isBlank()) return null

    val parsedPhone = SpanishPhoneNumberParser.extractPhoneNumber(target)
    return if (parsedPhone != null) {
      LocalVoiceCommand.PlaceCall(
        contactName = "",
        phoneNumber = parsedPhone,
        simPreference = simPref,
      )
    } else {
      LocalVoiceCommand.PlaceCall(
        contactName = target,
        phoneNumber = "",
        simPreference = simPref,
      )
    }
  }

  private fun looksLikeNumberEdit(norm: String): Boolean {
    return norm.contains("termina") ||
      norm.contains("acaba") ||
      norm.contains("ultimo") ||
      norm.contains("primero") ||
      norm.contains("empieza") ||
      norm.contains("cambia") ||
      norm.contains("corrige") ||
      norm.contains("numero") ||
      norm.contains("mas ") ||
      Regex("""\d""").containsMatchIn(norm) ||
      Regex("""\b(cero|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve)\b""").containsMatchIn(norm)
  }

  private fun extractSimSlot(norm: String): Int? {
    val m = simExtractRegex.find(norm) ?: return null
    val rawVal = (m.groupValues[1].ifBlank { m.groupValues[2] }).lowercase()
    return when (rawVal) {
      "1", "uno", "primera" -> 1
      "2", "dos", "segunda" -> 2
      else -> null
    }
  }

  private fun normalize(input: String): String {
    val decomposed = Normalizer.normalize(input.lowercase().trim(), Normalizer.Form.NFD)
    return decomposed
      .replace(Regex("""\p{InCombiningDiacriticalMarks}+"""), "")
      .replace(Regex("""[¿?¡!,.]"""), " ")
      .replace(Regex("""\s+"""), " ")
      .trim()
  }
}

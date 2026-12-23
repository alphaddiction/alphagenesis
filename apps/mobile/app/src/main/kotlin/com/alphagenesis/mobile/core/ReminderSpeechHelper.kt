package com.alphagenesis.mobile.core

import android.app.NotificationManager
import android.media.AudioManager
import java.text.Normalizer

object ReminderSpeechHelper {
  fun shouldSpeakReminder(
    speakRemindersEnabled: Boolean,
    ringerMode: Int,
    interruptionFilter: Int,
    audioMode: Int,
    hasHeadsetOrBluetooth: Boolean,
  ): Boolean {
    if (!speakRemindersEnabled) return false

    val inLiveCall =
      audioMode == AudioManager.MODE_IN_CALL ||
        audioMode == AudioManager.MODE_RINGTONE ||
        audioMode == AudioManager.MODE_IN_COMMUNICATION
    if (inLiveCall) return false

    // Opción 1: si hay auriculares o Bluetooth conectados, avisamos por audio incluso en silencio/vibración.
    if (hasHeadsetOrBluetooth) return true

    if (ringerMode != AudioManager.RINGER_MODE_NORMAL) return false

    val isDoNotDisturbActive =
      interruptionFilter == NotificationManager.INTERRUPTION_FILTER_NONE ||
        interruptionFilter == NotificationManager.INTERRUPTION_FILTER_ALARMS ||
        interruptionFilter == NotificationManager.INTERRUPTION_FILTER_PRIORITY
    return !isDoNotDisturbActive
  }

  fun buildSpokenReminderMessage(username: String, rawTitle: String): String {
    val firstName = username.trim().substringBefore(' ').trim()
    val cleanedTask = cleanReminderTaskText(rawTitle)
    return if (firstName.isNotBlank()) {
      "Oye $firstName: $cleanedTask."
    } else {
      "Oye: $cleanedTask."
    }
  }

  private fun cleanReminderTaskText(rawTitle: String): String {
    val trimmed = rawTitle.trim().trimEnd('.', '!', '?')
    if (trimmed.isBlank()) return "tienes un recordatorio pendiente"
    val stripped =
      trimmed.replace(
        Regex(
          """^(?:recordatorio(?:\s+de\s+alpha)?[:\-\s]+|(?:recu[eé]rdame|recordarme|av[ií]same|que\s+tengo\s+que|debes|tienes\s+que)\s+(?:de\s+|que\s+)?)""",
          RegexOption.IGNORE_CASE,
        ),
        "",
      ).trim()
    return stripped.ifBlank { trimmed }
  }

  fun parseLocalReminderCommand(rawSpoken: String): LocalVoiceCommand.ScheduleReminder? {
    val trimmed = rawSpoken.trim()
    if (trimmed.isBlank()) return null
    val norm = normalize(trimmed)

    // 1. "avísame en 5 minutos de..." / "recuérdame en una hora..." / "dentro de media hora..."
    val relativeRegex =
      Regex(
        """^(?:(?:oye|hola|ey|alpha|alfa)\s+)*(?:por\s+favor\s+)?""" +
          """(?:avisame|avisa|recuerdame|pon\s+un\s+recordatorio|ponme\s+un\s+recordatorio|pon\s+una\s+alarma)\s+""" +
          """(?:en|dentro\s+de)\s+([a-z0-9\s]+?)\s*(minutos?|mins?|min|horas?|hrs?|h)\b(?:\s*(?:de|para|que|:|-))?\s*(.+)$""",
      )
    relativeRegex.find(norm)?.let { m ->
      val rawQty = m.groupValues[1].trim()
      val unit = m.groupValues[2].trim()
      val qtyNum = parseSmallSpanishNumber(rawQty) ?: return@let
      val isHours = unit.startsWith("h")
      val minutes =
        if (rawQty.contains("media") && isHours) 30
        else if (isHours) (qtyNum * 60).coerceIn(1, 10080)
        else qtyNum.coerceIn(1, 10080)

      val titleClean = restoreCleanTask(trimmed, m.groupValues[3])
      return LocalVoiceCommand.ScheduleReminder(
        title = titleClean,
        minutesFromNow = minutes,
        targetTimeHHmm = null,
      )
    }

    // "avísame en media hora de..."
    val halfHourRegex =
      Regex(
        """^(?:(?:oye|hola|ey|alpha|alfa)\s+)*(?:por\s+favor\s+)?""" +
          """(?:avisame|avisa|recuerdame|pon\s+un\s+recordatorio)\s+(?:en|dentro\s+de)\s+media\s+hora\b(?:\s*(?:de|para|que|:|-))?\s*(.+)$""",
      )
    halfHourRegex.find(norm)?.let { m ->
      val titleClean = restoreCleanTask(trimmed, m.groupValues[1])
      return LocalVoiceCommand.ScheduleReminder(
        title = titleClean,
        minutesFromNow = 30,
        targetTimeHHmm = null,
      )
    }

    // 2. "avísame / recuérdame a las 18:30 de..."
    val atTimeRegex =
      Regex(
        """^(?:(?:oye|hola|ey|alpha|alfa)\s+)*(?:por\s+favor\s+)?""" +
          """(?:avisame|avisa|recuerdame|pon\s+un\s+recordatorio|pon\s+una\s+alarma)\s+a\s+las\s+(\d{1,2})(?::(\d{2}))?\b(?:\s*(?:horas|h|en\s+punto))?(?:\s*(?:de|para|que|:|-))?\s*(.+)$""",
      )
    atTimeRegex.find(norm)?.let { m ->
      val hh = m.groupValues[1].toIntOrNull()?.takeIf { it in 0..23 } ?: return@let
      val mm = m.groupValues[2].toIntOrNull()?.takeIf { it in 0..59 } ?: 0
      val hhmm = "${hh.toString().padStart(2, '0')}:${mm.toString().padStart(2, '0')}"
      val titleClean = restoreCleanTask(trimmed, m.groupValues[3])
      return LocalVoiceCommand.ScheduleReminder(
        title = titleClean,
        minutesFromNow = null,
        targetTimeHHmm = hhmm,
      )
    }

    return null
  }

  private fun parseSmallSpanishNumber(rawQty: String): Int? {
    rawQty.toIntOrNull()?.let { if (it > 0) return it }
    if (rawQty in setOf("un", "una", "uno")) return 1
    if (rawQty == "cuarto") return 15
    val parsedDigits = SpanishPhoneNumberParser.parseDigitSequenceAllowingShort(rawQty)
    return parsedDigits.toIntOrNull()?.takeIf { it in 1..1440 }
  }

  private fun restoreCleanTask(original: String, normalizedTail: String): String {
    val cleanTail = cleanReminderTaskText(normalizedTail)
    if (cleanTail.isBlank()) return "Recordatorio"
    val normalizedOrig = normalize(original)
    val startIdx = normalizedOrig.indexOf(normalizedTail.trim())
    val slicedOriginal =
      if (startIdx >= 0 && startIdx + normalizedTail.trim().length <= original.length) {
        original.substring(startIdx).trim()
      } else {
        cleanTail
      }
    return cleanReminderTaskText(slicedOriginal).replaceFirstChar { it.uppercaseChar() }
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

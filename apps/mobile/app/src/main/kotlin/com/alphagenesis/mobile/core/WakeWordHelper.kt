package com.alphagenesis.mobile.core

import java.text.Normalizer

sealed interface WakeWordMatch {
  data object Ignored : WakeWordMatch
  data object WakeOnly : WakeWordMatch
  data class Command(val cleanPrompt: String) : WakeWordMatch
}

object WakeWordHelper {
  private val wakeWordRegex = Regex("""(?:^|\s)(alpha|alfa)(?:\b|(?=\s|$|[,.!?:;]))""", RegexOption.IGNORE_CASE)
  private val prefixStripRegex =
    Regex(
      """^\s*(?:(?:oye|hola|hey|ey|ok|okay|buenas|dime|por\s+favor|disculpa)\s+)*""" +
        """(?:alpha|alfa)\b[\s,.:;!?-]*""",
      RegexOption.IGNORE_CASE,
    )

  fun evaluate(rawSpeech: String): WakeWordMatch {
    val trimmed = rawSpeech.trim()
    if (trimmed.isBlank()) return WakeWordMatch.Ignored

    val normalized = stripAccents(trimmed)
    val match = wakeWordRegex.find(normalized) ?: return WakeWordMatch.Ignored

    // Extraemos el comando conservando acentos del texto original cuando esté al principio,
    // o la porción posterior a la palabra de activación "Alpha"/"Alfa".
    val strippedLeading = prefixStripRegex.replaceFirst(trimmed, "").trim()
    val cleanPrompt =
      if (strippedLeading != trimmed) {
        strippedLeading
      } else {
        // El usuario dijo algo antes + "... alpha dime la hora"
        val wakeEndIdx = match.range.last + 1
        trimmed.drop(wakeEndIdx).trimStart(' ', ',', '.', ':', ';', '!', '?', '-').trim()
      }

    return if (cleanPrompt.isBlank()) {
      WakeWordMatch.WakeOnly
    } else {
      WakeWordMatch.Command(cleanPrompt)
    }
  }

  private fun stripAccents(input: String): String {
    val decomposed = Normalizer.normalize(input, Normalizer.Form.NFD)
    return decomposed.replace(Regex("""\p{InCombiningDiacriticalMarks}+"""), "")
  }
}

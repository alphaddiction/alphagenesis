package com.alphagenesis.mobile.core

/**
 * Fragmenta texto que llega en streaming en frases completas para iniciar la síntesis de voz
 * en cuanto termina la primera frase, sin esperar al mensaje entero.
 */
class SentenceStreamChunker {
  private var consumedOffset = 0

  fun reset() {
    consumedOffset = 0
  }

  fun drainCompletedSentences(fullVisibleSoFar: String): List<String> {
    if (fullVisibleSoFar.length <= consumedOffset) return emptyList()
    val out = mutableListOf<String>()
    while (consumedOffset < fullVisibleSoFar.length) {
      val slice = fullVisibleSoFar.substring(consumedOffset)
      val breakIdx = findSentenceBreak(slice, 0) ?: break
      val candidate = slice.substring(0, breakIdx + 1).trim()
      // Evitar cortar en abreviaturas muy cortas tipo "Sr." salvo salto de línea.
      if (candidate.length < 18 && slice[breakIdx] != '\n') {
        val nextBreak = findSentenceBreak(slice, breakIdx + 1) ?: break
        val merged = slice.substring(0, nextBreak + 1).trim()
        consumedOffset += nextBreak + 1
        if (merged.isNotBlank()) out += merged
      } else {
        consumedOffset += breakIdx + 1
        if (candidate.isNotBlank()) out += candidate
      }
    }
    return out
  }

  fun drainRemaining(fullVisibleFinal: String): String {
    if (fullVisibleFinal.length <= consumedOffset) return ""
    val tail = fullVisibleFinal.substring(consumedOffset).trim()
    consumedOffset = fullVisibleFinal.length
    return tail
  }

  private fun findSentenceBreak(text: String, fromIndex: Int): Int? {
    for (i in fromIndex until text.length) {
      val ch = text[i]
      if (ch == '\n') return i
      if (ch == '.' || ch == '!' || ch == '?') {
        val next = text.getOrNull(i + 1)
        if (next == null || next.isWhitespace()) {
          // No cortar números decimales o fechas tipo "1.5" o "12/04".
          val prev = text.getOrNull(i - 1)
          if (ch == '.' && prev?.isDigit() == true && text.getOrNull(i + 1)?.isDigit() == true) {
            continue
          }
          return i
        }
      }
    }
    return null
  }
}

package com.alphagenesis.mobile.core

import java.text.Normalizer

object SpanishPhoneNumberParser {
  private val units =
    mapOf(
      "cero" to 0,
      "uno" to 1,
      "una" to 1,
      "un" to 1,
      "dos" to 2,
      "tres" to 3,
      "cuatro" to 4,
      "cinco" to 5,
      "seis" to 6,
      "siete" to 7,
      "ocho" to 8,
      "nueve" to 9,
    )

  private val teens =
    mapOf(
      "diez" to 10,
      "once" to 11,
      "doce" to 12,
      "trece" to 13,
      "catorce" to 14,
      "quince" to 15,
      "dieciseis" to 16,
      "diecisiete" to 17,
      "dieciocho" to 18,
      "diecinueve" to 19,
      "veinte" to 20,
      "veintiuno" to 21,
      "veintiuna" to 21,
      "veintiun" to 21,
      "veintidos" to 22,
      "veintitres" to 23,
      "veinticuatro" to 24,
      "veinticinco" to 25,
      "veintiseis" to 26,
      "veintisiete" to 27,
      "veintiocho" to 28,
      "veintinueve" to 29,
    )

  private val tens =
    mapOf(
      "treinta" to 30,
      "cuarenta" to 40,
      "cincuenta" to 50,
      "sesenta" to 60,
      "setenta" to 70,
      "ochenta" to 80,
      "noventa" to 90,
    )

  private val hundreds =
    mapOf(
      "cien" to 100,
      "ciento" to 100,
      "doscientos" to 200,
      "doscientas" to 200,
      "trescientos" to 300,
      "trescientas" to 300,
      "cuatrocientos" to 400,
      "cuatrocientas" to 400,
      "quinientos" to 500,
      "quinientas" to 500,
      "seiscientos" to 600,
      "seiscientas" to 600,
      "setecientos" to 700,
      "setecientas" to 700,
      "ochocientos" to 800,
      "ochocientas" to 800,
      "novecientos" to 900,
      "novecientas" to 900,
    )

  fun extractPhoneNumber(rawInput: String): String? {
    val parsed = parseTokensToDigits(rawInput)
    val digitsOnly = parsed.filter { it.isDigit() }
    if (digitsOnly.length < 6 || digitsOnly.length > 15) {
      val emergency = setOf("112", "091", "092", "061", "080", "016", "024")
      return if (digitsOnly in emergency) digitsOnly else null
    }
    return parsed
  }

  fun parseDigitSequenceAllowingShort(rawInput: String): String {
    return parseTokensToDigits(rawInput)
  }

  private fun parseTokensToDigits(rawInput: String): String {
    val cleaned =
      stripAccents(rawInput.lowercase())
        .replace(Regex("""\+\s*"""), " + ")
        .replace(Regex("""[,;:/()\-._]"""), " ")

    val tokens = cleaned.split(Regex("""\s+""")).filter { it.isNotBlank() }
    val out = StringBuilder()
    var i = 0
    var sawLeadingPlus = false

    while (i < tokens.size) {
      val tok = tokens[i]
      when {
        (tok == "+" || tok == "mas") && out.isEmpty() && !sawLeadingPlus -> {
          sawLeadingPlus = true
          out.append('+')
          i += 1
        }
        tok == "doble" || tok == "triple" -> {
          val repeatCount = if (tok == "doble") 2 else 3
          val next = tokens.getOrNull(i + 1)
          val digitChar =
            when {
              next == null -> null
              next.length == 1 && next[0].isDigit() -> next[0]
              units.containsKey(next) -> units[next].toString()[0]
              else -> null
            }
          if (digitChar != null) {
            repeat(repeatCount) { out.append(digitChar) }
            i += 2
          } else {
            i += 1
          }
        }
        tok.all { it.isDigit() } -> {
          out.append(tok)
          i += 1
        }
        tok.startsWith("+") && tok.drop(1).all { it.isDigit() } && tok.length > 1 -> {
          if (out.isEmpty()) {
            out.append(tok)
            sawLeadingPlus = true
          } else {
            out.append(tok.drop(1))
          }
          i += 1
        }
        tok in hundreds -> {
          var value = hundreds.getValue(tok)
          var j = i + 1
          val afterHundreds = tokens.getOrNull(j)
          if (afterHundreds != null) {
            if (afterHundreds in teens) {
              value += teens.getValue(afterHundreds)
              j += 1
            } else if (afterHundreds in tens) {
              value += tens.getValue(afterHundreds)
              j += 1
              if (tokens.getOrNull(j) == "y") {
                val u = tokens.getOrNull(j + 1)
                if (u != null && u in units) {
                  value += units.getValue(u)
                  j += 2
                }
              } else {
                val u = tokens.getOrNull(j)
                if (u != null && u in units) {
                  value += units.getValue(u)
                  j += 1
                }
              }
            } else if (afterHundreds in units && tok != "cien") {
              value += units.getValue(afterHundreds)
              j += 1
            }
          }
          out.append(value.toString())
          i = j
        }
        tok in tens -> {
          var value = tens.getValue(tok)
          var j = i + 1
          if (tokens.getOrNull(j) == "y") {
            val u = tokens.getOrNull(j + 1)
            if (u != null && u in units) {
              value += units.getValue(u)
              j += 2
            }
          } else {
            val u = tokens.getOrNull(j)
            if (u != null && u in units && u != "cero") {
              value += units.getValue(u)
              j += 1
            }
          }
          out.append(value.toString())
          i = j
        }
        tok in teens -> {
          out.append(teens.getValue(tok).toString())
          i += 1
        }
        tok in units -> {
          out.append(units.getValue(tok).toString())
          i += 1
        }
        else -> i += 1
      }
    }

    return out.toString()
  }

  fun applyVoiceModification(currentNumber: String, spokenCorrection: String): String? {
    val cleanCurrent = currentNumber.filter { it.isDigit() || it == '+' }
    val norm = stripAccents(spokenCorrection.lowercase().trim())
    val hasPlusPrefix = cleanCurrent.startsWith("+")
    val digitsOnly = cleanCurrent.filter { it.isDigit() }
    if (digitsOnly.isEmpty()) return extractPhoneNumber(spokenCorrection)

    val tailMarker =
      Regex("""(?:termina|acaba|ultimo(?:s)?|final(?:es)?)\s+(?:en|por|es|son)?\s*(.+)$""")
        .find(norm)
    if (tailMarker != null) {
      val tailDigits = parseDigitSequenceAllowingShort(tailMarker.groupValues[1]).filter { it.isDigit() }
      if (tailDigits.isNotEmpty() && tailDigits.length <= digitsOnly.length) {
        val updated = digitsOnly.dropLast(tailDigits.length) + tailDigits
        return if (hasPlusPrefix) "+$updated" else updated
      }
    }

    val headMarker = Regex("""(?:empieza|comienza|primero(?:s)?)\s+(?:en|por|es|son)?\s*(.+)$""").find(norm)
    if (headMarker != null) {
      val headDigits = parseDigitSequenceAllowingShort(headMarker.groupValues[1]).filter { it.isDigit() }
      if (headDigits.isNotEmpty() && headDigits.length <= digitsOnly.length) {
        val updated = headDigits + digitsOnly.drop(headDigits.length)
        return if (hasPlusPrefix) "+$updated" else updated
      }
    }

    return extractPhoneNumber(spokenCorrection)
  }

  fun formatForDisplay(rawNumber: String): String {
    val clean = rawNumber.filter { it.isDigit() || it == '+' }
    if (clean.startsWith("+34") && clean.length == 12) {
      val local = clean.drop(3)
      return "+34 ${local.substring(0, 3)} ${local.substring(3, 5)} ${local.substring(5, 7)} ${local.substring(7, 9)}"
    }
    if (!clean.startsWith("+") && clean.length == 9) {
      return "${clean.substring(0, 3)} ${clean.substring(3, 5)} ${clean.substring(5, 7)} ${clean.substring(7, 9)}"
    }
    return clean
  }

  fun formatForSpeech(rawNumber: String): String {
    val clean = rawNumber.filter { it.isDigit() || it == '+' }
    val (prefixSpoken, body) =
      if (clean.startsWith("+34") && clean.length == 12) {
        "más 34, " to clean.drop(3)
      } else if (clean.startsWith("+")) {
        val cc = clean.drop(1).take(2)
        "más ${cc.toCharArray().joinToString(" ")}, " to clean.drop(1 + cc.length)
      } else {
        "" to clean
      }

    if (body.length == 9) {
      val g1 = body.substring(0, 3).toCharArray().joinToString(" ")
      val g2 = speakTwoDigitChunk(body.substring(3, 5))
      val g3 = speakTwoDigitChunk(body.substring(5, 7))
      val g4 = speakTwoDigitChunk(body.substring(7, 9))
      return "$prefixSpoken$g1, $g2, $g3, $g4"
    }

    return "$prefixSpoken${body.toCharArray().joinToString(" ")}"
  }

  private fun speakTwoDigitChunk(twoDigits: String): String {
    if (twoDigits.length != 2) return twoDigits.toCharArray().joinToString(" ")
    return if (twoDigits[0] == '0' && twoDigits[1] == '0') {
      "doble cero"
    } else if (twoDigits[0] == '0') {
      "cero ${twoDigits[1]}"
    } else {
      twoDigits
    }
  }

  private fun stripAccents(input: String): String {
    val decomposed = Normalizer.normalize(input, Normalizer.Form.NFD)
    return decomposed.replace(Regex("""\p{InCombiningDiacriticalMarks}+"""), "")
  }
}

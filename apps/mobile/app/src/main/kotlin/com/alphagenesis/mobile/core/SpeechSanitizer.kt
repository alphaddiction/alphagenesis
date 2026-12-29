package com.alphagenesis.mobile.core

/**
 * Port nativo de shared/utils/speech-sanitizer.ts para limpiar mensajes Markdown/ActionOS/emojis
 * antes de sintetizarlos por voz (TextToSpeech) sin alterar el texto visible en el chat.
 */
object SpeechSanitizer {
  private val actionOsLineRegex = Regex("""⚙️.*?(\r?\n|$)""")
  private val mobileActionTagRegex = Regex("""\[ACTION_[A-Z]+\|[^\]]*]""")
  private val fencedCodeRegex = Regex("""```[\s\S]*?```""")
  private val inlineCodeRegex = Regex("""`([^`]+)`""")
  private val markdownLinkRegex = Regex("""\[([^\]]+)\]\([^)]+\)""")
  private val bareUrlRegex = Regex("""https?://\S+""")
  private val headingRegex = Regex("""(?m)^#{1,6}\s+""")
  private val blockquoteRegex = Regex("""(?m)^>\s?""")
  private val horizontalRuleRegex = Regex("""(?m)^[-*_]{3,}\s*$""")
  private val boldStarRegex = Regex("""\*\*([^*]+)\*\*""")
  private val italicStarRegex = Regex("""\*([^*]+)\*""")
  private val boldUnderRegex = Regex("""__([^_]+)__""")
  private val italicUnderRegex = Regex("""_([^_]+)_""")
  private val unorderedBulletRegex = Regex("""(?m)^\s*[-*+]\s+""")
  private val orderedBulletRegex = Regex("""(?m)^\s*\d+\.\s+""")
  private val parenthesesRegex = Regex("""\s*\([^()]*\)""")
  private val dateTokenRegex = Regex("""\b\d{1,2}/\d{1,2}(?:/\d{2,4})?\b""")
  private val keycapEmojiRegex = Regex("""[0-9#*]\uFE0F?\u20E3""")
  private val textEmoticonRegex = Regex("""(^|\s)(?:[:;][-']?[)D(Pp]|xD|XD|<3)(?=\s|$|[.,!?])""")
  private val spaceBeforePunctRegex = Regex("""\s+([.,!?;:])""")
  private val multiWhitespaceRegex = Regex("""\s+""")

  fun stripEmojisForSpeech(text: String): String {
    if (text.isBlank()) return ""
    var cleaned = keycapEmojiRegex.replace(text, " ")
    cleaned = textEmoticonRegex.replace(cleaned, "$1 ")

    val sb = StringBuilder(cleaned.length)
    var index = 0
    while (index < cleaned.length) {
      val cp = cleaned.codePointAt(index)
      val charCount = Character.charCount(cp)
      if (isSpeechHiddenSymbol(cp)) {
        sb.append(' ')
      } else {
        sb.appendCodePoint(cp)
      }
      index += charCount
    }
    return sb.toString()
  }

  private fun isSpeechHiddenSymbol(cp: Int): Boolean {
    return (cp in 0x1F1E0..0x1FAFF) ||
      (cp in 0x2300..0x23FF) ||
      (cp in 0x2600..0x27BF) ||
      (cp in 0x2B00..0x2BFF) ||
      cp == 0xFE0E ||
      cp == 0xFE0F ||
      cp == 0x200D ||
      cp == 0x20E3
  }

  fun sanitizeTextForSpeech(
    rawText: String,
    prefs: VoicePreferences = VoicePreferences(),
    codeBlockPlaceholder: String = " Bloque de código omitido ",
  ): String {
    if (rawText.isBlank()) return ""

    var cleaned = actionOsLineRegex.replace(rawText, " ")
    cleaned = mobileActionTagRegex.replace(cleaned, " ")
    cleaned = MobileWidgetParser.stripForSpeech(cleaned)
    cleaned = fencedCodeRegex.replace(cleaned, codeBlockPlaceholder)
    cleaned = inlineCodeRegex.replace(cleaned, "$1")
    cleaned = markdownLinkRegex.replace(cleaned, "$1")
    cleaned = bareUrlRegex.replace(cleaned, "")

    cleaned = headingRegex.replace(cleaned, "")
    cleaned = blockquoteRegex.replace(cleaned, "")
    cleaned = horizontalRuleRegex.replace(cleaned, " ")
    cleaned = boldStarRegex.replace(cleaned, "$1")
    cleaned = italicStarRegex.replace(cleaned, "$1")
    cleaned = boldUnderRegex.replace(cleaned, "$1")
    cleaned = italicUnderRegex.replace(cleaned, "$1")
    cleaned = unorderedBulletRegex.replace(cleaned, "")
    cleaned = orderedBulletRegex.replace(cleaned, "")

    if (prefs.omitParentheses) {
      cleaned = parenthesesRegex.replace(cleaned, " ")
      cleaned = parenthesesRegex.replace(cleaned, " ")
    }

    if (prefs.slashMode != SpeechSlashMode.RAW) {
      val protectedDates = mutableListOf<String>()
      cleaned =
        dateTokenRegex.replace(cleaned) { match ->
          val token = "__ALPHA_DATE_${protectedDates.size}__"
          protectedDates += match.value
          token
        }
      val slashReplacement = if (prefs.slashMode == SpeechSlashMode.BARRA) " barra " else " "
      cleaned = cleaned.replace("/", slashReplacement)
      protectedDates.forEachIndexed { idx, originalDate ->
        cleaned = cleaned.replace("__ALPHA_DATE_${idx}__", originalDate)
      }
    }

    cleaned = stripEmojisForSpeech(cleaned)
    cleaned = spaceBeforePunctRegex.replace(cleaned, "$1")
    cleaned = multiWhitespaceRegex.replace(cleaned, " ")
    return cleaned.trim()
  }
}

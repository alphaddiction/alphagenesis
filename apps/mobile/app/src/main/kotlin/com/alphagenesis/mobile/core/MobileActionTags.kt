package com.alphagenesis.mobile.core

data class ParsedAssistantResponse(
  val visibleText: String,
  val actions: List<MobileActionItem>,
)

object MobileActionTags {
  private val completeActionRegex = Regex("""\[ACTION_(CALL|REMINDER|WHATSAPP|CALENDAR|MEMORY|PC|CHAIN)\|([^\]]*)]""")
  private val trailingPartialTagRegex = Regex("""\[(?:ACTION_|ALPHA_WIDGET\|)[^\]]*$""")

  fun stripForStreamingPreview(raw: String): String {
    val withoutComplete = completeActionRegex.replace(raw, "")
    return trailingPartialTagRegex.replace(withoutComplete, "").trim()
  }

  fun parseResponse(raw: String): ParsedAssistantResponse {
    if (raw.isBlank()) return ParsedAssistantResponse("", emptyList())
    val actions = mutableListOf<MobileActionItem>()

    val cleaned =
      completeActionRegex
        .replace(raw) { match ->
          val type = match.groupValues[1]
          val params = parseKeyValues(match.groupValues[2])
          parseAction(type, params)?.let { actions += it }
          ""
        }
        .let { trailingPartialTagRegex.replace(it, "") }
        .replace(Regex("""\n{3,}"""), "\n\n")
        .trim()

    return ParsedAssistantResponse(visibleText = cleaned, actions = actions)
  }

  private fun parseKeyValues(rawParams: String): Map<String, String> {
    val map = mutableMapOf<String, String>()
    for (segment in rawParams.split('|')) {
      val idx = segment.indexOf('=')
      if (idx <= 0) continue
      val key = segment.substring(0, idx).trim().lowercase()
      val value = segment.substring(idx + 1).trim()
      if (key.isNotEmpty() && value.isNotEmpty()) {
        map[key] = value
      }
    }
    return map
  }

  private fun parseAction(type: String, params: Map<String, String>): MobileActionItem? {
    return when (type) {
      "CALL" -> {
        val name = params["name"].orEmpty()
        val rawNumber = params["number"].orEmpty()
        val number =
          if (rawNumber.isBlank()) ""
          else SpanishPhoneNumberParser.extractPhoneNumber(rawNumber) ?: rawNumber.filter { it.isDigit() || it == '+' }
        if (name.isBlank() && number.isBlank()) return null
        val sim = params["sim"].orEmpty().ifBlank { "auto" }
        MobileActionItem.CallAction(contactName = name, phoneNumber = number, simPreference = sim)
      }
      "REMINDER" -> {
        val title = params["title"].orEmpty()
        if (title.isBlank()) return null
        val mins = params["minutes"]?.toIntOrNull()?.coerceIn(1, 10080)
        val hhmm = params["time"]?.takeIf { Regex("""^\d{1,2}:\d{2}$""").matches(it) }
        MobileActionItem.ReminderAction(title = title, minutesFromNow = mins, targetTimeHHmm = hhmm)
      }
      "WHATSAPP" -> {
        val text = params["text"].orEmpty()
        if (text.isBlank()) return null
        val autoSend = params["auto"]?.equals("true", ignoreCase = true) == true
        MobileActionItem.WhatsAppAction(phone = params["phone"].orEmpty(), text = text, autoSend = autoSend)
      }
      "CHAIN" -> {
        val title = (params["title"] ?: params["name"] ?: "Cadena de acciones").trim()
        val steps =
          params["steps"]
            .orEmpty()
            .split(';')
            .map { it.trim() }
            .filter { it.isNotEmpty() }
        if (steps.isEmpty()) return null
        MobileActionItem.ChainAction(title = title, steps = steps)
      }
      "CALENDAR" -> {
        val title = params["title"].orEmpty()
        if (title.isBlank()) return null
        MobileActionItem.CalendarAction(
          title = title,
          startIso = params["start"].orEmpty(),
          notes = params["notes"].orEmpty(),
        )
      }
      "MEMORY" -> {
        val text = (params["text"] ?: params["content"]).orEmpty().trim()
        if (text.isBlank()) return null
        MobileActionItem.MemorySaveAction(
          category = params["category"].orEmpty().ifBlank { "Knowledge" },
          content = text,
          title = params["title"].orEmpty().ifBlank { text.take(60) },
        )
      }
      "PC" -> {
        val prompt = (params["prompt"] ?: params["order"] ?: params["text"]).orEmpty().trim()
        val kind = params["kind"].orEmpty().ifBlank { "chat_task" }
        if (prompt.isBlank() && kind != "screen_capture" && kind != "list_files") return null
        MobileActionItem.PcBridgeAction(
          prompt = prompt.ifBlank {
            if (kind == "screen_capture") "Captura mi pantalla del PC y dime qué ves."
            else "Lista los archivos del workspace de mi PC."
          },
          kind = kind,
        )
      }
      else -> null
    }
  }
}

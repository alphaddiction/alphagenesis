package com.alphagenesis.mobile.core

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

data class MobileWidgetCalcInput(
  val id: String,
  val label: String,
  val value: Double,
  val min: Double,
  val max: Double,
  val step: Double,
  val unit: String = "",
)

data class MobileWidgetCheckItem(
  val text: String,
  val done: Boolean = false,
)

data class MobileLiveWidgetSpec(
  val type: String,
  val title: String,
  val inputs: List<MobileWidgetCalcInput> = emptyList(),
  val formulaLabel: String = "Total",
  val formulaExpr: String = "",
  val formulaUnit: String = "",
  val columns: List<String> = emptyList(),
  val rows: List<List<String>> = emptyList(),
  val items: List<MobileWidgetCheckItem> = emptyList(),
  val columnsKanban: Map<String, List<String>> = emptyMap(),
)

data class WidgetParseResult(
  val cleanText: String,
  val widgets: List<MobileLiveWidgetSpec>,
)

object MobileWidgetParser {
  private const val PREFIX = "[ALPHA_WIDGET|"
  private val json = Json { ignoreUnknownKeys = true }

  /**
   * Localiza rangos completos `[ALPHA_WIDGET|{...}]` usando conteo balanceado de llaves `{}`
   * fuera de cadenas JSON, soportando arreglos `[]` internos en inputs, columns, rows y items.
   */
  fun findWidgetSpans(text: String): List<IntRange> {
    val spans = mutableListOf<IntRange>()
    var searchFrom = 0
    while (searchFrom < text.length) {
      val start = text.indexOf(PREFIX, searchFrom)
      if (start < 0) break
      val jsonStart = text.indexOf('{', start + PREFIX.length)
      if (jsonStart < 0) break
      var depth = 0
      var inString = false
      var escaped = false
      var jsonEnd = -1
      var i = jsonStart
      while (i < text.length) {
        val ch = text[i]
        if (inString) {
          if (escaped) {
            escaped = false
          } else if (ch == '\\') {
            escaped = true
          } else if (ch == '"') {
            inString = false
          }
        } else {
          when (ch) {
            '"' -> inString = true
            '{' -> depth += 1
            '}' -> {
              depth -= 1
              if (depth == 0) {
                jsonEnd = i
                break
              }
            }
          }
        }
        i += 1
      }
      if (jsonEnd > jsonStart) {
        var closeBracket = jsonEnd + 1
        while (closeBracket < text.length && text[closeBracket].isWhitespace()) closeBracket += 1
        if (closeBracket < text.length && text[closeBracket] == ']') {
          spans += start..closeBracket
          searchFrom = closeBracket + 1
          continue
        }
      }
      searchFrom = start + PREFIX.length
    }
    return spans
  }

  fun stripForSpeech(rawText: String): String {
    if (!rawText.contains(PREFIX)) return rawText
    val spans = findWidgetSpans(rawText)
    if (spans.isEmpty()) return rawText
    val sb = StringBuilder()
    var cursor = 0
    for (range in spans) {
      sb.append(rawText, cursor, range.first)
      sb.append(' ')
      cursor = range.last + 1
    }
    sb.append(rawText, cursor, rawText.length)
    return sb.toString()
  }

  fun stripAndParse(rawText: String): WidgetParseResult {
    if (rawText.isBlank()) return WidgetParseResult("", emptyList())
    val spans = findWidgetSpans(rawText)
    if (spans.isEmpty()) return WidgetParseResult(rawText.trim(), emptyList())

    val widgets = mutableListOf<MobileLiveWidgetSpec>()
    val sb = StringBuilder()
    var cursor = 0
    for (range in spans) {
      val block = rawText.substring(range.first, range.last + 1)
      val braceIdx = block.indexOf('{')
      val lastBraceIdx = block.lastIndexOf('}')
      val rawJson = if (braceIdx in 0 until lastBraceIdx) block.substring(braceIdx, lastBraceIdx + 1) else ""
      val parsed = parseSingle(rawJson)
      sb.append(rawText, cursor, range.first)
      if (parsed != null) {
        widgets += parsed
      } else {
        sb.append(block)
      }
      cursor = range.last + 1
    }
    sb.append(rawText, cursor, rawText.length)
    return WidgetParseResult(cleanText = sb.toString().trim(), widgets = widgets)
  }

  private fun parseSingle(rawJson: String): MobileLiveWidgetSpec? {
    val obj: JsonObject = runCatching { json.parseToJsonElement(rawJson).jsonObject }.getOrNull() ?: return null
    val type = obj["type"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
    if (type !in setOf("calculator", "comparison_table", "checklist", "kanban")) return null
    val title = obj["title"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty().ifBlank { "Lienzo Vivo" }

    val inputs =
      (obj["inputs"] as? JsonArray)?.mapNotNull { el ->
        val item = runCatching { el.jsonObject }.getOrNull() ?: return@mapNotNull null
        val id = item["id"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
        val label = item["label"]?.jsonPrimitive?.contentOrNull ?: id
        val v = item["value"]?.jsonPrimitive?.doubleOrNull ?: 0.0
        val min = item["min"]?.jsonPrimitive?.doubleOrNull ?: 0.0
        val max = item["max"]?.jsonPrimitive?.doubleOrNull ?: maxOf(100.0, v * 3.0)
        val step = item["step"]?.jsonPrimitive?.doubleOrNull ?: 1.0
        val unit = item["unit"]?.jsonPrimitive?.contentOrNull.orEmpty()
        MobileWidgetCalcInput(id, label, v, min, max, step, unit)
      }.orEmpty()

    val formulaObj = obj["formula"] as? JsonObject
    val formulaLabel = formulaObj?.get("label")?.jsonPrimitive?.contentOrNull ?: "Resultado estimado"
    val formulaExpr = formulaObj?.get("expr")?.jsonPrimitive?.contentOrNull.orEmpty()
    val formulaUnit = formulaObj?.get("unit")?.jsonPrimitive?.contentOrNull.orEmpty()

    val columns =
      (obj["columns"] as? JsonArray)?.mapNotNull { it.jsonPrimitive.contentOrNull }.orEmpty()
    val rows =
      (obj["rows"] as? JsonArray)?.map { rowEl ->
        (rowEl as? JsonArray)?.map { it.jsonPrimitive.contentOrNull.orEmpty() }.orEmpty()
      }.orEmpty()

    val items =
      (obj["items"] as? JsonArray)?.mapNotNull { el ->
        val item = runCatching { el.jsonObject }.getOrNull() ?: return@mapNotNull null
        val txt = item["text"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
        val done = item["done"]?.jsonPrimitive?.booleanOrNull ?: false
        MobileWidgetCheckItem(txt, done)
      }.orEmpty()

    val kanbanObj = obj["columnsKanban"] as? JsonObject
    val kanbanMap =
      kanbanObj?.mapValues { (_, valEl) ->
        (valEl as? JsonArray)?.mapNotNull { it.jsonPrimitive.contentOrNull }.orEmpty()
      }.orEmpty()

    return MobileLiveWidgetSpec(
      type = type,
      title = title,
      inputs = inputs,
      formulaLabel = formulaLabel,
      formulaExpr = formulaExpr,
      formulaUnit = formulaUnit,
      columns = columns,
      rows = rows,
      items = items,
      columnsKanban = kanbanMap,
    )
  }

  fun evaluateSafeArithmetic(expr: String, vars: Map<String, Double>): Double? {
    val tokens =
      Regex("""[A-Za-z_][A-Za-z0-9_]*|\d+(?:\.\d+)?|[+\-*/()]""")
        .findAll(expr)
        .map { it.value }
        .toList()
    if (tokens.isEmpty()) return null
    var pos = 0

    fun peek(): String? = tokens.getOrNull(pos)
    fun consume(): String = tokens[pos++]

    var parseExprFn: (() -> Double?)? = null
    var parseTermFn: (() -> Double?)? = null
    var parseFactorFn: (() -> Double?)? = null

    parseFactorFn = {
      val tok = peek()
      when {
        tok == null -> null
        tok == "-" -> {
          consume()
          parseFactorFn?.invoke()?.let { -it }
        }
        tok == "(" -> {
          consume()
          val inner = parseExprFn?.invoke()
          if (peek() == ")") consume()
          inner
        }
        else -> {
          consume()
          if (tok.firstOrNull()?.isDigit() == true) tok.toDoubleOrNull() else (vars[tok] ?: 0.0)
        }
      }
    }

    parseTermFn = {
      var left = parseFactorFn.invoke()
      while (left != null && (peek() == "*" || peek() == "/")) {
        val op = consume()
        val right = parseFactorFn.invoke()
        if (right == null) {
          left = null
        } else {
          left = if (op == "*") left * right else if (right == 0.0) 0.0 else left / right
        }
      }
      left
    }

    parseExprFn = {
      var left = parseTermFn.invoke()
      while (left != null && (peek() == "+" || peek() == "-")) {
        val op = consume()
        val right = parseTermFn.invoke()
        if (right == null) {
          left = null
        } else {
          left = if (op == "+") left + right else left - right
        }
      }
      left
    }

    return parseExprFn.invoke()?.takeIf { it.isFinite() }
  }
}

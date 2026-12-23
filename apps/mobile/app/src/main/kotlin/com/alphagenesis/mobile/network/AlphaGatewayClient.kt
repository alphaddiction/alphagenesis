package com.alphagenesis.mobile.network

import com.alphagenesis.mobile.core.ChatMessage
import com.alphagenesis.mobile.core.CloudPlanSnapshot
import com.alphagenesis.mobile.core.MessageRole
import com.alphagenesis.mobile.core.PendingImageAttachment
import java.io.IOException
import java.net.URI
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

class GatewayException(
  val statusCode: Int,
  val errorCode: String?,
  override val message: String,
  val locksSession: Boolean = false,
) : Exception(message)

data class GatewayChatReply(
  val text: String,
  val remainingToday: Int?,
)

data class SelfRevokeOutcome(
  val ok: Boolean,
  val revoked: Boolean,
  val deviceUnlinked: Boolean,
  val reason: String? = null,
)

interface GatewayService {
  suspend fun verifyToken(gatewayUrl: String, token: String, deviceId: String): Result<CloudPlanSnapshot>

  suspend fun redeemActivation(
    gatewayUrl: String,
    token: String,
    username: String,
    email: String,
    deviceId: String,
    deviceName: String,
  ): Result<CloudPlanSnapshot>

  suspend fun sendChat(
    gatewayUrl: String,
    token: String,
    deviceId: String,
    model: String,
    systemPrompt: String,
    history: List<ChatMessage>,
    userText: String,
    attachment: PendingImageAttachment?,
  ): Result<GatewayChatReply>

  suspend fun selfRevoke(
    gatewayUrl: String,
    token: String,
    deviceId: String,
    deviceOnly: Boolean,
  ): Result<SelfRevokeOutcome>

  suspend fun reportTelemetryError(
    gatewayUrl: String,
    token: String,
    deviceId: String,
    appVersion: String,
    source: String,
    message: String,
    stack: String? = null,
  )
}

class AlphaGatewayClient(
  private val httpClient: OkHttpClient =
    OkHttpClient.Builder()
      .connectTimeout(15, TimeUnit.SECONDS)
      .readTimeout(45, TimeUnit.SECONDS)
      .writeTimeout(25, TimeUnit.SECONDS)
      .build()
) : GatewayService {
  private val json = Json { ignoreUnknownKeys = true }
  private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

  internal fun normalizeAndValidateGatewayUrl(rawUrl: String): String {
    val clean = rawUrl.trim().trimEnd('/')
    if (clean.isBlank()) {
      throw GatewayException(0, "INVALID_URL", "Indica la URL de Alpha Cloud Gateway.")
    }
    val uri =
      try {
        URI(clean)
      } catch (_: Exception) {
        throw GatewayException(0, "INVALID_URL", "URL de Gateway no válida.")
      }
    val scheme = uri.scheme?.lowercase()
    val host = uri.host?.lowercase() ?: ""
    val isLoopback = host == "127.0.0.1" || host == "localhost" || host == "10.0.2.2"
    if (scheme != "https" && !(scheme == "http" && isLoopback)) {
      throw GatewayException(
        0,
        "INSECURE_URL",
        "Por seguridad, Alpha Móvil solo acepta conexiones HTTPS cifradas.",
      )
    }
    return clean
  }

  override suspend fun verifyToken(
    gatewayUrl: String,
    token: String,
    deviceId: String,
  ): Result<CloudPlanSnapshot> =
    withContext(Dispatchers.IO) {
      runCatching {
        val baseUrl = normalizeAndValidateGatewayUrl(gatewayUrl)
        val cleanToken = token.trim()
        require(cleanToken.isNotBlank()) { "Introduce tu token de acceso." }

        val request =
          Request.Builder()
            .url("$baseUrl/v1/verify")
            .get()
            .addHeader("Authorization", "Bearer $cleanToken")
            .addHeader("X-Alpha-Device-Id", deviceId)
            .addHeader("X-Alpha-Platform", "android")
            .build()

        executeJson(request) { body, _ -> parsePlanSnapshot(body) }
      }
    }

  override suspend fun redeemActivation(
    gatewayUrl: String,
    token: String,
    username: String,
    email: String,
    deviceId: String,
    deviceName: String,
  ): Result<CloudPlanSnapshot> =
    withContext(Dispatchers.IO) {
      runCatching {
        val baseUrl = normalizeAndValidateGatewayUrl(gatewayUrl)
        val cleanToken = token.trim()
        if (cleanToken.isBlank()) {
          throw GatewayException(400, "MISSING_TOKEN", "El token de acceso es obligatorio en móvil.")
        }

        val payload =
          buildJsonObject {
            put("username", JsonPrimitive(username.trim().take(80)))
            put("email", JsonPrimitive(email.trim().lowercase().take(120)))
            put("deviceId", JsonPrimitive(deviceId.trim().take(64)))
            put("platform", JsonPrimitive("android"))
            put("deviceName", JsonPrimitive(deviceName.trim().take(64)))
          }

        val request =
          Request.Builder()
            .url("$baseUrl/v1/activation/redeem")
            .post(payload.toString().toRequestBody(jsonMediaType))
            .addHeader("Authorization", "Bearer $cleanToken")
            .addHeader("X-Alpha-Device-Id", deviceId)
            .addHeader("X-Alpha-Platform", "android")
            .build()

        executeJson(request) { body, _ -> parsePlanSnapshot(body) }
      }
    }

  override suspend fun sendChat(
    gatewayUrl: String,
    token: String,
    deviceId: String,
    model: String,
    systemPrompt: String,
    history: List<ChatMessage>,
    userText: String,
    attachment: PendingImageAttachment?,
  ): Result<GatewayChatReply> =
    withContext(Dispatchers.IO) {
      runCatching {
        val baseUrl = normalizeAndValidateGatewayUrl(gatewayUrl)
        val cleanModel = model.trim().ifBlank { "gemini-2.5-flash" }

        val recentHistory =
          history
            .filter { it.role == MessageRole.USER || it.role == MessageRole.ASSISTANT }
            .takeLast(14)

        val contentsArray = buildJsonArray {
          for (msg in recentHistory) {
            add(
              buildJsonObject {
                put(
                  "role",
                  JsonPrimitive(if (msg.role == MessageRole.ASSISTANT) "model" else "user"),
                )
                put(
                  "parts",
                  buildJsonArray {
                    add(buildJsonObject { put("text", JsonPrimitive(msg.text)) })
                  },
                )
              }
            )
          }

          val currentParts = buildJsonArray {
            val cleanUserText = userText.trim().ifBlank { "Analiza esta imagen brevemente." }
            add(buildJsonObject { put("text", JsonPrimitive(cleanUserText)) })
            if (attachment != null) {
              add(
                buildJsonObject {
                  put(
                    "inlineData",
                    buildJsonObject {
                      put("mimeType", JsonPrimitive(attachment.mimeType))
                      put("data", JsonPrimitive(attachment.base64Data))
                    },
                  )
                }
              )
            }
          }

          add(
            buildJsonObject {
              put("role", JsonPrimitive("user"))
              put("parts", currentParts)
            }
          )
        }

        val payload =
          buildJsonObject {
            put(
              "systemInstruction",
              buildJsonObject {
                put(
                  "parts",
                  buildJsonArray {
                    add(buildJsonObject { put("text", JsonPrimitive(systemPrompt)) })
                  },
                )
              },
            )
            put("contents", contentsArray)
            put(
              "generationConfig",
              buildJsonObject {
                put("temperature", JsonPrimitive(0.65))
                put("maxOutputTokens", JsonPrimitive(1024))
              },
            )
          }

        val request =
          Request.Builder()
            .url("$baseUrl/v1/gemini/$cleanModel:generateContent")
            .post(payload.toString().toRequestBody(jsonMediaType))
            .addHeader("Authorization", "Bearer ${token.trim()}")
            .addHeader("X-Alpha-Device-Id", deviceId)
            .addHeader("X-Alpha-Platform", "android")
            .build()

        executeJson(request) { body, remainingHeader ->
          val replyText = extractGeminiText(body)
          GatewayChatReply(
            text = replyText,
            remainingToday = remainingHeader?.toIntOrNull(),
          )
        }
      }
    }

  override suspend fun selfRevoke(
    gatewayUrl: String,
    token: String,
    deviceId: String,
    deviceOnly: Boolean,
  ): Result<SelfRevokeOutcome> =
    withContext(Dispatchers.IO) {
      runCatching {
        val baseUrl = normalizeAndValidateGatewayUrl(gatewayUrl)
        val payload =
          buildJsonObject {
            put("scope", JsonPrimitive(if (deviceOnly) "device" else "token"))
            put("deviceId", JsonPrimitive(deviceId))
          }
        val request =
          Request.Builder()
            .url("$baseUrl/v1/token/self-revoke")
            .post(payload.toString().toRequestBody(jsonMediaType))
            .addHeader("Authorization", "Bearer ${token.trim()}")
            .addHeader("X-Alpha-Device-Id", deviceId)
            .addHeader("X-Alpha-Platform", "android")
            .build()

        executeJson(request) { body, _ ->
          SelfRevokeOutcome(
            ok = body["ok"]?.jsonPrimitive?.booleanOrNull == true,
            revoked = body["revoked"]?.jsonPrimitive?.booleanOrNull == true,
            deviceUnlinked = body["deviceUnlinked"]?.jsonPrimitive?.booleanOrNull == true,
            reason = body["reason"]?.jsonPrimitive?.contentOrNull,
          )
        }
      }
    }

  override suspend fun reportTelemetryError(
    gatewayUrl: String,
    token: String,
    deviceId: String,
    appVersion: String,
    source: String,
    message: String,
    stack: String?,
  ) {
    withContext(Dispatchers.IO) {
      runCatching {
        if (token.isBlank()) return@runCatching
        val baseUrl = normalizeAndValidateGatewayUrl(gatewayUrl)
        val redactedMsg = message.replace(Regex("""ALPHA-[A-Za-z0-9._-]+"""), "ALPHA-***").take(800)
        val payload =
          buildJsonObject {
            put("severity", JsonPrimitive("error"))
            put("source", JsonPrimitive(source.take(40)))
            put("message", JsonPrimitive(redactedMsg))
            if (!stack.isNullOrBlank()) {
              put("stack", JsonPrimitive(stack.take(2500)))
            }
            put("appVersion", JsonPrimitive(appVersion.take(32)))
            put("platform", JsonPrimitive("android"))
            put("arch", JsonPrimitive(System.getProperty("os.arch") ?: "arm64"))
          }
        val request =
          Request.Builder()
            .url("$baseUrl/v1/telemetry/errors")
            .post(payload.toString().toRequestBody(jsonMediaType))
            .addHeader("Authorization", "Bearer ${token.trim()}")
            .addHeader("X-Alpha-Device-Id", deviceId)
            .addHeader("X-Alpha-Platform", "android")
            .build()
        httpClient.newCall(request).execute().close()
      }
    }
  }

  private fun <T> executeJson(
    request: Request,
    mapper: (JsonObject, String?) -> T,
  ): T {
    val response =
      try {
        httpClient.newCall(request).execute()
      } catch (io: IOException) {
        throw GatewayException(0, "NETWORK_ERROR", "Sin conexión con el servidor (${io.message ?: "red"}).")
      }

    response.use { res ->
      val rawBody = res.body?.string().orEmpty()
      val parsed =
        try {
          if (rawBody.isBlank()) JsonObject(emptyMap()) else json.parseToJsonElement(rawBody).jsonObject
        } catch (_: Exception) {
          JsonObject(emptyMap())
        }

      if (!res.isSuccessful) {
        val code = parsed["code"]?.jsonPrimitive?.contentOrNull
        val errorMsg =
          parsed["error"]?.jsonPrimitive?.contentOrNull
            ?: parsed["message"]?.jsonPrimitive?.contentOrNull
            ?: extractNestedErrorMessage(parsed)
            ?: "Error del servidor (HTTP ${res.code})."
        val locksSession = res.code == 401 || res.code == 403
        throw GatewayException(res.code, code, errorMsg, locksSession)
      }

      val remainingHeader = res.header("X-Alpha-Remaining-Today")
      return mapper(parsed, remainingHeader)
    }
  }

  private fun extractNestedErrorMessage(obj: JsonObject): String? {
    val errEl: JsonElement = obj["error"] ?: return null
    return (errEl as? JsonObject)?.get("message")?.jsonPrimitive?.contentOrNull
  }

  private fun parsePlanSnapshot(obj: JsonObject): CloudPlanSnapshot {
    val models =
      (obj["allowedModels"] as? JsonArray)
        ?.mapNotNull { it.jsonPrimitive.contentOrNull }
        ?.takeIf { it.isNotEmpty() }
        ?: listOf("gemini-2.5-flash", "gemini-2.0-flash")

    return CloudPlanSnapshot(
      plan = obj["plan"]?.jsonPrimitive?.contentOrNull ?: "pro",
      planId = obj["planId"]?.jsonPrimitive?.contentOrNull ?: obj["plan"]?.jsonPrimitive?.contentOrNull ?: "pro",
      planName = obj["planName"]?.jsonPrimitive?.contentOrNull ?: "Alpha Pulse",
      role = obj["role"]?.jsonPrimitive?.contentOrNull ?: "user",
      unlimited = obj["unlimited"]?.jsonPrimitive?.booleanOrNull == true,
      dailyLimit = obj["dailyLimit"]?.jsonPrimitive?.intOrNull,
      remainingToday = obj["remainingToday"]?.jsonPrimitive?.intOrNull,
      weeklyImageLimit = obj["weeklyImageLimit"]?.jsonPrimitive?.intOrNull,
      imagesRemainingThisWeek = obj["imagesRemainingThisWeek"]?.jsonPrimitive?.intOrNull,
      maxDevices = obj["maxDevices"]?.jsonPrimitive?.intOrNull,
      devicesUsed = obj["devicesUsed"]?.jsonPrimitive?.intOrNull ?: 1,
      allowedModels = models,
      verifiedAtEpochMs = System.currentTimeMillis(),
    )
  }

  private fun extractGeminiText(obj: JsonObject): String {
    val candidates = obj["candidates"] as? JsonArray ?: JsonArray(emptyList())
    val first = candidates.firstOrNull()?.jsonObject
    val parts = first?.get("content")?.jsonObject?.get("parts")?.jsonArray ?: JsonArray(emptyList())
    val joined =
      parts
        .mapNotNull { part -> part.jsonObject["text"]?.jsonPrimitive?.contentOrNull }
        .joinToString("\n")
        .trim()
    if (joined.isNotBlank()) return joined
    throw GatewayException(502, "EMPTY_RESPONSE", "Alpha no devolvió texto en esta respuesta.")
  }
}

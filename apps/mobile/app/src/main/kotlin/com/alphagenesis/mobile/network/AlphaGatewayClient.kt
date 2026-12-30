package com.alphagenesis.mobile.network

import android.util.Base64
import com.alphagenesis.mobile.core.ChatMessage
import com.alphagenesis.mobile.core.CloudPlanSnapshot
import com.alphagenesis.mobile.core.MessageRole
import com.alphagenesis.mobile.core.PcBridgeStatus
import com.alphagenesis.mobile.core.PcCommandSnapshot
import com.alphagenesis.mobile.core.PcRemoteApproval
import com.alphagenesis.mobile.core.PcRemoteAttachment
import com.alphagenesis.mobile.core.PcRemoteChat
import com.alphagenesis.mobile.core.PcRemoteCreatedFile
import com.alphagenesis.mobile.core.PcRemoteFile
import com.alphagenesis.mobile.core.PendingAttachment
import com.alphagenesis.mobile.core.SharedMemoryItem
import java.io.IOException
import java.net.URI
import java.net.URLEncoder
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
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
import kotlinx.serialization.json.longOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.WebSocket
import okhttp3.WebSocketListener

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

data class CloudTtsAudio(
  val pcmBytes: ByteArray,
  val sampleRateHz: Int,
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
    attachment: PendingAttachment?,
  ): Result<GatewayChatReply>

  suspend fun streamChat(
    gatewayUrl: String,
    token: String,
    deviceId: String,
    model: String,
    systemPrompt: String,
    history: List<ChatMessage>,
    userText: String,
    attachment: PendingAttachment?,
    onPartialText: suspend (String) -> Unit,
  ): Result<GatewayChatReply> =
    sendChat(gatewayUrl, token, deviceId, model, systemPrompt, history, userText, attachment).also { res ->
      res.getOrNull()?.let { onPartialText(it.text) }
    }

  suspend fun synthesizeCloudTts(
    gatewayUrl: String,
    token: String,
    deviceId: String,
    text: String,
    voiceName: String = "Aoede",
  ): Result<CloudTtsAudio> =
    Result.failure(UnsupportedOperationException("TTS nube no disponible"))

  suspend fun transcribeCloudStt(
    gatewayUrl: String,
    token: String,
    deviceId: String,
    audioBase64: String,
    mimeType: String,
    language: String = "es-ES",
    prompt: String = "",
    isolatePrimarySpeaker: Boolean = true,
  ): Result<String> =
    Result.failure(UnsupportedOperationException("STT nube no disponible"))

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
    deviceName: String? = null,
  )

  suspend fun fetchSharedMemories(
    gatewayUrl: String,
    token: String,
    deviceId: String,
  ): Result<List<SharedMemoryItem>> = Result.success(emptyList())

  suspend fun saveSharedMemory(
    gatewayUrl: String,
    token: String,
    deviceId: String,
    item: SharedMemoryItem,
  ): Result<List<SharedMemoryItem>> = Result.success(listOf(item))

  suspend fun deleteSharedMemory(
    gatewayUrl: String,
    token: String,
    deviceId: String,
    memoryId: String?,
  ): Result<List<SharedMemoryItem>> = Result.success(emptyList())

  suspend fun fetchPcBridgeStatus(
    gatewayUrl: String,
    token: String,
    deviceId: String,
  ): Result<PcBridgeStatus> = Result.success(PcBridgeStatus())

  suspend fun sendPcBridgeCommand(
    gatewayUrl: String,
    token: String,
    deviceId: String,
    prompt: String,
    kind: String = "chat_task",
    path: String? = null,
  ): Result<PcCommandSnapshot> =
    Result.failure(UnsupportedOperationException("Puente remoto no disponible"))

  suspend fun pollPcBridgeCommand(
    gatewayUrl: String,
    token: String,
    deviceId: String,
    commandId: String,
  ): Result<PcCommandSnapshot> =
    Result.failure(UnsupportedOperationException("Puente remoto no disponible"))

  suspend fun awaitPcBridgeCommand(
    gatewayUrl: String,
    token: String,
    deviceId: String,
    commandId: String,
    onSnapshot: suspend (PcCommandSnapshot) -> Unit = {},
  ): Result<PcCommandSnapshot> {
    val delaysMs = longArrayOf(350L, 450L, 650L, 850L)
    var lastPollError: Throwable? = null
    for (tick in 0 until 110) {
      val pollRes = pollPcBridgeCommand(gatewayUrl, token, deviceId, commandId)
      val snap = pollRes.getOrNull()
      if (snap != null) {
        onSnapshot(snap)
        if (snap.status == "completed" || snap.status == "failed" || snap.status == "denied") {
          return Result.success(snap)
        }
      } else {
        lastPollError = pollRes.exceptionOrNull()
      }
      val waitMs = if (tick < delaysMs.size) delaysMs[tick] else 1000L
      delay(waitMs)
    }
    return Result.failure(
      lastPollError
        ?: GatewayException(408, "BRIDGE_TIMEOUT", "Tu PC tardó demasiado en responder. Comprueba si Alpha sigue abierta en Windows."),
    )
  }

  suspend fun submitPcBridgeApproval(
    gatewayUrl: String,
    token: String,
    deviceId: String,
    commandId: String,
    approvalId: String,
    decision: String,
  ): Result<Unit> = Result.success(Unit)

  suspend fun downloadBridgeFile(
    gatewayUrl: String,
    token: String,
    deviceId: String,
    fileId: String,
  ): Result<ByteArray> =
    Result.failure(UnsupportedOperationException("Descarga remota no disponible"))

  suspend fun deleteBridgeFile(
    gatewayUrl: String,
    token: String,
    deviceId: String,
    fileId: String,
  ): Result<Unit> = Result.success(Unit)
}

class AlphaGatewayClient(
  private val httpClient: OkHttpClient =
    OkHttpClient.Builder()
      .connectTimeout(15, TimeUnit.SECONDS)
      .readTimeout(60, TimeUnit.SECONDS)
      .writeTimeout(30, TimeUnit.SECONDS)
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

  private fun buildChatPayload(
    systemPrompt: String,
    history: List<ChatMessage>,
    userText: String,
    attachment: PendingAttachment?,
  ): String {
    val recentHistory =
      history
        .filter { it.role == MessageRole.USER || it.role == MessageRole.ASSISTANT }
        .takeLast(14)

    val contentsArray = buildJsonArray {
      for (msg in recentHistory) {
        add(
          buildJsonObject {
            put("role", JsonPrimitive(if (msg.role == MessageRole.ASSISTANT) "model" else "user"))
            put(
              "parts",
              buildJsonArray { add(buildJsonObject { put("text", JsonPrimitive(msg.text)) }) },
            )
          }
        )
      }

      val currentParts = buildJsonArray {
        val defaultPrompt =
          if (attachment?.isPdf == true) "Resume brevemente este documento PDF."
          else "Analiza esta imagen brevemente."
        val cleanUserText = userText.trim().ifBlank { defaultPrompt }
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

    return buildJsonObject {
      put(
        "systemInstruction",
        buildJsonObject {
          put(
            "parts",
            buildJsonArray { add(buildJsonObject { put("text", JsonPrimitive(systemPrompt)) }) },
          )
        },
      )
      put("contents", contentsArray)
      put(
        "generationConfig",
        buildJsonObject {
          put("temperature", JsonPrimitive(0.65))
          put("maxOutputTokens", JsonPrimitive(1200))
        },
      )
    }.toString()
  }

  override suspend fun sendChat(
    gatewayUrl: String,
    token: String,
    deviceId: String,
    model: String,
    systemPrompt: String,
    history: List<ChatMessage>,
    userText: String,
    attachment: PendingAttachment?,
  ): Result<GatewayChatReply> =
    withContext(Dispatchers.IO) {
      runCatching {
        val baseUrl = normalizeAndValidateGatewayUrl(gatewayUrl)
        val cleanModel = model.trim().ifBlank { "gemini-2.5-flash" }
        val payload = buildChatPayload(systemPrompt, history, userText, attachment)

        val request =
          Request.Builder()
            .url("$baseUrl/v1/gemini/$cleanModel:generateContent")
            .post(payload.toRequestBody(jsonMediaType))
            .addHeader("Authorization", "Bearer ${token.trim()}")
            .addHeader("X-Alpha-Device-Id", deviceId)
            .addHeader("X-Alpha-Platform", "android")
            .build()

        executeJson(request) { body, remainingHeader ->
          GatewayChatReply(
            text = extractGeminiText(body),
            remainingToday = remainingHeader?.toIntOrNull(),
          )
        }
      }
    }

  override suspend fun streamChat(
    gatewayUrl: String,
    token: String,
    deviceId: String,
    model: String,
    systemPrompt: String,
    history: List<ChatMessage>,
    userText: String,
    attachment: PendingAttachment?,
    onPartialText: suspend (String) -> Unit,
  ): Result<GatewayChatReply> =
    withContext(Dispatchers.IO) {
      runCatching {
        val baseUrl = normalizeAndValidateGatewayUrl(gatewayUrl)
        val cleanModel = model.trim().ifBlank { "gemini-2.5-flash" }
        val payload = buildChatPayload(systemPrompt, history, userText, attachment)

        val request =
          Request.Builder()
            .url("$baseUrl/v1/gemini/$cleanModel:streamGenerateContent?alt=sse")
            .post(payload.toRequestBody(jsonMediaType))
            .addHeader("Authorization", "Bearer ${token.trim()}")
            .addHeader("X-Alpha-Device-Id", deviceId)
            .addHeader("X-Alpha-Platform", "android")
            .build()

        val response =
          try {
            httpClient.newCall(request).execute()
          } catch (io: IOException) {
            throw GatewayException(0, "NETWORK_ERROR", "Sin conexión con el servidor (${io.message ?: "red"}).")
          }

        response.use { res ->
          if (!res.isSuccessful) {
            val rawErr = res.body?.string().orEmpty()
            val parsedErr =
              try {
                if (rawErr.isBlank()) JsonObject(emptyMap()) else json.parseToJsonElement(rawErr).jsonObject
              } catch (_: Exception) {
                JsonObject(emptyMap())
              }
            val code = parsedErr["code"]?.jsonPrimitive?.contentOrNull
            val errorMsg =
              parsedErr["error"]?.jsonPrimitive?.contentOrNull
                ?: parsedErr["message"]?.jsonPrimitive?.contentOrNull
                ?: extractNestedErrorMessage(parsedErr)
                ?: "Error del servidor (HTTP ${res.code})."
            throw GatewayException(res.code, code, errorMsg, res.code == 401 || res.code == 403)
          }

          val remainingToday = res.header("X-Alpha-Remaining-Today")?.toIntOrNull()
          val source = res.body?.byteStream()
            ?: throw GatewayException(502, "EMPTY_RESPONSE", "Stream vacío del Gateway.")
          val accumulated = StringBuilder()

          source.bufferedReader(Charsets.UTF_8).use { reader ->
            while (true) {
              val rawLine = reader.readLine() ?: break
              val trimmed = rawLine.trim()
              if (trimmed.isEmpty()) continue
              val jsonText =
                if (trimmed.startsWith("data:")) trimmed.removePrefix("data:").trim()
                else trimmed
              if (jsonText == "[DONE]" || !jsonText.startsWith("{")) continue

              val chunkObj =
                try {
                  json.parseToJsonElement(jsonText).jsonObject
                } catch (_: Exception) {
                  null
                } ?: continue

              extractNestedErrorMessage(chunkObj)?.let { inlineErr ->
                throw GatewayException(502, "UPSTREAM_ERROR", inlineErr)
              }

              val piece = extractOptionalGeminiText(chunkObj)
              if (piece.isNotEmpty()) {
                accumulated.append(piece)
                onPartialText(accumulated.toString())
              }
            }
          }

          val finalText = accumulated.toString().trim()
          if (finalText.isBlank()) {
            // Si algún proxy móvil vació el stream SSE sin error HTTP, fallback transparente a generateContent
            sendChat(
              gatewayUrl = gatewayUrl,
              token = token,
              deviceId = deviceId,
              model = model,
              systemPrompt = systemPrompt,
              history = history,
              userText = userText,
              attachment = attachment,
            ).getOrThrow()
          } else {
            GatewayChatReply(text = finalText, remainingToday = remainingToday)
          }
        }
      }
    }

  override suspend fun synthesizeCloudTts(
    gatewayUrl: String,
    token: String,
    deviceId: String,
    text: String,
    voiceName: String,
  ): Result<CloudTtsAudio> =
    withContext(Dispatchers.IO) {
      runCatching {
        val baseUrl = normalizeAndValidateGatewayUrl(gatewayUrl)
        val cleanText = text.trim()
        require(cleanText.isNotEmpty()) { "Texto vacío para voz HD" }

        val payload =
          buildJsonObject {
            put(
              "contents",
              buildJsonArray {
                add(
                  buildJsonObject {
                    put("parts", buildJsonArray { add(buildJsonObject { put("text", JsonPrimitive(cleanText)) }) })
                  }
                )
              },
            )
            put(
              "generationConfig",
              buildJsonObject {
                put("responseModalities", buildJsonArray { add(JsonPrimitive("AUDIO")) })
                put(
                  "speechConfig",
                  buildJsonObject {
                    put(
                      "voiceConfig",
                      buildJsonObject {
                        put(
                          "prebuiltVoiceConfig",
                          buildJsonObject { put("voiceName", JsonPrimitive(voiceName.ifBlank { "Aoede" })) },
                        )
                      },
                    )
                  },
                )
              },
            )
          }

        val request =
          Request.Builder()
            .url("$baseUrl/v1/gemini/gemini-2.5-flash-preview-tts:generateContent")
            .post(payload.toString().toRequestBody(jsonMediaType))
            .addHeader("Authorization", "Bearer ${token.trim()}")
            .addHeader("X-Alpha-Device-Id", deviceId)
            .addHeader("X-Alpha-Platform", "android")
            .build()

        executeJson(request) { body, _ ->
          val parts =
            (body["candidates"] as? JsonArray)
              ?.firstOrNull()
              ?.jsonObject
              ?.get("content")
              ?.jsonObject
              ?.get("parts")
              ?.jsonArray
              ?: JsonArray(emptyList())

          val audioPart =
            parts
              .mapNotNull { it.jsonObject["inlineData"]?.jsonObject }
              .firstOrNull { !it["data"]?.jsonPrimitive?.contentOrNull.isNullOrBlank() }
              ?: throw GatewayException(502, "NO_AUDIO", "Voz HD no devolvió audio.")

          val rawB64 = audioPart["data"]!!.jsonPrimitive.content
          val mime = audioPart["mimeType"]?.jsonPrimitive?.contentOrNull ?: "audio/L16;rate=24000"
          val rateMatch = Regex("""rate=(\d+)""").find(mime)
          val sampleRate = rateMatch?.groupValues?.getOrNull(1)?.toIntOrNull() ?: 24000
          val pcmBytes = Base64.decode(rawB64, Base64.DEFAULT)
          CloudTtsAudio(pcmBytes = pcmBytes, sampleRateHz = sampleRate)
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
    deviceName: String?,
  ) {
    withContext(Dispatchers.IO) {
      runCatching {
        if (token.isBlank()) return@runCatching
        val baseUrl = normalizeAndValidateGatewayUrl(gatewayUrl)
        val redactedMsg = message.replace(Regex("""ALPHA-[A-Za-z0-9._-]+"""), "ALPHA-***").take(800)
        val resolvedDeviceName =
          deviceName?.trim()?.takeIf { it.isNotBlank() }?.take(80)
            ?: runCatching { android.os.Build.MODEL?.trim() }.getOrNull()?.takeIf { !it.isNullOrBlank() }?.take(80)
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
            put("deviceId", JsonPrimitive(deviceId.take(64)))
            if (!resolvedDeviceName.isNullOrBlank()) {
              put("deviceName", JsonPrimitive(resolvedDeviceName))
            }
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

  override suspend fun fetchSharedMemories(
    gatewayUrl: String,
    token: String,
    deviceId: String,
  ): Result<List<SharedMemoryItem>> =
    withContext(Dispatchers.IO) {
      runCatching {
        val baseUrl = normalizeAndValidateGatewayUrl(gatewayUrl)
        require(token.isNotBlank()) { "Sesión incompleta." }
        val request =
          Request.Builder()
            .url("$baseUrl/v1/memory")
            .get()
            .addHeader("Authorization", "Bearer ${token.trim()}")
            .addHeader("X-Alpha-Device-Id", deviceId)
            .addHeader("X-Alpha-Platform", "android")
            .build()
        executeJsonAllowingMissingRoute(request) { obj -> parseSharedMemoryList(obj) }
      }
    }

  override suspend fun saveSharedMemory(
    gatewayUrl: String,
    token: String,
    deviceId: String,
    item: SharedMemoryItem,
  ): Result<List<SharedMemoryItem>> =
    withContext(Dispatchers.IO) {
      runCatching {
        val baseUrl = normalizeAndValidateGatewayUrl(gatewayUrl)
        require(token.isNotBlank()) { "Sesión incompleta." }
        val payload =
          buildJsonObject {
            put("id", JsonPrimitive(item.id))
            put("category", JsonPrimitive(item.category))
            put("title", JsonPrimitive(item.title.ifBlank { item.content.take(60) }))
            put("content", JsonPrimitive(item.content))
            put("source", JsonPrimitive("android"))
            put("importance", JsonPrimitive(item.importance))
          }
        val request =
          Request.Builder()
            .url("$baseUrl/v1/memory")
            .post(payload.toString().toRequestBody(jsonMediaType))
            .addHeader("Authorization", "Bearer ${token.trim()}")
            .addHeader("X-Alpha-Device-Id", deviceId)
            .addHeader("X-Alpha-Platform", "android")
            .build()
        executeJsonAllowingMissingRoute(request) { obj -> parseSharedMemoryList(obj) }
      }
    }

  override suspend fun deleteSharedMemory(
    gatewayUrl: String,
    token: String,
    deviceId: String,
    memoryId: String?,
  ): Result<List<SharedMemoryItem>> =
    withContext(Dispatchers.IO) {
      runCatching {
        val baseUrl = normalizeAndValidateGatewayUrl(gatewayUrl)
        require(token.isNotBlank()) { "Sesión incompleta." }
        val targetUrl =
          if (memoryId.isNullOrBlank()) "$baseUrl/v1/memory?all=true"
          else "$baseUrl/v1/memory?id=${URLEncoder.encode(memoryId, "UTF-8")}"
        val request =
          Request.Builder()
            .url(targetUrl)
            .delete()
            .addHeader("Authorization", "Bearer ${token.trim()}")
            .addHeader("X-Alpha-Device-Id", deviceId)
            .addHeader("X-Alpha-Platform", "android")
            .build()
        executeJsonAllowingMissingRoute(request) { obj -> parseSharedMemoryList(obj) }
      }
    }

  override suspend fun transcribeCloudStt(
    gatewayUrl: String,
    token: String,
    deviceId: String,
    audioBase64: String,
    mimeType: String,
    language: String,
    prompt: String,
    isolatePrimarySpeaker: Boolean,
  ): Result<String> =
    withContext(Dispatchers.IO) {
      runCatching {
        val baseUrl = normalizeAndValidateGatewayUrl(gatewayUrl)
        require(token.isNotBlank()) { "Sesión incompleta." }
        val payload =
          buildJsonObject {
            put("audioBase64", JsonPrimitive(audioBase64))
            put("mimeType", JsonPrimitive(mimeType))
            put("language", JsonPrimitive(language))
            if (prompt.isNotBlank()) {
              put("prompt", JsonPrimitive(prompt.take(520)))
            }
            put("isolatePrimarySpeaker", JsonPrimitive(isolatePrimarySpeaker))
          }
        val request =
          Request.Builder()
            .url("$baseUrl/v1/stt/transcribe")
            .post(payload.toString().toRequestBody(jsonMediaType))
            .addHeader("Authorization", "Bearer ${token.trim()}")
            .addHeader("X-Alpha-Device-Id", deviceId)
            .addHeader("X-Alpha-Platform", "android")
            .build()

        val response =
          try {
            httpClient.newCall(request).execute()
          } catch (io: IOException) {
            throw GatewayException(0, "NETWORK_ERROR", "Sin conexión con el servidor (${io.message ?: "red"}).")
          }

        response.use { res ->
          val raw = res.body?.string().orEmpty()
          val parsed =
            try {
              if (raw.isBlank()) JsonObject(emptyMap()) else json.parseToJsonElement(raw).jsonObject
            } catch (_: Exception) {
              JsonObject(emptyMap())
            }
          if (!res.isSuccessful) {
            val msg =
              parsed["error"]?.jsonPrimitive?.contentOrNull
                ?: parsed["message"]?.jsonPrimitive?.contentOrNull
                ?: "Error STT nube (HTTP ${res.code})."
            throw GatewayException(res.code, null, msg, res.code == 401 || res.code == 403)
          }
          parsed["transcript"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
        }
      }
    }

  override suspend fun fetchPcBridgeStatus(
    gatewayUrl: String,
    token: String,
    deviceId: String,
  ): Result<PcBridgeStatus> =
    withContext(Dispatchers.IO) {
      runCatching {
        val baseUrl = normalizeAndValidateGatewayUrl(gatewayUrl)
        require(token.isNotBlank()) { "Sesión incompleta." }
        val request =
          Request.Builder()
            .url("$baseUrl/v1/bridge/status")
            .get()
            .addHeader("Authorization", "Bearer ${token.trim()}")
            .addHeader("X-Alpha-Device-Id", deviceId)
            .addHeader("X-Alpha-Platform", "android")
            .build()
        executeBridgeStatusRequest(request)
      }
    }

  override suspend fun sendPcBridgeCommand(
    gatewayUrl: String,
    token: String,
    deviceId: String,
    prompt: String,
    kind: String,
    path: String?,
  ): Result<PcCommandSnapshot> =
    withContext(Dispatchers.IO) {
      runCatching {
        val baseUrl = normalizeAndValidateGatewayUrl(gatewayUrl)
        require(token.isNotBlank()) { "Sesión incompleta." }
        val payload =
          buildJsonObject {
            put("prompt", JsonPrimitive(prompt.take(2000)))
            put("kind", JsonPrimitive(kind))
            if (!path.isNullOrBlank()) put("path", JsonPrimitive(path))
          }
        val request =
          Request.Builder()
            .url("$baseUrl/v1/bridge/command")
            .post(payload.toString().toRequestBody(jsonMediaType))
            .addHeader("Authorization", "Bearer ${token.trim()}")
            .addHeader("X-Alpha-Device-Id", deviceId)
            .addHeader("X-Alpha-Platform", "android")
            .build()
        executeJson(request) { obj, _ -> parsePcCommandSnapshot(obj["command"]?.jsonObject ?: obj) }
      }
    }

  override suspend fun pollPcBridgeCommand(
    gatewayUrl: String,
    token: String,
    deviceId: String,
    commandId: String,
  ): Result<PcCommandSnapshot> =
    withContext(Dispatchers.IO) {
      runCatching {
        val baseUrl = normalizeAndValidateGatewayUrl(gatewayUrl)
        require(token.isNotBlank()) { "Sesión incompleta." }
        val request =
          Request.Builder()
            .url("$baseUrl/v1/bridge/command/${URLEncoder.encode(commandId, "UTF-8")}")
            .get()
            .addHeader("Authorization", "Bearer ${token.trim()}")
            .addHeader("X-Alpha-Device-Id", deviceId)
            .addHeader("X-Alpha-Platform", "android")
            .build()
        executeJson(request) { obj, _ -> parsePcCommandSnapshot(obj["command"]?.jsonObject ?: obj) }
      }
    }

  override suspend fun awaitPcBridgeCommand(
    gatewayUrl: String,
    token: String,
    deviceId: String,
    commandId: String,
    onSnapshot: suspend (PcCommandSnapshot) -> Unit,
  ): Result<PcCommandSnapshot> =
    withContext(Dispatchers.IO) {
      runCatching {
        val baseUrl = normalizeAndValidateGatewayUrl(gatewayUrl)
        require(token.isNotBlank()) { "Sesión incompleta." }
        val wsBase =
          baseUrl
            .replaceFirst(Regex("^https://", RegexOption.IGNORE_CASE), "wss://")
            .replaceFirst(Regex("^http://", RegexOption.IGNORE_CASE), "ws://")
        val events = Channel<PcCommandSnapshot>(Channel.UNLIMITED)

        val wsOpened = AtomicBoolean(false)
        val wsClosedOrFailed = AtomicBoolean(false)
        val wsPushCount = AtomicInteger(0)

        val wsReq =
          Request.Builder()
            .url("$wsBase/v1/bridge/ws?role=mobile&commandId=${URLEncoder.encode(commandId, "UTF-8")}")
            .addHeader("Authorization", "Bearer ${token.trim()}")
            .addHeader("X-Alpha-Device-Id", deviceId)
            .addHeader("X-Alpha-Platform", "android")
            .build()

        val webSocket =
          httpClient.newWebSocket(
            wsReq,
            object : WebSocketListener() {
              override fun onOpen(webSocket: WebSocket, response: okhttp3.Response) {
                wsOpened.set(true)
              }

              override fun onMessage(webSocket: WebSocket, text: String) {
                try {
                  val obj = json.parseToJsonElement(text).jsonObject
                  val msgType = obj["type"]?.jsonPrimitive?.contentOrNull ?: return
                  if (msgType == "command_update") {
                    val cmdObj = obj["command"]?.jsonObject ?: return
                    val snap = parsePcCommandSnapshot(cmdObj)
                    if (snap.id == commandId || snap.id.isBlank()) {
                      wsPushCount.incrementAndGet()
                      events.trySend(snap)
                    }
                  }
                } catch (_: Exception) {
                }
              }

              override fun onFailure(webSocket: WebSocket, t: Throwable, response: okhttp3.Response?) {
                wsClosedOrFailed.set(true)
              }

              override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                wsClosedOrFailed.set(true)
              }
            },
          )

        var terminalSnapshot: PcCommandSnapshot? = null
        var lastSignature = ""

        try {
          coroutineScope {
            val fallbackPoller =
              launch {
                val backoffMs = longArrayOf(350L, 450L, 650L, 850L)
                var fallbackTick = 0
                delay(420L)
                while (isActive) {
                  if (!wsOpened.get() || wsClosedOrFailed.get() || wsPushCount.get() == 0 || fallbackTick % 5 == 0) {
                    val pollRes = pollPcBridgeCommand(gatewayUrl, token, deviceId, commandId)
                    val snap = pollRes.getOrNull()
                    if (snap != null) {
                      events.trySend(snap)
                    } else {
                      val err = pollRes.exceptionOrNull()
                      if (err is GatewayException && err.locksSession) {
                        throw err
                      }
                    }
                  }
                  val waitMs =
                    if (wsOpened.get() && !wsClosedOrFailed.get()) {
                      4500L
                    } else {
                      val w = if (fallbackTick < backoffMs.size) backoffMs[fallbackTick] else 1000L
                      fallbackTick += 1
                      w
                    }
                  delay(waitMs)
                }
              }

            try {
              val deadlineMs = System.currentTimeMillis() + 115_000L
              while (System.currentTimeMillis() < deadlineMs) {
                val remainingMs = (deadlineMs - System.currentTimeMillis()).coerceAtLeast(100L)
                val next = withTimeoutOrNull(remainingMs) { events.receiveCatching().getOrNull() } ?: break
                val sig =
                  "${next.status}|${next.progressText}|${next.pendingApproval?.approvalId.orEmpty()}|${next.responseText.length}|${next.attachments.size}|${next.error.orEmpty()}"
                val isTerminal =
                  next.status == "completed" || next.status == "failed" || next.status == "denied"
                if (isTerminal || sig != lastSignature) {
                  lastSignature = sig
                  onSnapshot(next)
                }
                if (isTerminal) {
                  terminalSnapshot = next
                  break
                }
              }
            } finally {
              fallbackPoller.cancel()
            }
          }
        } finally {
          runCatching { webSocket.close(1000, "done") }
          events.close()
        }

        terminalSnapshot
          ?: throw GatewayException(
            408,
            "BRIDGE_TIMEOUT",
            "Tu PC tardó demasiado en responder. Comprueba si Alpha sigue abierta en Windows.",
          )
      }
    }

  override suspend fun submitPcBridgeApproval(
    gatewayUrl: String,
    token: String,
    deviceId: String,
    commandId: String,
    approvalId: String,
    decision: String,
  ): Result<Unit> =
    withContext(Dispatchers.IO) {
      runCatching {
        val baseUrl = normalizeAndValidateGatewayUrl(gatewayUrl)
        require(token.isNotBlank()) { "Sesión incompleta." }
        val payload =
          buildJsonObject {
            put("commandId", JsonPrimitive(commandId))
            put("approvalId", JsonPrimitive(approvalId))
            put("decision", JsonPrimitive(decision))
          }
        val request =
          Request.Builder()
            .url("$baseUrl/v1/bridge/approval")
            .post(payload.toString().toRequestBody(jsonMediaType))
            .addHeader("Authorization", "Bearer ${token.trim()}")
            .addHeader("X-Alpha-Device-Id", deviceId)
            .addHeader("X-Alpha-Platform", "android")
            .build()
        executeJson(request) { _, _ -> Unit }
      }
    }

  override suspend fun downloadBridgeFile(
    gatewayUrl: String,
    token: String,
    deviceId: String,
    fileId: String,
  ): Result<ByteArray> =
    withContext(Dispatchers.IO) {
      runCatching {
        val baseUrl = normalizeAndValidateGatewayUrl(gatewayUrl)
        require(token.isNotBlank()) { "Sesión incompleta." }
        val cleanId = fileId.trim()
        require(cleanId.matches(Regex("^[a-zA-Z0-9._-]{4,80}$"))) {
          "Identificador de archivo remoto inválido."
        }
        val encodedId = URLEncoder.encode(cleanId, "UTF-8")
        val request =
          Request.Builder()
            .url("$baseUrl/v1/bridge/file/$encodedId")
            .get()
            .addHeader("Authorization", "Bearer ${token.trim()}")
            .addHeader("X-Alpha-Device-Id", deviceId)
            .addHeader("X-Alpha-Platform", "android")
            .build()
        val response =
          try {
            httpClient.newCall(request).execute()
          } catch (io: IOException) {
            throw GatewayException(0, "NETWORK_ERROR", "Sin conexión con el servidor (${io.message ?: "red"}).")
          }
        response.use { res ->
          if (!res.isSuccessful) {
            val rawErr = res.body?.string().orEmpty()
            val parsed =
              try {
                if (rawErr.isBlank()) JsonObject(emptyMap()) else json.parseToJsonElement(rawErr).jsonObject
              } catch (_: Exception) {
                JsonObject(emptyMap())
              }
            val code = parsed["code"]?.jsonPrimitive?.contentOrNull
            val errorMsg = parsed["error"]?.jsonPrimitive?.contentOrNull ?: "No se pudo descargar el archivo (HTTP ${res.code})."
            throw GatewayException(res.code, code, errorMsg, locksSession = res.code == 401 || res.code == 403)
          }
          val bytes = res.body?.bytes() ?: ByteArray(0)
          if (bytes.isEmpty()) {
            throw GatewayException(502, "EMPTY_FILE", "El archivo remoto llegó vacío.")
          }
          if (bytes.size > 21 * 1024 * 1024) {
            throw GatewayException(413, "FILE_TOO_LARGE", "El archivo supera el límite seguro de 20 MB.")
          }
          bytes
        }
      }
    }

  override suspend fun deleteBridgeFile(
    gatewayUrl: String,
    token: String,
    deviceId: String,
    fileId: String,
  ): Result<Unit> =
    withContext(Dispatchers.IO) {
      runCatching {
        val baseUrl = normalizeAndValidateGatewayUrl(gatewayUrl)
        if (token.isBlank()) return@runCatching Unit
        val cleanId = fileId.trim()
        if (!cleanId.matches(Regex("^[a-zA-Z0-9._-]{4,80}$"))) return@runCatching Unit
        val encodedId = URLEncoder.encode(cleanId, "UTF-8")
        val request =
          Request.Builder()
            .url("$baseUrl/v1/bridge/file/$encodedId")
            .delete()
            .addHeader("Authorization", "Bearer ${token.trim()}")
            .addHeader("X-Alpha-Device-Id", deviceId)
            .addHeader("X-Alpha-Platform", "android")
            .build()
        runCatching {
          httpClient.newCall(request).execute().use { Unit }
        }
        Unit
      }
    }

  private fun executeBridgeStatusRequest(request: Request): PcBridgeStatus {
    val response =
      try {
        httpClient.newCall(request).execute()
      } catch (io: IOException) {
        throw GatewayException(0, "NETWORK_ERROR", "Sin conexión con el servidor (${io.message ?: "red"}).")
      }
    response.use { res ->
      if (res.code == 404 || res.code == 503) {
        return PcBridgeStatus()
      }
      val rawBody = res.body?.string().orEmpty()
      val parsed =
        try {
          if (rawBody.isBlank()) JsonObject(emptyMap()) else json.parseToJsonElement(rawBody).jsonObject
        } catch (_: Exception) {
          JsonObject(emptyMap())
        }
      if (!res.isSuccessful) {
        val code = parsed["code"]?.jsonPrimitive?.contentOrNull
        val errorMsg = parsed["error"]?.jsonPrimitive?.contentOrNull ?: "Error del servidor (HTTP ${res.code})."
        throw GatewayException(res.code, code, errorMsg, locksSession = res.code == 401 || res.code == 403)
      }
      return parsePcBridgeStatus(parsed)
    }
  }

  private fun parsePcBridgeStatus(obj: JsonObject): PcBridgeStatus {
    val recentFiles =
      (obj["recentFiles"] as? JsonArray)?.mapNotNull { el ->
        val o = el as? JsonObject ?: return@mapNotNull null
        val name = o["name"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
        PcRemoteFile(
          name = name,
          relPath = o["relPath"]?.jsonPrimitive?.contentOrNull ?: name,
          isDir = o["isDir"]?.jsonPrimitive?.booleanOrNull == true,
          sizeBytes = o["sizeBytes"]?.jsonPrimitive?.longOrNull,
        )
      } ?: emptyList()

    val recentChats =
      (obj["recentChats"] as? JsonArray)?.mapNotNull { el ->
        val o = el as? JsonObject ?: return@mapNotNull null
        val title = o["title"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
        PcRemoteChat(
          title = title,
          updatedAt = o["updatedAt"]?.jsonPrimitive?.contentOrNull ?: "",
          summary = o["summary"]?.jsonPrimitive?.contentOrNull ?: "",
        )
      } ?: emptyList()

    val windows =
      (obj["activeWindows"] as? JsonArray)
        ?.mapNotNull { it.jsonPrimitive.contentOrNull }
        ?.filter { it.isNotBlank() }
        ?: emptyList()

    return PcBridgeStatus(
      pcOnline = obj["pcOnline"]?.jsonPrimitive?.booleanOrNull == true,
      remoteEnabled = obj["remoteEnabled"]?.jsonPrimitive?.booleanOrNull == true,
      pcHostname = obj["pcHostname"]?.jsonPrimitive?.contentOrNull ?: "",
      pcDeviceId = obj["pcDeviceId"]?.jsonPrimitive?.contentOrNull ?: "",
      workspacePath = obj["workspacePath"]?.jsonPrimitive?.contentOrNull ?: "",
      workspaceFilesCount = obj["workspaceFilesCount"]?.jsonPrimitive?.intOrNull ?: 0,
      recentFiles = recentFiles,
      recentChats = recentChats,
      activeWindows = windows,
      lastHeartbeatAt = obj["lastHeartbeatAt"]?.jsonPrimitive?.contentOrNull ?: "",
    )
  }

  private fun parsePcCommandSnapshot(obj: JsonObject): PcCommandSnapshot {
    val aprObj = obj["pendingApproval"] as? JsonObject
    val approval =
      aprObj?.let {
        val approvalId = it["approvalId"]?.jsonPrimitive?.contentOrNull
        if (approvalId.isNullOrBlank()) null
        else PcRemoteApproval(
          commandId = obj["id"]?.jsonPrimitive?.contentOrNull ?: "",
          approvalId = approvalId,
          toolName = it["toolName"]?.jsonPrimitive?.contentOrNull ?: "action",
          summary = it["summary"]?.jsonPrimitive?.contentOrNull ?: "Confirmar acción en tu PC",
          riskReason = it["riskReason"]?.jsonPrimitive?.contentOrNull,
          allowSession = it["allowSession"]?.jsonPrimitive?.booleanOrNull != false,
        )
      }

    val attachments =
      (obj["attachments"] as? JsonArray)?.mapNotNull { el ->
        val o = el as? JsonObject ?: return@mapNotNull null
        val b64 = o["base64"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
        PcRemoteAttachment(
          name = o["name"]?.jsonPrimitive?.contentOrNull ?: "pc-capture.jpg",
          mimeType = o["mimeType"]?.jsonPrimitive?.contentOrNull ?: "image/jpeg",
          base64 = b64,
        )
      } ?: emptyList()

    val createdFiles =
      (obj["createdFiles"] as? JsonArray)?.mapNotNull { el ->
        val o = el as? JsonObject ?: return@mapNotNull null
        val fname = o["fileName"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
        PcRemoteCreatedFile(
          kind = o["kind"]?.jsonPrimitive?.contentOrNull ?: "file",
          fileName = fname,
          filePath = o["filePath"]?.jsonPrimitive?.contentOrNull ?: "",
          fileId = o["fileId"]?.jsonPrimitive?.contentOrNull ?: "",
          mimeType = o["mimeType"]?.jsonPrimitive?.contentOrNull ?: "",
          sizeBytes = o["sizeBytes"]?.jsonPrimitive?.longOrNull,
        )
      } ?: emptyList()

    return PcCommandSnapshot(
      id = obj["id"]?.jsonPrimitive?.contentOrNull ?: "",
      kind = obj["kind"]?.jsonPrimitive?.contentOrNull ?: "chat_task",
      status = obj["status"]?.jsonPrimitive?.contentOrNull ?: "queued",
      progressText = obj["progressText"]?.jsonPrimitive?.contentOrNull ?: "",
      pendingApproval = approval,
      responseText = obj["responseText"]?.jsonPrimitive?.contentOrNull ?: "",
      attachments = attachments,
      createdFiles = createdFiles,
      error = obj["error"]?.jsonPrimitive?.contentOrNull,
    )
  }

  private fun executeJsonAllowingMissingRoute(
    request: Request,
    mapper: (JsonObject) -> List<SharedMemoryItem>,
  ): List<SharedMemoryItem> {
    val response =
      try {
        httpClient.newCall(request).execute()
      } catch (io: IOException) {
        throw GatewayException(0, "NETWORK_ERROR", "Sin conexión con el servidor (${io.message ?: "red"}).")
      }
    response.use { res ->
      if (res.code == 404) {
        return emptyList()
      }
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
            ?: "Error del servidor (HTTP ${res.code})."
        throw GatewayException(res.code, code, errorMsg, locksSession = res.code == 401 || res.code == 403)
      }
      return mapper(parsed)
    }
  }

  private fun parseSharedMemoryList(obj: JsonObject): List<SharedMemoryItem> {
    val arr = obj["items"] as? JsonArray ?: return emptyList()
    return arr.mapNotNull { el ->
      val o = el as? JsonObject ?: return@mapNotNull null
      val id = o["id"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
      val content = o["content"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
      SharedMemoryItem(
        id = id,
        category = o["category"]?.jsonPrimitive?.contentOrNull ?: "Knowledge",
        title = o["title"]?.jsonPrimitive?.contentOrNull ?: content.take(60),
        content = content,
        source = o["source"]?.jsonPrimitive?.contentOrNull ?: "unknown",
        importance = o["importance"]?.jsonPrimitive?.intOrNull ?: 6,
        updatedAt = o["updatedAt"]?.jsonPrimitive?.contentOrNull ?: "",
      )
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

  private fun extractOptionalGeminiText(obj: JsonObject): String {
    val candidates = obj["candidates"] as? JsonArray ?: JsonArray(emptyList())
    val first = candidates.firstOrNull()?.jsonObject ?: return ""
    val parts = first["content"]?.jsonObject?.get("parts")?.jsonArray ?: JsonArray(emptyList())
    return parts.mapNotNull { it.jsonObject["text"]?.jsonPrimitive?.contentOrNull }.joinToString("")
  }

  private fun extractGeminiText(obj: JsonObject): String {
    val joined = extractOptionalGeminiText(obj).trim()
    if (joined.isNotBlank()) return joined
    throw GatewayException(502, "EMPTY_RESPONSE", "Alpha no devolvió texto en esta respuesta.")
  }
}

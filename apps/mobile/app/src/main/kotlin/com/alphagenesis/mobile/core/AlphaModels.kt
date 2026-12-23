package com.alphagenesis.mobile.core

import kotlinx.serialization.Serializable

@Serializable
enum class SpeechSlashMode {
  BARRA,
  OMIT,
  RAW,
}

@Serializable
enum class ResponseStyle {
  ADAPTIVE,
  DETAILED,
}

@Serializable
data class VoicePreferences(
  val speakReplies: Boolean = false,
  val omitParentheses: Boolean = true,
  val slashMode: SpeechSlashMode = SpeechSlashMode.BARRA,
  val responseStyle: ResponseStyle = ResponseStyle.ADAPTIVE,
)

@Serializable
data class CloudPlanSnapshot(
  val plan: String = "pro",
  val planId: String = "pro",
  val planName: String = "Alpha Pulse",
  val role: String = "user",
  val unlimited: Boolean = false,
  val dailyLimit: Int? = 250,
  val remainingToday: Int? = null,
  val weeklyImageLimit: Int? = null,
  val imagesRemainingThisWeek: Int? = null,
  val maxDevices: Int? = 2,
  val devicesUsed: Int = 1,
  val allowedModels: List<String> = listOf("gemini-2.5-flash", "gemini-2.0-flash"),
  val verifiedAtEpochMs: Long = 0L,
) {
  fun isCreatorCore(): Boolean =
    role.equals("admin", ignoreCase = true) ||
      role.equals("creator", ignoreCase = true) ||
      plan.equals("owner", ignoreCase = true) ||
      planId.equals("owner", ignoreCase = true)

  fun preferredChatModel(): String =
    allowedModels.firstOrNull { !it.contains("-image", ignoreCase = true) }
      ?: "gemini-2.5-flash"
}

data class PublicPlanSummary(
  val name: String,
  val summary: String,
  val devicesLabel: String,
)

object AlphaPlanCatalog {
  fun publicPlans(): List<PublicPlanSummary> =
    listOf(
      PublicPlanSummary(
        name = "Alpha Seed",
        summary = "Uso cotidiano esencial con cuota diaria base.",
        devicesLabel = "1 dispositivo activo",
      ),
      PublicPlanSummary(
        name = "Alpha Pulse",
        summary = "Capacidad ampliada y sincronización en tu día a día.",
        devicesLabel = "Hasta 2 dispositivos (PC + Móvil)",
      ),
      PublicPlanSummary(
        name = "Alpha Enterprise",
        summary = "Alta capacidad operativa para equipos y múltiples terminales.",
        devicesLabel = "Hasta 5 dispositivos",
      ),
    )
}

@Serializable
data class SessionConfig(
  val gatewayUrl: String,
  val token: String = "",
  val username: String = "",
  val email: String = "",
  val deviceId: String = "",
  val planSnapshot: CloudPlanSnapshot? = null,
  val voicePrefs: VoicePreferences = VoicePreferences(),
  val telemetryEnabled: Boolean = true,
) {
  val hasToken: Boolean
    get() = token.isNotBlank() && gatewayUrl.isNotBlank()
}

enum class MessageRole {
  USER,
  ASSISTANT,
  SYSTEM_NOTICE,
}

data class PendingImageAttachment(
  val displayName: String,
  val mimeType: String,
  val base64Data: String,
  val previewBytes: ByteArray,
)

data class ChatMessage(
  val id: String,
  val role: MessageRole,
  val text: String,
  val timestampLabel: String,
  val attachedImageName: String? = null,
  val isError: Boolean = false,
)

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
  val speakReplies: Boolean = true,
  val speakRemindersAloud: Boolean = true,
  val omitParentheses: Boolean = true,
  val slashMode: SpeechSlashMode = SpeechSlashMode.BARRA,
  val responseStyle: ResponseStyle = ResponseStyle.ADAPTIVE,
  val speechRate: Float = 1.05f,
  val useCloudHdVoice: Boolean = false,
  val cloudHdVoiceName: String = "Aoede",
  val showLiveSubtitles: Boolean = true,
  val continuousLoop: Boolean = true,
  val backgroundListeningConsent: Boolean = false,
  val wakeWordInBackground: Boolean = true,
  val autoDialSavedContacts: Boolean = true,
  val sharedMemorySyncEnabled: Boolean = true,
  val emotionalAdaptationEnabled: Boolean = false,
  val voiceProsodyAnalysisEnabled: Boolean = false,
  val pauseToleranceMs: Long = 3300L,
  val filterBackgroundVoices: Boolean = true,
  val preferSpeakerphone: Boolean = true,
  val saveHistoryLocally: Boolean = true,
  val biometricLockEnabled: Boolean = false,
  val callsModuleEnabled: Boolean = false,
  val highPrecisionCloudStt: Boolean = false,
  val autoSendWhatsAppAccessibility: Boolean = false,
  val postCallCapsuleEnabled: Boolean = true,
  val drivingModeEnabled: Boolean = false,
  val easyModeEnabled: Boolean = false,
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

  fun isEnterpriseOrCore(): Boolean =
    isCreatorCore() ||
      plan.equals("enterprise", ignoreCase = true) ||
      planId.equals("enterprise", ignoreCase = true)

  fun preferredChatModel(): String =
    allowedModels.firstOrNull {
      !it.contains("-image", ignoreCase = true) && !it.contains("-tts", ignoreCase = true)
    } ?: "gemini-2.5-flash"

  fun supportsCloudHdTts(): Boolean =
    allowedModels.any { it.equals("gemini-2.5-flash-preview-tts", ignoreCase = true) }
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
        summary = "Uso esencial (50/día): voz manos libres, PDFs, recordatorios y ajustes simples.",
        devicesLabel = "1 dispositivo activo",
      ),
      PublicPlanSummary(
        name = "Alpha Pulse",
        summary = "Uso diario (250/día): puente PC ↔ Móvil (docs 20 MB), Reuniones, Resumen del día y Voz HD.",
        devicesLabel = "Hasta 2 dispositivos (PC + Móvil)",
      ),
      PublicPlanSummary(
        name = "Alpha Enterprise",
        summary = "Empresas (1.000/día): máxima capacidad y todos los ajustes avanzados desbloqueados.",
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

@Serializable
enum class MessageRole {
  USER,
  ASSISTANT,
  SYSTEM_NOTICE,
}

@Serializable
sealed interface MobileActionItem {
  @Serializable
  data class CallAction(
    val contactName: String = "",
    val phoneNumber: String = "",
    val simPreference: String = "auto",
  ) : MobileActionItem

  @Serializable
  data class ReminderAction(
    val title: String,
    val minutesFromNow: Int? = null,
    val targetTimeHHmm: String? = null,
  ) : MobileActionItem

  @Serializable
  data class WhatsAppAction(
    val phone: String = "",
    val text: String,
    val autoSend: Boolean = false,
  ) : MobileActionItem

  @Serializable
  data class ChainAction(
    val title: String,
    val steps: List<String> = emptyList(),
  ) : MobileActionItem

  @Serializable
  data class CalendarAction(
    val title: String,
    val startIso: String = "",
    val notes: String = "",
  ) : MobileActionItem

  @Serializable
  data class MemorySaveAction(
    val category: String = "Knowledge",
    val content: String,
    val title: String = "",
  ) : MobileActionItem

  @Serializable
  data class PcBridgeAction(
    val prompt: String,
    val kind: String = "chat_task",
  ) : MobileActionItem
}

@Serializable
data class PcRemoteFile(
  val name: String,
  val relPath: String,
  val isDir: Boolean = false,
  val sizeBytes: Long? = null,
)

@Serializable
data class PcRemoteChat(
  val title: String,
  val updatedAt: String = "",
  val summary: String = "",
)

@Serializable
data class PcRemoteAttachment(
  val name: String,
  val mimeType: String = "image/jpeg",
  val base64: String,
)

@Serializable
data class PcRemoteCreatedFile(
  val kind: String = "file",
  val fileName: String,
  val filePath: String = "",
  val fileId: String = "",
  val mimeType: String = "",
  val sizeBytes: Long? = null,
  val localCachedPath: String = "",
)

@Serializable
data class PcRemoteApproval(
  val commandId: String,
  val approvalId: String,
  val toolName: String,
  val summary: String,
  val riskReason: String? = null,
  val allowSession: Boolean = true,
)

@Serializable
data class PcBridgeStatus(
  val pcOnline: Boolean = false,
  val remoteEnabled: Boolean = false,
  val pcHostname: String = "",
  val pcDeviceId: String = "",
  val workspacePath: String = "",
  val workspaceFilesCount: Int = 0,
  val recentFiles: List<PcRemoteFile> = emptyList(),
  val recentChats: List<PcRemoteChat> = emptyList(),
  val activeWindows: List<String> = emptyList(),
  val lastHeartbeatAt: String = "",
)

@Serializable
data class PcCommandSnapshot(
  val id: String,
  val kind: String = "chat_task",
  val status: String = "queued",
  val progressText: String = "",
  val pendingApproval: PcRemoteApproval? = null,
  val responseText: String = "",
  val attachments: List<PcRemoteAttachment> = emptyList(),
  val createdFiles: List<PcRemoteCreatedFile> = emptyList(),
  val error: String? = null,
)

@Serializable
data class SharedMemoryItem(
  val id: String,
  val category: String = "Knowledge",
  val title: String = "",
  val content: String,
  val source: String = "android",
  val importance: Int = 7,
  val updatedAt: String = "",
)

data class SimSlotInfo(
  val slotIndex: Int,
  val displayLabel: String,
  val accountHandleId: String,
  val subscriptionId: Int,
)

data class PendingCallConfirmation(
  val displayName: String,
  val phoneNumber: String,
  val detectedSimLabel: String,
  val detectionSource: String,
  val selectedAccountHandleId: String?,
  val availableSims: List<SimSlotInfo>,
  val isSavedContact: Boolean = false,
)

data class PendingAttachment(
  val displayName: String,
  val mimeType: String,
  val base64Data: String,
  val previewBytes: ByteArray? = null,
  val sizeBytes: Int = 0,
) {
  val isPdf: Boolean
    get() = mimeType.equals("application/pdf", ignoreCase = true)
}

@Serializable
data class ChatMessage(
  val id: String,
  val role: MessageRole,
  val text: String,
  val timestampLabel: String,
  val attachedFileName: String? = null,
  val attachedImageBase64: String? = null,
  val pcCreatedFiles: List<PcRemoteCreatedFile> = emptyList(),
  val isError: Boolean = false,
  val actions: List<MobileActionItem> = emptyList(),
)

enum class VoiceStageState {
  IDLE,
  LISTENING,
  THINKING,
  SPEAKING,
  PAUSED_CALL,
}

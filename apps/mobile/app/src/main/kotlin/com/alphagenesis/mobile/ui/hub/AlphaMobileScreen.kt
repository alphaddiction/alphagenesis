package com.alphagenesis.mobile.ui.hub

import android.graphics.BitmapFactory
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.Chat
import androidx.compose.material.icons.automirrored.rounded.Send
import androidx.compose.material.icons.automirrored.rounded.VolumeOff
import androidx.compose.material.icons.automirrored.rounded.VolumeUp
import androidx.compose.material.icons.rounded.AddPhotoAlternate
import androidx.compose.material.icons.rounded.AllInclusive
import androidx.compose.material.icons.rounded.CalendarMonth
import androidx.compose.material.icons.rounded.Call
import androidx.compose.material.icons.rounded.CameraAlt
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.Description
import androidx.compose.material.icons.rounded.Fingerprint
import androidx.compose.material.icons.rounded.GraphicEq
import androidx.compose.material.icons.rounded.Image
import androidx.compose.material.icons.rounded.Mic
import androidx.compose.material.icons.rounded.PersonAdd
import androidx.compose.material.icons.rounded.PhotoLibrary
import androidx.compose.material.icons.rounded.Psychology
import androidx.compose.material.icons.rounded.Stop
import androidx.compose.material.icons.rounded.Subtitles
import androidx.compose.material.icons.rounded.SystemUpdateAlt
import androidx.compose.material.icons.rounded.Tune
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import android.util.Base64
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Delete
import androidx.compose.material.icons.rounded.DesktopWindows
import androidx.compose.material.icons.rounded.FolderOpen
import androidx.compose.material.icons.rounded.Groups
import androidx.compose.material.icons.automirrored.rounded.OpenInNew
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.ScreenshotMonitor
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material.icons.rounded.Shield
import androidx.compose.material.icons.rounded.Terminal
import androidx.compose.material.icons.rounded.WbSunny
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.alphagenesis.mobile.core.ChatMessage
import com.alphagenesis.mobile.core.MessageRole
import com.alphagenesis.mobile.core.MobileActionItem
import com.alphagenesis.mobile.core.MobileWidgetParser
import com.alphagenesis.mobile.core.PcBridgeStatus
import com.alphagenesis.mobile.core.PcRemoteApproval
import com.alphagenesis.mobile.core.PcRemoteCreatedFile
import com.alphagenesis.mobile.core.PcRemoteFile
import com.alphagenesis.mobile.core.PendingAttachment
import com.alphagenesis.mobile.core.PendingCallConfirmation
import com.alphagenesis.mobile.core.SpanishPhoneNumberParser
import com.alphagenesis.mobile.core.VoicePreferences
import com.alphagenesis.mobile.core.VoiceStageState
import com.alphagenesis.mobile.ui.AlphaUiState
import com.alphagenesis.mobile.ui.components.AlphaOrbHologram
import com.alphagenesis.mobile.ui.components.MobileLiveCanvasCard
import com.alphagenesis.mobile.ui.components.SmallAlphaAvatar
import com.alphagenesis.mobile.ui.theme.AlphaBlue
import com.alphagenesis.mobile.ui.theme.AlphaCoral
import com.alphagenesis.mobile.ui.theme.AlphaCoralContainer
import com.alphagenesis.mobile.ui.theme.AlphaCyan
import com.alphagenesis.mobile.ui.theme.AlphaEmerald
import com.alphagenesis.mobile.ui.theme.AlphaGold
import com.alphagenesis.mobile.ui.theme.AlphaIndigo
import com.alphagenesis.mobile.ui.theme.AlphaPurpleSoft
import com.alphagenesis.mobile.ui.theme.AlphaViolet
import com.alphagenesis.mobile.ui.theme.ObsidianBorder
import com.alphagenesis.mobile.ui.theme.ObsidianBorderSoft
import com.alphagenesis.mobile.ui.theme.ObsidianCard
import com.alphagenesis.mobile.ui.theme.ObsidianElevated
import com.alphagenesis.mobile.ui.theme.ObsidianSurface
import com.alphagenesis.mobile.ui.theme.ObsidianVoid
import com.alphagenesis.mobile.ui.theme.TextMuted
import com.alphagenesis.mobile.ui.theme.TextPrimary
import com.alphagenesis.mobile.ui.theme.TextSecondary
import kotlin.math.min

@Composable
fun BiometricLockScreen(
  username: String,
  errorMessage: String?,
  onRequestUnlock: () -> Unit,
) {
  Column(
    modifier =
      Modifier.fillMaxSize()
        .background(ObsidianVoid)
        .statusBarsPadding()
        .navigationBarsPadding()
        .padding(24.dp),
    horizontalAlignment = Alignment.CenterHorizontally,
    verticalArrangement = Arrangement.Center,
  ) {
    AlphaOrbHologram(stageSize = 156.dp, showRipples = false, isEnergized = false)
    Spacer(modifier = Modifier.height(16.dp))
    Text(
      text = "Hola, ${username.trim().substringBefore(' ').ifBlank { "Alpha" }}",
      style = MaterialTheme.typography.headlineMedium,
      textAlign = TextAlign.Center,
    )
    Spacer(modifier = Modifier.height(6.dp))
    Text(
      text = "Desbloquea con tu huella o biometría para acceder a Alpha Móvil.",
      color = TextMuted,
      fontSize = 13.5.sp,
      textAlign = TextAlign.Center,
      modifier = Modifier.widthIn(max = 320.dp),
    )
    if (!errorMessage.isNullOrBlank()) {
      Spacer(modifier = Modifier.height(12.dp))
      Text(text = errorMessage, color = AlphaCoral, fontSize = 12.5.sp, textAlign = TextAlign.Center)
    }
    Spacer(modifier = Modifier.height(24.dp))
    Button(
      onClick = onRequestUnlock,
      shape = RoundedCornerShape(14.dp),
      colors = ButtonDefaults.buttonColors(containerColor = AlphaIndigo),
      contentPadding = PaddingValues(horizontal = 24.dp, vertical = 14.dp),
    ) {
      Icon(Icons.Rounded.Fingerprint, contentDescription = null, tint = TextPrimary)
      Spacer(modifier = Modifier.size(8.dp))
      Text("Desbloquear Alpha", color = TextPrimary, fontWeight = FontWeight.Bold)
    }
  }
}

@Composable
fun AlphaMobileScreen(
  uiState: AlphaUiState,
  voiceStageState: VoiceStageState,
  speakingMessageId: String?,
  isListeningVoice: Boolean,
  biometricHardwareAvailable: Boolean,
  onOrbTapped: () -> Unit,
  onToggleVoiceChatMode: () -> Unit,
  onToggleContinuous: () -> Unit,
  onToggleSubtitles: () -> Unit,
  onStopSpeaking: () -> Unit,
  onUpdateComposer: (String) -> Unit,
  onSendMessage: (String?) -> Unit,
  onPickGallery: () -> Unit,
  onTakePhoto: () -> Unit,
  onPickPdf: () -> Unit,
  onRemoveAttachment: () -> Unit,
  onToggleListening: () -> Unit,
  onToggleAutoSpeak: () -> Unit,
  onToggleSpeakMessage: (ChatMessage) -> Unit,
  onExecuteMobileAction: (MobileActionItem) -> Unit,
  onSelectCallSim: (String?, String) -> Unit,
  onUpdateCallNumber: (String) -> Unit,
  onSaveUnsavedContact: (PendingCallConfirmation) -> Unit,
  onConfirmPlaceCall: (PendingCallConfirmation) -> Unit,
  onDismissCallConfirmation: () -> Unit,
  onDismissBanners: () -> Unit,
  onOpenControls: () -> Unit,
  onDismissControls: () -> Unit,
  onRefreshPlan: () -> Unit,
  onUpdateVoicePrefs: ((VoicePreferences) -> VoicePreferences) -> Unit,
  onToggleBackgroundConsent: (Boolean) -> Unit,
  onToggleCallsConsent: (Boolean) -> Unit,
  onSetTelemetryEnabled: (Boolean) -> Unit,
  onRequestBatteryOptimization: () -> Unit,
  onSyncSharedMemories: () -> Unit,
  onDeleteSharedMemory: (String) -> Unit,
  onClearSharedMemories: () -> Unit,
  onCheckAppUpdate: () -> Unit,
  onInstallAppUpdate: () -> Unit,
  onDismissUpdateBanner: () -> Unit,
  onClearChat: () -> Unit,
  onUnlinkDeviceOnly: () -> Unit,
  onEmergencyRevokeToken: () -> Unit,
  onOpenPcSheet: () -> Unit = {},
  onDismissPcSheet: () -> Unit = {},
  onRefreshPcStatus: () -> Unit = {},
  onSendPcCommand: (String, String) -> Unit = { _, _ -> },
  onRespondPcApproval: (String) -> Unit = {},
  onPcFileAction: (String, PcRemoteCreatedFile, Boolean) -> Unit = { _, _, _ -> },
  onFetchPcWorkspaceFile: (PcRemoteFile, Boolean) -> Unit = { _, _ -> },
  onOpenMeetingsBriefing: (Int) -> Unit = {},
  onDismissMeetingsBriefing: () -> Unit = {},
  onSelectMeetingsTab: (Int) -> Unit = {},
  onUpdateMeetingTitle: (String) -> Unit = {},
  onUpdateMeetingDraftNote: (String) -> Unit = {},
  onAddMeetingNote: (String) -> Unit = {},
  onRemoveMeetingNote: (Int) -> Unit = {},
  onDictateMeetingNote: () -> Unit = {},
  onClearMeetingSession: () -> Unit = {},
  onFinalizeMeeting: (Boolean) -> Unit = {},
  onToggleBriefingSpeakAloud: (Boolean) -> Unit = {},
  onUpdateBriefingTime: (String) -> Unit = {},
  onRunDailyBriefing: (Boolean) -> Unit = {},
  onDismissPostCall: () -> Unit = {},
  onStartPostCallDictation: (Int) -> Unit = {},
  onSendTicketExpenseToPc: () -> Unit = {},
  onCreatePhotoDossierPdfOnPc: () -> Unit = {},
  onSendWhatsAppAuto: (MobileActionItem.WhatsAppAction) -> Unit = {},
) {
  val listState = rememberLazyListState()
  @Suppress("DEPRECATION")
  val clipboard = LocalClipboardManager.current

  LaunchedEffect(uiState.messages.size, uiState.messages.lastOrNull()?.text?.length, uiState.isSending) {
    if (!uiState.isVoiceMode && uiState.messages.isNotEmpty()) {
      listState.animateScrollToItem(uiState.messages.lastIndex)
    }
  }

  BoxWithConstraints(
    modifier =
      Modifier.fillMaxSize()
        .background(ObsidianVoid)
        .statusBarsPadding()
        .navigationBarsPadding()
        .imePadding(),
  ) {
    val isCompactWidth = maxWidth < 360.dp
    val isLandscapeShort = maxHeight < 480.dp
    val horizontalPad = if (isCompactWidth) 12.dp else 16.dp
    val maxBubbleWidth = (maxWidth * 0.85f).coerceAtMost(540.dp)
    val shortestSide = min(maxWidth.value, maxHeight.value)

    Column(
      modifier = Modifier.fillMaxSize(),
      horizontalAlignment = Alignment.CenterHorizontally,
    ) {
      MobileTopBar(
        uiState = uiState,
        isCompactWidth = isCompactWidth,
        isSpeaking = speakingMessageId != null,
        onToggleVoiceChatMode = onToggleVoiceChatMode,
        onToggleAutoSpeak = onToggleAutoSpeak,
        onOpenControls = onOpenControls,
        onOpenPcSheet = onOpenPcSheet,
      )

      HorizontalDivider(color = ObsidianBorderSoft, thickness = 1.dp)

      AnimatedVisibility(
        visible = !uiState.hubBannerError.isNullOrBlank() || !uiState.hubBannerSuccess.isNullOrBlank(),
      ) {
        val isError = !uiState.hubBannerError.isNullOrBlank()
        val bannerText = uiState.hubBannerError ?: uiState.hubBannerSuccess.orEmpty()
        Row(
          modifier =
            Modifier.fillMaxWidth()
              .widthIn(max = 720.dp)
              .padding(horizontal = horizontalPad, vertical = 6.dp)
              .clip(RoundedCornerShape(12.dp))
              .background(if (isError) AlphaCoralContainer else AlphaEmerald.copy(alpha = 0.14f))
              .border(
                1.dp,
                if (isError) AlphaCoral.copy(alpha = 0.55f) else AlphaEmerald.copy(alpha = 0.45f),
                RoundedCornerShape(12.dp),
              )
              .padding(horizontal = 12.dp, vertical = 8.dp),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.SpaceBetween,
        ) {
          Text(
            text = bannerText,
            color = TextPrimary,
            fontSize = 12.sp,
            modifier = Modifier.weight(1f),
          )
          IconButton(onClick = onDismissBanners, modifier = Modifier.size(28.dp)) {
            Icon(
              imageVector = Icons.Rounded.Close,
              contentDescription = "Cerrar aviso",
              tint = TextSecondary,
              modifier = Modifier.size(16.dp),
            )
          }
        }
      }

      if (uiState.availableUpdate != null) {
        val upd = uiState.availableUpdate
        Row(
          modifier =
            Modifier.fillMaxWidth()
              .widthIn(max = 720.dp)
              .padding(horizontal = horizontalPad, vertical = 4.dp)
              .clip(RoundedCornerShape(12.dp))
              .background(AlphaIndigo.copy(alpha = 0.16f))
              .border(1.dp, AlphaCyan.copy(alpha = 0.45f), RoundedCornerShape(12.dp))
              .padding(horizontal = 12.dp, vertical = 8.dp),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
          Icon(
            imageVector = Icons.Rounded.SystemUpdateAlt,
            contentDescription = null,
            tint = AlphaCyan,
            modifier = Modifier.size(18.dp),
          )
          Column(modifier = Modifier.weight(1f)) {
            Text(
              text = "Nueva versión Alpha v${upd.versionName}",
              color = TextPrimary,
              fontSize = 12.5.sp,
              fontWeight = FontWeight.SemiBold,
            )
            Text(
              text =
                if (uiState.updateDownloadProgress != null) "Descargando (${uiState.updateDownloadProgress}%)..."
                else "Actualiza manteniendo tu sesión e historial.",
              color = TextSecondary,
              fontSize = 11.sp,
            )
          }
          Button(
            onClick = onInstallAppUpdate,
            enabled = !uiState.updateBusy,
            shape = RoundedCornerShape(10.dp),
            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
            colors = ButtonDefaults.buttonColors(containerColor = AlphaIndigo),
          ) {
            if (uiState.updateBusy) {
              CircularProgressIndicator(modifier = Modifier.size(14.dp), strokeWidth = 2.dp, color = TextPrimary)
            } else {
              Text("Instalar", color = TextPrimary, fontSize = 11.5.sp, fontWeight = FontWeight.Bold)
            }
          }
          IconButton(onClick = onDismissUpdateBanner, modifier = Modifier.size(26.dp)) {
            Icon(Icons.Rounded.Close, contentDescription = "Ocultar aviso", tint = TextMuted, modifier = Modifier.size(15.dp))
          }
        }
      }

      if (uiState.postCallDurationSeconds != null) {
        val callDur = uiState.postCallDurationSeconds
        Row(
          modifier =
            Modifier.fillMaxWidth()
              .widthIn(max = 720.dp)
              .padding(horizontal = horizontalPad, vertical = 5.dp)
              .clip(RoundedCornerShape(14.dp))
              .background(AlphaEmerald.copy(alpha = 0.14f))
              .border(1.dp, AlphaEmerald.copy(alpha = 0.55f), RoundedCornerShape(14.dp))
              .padding(horizontal = 12.dp, vertical = 9.dp),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
          Icon(Icons.Rounded.Call, contentDescription = null, tint = AlphaEmerald, modifier = Modifier.size(18.dp))
          Column(modifier = Modifier.weight(1f)) {
            Text(
              text = "Llamada finalizada (${callDur}s)",
              color = TextPrimary,
              fontSize = 12.5.sp,
              fontWeight = FontWeight.Bold,
            )
            Text(
              text = "¿Guardamos lo acordado en agenda o PC?",
              color = TextSecondary,
              fontSize = 11.sp,
            )
          }
          Button(
            onClick = { onStartPostCallDictation(callDur) },
            colors = ButtonDefaults.buttonColors(containerColor = AlphaEmerald),
            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
            shape = RoundedCornerShape(9.dp),
          ) {
            Text("Dictar", color = ObsidianVoid, fontSize = 11.5.sp, fontWeight = FontWeight.Bold)
          }
          IconButton(onClick = onDismissPostCall, modifier = Modifier.size(26.dp)) {
            Icon(Icons.Rounded.Close, contentDescription = "Descartar", tint = TextMuted, modifier = Modifier.size(15.dp))
          }
        }
      }

      if (uiState.pendingCallConfirmation != null) {
        CallConfirmationCard(
          confirmation = uiState.pendingCallConfirmation,
          horizontalPad = horizontalPad,
          onSelectSim = onSelectCallSim,
          onUpdateNumber = onUpdateCallNumber,
          onSaveContact = { onSaveUnsavedContact(uiState.pendingCallConfirmation) },
          onConfirm = { onConfirmPlaceCall(uiState.pendingCallConfirmation) },
          onCancel = onDismissCallConfirmation,
        )
      }

      if (uiState.pendingPcApproval != null) {
        PendingPcApprovalCard(
          approval = uiState.pendingPcApproval,
          horizontalPad = horizontalPad,
          onDecision = onRespondPcApproval,
        )
      }

      if (uiState.session.voicePrefs.easyModeEnabled) {
        EasyModeMobileStage(
          modifier = Modifier.weight(1f).fillMaxWidth().widthIn(max = 720.dp),
          uiState = uiState,
          voiceStageState = voiceStageState,
          isListeningVoice = isListeningVoice,
          speakingMessageId = speakingMessageId,
          onToggleListening = onToggleListening,
          onSendMessage = { prompt -> onSendMessage(prompt) },
          onUpdateComposer = onUpdateComposer,
          onToggleSpeakMessage = onToggleSpeakMessage,
          onExitEasyMode = { onUpdateVoicePrefs { it.copy(easyModeEnabled = false) } },
        )
      } else if (uiState.isVoiceMode) {
        VoiceModeStage(
          modifier = Modifier.weight(1f).fillMaxWidth().widthIn(max = 720.dp),
          uiState = uiState,
          voiceStageState = voiceStageState,
          orbSize =
            if (isLandscapeShort) (shortestSide * 0.42f).coerceIn(110f, 160f).dp
            else (shortestSide * 0.54f).coerceIn(168f, 240f).dp,
          isCompactWidth = isCompactWidth,
          isLandscapeShort = isLandscapeShort,
          horizontalPad = horizontalPad,
          onOrbTapped = onOrbTapped,
          onToggleContinuous = onToggleContinuous,
          onToggleSubtitles = onToggleSubtitles,
          onStopSpeaking = onStopSpeaking,
          onTakePhoto = onTakePhoto,
          onPickGallery = onPickGallery,
          onPickPdf = onPickPdf,
          onRemoveAttachment = onRemoveAttachment,
          onSwitchToChat = onToggleVoiceChatMode,
          onExecuteAction = onExecuteMobileAction,
          onOpenMeetingsBriefing = onOpenMeetingsBriefing,
        )
      } else {
        Box(
          modifier = Modifier.weight(1f).fillMaxWidth().widthIn(max = 720.dp),
          contentAlignment = Alignment.Center,
        ) {
          if (uiState.messages.isEmpty()) {
            ChatEmptyStage(
              username = uiState.session.username,
              isCompactWidth = isCompactWidth,
              isLandscapeShort = isLandscapeShort,
              voiceStageState = voiceStageState,
              onQuickPrompt = { promptText -> onSendMessage(promptText) },
              onQuickPhotoPrompt = onTakePhoto,
              onOpenMeetingsBriefing = onOpenMeetingsBriefing,
            )
          } else {
            Box(
              modifier = Modifier.fillMaxSize(),
              contentAlignment = Alignment.Center,
            ) {
              if (!isLandscapeShort) {
                AlphaOrbHologram(
                  stageSize = (shortestSide * 0.54f).coerceIn(170f, 240f).dp,
                  showRipples = true,
                  showParticles = true,
                  enableLevitation = true,
                  stageState = voiceStageState,
                  modifier = Modifier.graphicsLayer { alpha = 0.085f },
                )
              }
              LazyColumn(
                state = listState,
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(horizontal = horizontalPad, vertical = 12.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
              ) {
                items(uiState.messages, key = { it.id }) { msg ->
                  MessageBubbleRow(
                    message = msg,
                    maxBubbleWidth = maxBubbleWidth,
                    isSpeaking = speakingMessageId == msg.id,
                    isStreamingMsg = uiState.isSending && msg.id == uiState.messages.lastOrNull()?.id,
                    onToggleSpeak = { onToggleSpeakMessage(msg) },
                    onCopy = { clipboard.setText(AnnotatedString(msg.text)) },
                    onExecuteAction = onExecuteMobileAction,
                    onSendWhatsAppAuto = onSendWhatsAppAuto,
                    onPcFileAction = { file, share -> onPcFileAction(msg.id, file, share) },
                  )
                }
              }
            }
          }
        }

        MobileBottomComposer(
          composerText = uiState.composerText,
          pendingAttachment = uiState.pendingAttachment,
          pcOnline = uiState.pcBridgeStatus.pcOnline && uiState.pcBridgeStatus.remoteEnabled,
          isSending = uiState.isSending,
          isListening = isListeningVoice,
          isCompactWidth = isCompactWidth,
          horizontalPad = horizontalPad,
          onUpdateComposer = onUpdateComposer,
          onSend = { onSendMessage(null) },
          onPickGallery = onPickGallery,
          onTakePhoto = onTakePhoto,
          onPickPdf = onPickPdf,
          onRemoveAttachment = onRemoveAttachment,
          onToggleListening = onToggleListening,
          onTicketExpenseToPc = onSendTicketExpenseToPc,
          onCreatePhotoDossierPdf = onCreatePhotoDossierPdfOnPc,
        )
      }
    }

    if (uiState.showControlSheet) {
      ControlSheet(
        session = uiState.session,
        currentAppVersion = uiState.currentAppVersion,
        availableUpdate = uiState.availableUpdate,
        updateBusy = uiState.updateBusy,
        updateDownloadProgress = uiState.updateDownloadProgress,
        updateStatusMessage = uiState.updateStatusMessage,
        sharedMemories = uiState.sharedMemories,
        sharedMemoryBusy = uiState.sharedMemoryBusy,
        isBatteryOptimizationExempt = uiState.isBatteryOptimizationExempt,
        emergencyBusy = uiState.emergencyBusy,
        biometricHardwareAvailable = biometricHardwareAvailable,
        onDismiss = onDismissControls,
        onRefreshPlan = onRefreshPlan,
        onUpdateVoicePrefs = onUpdateVoicePrefs,
        onToggleBackgroundConsent = onToggleBackgroundConsent,
        onToggleCallsConsent = onToggleCallsConsent,
        onSetTelemetryEnabled = onSetTelemetryEnabled,
        onRequestBatteryOptimization = onRequestBatteryOptimization,
        onSyncSharedMemories = onSyncSharedMemories,
        onDeleteSharedMemory = onDeleteSharedMemory,
        onClearSharedMemories = onClearSharedMemories,
        onCheckAppUpdate = onCheckAppUpdate,
        onInstallAppUpdate = onInstallAppUpdate,
        onClearChat = onClearChat,
        onUnlinkDeviceOnly = onUnlinkDeviceOnly,
        onEmergencyRevokeToken = onEmergencyRevokeToken,
      )
    }

    if (uiState.showPcSheet) {
      PcRemoteSheet(
        pcStatus = uiState.pcBridgeStatus,
        pcBusy = uiState.pcBridgeBusy,
        statusBusy = uiState.pcBridgeStatusBusy,
        statusNote = uiState.pcRemoteStatusNote,
        pendingApproval = uiState.pendingPcApproval,
        onDismiss = onDismissPcSheet,
        onRefresh = onRefreshPcStatus,
        onSendCommand = onSendPcCommand,
        onRespondApproval = onRespondPcApproval,
        onFetchWorkspaceFile = onFetchPcWorkspaceFile,
      )
    }

    if (uiState.showMeetingsBriefingSheet) {
      MeetingsBriefingModalSheet(
        uiState = uiState,
        onDismiss = onDismissMeetingsBriefing,
        onSelectTab = onSelectMeetingsTab,
        onUpdateMeetingTitle = onUpdateMeetingTitle,
        onUpdateMeetingDraftNote = onUpdateMeetingDraftNote,
        onAddMeetingNote = onAddMeetingNote,
        onRemoveMeetingNote = onRemoveMeetingNote,
        onDictateMeetingNote = onDictateMeetingNote,
        onClearMeetingSession = onClearMeetingSession,
        onFinalizeMeeting = onFinalizeMeeting,
        onToggleBriefingSpeakAloud = onToggleBriefingSpeakAloud,
        onUpdateBriefingTime = onUpdateBriefingTime,
        onRunDailyBriefing = onRunDailyBriefing,
      )
    }
  }
}

@Composable
private fun MobileTopBar(
  uiState: AlphaUiState,
  isCompactWidth: Boolean,
  isSpeaking: Boolean,
  onToggleVoiceChatMode: () -> Unit,
  onToggleAutoSpeak: () -> Unit,
  onOpenControls: () -> Unit,
  onOpenPcSheet: () -> Unit,
) {
  val plan = uiState.session.planSnapshot
  val shortPlanName =
    (plan?.planName ?: "Alpha")
      .replace("Alpha ", "", ignoreCase = true)
      .trim()
      .ifBlank { "Alpha" }
  val quotaTag =
    when {
      plan == null -> ""
      plan.unlimited -> "∞"
      plan.remainingToday != null -> "${plan.remainingToday}"
      else -> ""
    }
  val pcActive = uiState.pcBridgeStatus.pcOnline && uiState.pcBridgeStatus.remoteEnabled
  val pcDotColor =
    when {
      uiState.pcBridgeBusy || uiState.pcBridgeStatusBusy -> AlphaGold
      pcActive -> AlphaEmerald
      else -> TextMuted.copy(alpha = 0.6f)
    }
  val autoSpeakOn = uiState.session.voicePrefs.speakReplies

  Column(
    modifier =
      Modifier.fillMaxWidth()
        .widthIn(max = 720.dp)
        .padding(horizontal = if (isCompactWidth) 12.dp else 16.dp, vertical = 8.dp),
    horizontalAlignment = Alignment.CenterHorizontally,
    verticalArrangement = Arrangement.spacedBy(8.dp),
  ) {
    // Fila 1 · Identidad + Plan debajo de ALPHA a la izquierda, PC + Ajustes a la derecha
    Row(
      modifier = Modifier.fillMaxWidth(),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.SpaceBetween,
    ) {
      Row(
        modifier =
          Modifier.clip(RoundedCornerShape(14.dp))
            .clickable(onClick = onOpenControls)
            .padding(end = 6.dp, top = 2.dp, bottom = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
      ) {
        SmallAlphaAvatar(size = if (isCompactWidth) 30.dp else 34.dp)
        Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
          Text(
            text = "ALPHA",
            color = TextPrimary,
            fontFamily = FontFamily.Monospace,
            fontWeight = FontWeight.ExtraBold,
            fontSize = if (isCompactWidth) 14.sp else 15.5.sp,
            letterSpacing = 2.sp,
          )
          Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp),
          ) {
            Box(modifier = Modifier.size(6.dp).clip(CircleShape).background(AlphaEmerald))
            Text(
              text = if (quotaTag.isNotBlank()) "$shortPlanName · $quotaTag" else shortPlanName,
              color = AlphaPurpleSoft,
              fontSize = 11.sp,
              fontWeight = FontWeight.SemiBold,
              maxLines = 1,
              overflow = TextOverflow.Ellipsis,
            )
          }
        }
      }

      Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
      ) {
        Row(
          modifier =
            Modifier.clip(RoundedCornerShape(999.dp))
              .background(if (pcActive) AlphaCyan.copy(alpha = 0.14f) else ObsidianCard)
              .border(
                1.dp,
                if (pcActive) AlphaCyan.copy(alpha = 0.58f) else ObsidianBorder,
                RoundedCornerShape(999.dp),
              )
              .clickable(onClick = onOpenPcSheet)
              .padding(horizontal = 11.dp, vertical = 6.dp),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
          Icon(
            imageVector = Icons.Rounded.DesktopWindows,
            contentDescription = "PC Remoto",
            tint = if (pcActive) AlphaCyan else TextMuted,
            modifier = Modifier.size(14.dp),
          )
          Text(
            text = "PC",
            color = if (pcActive) TextPrimary else TextMuted,
            fontFamily = FontFamily.Monospace,
            fontSize = 11.sp,
            fontWeight = FontWeight.Bold,
          )
          Box(modifier = Modifier.size(6.dp).clip(CircleShape).background(pcDotColor))
        }

        IconButton(
          onClick = onOpenControls,
          modifier =
            Modifier.size(36.dp)
              .clip(CircleShape)
              .background(ObsidianCard)
              .border(1.dp, ObsidianBorder, CircleShape),
        ) {
          Icon(
            imageVector = Icons.Rounded.Tune,
            contentDescription = "Control y privacidad",
            tint = TextPrimary,
            modifier = Modifier.size(18.dp),
          )
        }
      }
    }

    // Fila 2 · Selector centrado Voz | Chat + Audio
    Row(
      modifier =
        Modifier.clip(RoundedCornerShape(999.dp))
          .background(ObsidianCard.copy(alpha = 0.92f))
          .border(1.dp, ObsidianBorder, RoundedCornerShape(999.dp))
          .padding(4.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
      Row(
        modifier =
          Modifier.clip(RoundedCornerShape(999.dp))
            .background(
              if (uiState.isVoiceMode)
                Brush.horizontalGradient(listOf(AlphaCyan.copy(alpha = 0.30f), AlphaIndigo.copy(alpha = 0.48f)))
              else Brush.horizontalGradient(listOf(Color.Transparent, Color.Transparent)),
            )
            .border(
              1.dp,
              if (uiState.isVoiceMode) AlphaCyan.copy(alpha = 0.70f) else Color.Transparent,
              RoundedCornerShape(999.dp),
            )
            .clickable {
              if (!uiState.isVoiceMode) onToggleVoiceChatMode()
            }
            .padding(horizontal = 14.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
      ) {
        Icon(
          imageVector = Icons.Rounded.GraphicEq,
          contentDescription = null,
          tint = if (uiState.isVoiceMode) AlphaCyan else TextMuted,
          modifier = Modifier.size(14.dp),
        )
        Text(
          text = "Voz",
          color = if (uiState.isVoiceMode) TextPrimary else TextMuted,
          fontFamily = FontFamily.Monospace,
          fontWeight = FontWeight.Bold,
          fontSize = 11.5.sp,
        )
      }

      Row(
        modifier =
          Modifier.clip(RoundedCornerShape(999.dp))
            .background(
              if (!uiState.isVoiceMode)
                Brush.horizontalGradient(listOf(AlphaIndigo.copy(alpha = 0.48f), AlphaViolet.copy(alpha = 0.38f)))
              else Brush.horizontalGradient(listOf(Color.Transparent, Color.Transparent)),
            )
            .border(
              1.dp,
              if (!uiState.isVoiceMode) AlphaViolet.copy(alpha = 0.70f) else Color.Transparent,
              RoundedCornerShape(999.dp),
            )
            .clickable {
              if (uiState.isVoiceMode) onToggleVoiceChatMode()
            }
            .padding(horizontal = 14.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
      ) {
        Icon(
          imageVector = Icons.AutoMirrored.Rounded.Chat,
          contentDescription = null,
          tint = if (!uiState.isVoiceMode) AlphaPurpleSoft else TextMuted,
          modifier = Modifier.size(14.dp),
        )
        Text(
          text = "Chat",
          color = if (!uiState.isVoiceMode) TextPrimary else TextMuted,
          fontFamily = FontFamily.Monospace,
          fontWeight = FontWeight.Bold,
          fontSize = 11.5.sp,
        )
      }

      Box(
        modifier = Modifier.padding(horizontal = 2.dp).width(1.dp).height(18.dp).background(ObsidianBorder),
      )

      IconButton(
        onClick = onToggleAutoSpeak,
        modifier = Modifier.size(30.dp).clip(CircleShape),
      ) {
        Icon(
          imageVector =
            if (autoSpeakOn || isSpeaking) Icons.AutoMirrored.Rounded.VolumeUp
            else Icons.AutoMirrored.Rounded.VolumeOff,
          contentDescription = "Audio de respuesta",
          tint = if (autoSpeakOn || isSpeaking) AlphaBlue else TextMuted,
          modifier = Modifier.size(17.dp),
        )
      }
    }
  }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun VoiceModeStage(
  modifier: Modifier,
  uiState: AlphaUiState,
  voiceStageState: VoiceStageState,
  orbSize: Dp,
  isCompactWidth: Boolean,
  isLandscapeShort: Boolean,
  horizontalPad: Dp,
  onOrbTapped: () -> Unit,
  onToggleContinuous: () -> Unit,
  onToggleSubtitles: () -> Unit,
  onStopSpeaking: () -> Unit,
  onTakePhoto: () -> Unit,
  onPickGallery: () -> Unit,
  onPickPdf: () -> Unit,
  onRemoveAttachment: () -> Unit,
  onSwitchToChat: () -> Unit,
  onExecuteAction: (MobileActionItem) -> Unit,
  onOpenMeetingsBriefing: (Int) -> Unit,
) {
  var showMediaMenu by remember { mutableStateOf(false) }
  val firstName = uiState.session.username.trim().substringBefore(' ').ifBlank { "Alpha" }

  val statusCaption =
    when (voiceStageState) {
      VoiceStageState.LISTENING -> "ESCUCHANDO TU VOZ..."
      VoiceStageState.THINKING -> "ALPHA ESTÁ PENSANDO..."
      VoiceStageState.SPEAKING -> "RESPONDIENDO · TOCA EL ORBE PARA INTERRUMPIR"
      VoiceStageState.PAUSED_CALL -> "PAUSADO POR LLAMADA EN CURSO"
      VoiceStageState.IDLE -> "PULSA EL ORBE PARA HABLAR, $firstName".uppercase()
    }

  val statusColor =
    when (voiceStageState) {
      VoiceStageState.LISTENING -> AlphaCyan
      VoiceStageState.THINKING -> AlphaEmerald
      VoiceStageState.SPEAKING -> AlphaPurpleSoft
      VoiceStageState.PAUSED_CALL -> AlphaGold
      VoiceStageState.IDLE -> TextSecondary
    }

  val lastAssistantActions =
    uiState.messages.lastOrNull { it.role == MessageRole.ASSISTANT && !it.isError }?.actions.orEmpty()

  Column(
    modifier = modifier.padding(horizontal = horizontalPad, vertical = 10.dp),
    horizontalAlignment = Alignment.CenterHorizontally,
    verticalArrangement = Arrangement.SpaceBetween,
  ) {
    // Área central del Orbe
    Column(
      modifier = Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()),
      horizontalAlignment = Alignment.CenterHorizontally,
      verticalArrangement = Arrangement.Center,
    ) {
      AlphaOrbHologram(
        stageSize = orbSize,
        showRipples = true,
        stageState = voiceStageState,
        onClick = onOrbTapped,
      )

      Spacer(modifier = Modifier.height(if (isLandscapeShort) 8.dp else 14.dp))

      Text(
        text = statusCaption,
        color = statusColor,
        fontFamily = FontFamily.Monospace,
        fontWeight = FontWeight.Bold,
        fontSize = if (isCompactWidth) 10.5.sp else 11.5.sp,
        letterSpacing = 1.2.sp,
        textAlign = TextAlign.Center,
      )

      if (uiState.session.voicePrefs.backgroundListeningConsent) {
        Spacer(modifier = Modifier.height(6.dp))
        Text(
          text =
            if (uiState.session.voicePrefs.wakeWordInBackground) "2º plano activo · Di \"Alpha...\" cuando quieras"
            else "2º plano abierto · Micrófono siempre atento",
          color = AlphaEmerald,
          fontFamily = FontFamily.Monospace,
          fontSize = 10.5.sp,
          textAlign = TextAlign.Center,
        )
      }

      if (uiState.session.voicePrefs.showLiveSubtitles && uiState.liveSubtitleText.isNotBlank()) {
        Spacer(modifier = Modifier.height(10.dp))
        Box(
          modifier =
            Modifier.fillMaxWidth()
              .widthIn(max = 460.dp)
              .clip(RoundedCornerShape(14.dp))
              .background(ObsidianSurface.copy(alpha = 0.85f))
              .border(1.dp, ObsidianBorder, RoundedCornerShape(14.dp))
              .clickable(onClick = onSwitchToChat)
              .padding(horizontal = 14.dp, vertical = 10.dp),
        ) {
          Text(
            text = uiState.liveSubtitleText,
            color = TextSecondary,
            fontSize = 13.sp,
            lineHeight = 18.sp,
            maxLines = 3,
            overflow = TextOverflow.Ellipsis,
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth(),
          )
        }
      }

      if (lastAssistantActions.isNotEmpty()) {
        Spacer(modifier = Modifier.height(10.dp))
        FlowRow(
          horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
          verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
          lastAssistantActions.forEach { act ->
            ActionQuickButton(action = act, onClick = { onExecuteAction(act) })
          }
        }
      }
    }

    // Adjunto pendiente en Modo Voz (foto o PDF compartido)
    if (uiState.pendingAttachment != null) {
      AttachmentPreviewStrip(
        attachment = uiState.pendingAttachment,
        onRemove = onRemoveAttachment,
      )
      Spacer(modifier = Modifier.height(8.dp))
    }

    // Barra de controles vocales con botón protagonista Hablar
    Column(
      modifier =
        Modifier.fillMaxWidth()
          .widthIn(max = 480.dp)
          .clip(RoundedCornerShape(24.dp))
          .background(ObsidianSurface.copy(alpha = 0.94f))
          .border(1.dp, ObsidianBorder, RoundedCornerShape(24.dp))
          .padding(horizontal = 12.dp, vertical = 10.dp),
      horizontalAlignment = Alignment.CenterHorizontally,
      verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      val isListening = voiceStageState == VoiceStageState.LISTENING
      Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
      ) {
        Box {
          VoiceControlChip(
            icon = Icons.Rounded.CameraAlt,
            label = "Foto/PDF",
            active = uiState.pendingAttachment != null,
            activeColor = AlphaBlue,
            onClick = { showMediaMenu = true },
          )
          DropdownMenu(
            expanded = showMediaMenu,
            onDismissRequest = { showMediaMenu = false },
            containerColor = ObsidianCard,
          ) {
            DropdownMenuItem(
              text = { Text("Hacer foto con cámara", color = TextPrimary, fontSize = 13.5.sp) },
              leadingIcon = { Icon(Icons.Rounded.CameraAlt, null, tint = AlphaBlue) },
              onClick = {
                showMediaMenu = false
                onTakePhoto()
              },
            )
            DropdownMenuItem(
              text = { Text("Imagen de galería", color = TextPrimary, fontSize = 13.5.sp) },
              leadingIcon = { Icon(Icons.Rounded.PhotoLibrary, null, tint = AlphaPurpleSoft) },
              onClick = {
                showMediaMenu = false
                onPickGallery()
              },
            )
            DropdownMenuItem(
              text = { Text("Documento PDF", color = TextPrimary, fontSize = 13.5.sp) },
              leadingIcon = { Icon(Icons.Rounded.Description, null, tint = AlphaGold) },
              onClick = {
                showMediaMenu = false
                onPickPdf()
              },
            )
          }
        }

        val drivingMode = uiState.session.voicePrefs.drivingModeEnabled
        Row(
          modifier =
            Modifier.clip(RoundedCornerShape(999.dp))
              .background(
                if (isListening) Brush.horizontalGradient(listOf(AlphaCoral, AlphaViolet))
                else Brush.horizontalGradient(listOf(AlphaCyan, AlphaIndigo)),
              )
              .border(
                1.dp,
                if (isListening) AlphaCoral.copy(alpha = 0.85f) else AlphaCyan.copy(alpha = 0.85f),
                RoundedCornerShape(999.dp),
              )
              .clickable(onClick = onOrbTapped)
              .padding(
                horizontal = if (drivingMode) 34.dp else if (isCompactWidth) 18.dp else 24.dp,
                vertical = if (drivingMode) 18.dp else 10.dp,
              ),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(7.dp),
        ) {
          Icon(
            imageVector = if (isListening) Icons.Rounded.Stop else Icons.Rounded.Mic,
            contentDescription = if (isListening) "Detener" else "Hablar",
            tint = TextPrimary,
            modifier = Modifier.size(if (drivingMode) 24.dp else 18.dp),
          )
          Text(
            text = if (isListening) "Detener" else "Hablar",
            color = TextPrimary,
            fontSize = if (drivingMode) 16.5.sp else 13.5.sp,
            fontWeight = FontWeight.Bold,
          )
        }

        VoiceControlChip(
          icon = Icons.Rounded.AllInclusive,
          label = "Continuo",
          active = uiState.session.voicePrefs.continuousLoop,
          activeColor = AlphaEmerald,
          onClick = onToggleContinuous,
        )
      }

      FlowRow(
        horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
        verticalArrangement = Arrangement.spacedBy(6.dp),
      ) {
        if (voiceStageState == VoiceStageState.SPEAKING) {
          VoiceControlChip(
            icon = Icons.Rounded.Stop,
            label = "Silenciar",
            active = true,
            activeColor = AlphaViolet,
            onClick = onStopSpeaking,
          )
        }

        VoiceControlChip(
          icon = Icons.Rounded.Subtitles,
          label = "Texto",
          active = uiState.session.voicePrefs.showLiveSubtitles,
          activeColor = AlphaPurpleSoft,
          onClick = onToggleSubtitles,
        )

        VoiceControlChip(
          icon = Icons.Rounded.Groups,
          label = "Reunión",
          active = false,
          activeColor = AlphaCoral,
          onClick = { onOpenMeetingsBriefing(0) },
        )

        VoiceControlChip(
          icon = Icons.Rounded.WbSunny,
          label = "Resumen día",
          active = false,
          activeColor = AlphaGold,
          onClick = { onOpenMeetingsBriefing(1) },
        )
      }
    }
  }
}

@Composable
private fun VoiceControlChip(
  icon: androidx.compose.ui.graphics.vector.ImageVector,
  label: String,
  active: Boolean,
  activeColor: Color,
  onClick: () -> Unit,
) {
  Row(
    modifier =
      Modifier.clip(RoundedCornerShape(14.dp))
        .background(if (active) activeColor.copy(alpha = 0.20f) else ObsidianCard)
        .border(
          1.dp,
          if (active) activeColor.copy(alpha = 0.65f) else ObsidianBorder,
          RoundedCornerShape(14.dp),
        )
        .clickable(onClick = onClick)
        .padding(horizontal = 11.dp, vertical = 9.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(5.dp),
  ) {
    Icon(
      imageVector = icon,
      contentDescription = label,
      tint = if (active) activeColor else TextSecondary,
      modifier = Modifier.size(16.dp),
    )
    Text(
      text = label,
      color = if (active) TextPrimary else TextSecondary,
      fontSize = 11.5.sp,
      fontWeight = FontWeight.SemiBold,
    )
  }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CallConfirmationCard(
  confirmation: PendingCallConfirmation,
  horizontalPad: Dp,
  onSelectSim: (String?, String) -> Unit,
  onUpdateNumber: (String) -> Unit,
  onSaveContact: () -> Unit,
  onConfirm: () -> Unit,
  onCancel: () -> Unit,
) {
  Column(
    modifier =
      Modifier.fillMaxWidth()
        .widthIn(max = 720.dp)
        .padding(horizontal = horizontalPad, vertical = 6.dp)
        .clip(RoundedCornerShape(16.dp))
        .background(ObsidianCard)
        .border(1.dp, AlphaCyan.copy(alpha = 0.55f), RoundedCornerShape(16.dp))
        .padding(14.dp),
    verticalArrangement = Arrangement.spacedBy(8.dp),
  ) {
    Row(
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      Icon(Icons.Rounded.Call, contentDescription = null, tint = AlphaCyan, modifier = Modifier.size(18.dp))
      Column(modifier = Modifier.weight(1f)) {
        Text(
          text =
            if (confirmation.isSavedContact) "Guardado como ${confirmation.displayName}"
            else "Número sin guardar en tu agenda",
          color = if (confirmation.isSavedContact) AlphaEmerald else TextPrimary,
          fontWeight = FontWeight.Bold,
          fontSize = 14.sp,
        )
        Text(
          text = "${SpanishPhoneNumberParser.formatForDisplay(confirmation.phoneNumber)} · ${confirmation.detectedSimLabel} (${confirmation.detectionSource})",
          color = TextMuted,
          fontSize = 11.5.sp,
        )
      }
    }

    if (!confirmation.isSavedContact) {
      OutlinedTextField(
        value = confirmation.phoneNumber,
        onValueChange = onUpdateNumber,
        singleLine = true,
        label = { Text("Número a marcar (verifica y corrige aquí o por voz)", fontSize = 11.sp) },
        keyboardOptions =
          KeyboardOptions(
            keyboardType = androidx.compose.ui.text.input.KeyboardType.Phone,
            imeAction = ImeAction.Done,
          ),
        colors =
          OutlinedTextFieldDefaults.colors(
            focusedBorderColor = AlphaCyan,
            unfocusedBorderColor = ObsidianBorder,
            focusedTextColor = TextPrimary,
            unfocusedTextColor = TextPrimary,
          ),
        modifier = Modifier.fillMaxWidth(),
      )
      Text(
        text = "Voz rápida: di \"sí llama\", \"guárdalo como [nombre]\", \"termina en 09\", \"por la SIM 2\" o \"cancela\".",
        color = AlphaPurpleSoft,
        fontSize = 11.sp,
      )
    }

    if (confirmation.availableSims.size > 1) {
      FlowRow(
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
      ) {
        confirmation.availableSims.forEach { sim ->
          val selected = sim.accountHandleId == confirmation.selectedAccountHandleId
          Box(
            modifier =
              Modifier.clip(RoundedCornerShape(10.dp))
                .background(if (selected) AlphaCyan.copy(alpha = 0.22f) else ObsidianElevated)
                .border(
                  1.dp,
                  if (selected) AlphaCyan else ObsidianBorder,
                  RoundedCornerShape(10.dp),
                )
                .clickable { onSelectSim(sim.accountHandleId, sim.displayLabel) }
                .padding(horizontal = 10.dp, vertical = 6.dp),
          ) {
            Text(
              text = sim.displayLabel,
              color = if (selected) TextPrimary else TextMuted,
              fontSize = 11.sp,
              fontWeight = FontWeight.Medium,
            )
          }
        }
      }
    }

    FlowRow(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.spacedBy(8.dp),
      verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      Button(
        onClick = onConfirm,
        shape = RoundedCornerShape(10.dp),
        colors = ButtonDefaults.buttonColors(containerColor = AlphaEmerald),
      ) {
        Text("Confirmar llamada", color = TextPrimary, fontSize = 12.5.sp, fontWeight = FontWeight.Bold)
      }
      if (!confirmation.isSavedContact) {
        OutlinedButton(
          onClick = onSaveContact,
          shape = RoundedCornerShape(10.dp),
          border = androidx.compose.foundation.BorderStroke(1.dp, AlphaCyan.copy(alpha = 0.6f)),
        ) {
          Icon(
            imageVector = Icons.Rounded.PersonAdd,
            contentDescription = null,
            tint = AlphaCyan,
            modifier = Modifier.size(15.dp),
          )
          Spacer(modifier = Modifier.size(5.dp))
          Text("Guardar contacto", color = AlphaCyan, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
        }
      }
      OutlinedButton(
        onClick = onCancel,
        shape = RoundedCornerShape(10.dp),
        border = androidx.compose.foundation.BorderStroke(1.dp, ObsidianBorder),
      ) {
        Text("Cancelar", color = TextMuted, fontSize = 12.5.sp)
      }
    }
  }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ChatEmptyStage(
  username: String,
  isCompactWidth: Boolean,
  isLandscapeShort: Boolean,
  voiceStageState: VoiceStageState,
  onQuickPrompt: (String) -> Unit,
  onQuickPhotoPrompt: () -> Unit,
  onOpenMeetingsBriefing: (Int) -> Unit,
) {
  val firstName = username.trim().substringBefore(' ').ifBlank { "amigo" }

  Column(
    modifier =
      Modifier.fillMaxSize()
        .verticalScroll(rememberScrollState())
        .padding(horizontal = if (isCompactWidth) 14.dp else 22.dp, vertical = 14.dp),
    horizontalAlignment = Alignment.CenterHorizontally,
    verticalArrangement = Arrangement.Center,
  ) {
    if (!isLandscapeShort) {
      AlphaOrbHologram(
        stageSize = if (isCompactWidth) 128.dp else 154.dp,
        showRipples = true,
        stageState = voiceStageState,
      )
      Spacer(modifier = Modifier.height(12.dp))
    }

    Text(
      text = "Modo Chat · $firstName",
      style = MaterialTheme.typography.headlineMedium,
      fontSize = if (isCompactWidth) 19.sp else 21.sp,
      textAlign = TextAlign.Center,
    )
    Spacer(modifier = Modifier.height(6.dp))
    Text(
      text = "Aquí puedes leer, copiar mensajes largos, compartir PDFs/fotos o escribir en silencio.",
      style = MaterialTheme.typography.bodyMedium,
      color = TextMuted,
      textAlign = TextAlign.Center,
      modifier = Modifier.widthIn(max = 380.dp),
    )

    Spacer(modifier = Modifier.height(16.dp))

    FlowRow(
      horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
      verticalArrangement = Arrangement.spacedBy(8.dp),
      modifier = Modifier.fillMaxWidth().widthIn(max = 460.dp),
    ) {
      PocketActionChip("Resumir foto o recibo", onQuickPhotoPrompt)
      PocketActionChip("Modo Reunión") {
        onOpenMeetingsBriefing(0)
      }
      PocketActionChip("Resumen del día") {
        onOpenMeetingsBriefing(1)
      }
      PocketActionChip("Redactar WhatsApp rápido") {
        onQuickPrompt("Ayúdame a redactar un WhatsApp breve para confirmar una cita.")
      }
      PocketActionChip("Organizar mi tarde") {
        onQuickPrompt("Organízame 3 prioridades breves para la tarde.")
      }
    }
  }
}

@Composable
private fun PocketActionChip(
  label: String,
  onClick: () -> Unit,
) {
  Box(
    modifier =
      Modifier.clip(RoundedCornerShape(999.dp))
        .background(ObsidianCard)
        .border(1.dp, ObsidianBorder, RoundedCornerShape(999.dp))
        .clickable(onClick = onClick)
        .padding(horizontal = 14.dp, vertical = 9.dp),
  ) {
    Text(text = label, color = TextSecondary, fontSize = 12.5.sp, fontWeight = FontWeight.Medium)
  }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MessageBubbleRow(
  message: ChatMessage,
  maxBubbleWidth: Dp,
  isSpeaking: Boolean,
  isStreamingMsg: Boolean,
  onToggleSpeak: () -> Unit,
  onCopy: () -> Unit,
  onExecuteAction: (MobileActionItem) -> Unit,
  onSendWhatsAppAuto: (MobileActionItem.WhatsAppAction) -> Unit = {},
  onPcFileAction: (PcRemoteCreatedFile, Boolean) -> Unit = { _, _ -> },
) {
  val isUser = message.role == MessageRole.USER
  Row(
    modifier = Modifier.fillMaxWidth(),
    horizontalArrangement = if (isUser) Arrangement.End else Arrangement.Start,
  ) {
    Column(
      modifier =
        Modifier.widthIn(max = maxBubbleWidth)
          .clip(
            RoundedCornerShape(
              topStart = 18.dp,
              topEnd = 18.dp,
              bottomStart = if (isUser) 18.dp else 5.dp,
              bottomEnd = if (isUser) 5.dp else 18.dp,
            ),
          )
          .background(
            when {
              message.isError -> AlphaCoralContainer.copy(alpha = 0.90f)
              isUser -> ObsidianElevated.copy(alpha = 0.84f)
              else -> ObsidianSurface.copy(alpha = 0.84f)
            },
          )
          .border(
            width = 1.dp,
            color =
              when {
                message.isError -> AlphaCoral.copy(alpha = 0.55f)
                isUser -> AlphaIndigo.copy(alpha = 0.55f)
                else -> ObsidianBorder
              },
            shape =
              RoundedCornerShape(
                topStart = 18.dp,
                topEnd = 18.dp,
                bottomStart = if (isUser) 18.dp else 5.dp,
                bottomEnd = if (isUser) 5.dp else 18.dp,
              ),
          )
          .padding(horizontal = 14.dp, vertical = 10.dp),
      verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
      Row(
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Text(
          text = if (isUser) "Tú" else "Alpha",
          color = if (isUser) AlphaBlue else AlphaPurpleSoft,
          fontFamily = FontFamily.Monospace,
          fontWeight = FontWeight.Bold,
          fontSize = 11.sp,
        )
        Text(text = "· ${message.timestampLabel}", color = TextMuted, fontSize = 11.sp)
      }

      if (!message.attachedFileName.isNullOrBlank()) {
        Row(
          modifier =
            Modifier.clip(RoundedCornerShape(8.dp))
              .background(ObsidianCard)
              .padding(horizontal = 8.dp, vertical = 4.dp),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(5.dp),
        ) {
          Icon(
            imageVector = Icons.Rounded.Image,
            contentDescription = null,
            tint = AlphaBlue,
            modifier = Modifier.size(14.dp),
          )
          Text(
            text = message.attachedFileName,
            color = TextSecondary,
            fontSize = 11.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
          )
        }
      }

      val decodedScreenshotBitmap =
        remember(message.attachedImageBase64) {
          val b64 = message.attachedImageBase64?.trim().orEmpty()
          if (b64.isEmpty()) {
            null
          } else {
            runCatching {
              val raw = Base64.decode(b64, Base64.DEFAULT)
              BitmapFactory.decodeByteArray(raw, 0, raw.size)?.asImageBitmap()
            }.getOrNull()
          }
        }
      if (decodedScreenshotBitmap != null) {
        Image(
          bitmap = decodedScreenshotBitmap,
          contentDescription = "Captura de pantalla del PC",
          contentScale = ContentScale.Crop,
          modifier =
            Modifier.fillMaxWidth()
              .height(190.dp)
              .clip(RoundedCornerShape(12.dp))
              .border(1.dp, ObsidianBorder, RoundedCornerShape(12.dp)),
        )
      }

      if (message.pcCreatedFiles.isNotEmpty()) {
        FlowRow(
          horizontalArrangement = Arrangement.spacedBy(8.dp),
          verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
          message.pcCreatedFiles.forEach { file ->
            val cachedOnPhone = file.localCachedPath.isNotBlank()
            Column(
              modifier =
                Modifier.clip(RoundedCornerShape(10.dp))
                  .background(AlphaCyan.copy(alpha = 0.12f))
                  .border(1.dp, AlphaCyan.copy(alpha = 0.42f), RoundedCornerShape(10.dp))
                  .padding(horizontal = 10.dp, vertical = 7.dp),
              verticalArrangement = Arrangement.spacedBy(5.dp),
            ) {
              Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
              ) {
                Icon(
                  imageVector = Icons.Rounded.Description,
                  contentDescription = null,
                  tint = AlphaCyan,
                  modifier = Modifier.size(14.dp),
                )
                Text(
                  text = file.fileName,
                  color = TextPrimary,
                  fontSize = 11.5.sp,
                  fontWeight = FontWeight.SemiBold,
                  maxLines = 1,
                  overflow = TextOverflow.Ellipsis,
                )
                if (file.sizeBytes != null && file.sizeBytes > 0L) {
                  val sizeText =
                    when {
                      file.sizeBytes >= 1024L * 1024L ->
                        String.format(java.util.Locale.US, "%.1f MB", file.sizeBytes / (1024.0 * 1024.0))
                      file.sizeBytes >= 1024L -> "${file.sizeBytes / 1024L} KB"
                      else -> "${file.sizeBytes} B"
                    }
                  Text(text = sizeText, color = TextMuted, fontSize = 10.sp)
                }
              }
              Row(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically,
              ) {
                Row(
                  modifier =
                    Modifier.clip(RoundedCornerShape(7.dp))
                      .background(ObsidianCard)
                      .border(1.dp, ObsidianBorder, RoundedCornerShape(7.dp))
                      .clickable { onPcFileAction(file, false) }
                      .padding(horizontal = 8.dp, vertical = 4.dp),
                  verticalAlignment = Alignment.CenterVertically,
                  horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                  Icon(
                    imageVector = Icons.AutoMirrored.Rounded.OpenInNew,
                    contentDescription = null,
                    tint = AlphaCyan,
                    modifier = Modifier.size(12.dp),
                  )
                  Text(
                    text = if (cachedOnPhone || file.fileId.isNotBlank()) "Abrir" else "Traer y abrir",
                    color = TextPrimary,
                    fontSize = 10.5.sp,
                    fontWeight = FontWeight.Medium,
                  )
                }
                Row(
                  modifier =
                    Modifier.clip(RoundedCornerShape(7.dp))
                      .background(AlphaBlue.copy(alpha = 0.2f))
                      .border(1.dp, AlphaBlue.copy(alpha = 0.45f), RoundedCornerShape(7.dp))
                      .clickable { onPcFileAction(file, true) }
                      .padding(horizontal = 8.dp, vertical = 4.dp),
                  verticalAlignment = Alignment.CenterVertically,
                  horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                  Icon(
                    imageVector = Icons.Rounded.Share,
                    contentDescription = null,
                    tint = AlphaCyan,
                    modifier = Modifier.size(12.dp),
                  )
                  Text(
                    text = "Compartir",
                    color = TextPrimary,
                    fontSize = 10.5.sp,
                    fontWeight = FontWeight.Medium,
                  )
                }
              }
            }
          }
        }
      }

      val widgetParsed =
        remember(message.text, isUser) {
          if (isUser) null else MobileWidgetParser.stripAndParse(message.text)
        }
      val visibleBodyText = widgetParsed?.cleanText ?: message.text

      SelectionContainer {
        Text(
          text = if (visibleBodyText.isBlank() && isStreamingMsg) "Escribiendo..." else visibleBodyText,
          color = if (visibleBodyText.isBlank() && isStreamingMsg) TextMuted else TextPrimary,
          style = MaterialTheme.typography.bodyLarge,
        )
      }

      if (widgetParsed != null && widgetParsed.widgets.isNotEmpty()) {
        widgetParsed.widgets.forEach { wSpec ->
          MobileLiveCanvasCard(spec = wSpec)
        }
      }

      if (message.actions.isNotEmpty()) {
        FlowRow(
          horizontalArrangement = Arrangement.spacedBy(6.dp),
          verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
          message.actions.forEach { act ->
            ActionQuickButton(action = act, onClick = { onExecuteAction(act) })
            if (act is MobileActionItem.WhatsAppAction) {
              Row(
                modifier =
                  Modifier.clip(RoundedCornerShape(10.dp))
                    .background(AlphaCyan.copy(alpha = 0.16f))
                    .border(1.dp, AlphaCyan.copy(alpha = 0.55f), RoundedCornerShape(10.dp))
                    .clickable { onSendWhatsAppAuto(act) }
                    .padding(horizontal = 10.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(5.dp),
              ) {
                Icon(Icons.AutoMirrored.Rounded.Send, contentDescription = null, tint = AlphaCyan, modifier = Modifier.size(13.dp))
                Text(text = "Envío auto", color = TextPrimary, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
              }
            }
          }
        }
      }

      if (!isUser && !message.isError && message.text.isNotBlank()) {
        Row(
          horizontalArrangement = Arrangement.spacedBy(10.dp),
          verticalAlignment = Alignment.CenterVertically,
          modifier = Modifier.padding(top = 2.dp),
        ) {
          Row(
            modifier =
              Modifier.clip(RoundedCornerShape(999.dp))
                .background(if (isSpeaking) AlphaIndigo.copy(alpha = 0.28f) else ObsidianCard)
                .clickable(onClick = onToggleSpeak)
                .padding(horizontal = 9.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
          ) {
            Icon(
              imageVector =
                if (isSpeaking) Icons.Rounded.Stop else Icons.AutoMirrored.Rounded.VolumeUp,
              contentDescription = null,
              tint = if (isSpeaking) AlphaBlue else TextMuted,
              modifier = Modifier.size(13.dp),
            )
            Text(
              text = if (isSpeaking) "Detener" else "Escuchar",
              color = if (isSpeaking) AlphaBlue else TextMuted,
              fontSize = 11.sp,
              fontWeight = FontWeight.Medium,
            )
          }

          Row(
            modifier =
              Modifier.clip(RoundedCornerShape(999.dp))
                .background(ObsidianCard)
                .clickable(onClick = onCopy)
                .padding(horizontal = 9.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
          ) {
            Icon(
              imageVector = Icons.Rounded.ContentCopy,
              contentDescription = null,
              tint = TextMuted,
              modifier = Modifier.size(12.dp),
            )
            Text(text = "Copiar", color = TextMuted, fontSize = 11.sp)
          }
        }
      }
    }
  }
}

@Composable
private fun ActionQuickButton(
  action: MobileActionItem,
  onClick: () -> Unit,
) {
  val (label, icon, accent) =
    when (action) {
      is MobileActionItem.CallAction ->
        Triple("Llamar a ${action.contactName.ifBlank { action.phoneNumber }}", Icons.Rounded.Call, AlphaEmerald)
      is MobileActionItem.WhatsAppAction ->
        Triple("Abrir WhatsApp", Icons.AutoMirrored.Rounded.Chat, AlphaEmerald)
      is MobileActionItem.ChainAction ->
        Triple("Cadena (${action.steps.size} pasos): ${action.title}", Icons.Rounded.PlayArrow, AlphaCyan)
      is MobileActionItem.CalendarAction ->
        Triple("Añadir al Calendario", Icons.Rounded.CalendarMonth, AlphaBlue)
      is MobileActionItem.ReminderAction ->
        Triple("Recordatorio: ${action.title}", Icons.Rounded.CalendarMonth, AlphaGold)
      is MobileActionItem.MemorySaveAction ->
        Triple("Guardado en memoria", Icons.Rounded.Psychology, AlphaPurpleSoft)
      is MobileActionItem.PcBridgeAction ->
        Triple(
          when (action.kind) {
            "screen_capture" -> "Ver pantalla del PC"
            "list_files" -> "Ver archivos del PC"
            "open_app" -> "Abrir en el PC"
            else -> "Ejecutar en tu PC"
          },
          Icons.Rounded.DesktopWindows,
          AlphaCyan,
        )
    }

  Row(
    modifier =
      Modifier.clip(RoundedCornerShape(10.dp))
        .background(accent.copy(alpha = 0.16f))
        .border(1.dp, accent.copy(alpha = 0.55f), RoundedCornerShape(10.dp))
        .clickable(onClick = onClick)
        .padding(horizontal = 10.dp, vertical = 6.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(5.dp),
  ) {
    Icon(icon, contentDescription = null, tint = accent, modifier = Modifier.size(14.dp))
    Text(text = label, color = TextPrimary, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
  }
}

@Composable
private fun AttachmentPreviewStrip(
  attachment: PendingAttachment,
  onRemove: () -> Unit,
) {
  val previewBmp =
    remember(attachment.previewBytes) {
      attachment.previewBytes?.let { bytes ->
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
      }
    }
  Row(
    modifier =
      Modifier.fillMaxWidth()
        .widthIn(max = 720.dp)
        .clip(RoundedCornerShape(14.dp))
        .background(ObsidianCard)
        .border(1.dp, ObsidianBorder, RoundedCornerShape(14.dp))
        .padding(horizontal = 10.dp, vertical = 7.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(10.dp),
  ) {
    if (previewBmp != null) {
      Image(
        bitmap = previewBmp,
        contentDescription = "Vista previa",
        contentScale = ContentScale.Crop,
        modifier = Modifier.size(38.dp).clip(RoundedCornerShape(8.dp)),
      )
    } else {
      Icon(Icons.Rounded.Description, contentDescription = null, tint = AlphaGold, modifier = Modifier.size(26.dp))
    }
    Text(
      text = attachment.displayName,
      color = TextSecondary,
      fontSize = 12.sp,
      modifier = Modifier.weight(1f),
      maxLines = 1,
      overflow = TextOverflow.Ellipsis,
    )
    IconButton(onClick = onRemove, modifier = Modifier.size(28.dp)) {
      Icon(Icons.Rounded.Close, contentDescription = "Quitar adjunto", tint = TextMuted, modifier = Modifier.size(16.dp))
    }
  }
}

@Composable
private fun MobileBottomComposer(
  composerText: String,
  pendingAttachment: PendingAttachment?,
  pcOnline: Boolean,
  isSending: Boolean,
  isListening: Boolean,
  isCompactWidth: Boolean,
  horizontalPad: Dp,
  onUpdateComposer: (String) -> Unit,
  onSend: () -> Unit,
  onPickGallery: () -> Unit,
  onTakePhoto: () -> Unit,
  onPickPdf: () -> Unit,
  onRemoveAttachment: () -> Unit,
  onToggleListening: () -> Unit,
  onTicketExpenseToPc: () -> Unit = {},
  onCreatePhotoDossierPdf: () -> Unit = {},
) {
  var showAttachmentMenu by remember { mutableStateOf(false) }
  val canSend = !isSending && (composerText.isNotBlank() || pendingAttachment != null)

  Column(
    modifier =
      Modifier.fillMaxWidth()
        .widthIn(max = 720.dp)
        .padding(horizontal = horizontalPad, vertical = 10.dp),
    verticalArrangement = Arrangement.spacedBy(8.dp),
  ) {
    if (pendingAttachment != null) {
      AttachmentPreviewStrip(attachment = pendingAttachment, onRemove = onRemoveAttachment)
      if (pcOnline) {
        FlowRow(
          horizontalArrangement = Arrangement.spacedBy(6.dp),
          verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
          Row(
            modifier =
              Modifier.clip(RoundedCornerShape(9.dp))
                .background(AlphaEmerald.copy(alpha = 0.16f))
                .border(1.dp, AlphaEmerald.copy(alpha = 0.45f), RoundedCornerShape(9.dp))
                .clickable(enabled = !isSending, onClick = onTicketExpenseToPc)
                .padding(horizontal = 9.dp, vertical = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
          ) {
            Icon(Icons.Rounded.Description, contentDescription = null, tint = AlphaEmerald, modifier = Modifier.size(13.dp))
            Text("Apuntar gasto Excel PC", color = TextPrimary, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
          }
          Row(
            modifier =
              Modifier.clip(RoundedCornerShape(9.dp))
                .background(AlphaPurpleSoft.copy(alpha = 0.16f))
                .border(1.dp, AlphaPurpleSoft.copy(alpha = 0.45f), RoundedCornerShape(9.dp))
                .clickable(enabled = !isSending, onClick = onCreatePhotoDossierPdf)
                .padding(horizontal = 9.dp, vertical = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
          ) {
            Icon(Icons.Rounded.DesktopWindows, contentDescription = null, tint = AlphaPurpleSoft, modifier = Modifier.size(13.dp))
            Text("Crear Dosier PDF PC", color = TextPrimary, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
          }
        }
      }
    }

    Row(
      modifier =
        Modifier.fillMaxWidth()
          .clip(RoundedCornerShape(24.dp))
          .background(ObsidianSurface)
          .border(1.dp, ObsidianBorder, RoundedCornerShape(24.dp))
          .padding(horizontal = 6.dp, vertical = 4.dp),
      verticalAlignment = Alignment.Bottom,
      horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
      Box {
        IconButton(
          onClick = { showAttachmentMenu = true },
          modifier = Modifier.size(if (isCompactWidth) 38.dp else 42.dp),
        ) {
          Icon(
            imageVector = Icons.Rounded.AddPhotoAlternate,
            contentDescription = "Adjuntar foto o PDF",
            tint = AlphaBlue,
            modifier = Modifier.size(21.dp),
          )
        }

        DropdownMenu(
          expanded = showAttachmentMenu,
          onDismissRequest = { showAttachmentMenu = false },
          containerColor = ObsidianCard,
        ) {
          DropdownMenuItem(
            text = { Text("Hacer foto con cámara", color = TextPrimary, fontSize = 13.5.sp) },
            leadingIcon = { Icon(Icons.Rounded.CameraAlt, null, tint = AlphaBlue) },
            onClick = {
              showAttachmentMenu = false
              onTakePhoto()
            },
          )
          DropdownMenuItem(
            text = { Text("Elegir imagen de galería", color = TextPrimary, fontSize = 13.5.sp) },
            leadingIcon = { Icon(Icons.Rounded.PhotoLibrary, null, tint = AlphaPurpleSoft) },
            onClick = {
              showAttachmentMenu = false
              onPickGallery()
            },
          )
          DropdownMenuItem(
            text = { Text("Adjuntar documento PDF", color = TextPrimary, fontSize = 13.5.sp) },
            leadingIcon = { Icon(Icons.Rounded.Description, null, tint = AlphaGold) },
            onClick = {
              showAttachmentMenu = false
              onPickPdf()
            },
          )
        }
      }

      IconButton(
        onClick = onToggleListening,
        modifier =
          Modifier.size(if (isCompactWidth) 38.dp else 42.dp)
            .clip(CircleShape)
            .background(if (isListening) AlphaCoral.copy(alpha = 0.24f) else Color.Transparent),
      ) {
        Icon(
          imageVector = if (isListening) Icons.Rounded.Stop else Icons.Rounded.Mic,
          contentDescription = if (isListening) "Detener dictado" else "Dictar por voz",
          tint = if (isListening) AlphaCoral else TextMuted,
          modifier = Modifier.size(21.dp),
        )
      }

      OutlinedTextField(
        value = composerText,
        onValueChange = onUpdateComposer,
        modifier = Modifier.weight(1f),
        maxLines = 4,
        placeholder = {
          Text(
            text = if (isListening) "Escuchando tu voz..." else "Escribe o dicta a Alpha...",
            color = TextMuted.copy(alpha = 0.72f),
            fontSize = 14.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
          )
        },
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
        keyboardActions = KeyboardActions(onSend = { if (canSend) onSend() }),
        colors =
          OutlinedTextFieldDefaults.colors(
            focusedContainerColor = Color.Transparent,
            unfocusedContainerColor = Color.Transparent,
            focusedBorderColor = Color.Transparent,
            unfocusedBorderColor = Color.Transparent,
            focusedTextColor = TextPrimary,
            unfocusedTextColor = TextPrimary,
            cursorColor = AlphaViolet,
          ),
      )

      Box(
        modifier =
          Modifier.padding(bottom = 2.dp, end = 2.dp)
            .size(if (isCompactWidth) 38.dp else 42.dp)
            .clip(CircleShape)
            .background(
              if (canSend) Brush.linearGradient(listOf(AlphaIndigo, AlphaViolet))
              else Brush.linearGradient(listOf(ObsidianCard, ObsidianCard)),
            )
            .clickable(enabled = canSend, onClick = onSend),
        contentAlignment = Alignment.Center,
      ) {
        Icon(
          imageVector = Icons.AutoMirrored.Rounded.Send,
          contentDescription = "Enviar",
          tint = if (canSend) TextPrimary else TextMuted.copy(alpha = 0.5f),
          modifier = Modifier.size(18.dp),
        )
      }
    }
  }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PendingPcApprovalCard(
  approval: PcRemoteApproval,
  horizontalPad: Dp,
  onDecision: (String) -> Unit,
) {
  Column(
    modifier =
      Modifier.fillMaxWidth()
        .widthIn(max = 720.dp)
        .padding(horizontal = horizontalPad, vertical = 6.dp)
        .clip(RoundedCornerShape(16.dp))
        .background(ObsidianElevated)
        .border(1.dp, AlphaGold.copy(alpha = 0.7f), RoundedCornerShape(16.dp))
        .padding(14.dp),
    verticalArrangement = Arrangement.spacedBy(8.dp),
  ) {
    Row(
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      Icon(
        imageVector = Icons.Rounded.Shield,
        contentDescription = null,
        tint = AlphaGold,
        modifier = Modifier.size(18.dp),
      )
      Column(modifier = Modifier.weight(1f)) {
        Text(
          text = "Confirmación requerida en tu PC",
          color = TextPrimary,
          fontSize = 13.5.sp,
          fontWeight = FontWeight.Bold,
        )
        Text(
          text = approval.toolName,
          color = AlphaCyan,
          fontFamily = FontFamily.Monospace,
          fontSize = 11.sp,
        )
      }
    }

    Text(
      text = approval.summary,
      color = TextSecondary,
      fontSize = 12.5.sp,
    )

    if (!approval.riskReason.isNullOrBlank()) {
      Text(
        text = approval.riskReason,
        color = AlphaGold,
        fontSize = 11.5.sp,
      )
    }

    FlowRow(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.spacedBy(8.dp),
      verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      Button(
        onClick = { onDecision("allow_once") },
        shape = RoundedCornerShape(10.dp),
        colors = ButtonDefaults.buttonColors(containerColor = AlphaEmerald),
      ) {
        Text("Permitir 1 vez", color = TextPrimary, fontSize = 12.sp, fontWeight = FontWeight.Bold)
      }
      if (approval.allowSession) {
        OutlinedButton(
          onClick = { onDecision("allow_session") },
          shape = RoundedCornerShape(10.dp),
          border = androidx.compose.foundation.BorderStroke(1.dp, AlphaCyan.copy(alpha = 0.65f)),
        ) {
          Text("Permitir sesión", color = AlphaCyan, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
        }
      }
      OutlinedButton(
        onClick = { onDecision("deny") },
        shape = RoundedCornerShape(10.dp),
        border = androidx.compose.foundation.BorderStroke(1.dp, AlphaCoral.copy(alpha = 0.7f)),
      ) {
        Text("Denegar", color = AlphaCoral, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
      }
    }
  }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PcRemoteSheet(
  pcStatus: PcBridgeStatus,
  pcBusy: Boolean,
  statusBusy: Boolean,
  statusNote: String?,
  pendingApproval: PcRemoteApproval?,
  onDismiss: () -> Unit,
  onRefresh: () -> Unit,
  onSendCommand: (String, String) -> Unit,
  onRespondApproval: (String) -> Unit,
  onFetchWorkspaceFile: (PcRemoteFile, Boolean) -> Unit = { _, _ -> },
) {
  var customPrompt by remember { mutableStateOf("") }
  val canExecute = pcStatus.pcOnline && pcStatus.remoteEnabled && !pcBusy

  Box(
    modifier =
      Modifier.fillMaxSize()
        .background(ObsidianVoid.copy(alpha = 0.96f))
        .statusBarsPadding()
        .navigationBarsPadding(),
  ) {
    Column(
      modifier =
        Modifier.fillMaxSize()
          .widthIn(max = 720.dp)
          .align(Alignment.TopCenter)
          .padding(horizontal = 16.dp, vertical = 12.dp),
      verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
      Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
      ) {
        Row(
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(10.dp),
          modifier = Modifier.weight(1f),
        ) {
          Box(
            modifier =
              Modifier.size(36.dp)
                .clip(CircleShape)
                .background(if (canExecute) AlphaCyan.copy(alpha = 0.18f) else ObsidianCard)
                .border(1.dp, if (canExecute) AlphaCyan else ObsidianBorder, CircleShape),
            contentAlignment = Alignment.Center,
          ) {
            Icon(
              imageVector = Icons.Rounded.DesktopWindows,
              contentDescription = null,
              tint = if (canExecute) AlphaCyan else TextMuted,
              modifier = Modifier.size(19.dp),
            )
          }
          Column {
            Text(
              text = "PC Remoto · Puente en Vivo",
              color = TextPrimary,
              fontSize = 15.5.sp,
              fontWeight = FontWeight.Bold,
            )
            val statusSubtitle =
              when {
                !pcStatus.pcOnline -> "PC desconectado · abre Alpha en Windows"
                !pcStatus.remoteEnabled -> "Puente remoto apagado en Ajustes de Alpha PC"
                else ->
                  "${pcStatus.pcHostname.ifBlank { "Windows PC" }} · Conectado"
              }
            Text(
              text = statusSubtitle,
              color = if (pcStatus.pcOnline && pcStatus.remoteEnabled) AlphaEmerald else TextMuted,
              fontSize = 12.sp,
            )
          }
        }

        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
          IconButton(
            onClick = onRefresh,
            enabled = !statusBusy,
            modifier =
              Modifier.size(36.dp)
                .clip(CircleShape)
                .background(ObsidianCard)
                .border(1.dp, ObsidianBorder, CircleShape),
          ) {
            if (statusBusy) {
              CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = AlphaCyan)
            } else {
              Icon(
                imageVector = Icons.Rounded.Refresh,
                contentDescription = "Actualizar estado del PC",
                tint = AlphaCyan,
                modifier = Modifier.size(18.dp),
              )
            }
          }
          IconButton(
            onClick = onDismiss,
            modifier =
              Modifier.size(36.dp)
                .clip(CircleShape)
                .background(ObsidianCard)
                .border(1.dp, ObsidianBorder, CircleShape),
          ) {
            Icon(Icons.Rounded.Close, contentDescription = "Cerrar panel PC", tint = TextPrimary, modifier = Modifier.size(18.dp))
          }
        }
      }

      Column(
        modifier =
          Modifier.weight(1f)
            .fillMaxWidth()
            .verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(12.dp),
      ) {
        if (!statusNote.isNullOrBlank()) {
          Row(
            modifier =
              Modifier.fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(AlphaCyan.copy(alpha = 0.12f))
                .border(1.dp, AlphaCyan.copy(alpha = 0.4f), RoundedCornerShape(12.dp))
                .padding(10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
          ) {
            Icon(Icons.Rounded.CheckCircle, contentDescription = null, tint = AlphaCyan, modifier = Modifier.size(16.dp))
            Text(text = statusNote, color = TextPrimary, fontSize = 12.sp, modifier = Modifier.weight(1f))
          }
        }

        if (pendingApproval != null) {
          PendingPcApprovalCard(
            approval = pendingApproval,
            horizontalPad = 0.dp,
            onDecision = onRespondApproval,
          )
        }

        // Acciones rápidas directas al PC
        Column(
          modifier =
            Modifier.fillMaxWidth()
              .clip(RoundedCornerShape(14.dp))
              .background(ObsidianCard)
              .border(1.dp, ObsidianBorder, RoundedCornerShape(14.dp))
              .padding(12.dp),
          verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
          Text(
            text = "Acciones rápidas en tu PC",
            color = TextPrimary,
            fontSize = 13.sp,
            fontWeight = FontWeight.Bold,
          )
          FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
          ) {
            val dispatchQuick: (String, String) -> Unit = { p, k ->
              onDismiss()
              onSendCommand(p, k)
            }
            OutlinedButton(
              enabled = canExecute,
              onClick = {
                dispatchQuick(
                  "Captura mi pantalla actual del PC y dime qué hay abierto.",
                  "screen_capture",
                )
              },
              shape = RoundedCornerShape(10.dp),
              border = androidx.compose.foundation.BorderStroke(1.dp, AlphaCyan.copy(alpha = 0.55f)),
            ) {
              Icon(Icons.Rounded.ScreenshotMonitor, contentDescription = null, tint = AlphaCyan, modifier = Modifier.size(15.dp))
              Spacer(modifier = Modifier.size(6.dp))
              Text("Ver pantalla PC", color = TextPrimary, fontSize = 12.sp)
            }

            OutlinedButton(
              enabled = canExecute,
              onClick = {
                dispatchQuick(
                  "Lista los archivos y carpetas principales del workspace de mi PC.",
                  "list_files",
                )
              },
              shape = RoundedCornerShape(10.dp),
              border = androidx.compose.foundation.BorderStroke(1.dp, AlphaBlue.copy(alpha = 0.55f)),
            ) {
              Icon(Icons.Rounded.FolderOpen, contentDescription = null, tint = AlphaBlue, modifier = Modifier.size(15.dp))
              Spacer(modifier = Modifier.size(6.dp))
              Text("Listar archivos", color = TextPrimary, fontSize = 12.sp)
            }

            OutlinedButton(
              enabled = canExecute,
              onClick = {
                dispatchQuick(
                  "Resume qué ventanas y programas están abiertos ahora mismo en mi PC.",
                  "list_windows",
                )
              },
              shape = RoundedCornerShape(10.dp),
              border = androidx.compose.foundation.BorderStroke(1.dp, AlphaPurpleSoft.copy(alpha = 0.55f)),
            ) {
              Icon(Icons.Rounded.Terminal, contentDescription = null, tint = AlphaPurpleSoft, modifier = Modifier.size(15.dp))
              Spacer(modifier = Modifier.size(6.dp))
              Text("Ventanas activas", color = TextPrimary, fontSize = 12.sp)
            }
          }

          Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
          ) {
            OutlinedTextField(
              value = customPrompt,
              onValueChange = { customPrompt = it },
              enabled = canExecute,
              placeholder = {
                Text(
                  text = "Pide algo directo al PC (ej: resume el informe, crea nota...)",
                  color = TextMuted,
                  fontSize = 12.sp,
                )
              },
              singleLine = false,
              maxLines = 3,
              modifier = Modifier.weight(1f),
              colors =
                OutlinedTextFieldDefaults.colors(
                  focusedBorderColor = AlphaCyan,
                  unfocusedBorderColor = ObsidianBorder,
                  focusedTextColor = TextPrimary,
                  unfocusedTextColor = TextPrimary,
                ),
            )
            Button(
              enabled = canExecute && customPrompt.isNotBlank(),
              onClick = {
                val cmd = customPrompt.trim()
                customPrompt = ""
                onDismiss()
                onSendCommand(cmd, "chat_task")
              },
              shape = RoundedCornerShape(10.dp),
              colors = ButtonDefaults.buttonColors(containerColor = AlphaIndigo),
            ) {
              Icon(Icons.AutoMirrored.Rounded.Send, contentDescription = "Enviar al PC", tint = TextPrimary, modifier = Modifier.size(17.dp))
            }
          }
        }

        // Contexto vivo del workspace
        Column(
          modifier =
            Modifier.fillMaxWidth()
              .clip(RoundedCornerShape(14.dp))
              .background(ObsidianCard)
              .border(1.dp, ObsidianBorder, RoundedCornerShape(14.dp))
              .padding(12.dp),
          verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
          Text(
            text = "Workspace en Windows (${pcStatus.workspaceFilesCount} elementos)",
            color = TextPrimary,
            fontSize = 13.sp,
            fontWeight = FontWeight.Bold,
          )
          if (pcStatus.workspacePath.isNotBlank()) {
            Text(
              text = pcStatus.workspacePath,
              color = AlphaCyan,
              fontFamily = FontFamily.Monospace,
              fontSize = 11.sp,
            )
          }
          var fileSearchQuery by remember { mutableStateOf("") }
          Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
          ) {
            OutlinedTextField(
              value = fileSearchQuery,
              onValueChange = { fileSearchQuery = it },
              enabled = canExecute,
              singleLine = true,
              placeholder = {
                Text(
                  text = "Buscar PDF o archivo en tu PC...",
                  color = TextMuted,
                  fontSize = 11.5.sp,
                )
              },
              leadingIcon = {
                Icon(Icons.Rounded.Search, contentDescription = null, tint = AlphaCyan, modifier = Modifier.size(16.dp))
              },
              keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
              keyboardActions =
                KeyboardActions(
                  onSearch = {
                    val q = fileSearchQuery.trim()
                    if (canExecute && q.isNotBlank()) {
                      fileSearchQuery = ""
                      onDismiss()
                      onSendCommand(
                        "Busca '$q' en mi workspace, Documentos, Escritorio o Descargas y dime las rutas encontradas (o envíamelo con send_file_to_mobile si te lo pedí).",
                        "chat_task",
                      )
                    }
                  },
                ),
              modifier = Modifier.weight(1f),
              colors =
                OutlinedTextFieldDefaults.colors(
                  focusedBorderColor = AlphaCyan,
                  unfocusedBorderColor = ObsidianBorder,
                  focusedTextColor = TextPrimary,
                  unfocusedTextColor = TextPrimary,
                ),
            )
            OutlinedButton(
              enabled = canExecute && fileSearchQuery.isNotBlank(),
              onClick = {
                val q = fileSearchQuery.trim()
                fileSearchQuery = ""
                onDismiss()
                onSendCommand(
                  "Busca '$q' en mi workspace, Documentos, Escritorio o Descargas y dime las rutas encontradas (o envíamelo con send_file_to_mobile si te lo pedí).",
                  "chat_task",
                )
              },
              shape = RoundedCornerShape(10.dp),
              border = androidx.compose.foundation.BorderStroke(1.dp, AlphaCyan.copy(alpha = 0.55f)),
            ) {
              Text("Buscar", color = AlphaCyan, fontSize = 11.5.sp)
            }
          }
          val trimmedSearch = fileSearchQuery.trim()
          val visibleFiles =
            if (trimmedSearch.isBlank()) pcStatus.recentFiles.take(12)
            else pcStatus.recentFiles.filter { it.relPath.contains(trimmedSearch, ignoreCase = true) }.take(12)
          if (pcStatus.recentFiles.isEmpty()) {
            Text(
              text = "Sin archivos indexados aún. Pulsa Actualizar cuando Alpha PC esté abierto.",
              color = TextMuted,
              fontSize = 12.sp,
            )
          } else if (visibleFiles.isEmpty()) {
            Text(
              text = "No aparece en recientes. Pulsa Buscar para buscar «$trimmedSearch» en todo el PC.",
              color = TextMuted,
              fontSize = 12.sp,
            )
          } else {
            visibleFiles.forEach { file ->
              Row(
                modifier =
                  Modifier.fillMaxWidth()
                    .clip(RoundedCornerShape(8.dp))
                    .background(ObsidianElevated)
                    .clickable(enabled = canExecute) {
                      onDismiss()
                      onSendCommand("Abre o resume el contenido de ${file.relPath} de mi workspace del PC.", "chat_task")
                    }
                    .padding(horizontal = 10.dp, vertical = 7.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
              ) {
                Row(
                  verticalAlignment = Alignment.CenterVertically,
                  horizontalArrangement = Arrangement.spacedBy(7.dp),
                  modifier = Modifier.weight(1f),
                ) {
                  Icon(
                    imageVector = if (file.isDir) Icons.Rounded.FolderOpen else Icons.Rounded.Description,
                    contentDescription = null,
                    tint = if (file.isDir) AlphaGold else AlphaBlue,
                    modifier = Modifier.size(15.dp),
                  )
                  Text(
                    text = file.relPath,
                    color = TextPrimary,
                    fontFamily = FontFamily.Monospace,
                    fontSize = 11.5.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                  )
                }
                if (!file.isDir) {
                  Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                  ) {
                    if (file.sizeBytes != null) {
                      Text(
                        text = if (file.sizeBytes >= 1024L) "${file.sizeBytes / 1024L} KB" else "${file.sizeBytes} B",
                        color = TextMuted,
                        fontSize = 10.5.sp,
                      )
                    }
                    Box(
                      modifier =
                        Modifier.clip(RoundedCornerShape(6.dp))
                          .background(ObsidianCard)
                          .border(1.dp, ObsidianBorder, RoundedCornerShape(6.dp))
                          .clickable(enabled = canExecute) {
                            onDismiss()
                            onFetchWorkspaceFile(file, false)
                          }
                          .padding(5.dp),
                    ) {
                      Icon(
                        imageVector = Icons.AutoMirrored.Rounded.OpenInNew,
                        contentDescription = "Abrir en móvil",
                        tint = AlphaCyan,
                        modifier = Modifier.size(13.dp),
                      )
                    }
                    Box(
                      modifier =
                        Modifier.clip(RoundedCornerShape(6.dp))
                          .background(AlphaBlue.copy(alpha = 0.22f))
                          .border(1.dp, AlphaBlue.copy(alpha = 0.45f), RoundedCornerShape(6.dp))
                          .clickable(enabled = canExecute) {
                            onDismiss()
                            onFetchWorkspaceFile(file, true)
                          }
                          .padding(5.dp),
                    ) {
                      Icon(
                        imageVector = Icons.Rounded.Share,
                        contentDescription = "Compartir desde PC",
                        tint = AlphaCyan,
                        modifier = Modifier.size(13.dp),
                      )
                    }
                  }
                }
              }
            }
          }
        }

        // Ventanas activas
        if (pcStatus.activeWindows.isNotEmpty()) {
          Column(
            modifier =
              Modifier.fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(ObsidianCard)
                .border(1.dp, ObsidianBorder, RoundedCornerShape(14.dp))
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
          ) {
            Text(
              text = "Ventanas abiertas en PC",
              color = TextPrimary,
              fontSize = 13.sp,
              fontWeight = FontWeight.Bold,
            )
            FlowRow(
              horizontalArrangement = Arrangement.spacedBy(6.dp),
              verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
              pcStatus.activeWindows.take(10).forEach { winTitle ->
                Box(
                  modifier =
                    Modifier.clip(RoundedCornerShape(8.dp))
                      .background(ObsidianElevated)
                      .border(1.dp, ObsidianBorderSoft, RoundedCornerShape(8.dp))
                      .padding(horizontal = 8.dp, vertical = 5.dp),
                ) {
                  Text(
                    text = winTitle,
                    color = TextSecondary,
                    fontSize = 11.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                  )
                }
              }
            }
          }
        }

        // Chats recientes del PC
        if (pcStatus.recentChats.isNotEmpty()) {
          Column(
            modifier =
              Modifier.fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(ObsidianCard)
                .border(1.dp, ObsidianBorder, RoundedCornerShape(14.dp))
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
          ) {
            Text(
              text = "Chats recientes en PC",
              color = TextPrimary,
              fontSize = 13.sp,
              fontWeight = FontWeight.Bold,
            )
            pcStatus.recentChats.take(6).forEach { chat ->
              Column(
                modifier =
                  Modifier.fillMaxWidth()
                    .clip(RoundedCornerShape(8.dp))
                    .background(ObsidianElevated)
                    .clickable(enabled = canExecute) {
                      onDismiss()
                      onSendCommand("Resume mi conversación del PC titulada '${chat.title}'.", "chat_task")
                    }
                    .padding(10.dp),
                verticalArrangement = Arrangement.spacedBy(3.dp),
              ) {
                Text(
                  text = chat.title.ifBlank { "Chat sin título" },
                  color = AlphaPurpleSoft,
                  fontSize = 12.sp,
                  fontWeight = FontWeight.SemiBold,
                  maxLines = 1,
                  overflow = TextOverflow.Ellipsis,
                )
                if (chat.summary.isNotBlank()) {
                  Text(
                    text = chat.summary,
                    color = TextSecondary,
                    fontSize = 11.5.sp,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                  )
                }
              }
            }
          }
        }
      }
    }
  }
}

@Composable
private fun MeetingsBriefingModalSheet(
  uiState: AlphaUiState,
  onDismiss: () -> Unit,
  onSelectTab: (Int) -> Unit,
  onUpdateMeetingTitle: (String) -> Unit,
  onUpdateMeetingDraftNote: (String) -> Unit,
  onAddMeetingNote: (String) -> Unit,
  onRemoveMeetingNote: (Int) -> Unit,
  onDictateMeetingNote: () -> Unit,
  onClearMeetingSession: () -> Unit,
  onFinalizeMeeting: (Boolean) -> Unit,
  onToggleBriefingSpeakAloud: (Boolean) -> Unit,
  onUpdateBriefingTime: (String) -> Unit,
  onRunDailyBriefing: (Boolean) -> Unit,
) {
  val pcOnline = uiState.pcBridgeStatus.pcOnline && uiState.pcBridgeStatus.remoteEnabled
  var exportToPcWord by remember(pcOnline) { mutableStateOf(pcOnline) }

  Box(
    modifier =
      Modifier.fillMaxSize()
        .background(Color(0xF507070E))
        .clickable(enabled = false) {}
        .padding(horizontal = 16.dp, vertical = 14.dp),
  ) {
    Column(
      modifier = Modifier.fillMaxSize().widthIn(max = 560.dp).align(Alignment.TopCenter),
      verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
      Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
      ) {
        Row(
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
          Icon(
            imageVector = if (uiState.meetingsSheetTab == 0) Icons.Rounded.Groups else Icons.Rounded.WbSunny,
            contentDescription = null,
            tint = if (uiState.meetingsSheetTab == 0) AlphaCoral else AlphaGold,
            modifier = Modifier.size(22.dp),
          )
          Text(
            text = "Reuniones y Resumen del día",
            color = TextPrimary,
            fontSize = 17.sp,
            fontWeight = FontWeight.Bold,
          )
        }
        IconButton(onClick = onDismiss) {
          Icon(Icons.Rounded.Close, contentDescription = "Cerrar", tint = TextMuted)
        }
      }

      Row(
        modifier =
          Modifier.fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(ObsidianSurface)
            .border(1.dp, ObsidianBorder, RoundedCornerShape(14.dp))
            .padding(4.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
      ) {
        val selectReunion = uiState.meetingsSheetTab == 0
        Box(
          modifier =
            Modifier.weight(1f)
              .clip(RoundedCornerShape(10.dp))
              .background(if (selectReunion) AlphaIndigo.copy(alpha = 0.28f) else Color.Transparent)
              .border(
                1.dp,
                if (selectReunion) AlphaIndigo.copy(alpha = 0.65f) else Color.Transparent,
                RoundedCornerShape(10.dp),
              )
              .clickable { onSelectTab(0) }
              .padding(vertical = 9.dp),
          contentAlignment = Alignment.Center,
        ) {
          Text(
            text = "Modo Reunión",
            color = if (selectReunion) TextPrimary else TextMuted,
            fontSize = 12.5.sp,
            fontWeight = FontWeight.Bold,
          )
        }
        val selectBriefing = uiState.meetingsSheetTab == 1
        Box(
          modifier =
            Modifier.weight(1f)
              .clip(RoundedCornerShape(10.dp))
              .background(if (selectBriefing) AlphaGold.copy(alpha = 0.20f) else Color.Transparent)
              .border(
                1.dp,
                if (selectBriefing) AlphaGold.copy(alpha = 0.55f) else Color.Transparent,
                RoundedCornerShape(10.dp),
              )
              .clickable { onSelectTab(1) }
              .padding(vertical = 9.dp),
          contentAlignment = Alignment.Center,
        ) {
          Text(
            text = "Resumen del día",
            color = if (selectBriefing) TextPrimary else TextMuted,
            fontSize = 12.5.sp,
            fontWeight = FontWeight.Bold,
          )
        }
      }

      Column(
        modifier = Modifier.weight(1f).verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(12.dp),
      ) {
        if (uiState.meetingsSheetTab == 0) {
          OutlinedTextField(
            value = uiState.activeMeetingTitle,
            onValueChange = onUpdateMeetingTitle,
            modifier = Modifier.fillMaxWidth(),
            label = { Text("Título de la reunión (opcional)", color = TextMuted, fontSize = 12.sp) },
            singleLine = true,
            colors =
              OutlinedTextFieldDefaults.colors(
                focusedTextColor = TextPrimary,
                unfocusedTextColor = TextPrimary,
                focusedBorderColor = AlphaPurpleSoft,
                unfocusedBorderColor = ObsidianBorder,
              ),
          )

          OutlinedTextField(
            value = uiState.meetingDraftNote,
            onValueChange = onUpdateMeetingDraftNote,
            modifier = Modifier.fillMaxWidth(),
            label = { Text("Anota o dicta un punto, acuerdo o tarea...", color = TextMuted, fontSize = 12.sp) },
            minLines = 2,
            maxLines = 4,
            colors =
              OutlinedTextFieldDefaults.colors(
                focusedTextColor = TextPrimary,
                unfocusedTextColor = TextPrimary,
                focusedBorderColor = AlphaCyan,
                unfocusedBorderColor = ObsidianBorder,
              ),
          )

          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
          ) {
            OutlinedButton(
              onClick = onDictateMeetingNote,
              modifier = Modifier.weight(1f),
              shape = RoundedCornerShape(12.dp),
              border =
                androidx.compose.foundation.BorderStroke(
                  1.dp,
                  if (uiState.meetingVoiceCapturing) AlphaCoral else AlphaCyan.copy(alpha = 0.6f),
                ),
            ) {
              Icon(
                imageVector = Icons.Rounded.Mic,
                contentDescription = null,
                tint = if (uiState.meetingVoiceCapturing) AlphaCoral else AlphaCyan,
                modifier = Modifier.size(16.dp),
              )
              Spacer(modifier = Modifier.size(6.dp))
              Text(
                text = if (uiState.meetingVoiceCapturing) "Escuchando..." else "Dictar punto",
                color = TextPrimary,
                fontSize = 12.sp,
              )
            }

            Button(
              onClick = { onAddMeetingNote(uiState.meetingDraftNote) },
              enabled = uiState.meetingDraftNote.isNotBlank(),
              modifier = Modifier.weight(1f),
              shape = RoundedCornerShape(12.dp),
              colors = ButtonDefaults.buttonColors(containerColor = AlphaIndigo),
            ) {
              Icon(Icons.Rounded.Add, contentDescription = null, modifier = Modifier.size(16.dp))
              Spacer(modifier = Modifier.size(6.dp))
              Text("Apuntar", color = TextPrimary, fontSize = 12.sp)
            }
          }

          if (uiState.meetingNotes.isNotEmpty()) {
            Column(
              modifier =
                Modifier.fillMaxWidth()
                  .clip(RoundedCornerShape(14.dp))
                  .background(ObsidianCard)
                  .border(1.dp, ObsidianBorder, RoundedCornerShape(14.dp))
                  .padding(12.dp),
              verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
              Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
              ) {
                Text(
                  text = "Notas capturadas (${uiState.meetingNotes.size})",
                  color = TextPrimary,
                  fontSize = 13.sp,
                  fontWeight = FontWeight.Bold,
                )
                Text(
                  text = "Limpiar",
                  color = AlphaCoral,
                  fontSize = 11.5.sp,
                  modifier = Modifier.clickable(onClick = onClearMeetingSession),
                )
              }
              uiState.meetingNotes.forEachIndexed { idx, line ->
                Row(
                  modifier =
                    Modifier.fillMaxWidth()
                      .clip(RoundedCornerShape(10.dp))
                      .background(ObsidianElevated)
                      .padding(horizontal = 10.dp, vertical = 7.dp),
                  verticalAlignment = Alignment.CenterVertically,
                  horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                  Text(
                    text = line,
                    color = TextSecondary,
                    fontSize = 12.sp,
                    modifier = Modifier.weight(1f),
                  )
                  IconButton(onClick = { onRemoveMeetingNote(idx) }, modifier = Modifier.size(28.dp)) {
                    Icon(Icons.Rounded.Delete, contentDescription = "Quitar nota", tint = TextMuted, modifier = Modifier.size(15.dp))
                  }
                }
              }
            }
          }

          if (pcOnline) {
            Row(
              modifier =
                Modifier.fillMaxWidth()
                  .clip(RoundedCornerShape(14.dp))
                  .background(ObsidianCard)
                  .border(1.dp, ObsidianBorder, RoundedCornerShape(14.dp))
                  .padding(horizontal = 12.dp, vertical = 8.dp),
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.SpaceBetween,
            ) {
              Column(modifier = Modifier.weight(1f)) {
                Text("Guardar acta Word/PDF en mi PC", color = TextPrimary, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
                Text(
                  "Exporta también a Reuniones/ vía PC Bridge",
                  color = TextMuted,
                  fontSize = 11.sp,
                )
              }
              Switch(
                checked = exportToPcWord,
                onCheckedChange = { exportToPcWord = it },
                colors = SwitchDefaults.colors(checkedThumbColor = TextPrimary, checkedTrackColor = AlphaCyan),
              )
            }
          }

          Button(
            onClick = { onFinalizeMeeting(exportToPcWord) },
            enabled = uiState.meetingNotes.isNotEmpty() || uiState.meetingDraftNote.isNotBlank(),
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(14.dp),
            colors = ButtonDefaults.buttonColors(containerColor = AlphaEmerald),
          ) {
            Icon(Icons.Rounded.CheckCircle, contentDescription = null, tint = ObsidianVoid, modifier = Modifier.size(18.dp))
            Spacer(modifier = Modifier.size(8.dp))
            Text(
              text = "Finalizar y generar resumen + tareas",
              color = ObsidianVoid,
              fontWeight = FontWeight.Bold,
              fontSize = 13.sp,
            )
          }
        } else {
          Column(
            modifier =
              Modifier.fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(ObsidianCard)
                .border(1.dp, ObsidianBorder, RoundedCornerShape(14.dp))
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
          ) {
            Text(
              text = "Resumen Matinal Inteligente",
              color = TextPrimary,
              fontSize = 14.sp,
              fontWeight = FontWeight.Bold,
            )
            Text(
              text =
                if (pcOnline)
                  "Tu PC está conectado: Alpha recopilará Google Calendar, Gmail sin leer, Notion y recordatorios en tu resumen del día."
                else
                  "Modo bolsillo: Alpha usará tus recuerdos compartidos y prioridades del día, y lo leerá en voz alta (~30s).",
              color = TextSecondary,
              fontSize = 12.sp,
              lineHeight = 17.sp,
            )

            OutlinedTextField(
              value = uiState.dailyBriefingTimeHHmm,
              onValueChange = onUpdateBriefingTime,
              modifier = Modifier.fillMaxWidth(),
              label = { Text("Hora preferida de rutina diaria (HH:mm)", color = TextMuted, fontSize = 12.sp) },
              singleLine = true,
              colors =
                OutlinedTextFieldDefaults.colors(
                  focusedTextColor = TextPrimary,
                  unfocusedTextColor = TextPrimary,
                  focusedBorderColor = AlphaGold,
                  unfocusedBorderColor = ObsidianBorder,
                ),
            )

            Row(
              modifier = Modifier.fillMaxWidth(),
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.SpaceBetween,
            ) {
              Text("Leer resumen en voz alta", color = TextPrimary, fontSize = 13.sp, fontWeight = FontWeight.Medium)
              Switch(
                checked = uiState.dailyBriefingSpeakAloud,
                onCheckedChange = onToggleBriefingSpeakAloud,
                colors = SwitchDefaults.colors(checkedThumbColor = TextPrimary, checkedTrackColor = AlphaGold),
              )
            }

            Button(
              onClick = { onRunDailyBriefing(uiState.dailyBriefingSpeakAloud) },
              modifier = Modifier.fillMaxWidth(),
              shape = RoundedCornerShape(14.dp),
              colors = ButtonDefaults.buttonColors(containerColor = AlphaGold),
            ) {
              Icon(Icons.Rounded.PlayArrow, contentDescription = null, tint = ObsidianVoid, modifier = Modifier.size(18.dp))
              Spacer(modifier = Modifier.size(6.dp))
              Text(
                text = "Generar resumen ahora",
                color = ObsidianVoid,
                fontWeight = FontWeight.Bold,
                fontSize = 13.sp,
              )
            }
          }
        }
      }
    }
  }
}

@Composable
private fun EasyModeMobileStage(
  modifier: Modifier = Modifier,
  uiState: AlphaUiState,
  voiceStageState: VoiceStageState,
  isListeningVoice: Boolean,
  speakingMessageId: String?,
  onToggleListening: () -> Unit,
  onSendMessage: (String?) -> Unit,
  onUpdateComposer: (String) -> Unit,
  onToggleSpeakMessage: (ChatMessage) -> Unit,
  onExitEasyMode: () -> Unit,
) {
  val scrollState = rememberScrollState()
  val lastReply = uiState.messages.lastOrNull { it.role == MessageRole.ASSISTANT && it.text.isNotBlank() }

  Column(
    modifier =
      modifier
        .padding(horizontal = 16.dp, vertical = 8.dp)
        .verticalScroll(scrollState),
    verticalArrangement = Arrangement.spacedBy(14.dp),
  ) {
    Row(
      modifier =
        Modifier.fillMaxWidth()
          .clip(RoundedCornerShape(18.dp))
          .background(AlphaEmerald.copy(alpha = 0.16f))
          .border(1.5.dp, AlphaEmerald.copy(alpha = 0.65f), RoundedCornerShape(18.dp))
          .padding(horizontal = 16.dp, vertical = 14.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.SpaceBetween,
    ) {
      Column(modifier = Modifier.weight(1f).padding(end = 10.dp)) {
        Text(
          text = "Modo Sencillo activo",
          color = TextPrimary,
          fontSize = 19.sp,
          fontWeight = FontWeight.ExtraBold,
        )
        Text(
          text = "Letras grandes y botones claros",
          color = TextSecondary,
          fontSize = 13.5.sp,
        )
      }
      OutlinedButton(
        onClick = onExitEasyMode,
        shape = RoundedCornerShape(12.dp),
        border = androidx.compose.foundation.BorderStroke(1.5.dp, ObsidianBorder),
      ) {
        Text("Salir", color = TextPrimary, fontSize = 14.sp, fontWeight = FontWeight.Bold)
      }
    }

    Button(
      onClick = onToggleListening,
      modifier = Modifier.fillMaxWidth().height(72.dp),
      shape = RoundedCornerShape(20.dp),
      colors =
        ButtonDefaults.buttonColors(
          containerColor = if (isListeningVoice) AlphaCoral else AlphaIndigo,
        ),
    ) {
      Icon(
        imageVector = if (isListeningVoice) Icons.Rounded.Stop else Icons.Rounded.Mic,
        contentDescription = null,
        tint = TextPrimary,
        modifier = Modifier.size(28.dp),
      )
      Spacer(modifier = Modifier.width(12.dp))
      val stateHint =
        when (voiceStageState) {
          VoiceStageState.LISTENING -> "Escuchando"
          VoiceStageState.THINKING -> "Pensando"
          VoiceStageState.SPEAKING -> "Hablando"
          VoiceStageState.PAUSED_CALL -> "En llamada"
          VoiceStageState.IDLE -> "Listo"
        }
      Text(
        text =
          if (isListeningVoice) "Dejar de escuchar ($stateHint)"
          else "Hablar con Alpha ahora",
        color = TextPrimary,
        fontSize = 18.sp,
        fontWeight = FontWeight.Bold,
      )
    }

    Row(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
      Button(
        onClick = { if (lastReply != null) onToggleSpeakMessage(lastReply) },
        enabled = lastReply != null,
        modifier = Modifier.weight(1f).height(64.dp),
        shape = RoundedCornerShape(18.dp),
        colors = ButtonDefaults.buttonColors(containerColor = ObsidianCard),
      ) {
        Icon(
          imageVector = Icons.AutoMirrored.Rounded.VolumeUp,
          contentDescription = null,
          tint = AlphaCyan,
          modifier = Modifier.size(22.dp),
        )
        Spacer(modifier = Modifier.width(8.dp))
        Text("Escuchar", color = TextPrimary, fontSize = 15.5.sp, fontWeight = FontWeight.Bold)
      }

      Button(
        onClick = { onSendMessage("Dime en palabras muy sencillas qué tengo hoy pendiente.") },
        enabled = !uiState.isSending,
        modifier = Modifier.weight(1f).height(64.dp),
        shape = RoundedCornerShape(18.dp),
        colors = ButtonDefaults.buttonColors(containerColor = ObsidianCard),
      ) {
        Icon(
          imageVector = Icons.Rounded.Psychology,
          contentDescription = null,
          tint = AlphaGold,
          modifier = Modifier.size(22.dp),
        )
        Spacer(modifier = Modifier.width(8.dp))
        Text("Mi día", color = TextPrimary, fontSize = 15.5.sp, fontWeight = FontWeight.Bold)
      }
    }

    Button(
      onClick = { onSendMessage("Quiero hacer una llamada de teléfono, pregúntame a quién.") },
      enabled = !uiState.isSending,
      modifier = Modifier.fillMaxWidth().height(60.dp),
      shape = RoundedCornerShape(18.dp),
      colors = ButtonDefaults.buttonColors(containerColor = ObsidianElevated),
    ) {
      Icon(Icons.Rounded.Call, contentDescription = null, tint = AlphaEmerald, modifier = Modifier.size(22.dp))
      Spacer(modifier = Modifier.width(10.dp))
      Text("Hacer una llamada", color = TextPrimary, fontSize = 16.sp, fontWeight = FontWeight.Bold)
    }

    Column(
      modifier =
        Modifier.fillMaxWidth()
          .clip(RoundedCornerShape(20.dp))
          .background(ObsidianCard)
          .border(1.dp, ObsidianBorder, RoundedCornerShape(20.dp))
          .padding(16.dp),
      verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
      Text(
        text = "Última conversación",
        color = AlphaCyan,
        fontSize = 14.sp,
        fontWeight = FontWeight.Bold,
      )
      val recent = uiState.messages.takeLast(4)
      if (recent.isEmpty()) {
        Text(
          text = "Pulsa «Hablar con Alpha ahora» o escribe abajo con letras grandes.",
          color = TextSecondary,
          fontSize = 16.sp,
          lineHeight = 23.sp,
        )
      } else {
        recent.forEach { msg ->
          val isAssistant = msg.role == MessageRole.ASSISTANT
          Column(
            modifier =
              Modifier.fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(if (isAssistant) ObsidianElevated else AlphaIndigo.copy(alpha = 0.24f))
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
          ) {
            Row(
              modifier = Modifier.fillMaxWidth(),
              horizontalArrangement = Arrangement.SpaceBetween,
              verticalAlignment = Alignment.CenterVertically,
            ) {
              Text(
                text = if (isAssistant) "Alpha:" else "Tú:",
                color = if (isAssistant) AlphaCyan else AlphaGold,
                fontSize = 13.5.sp,
                fontWeight = FontWeight.ExtraBold,
              )
              if (isAssistant && msg.text.isNotBlank()) {
                OutlinedButton(
                  onClick = { onToggleSpeakMessage(msg) },
                  shape = RoundedCornerShape(10.dp),
                  contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                ) {
                  Text(
                    text = if (speakingMessageId == msg.id) "Parar" else "Escuchar",
                    color = TextPrimary,
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.Bold,
                  )
                }
              }
            }
            Text(
              text = msg.text,
              color = TextPrimary,
              fontSize = 16.5.sp,
              lineHeight = 24.sp,
            )
          }
        }
      }
    }

    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
      OutlinedTextField(
        value = uiState.composerText,
        onValueChange = onUpdateComposer,
        modifier = Modifier.fillMaxWidth(),
        placeholder = { Text("Escribe aquí con letra grande...", color = TextMuted, fontSize = 16.sp) },
        textStyle = MaterialTheme.typography.bodyLarge.copy(color = TextPrimary, fontSize = 17.sp),
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
        keyboardActions = KeyboardActions(onSend = { onSendMessage(null) }),
        colors =
          OutlinedTextFieldDefaults.colors(
            focusedTextColor = TextPrimary,
            unfocusedTextColor = TextPrimary,
            focusedBorderColor = AlphaCyan,
            unfocusedBorderColor = ObsidianBorder,
          ),
      )
      Button(
        onClick = { onSendMessage(null) },
        enabled = uiState.composerText.isNotBlank() && !uiState.isSending,
        modifier = Modifier.fillMaxWidth().height(56.dp),
        shape = RoundedCornerShape(16.dp),
        colors = ButtonDefaults.buttonColors(containerColor = AlphaEmerald),
      ) {
        Icon(Icons.AutoMirrored.Rounded.Send, contentDescription = null, tint = ObsidianVoid, modifier = Modifier.size(20.dp))
        Spacer(modifier = Modifier.width(8.dp))
        Text("Enviar", color = ObsidianVoid, fontSize = 17.sp, fontWeight = FontWeight.ExtraBold)
      }
    }
  }
}

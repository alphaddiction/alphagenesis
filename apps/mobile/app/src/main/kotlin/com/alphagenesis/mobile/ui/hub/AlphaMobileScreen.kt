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
import androidx.compose.material.icons.automirrored.rounded.Send
import androidx.compose.material.icons.automirrored.rounded.VolumeOff
import androidx.compose.material.icons.automirrored.rounded.VolumeUp
import androidx.compose.material.icons.rounded.AddPhotoAlternate
import androidx.compose.material.icons.rounded.CameraAlt
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.Image
import androidx.compose.material.icons.rounded.Mic
import androidx.compose.material.icons.rounded.PhotoLibrary
import androidx.compose.material.icons.rounded.Stop
import androidx.compose.material.icons.rounded.Tune
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.alphagenesis.mobile.core.ChatMessage
import com.alphagenesis.mobile.core.MessageRole
import com.alphagenesis.mobile.core.PendingImageAttachment
import com.alphagenesis.mobile.ui.AlphaUiState
import com.alphagenesis.mobile.ui.components.AlphaOrbHologram
import com.alphagenesis.mobile.ui.components.SmallAlphaAvatar
import com.alphagenesis.mobile.ui.theme.AlphaBlue
import com.alphagenesis.mobile.ui.theme.AlphaCoral
import com.alphagenesis.mobile.ui.theme.AlphaCoralContainer
import com.alphagenesis.mobile.ui.theme.AlphaEmerald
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

@Composable
fun AlphaMobileScreen(
  uiState: AlphaUiState,
  speakingMessageId: String?,
  isListeningVoice: Boolean,
  onUpdateComposer: (String) -> Unit,
  onSendMessage: (String?) -> Unit,
  onPickGallery: () -> Unit,
  onTakePhoto: () -> Unit,
  onRemoveAttachment: () -> Unit,
  onToggleListening: () -> Unit,
  onToggleAutoSpeak: () -> Unit,
  onToggleSpeakMessage: (ChatMessage) -> Unit,
  onDismissBanners: () -> Unit,
  onOpenControls: () -> Unit,
  onDismissControls: () -> Unit,
  onRefreshPlan: () -> Unit,
  onUpdateVoicePrefs: ((com.alphagenesis.mobile.core.VoicePreferences) -> com.alphagenesis.mobile.core.VoicePreferences) -> Unit,
  onSetTelemetryEnabled: (Boolean) -> Unit,
  onClearChat: () -> Unit,
  onUnlinkDeviceOnly: () -> Unit,
  onEmergencyRevokeToken: () -> Unit,
) {
  val listState = rememberLazyListState()
  @Suppress("DEPRECATION")
  val clipboard = LocalClipboardManager.current

  LaunchedEffect(uiState.messages.size, uiState.isSending) {
    if (uiState.messages.isNotEmpty()) {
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
    val maxBubbleWidth = (maxWidth * 0.84f).coerceAtMost(520.dp)

    Column(
      modifier = Modifier.fillMaxSize(),
      horizontalAlignment = Alignment.CenterHorizontally,
    ) {
      MobileTopBar(
        uiState = uiState,
        isCompactWidth = isCompactWidth,
        isSpeaking = speakingMessageId != null,
        onToggleAutoSpeak = onToggleAutoSpeak,
        onOpenControls = onOpenControls,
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
          IconButton(
            onClick = onDismissBanners,
            modifier = Modifier.size(28.dp),
          ) {
            Icon(
              imageVector = Icons.Rounded.Close,
              contentDescription = "Cerrar aviso",
              tint = TextSecondary,
              modifier = Modifier.size(16.dp),
            )
          }
        }
      }

      Box(
        modifier = Modifier.weight(1f).fillMaxWidth().widthIn(max = 720.dp),
        contentAlignment = Alignment.Center,
      ) {
        if (uiState.messages.isEmpty()) {
          MobileEmptyStage(
            username = uiState.session.username,
            isCompactWidth = isCompactWidth,
            isLandscapeShort = isLandscapeShort,
            isEnergized = uiState.isSending || isListeningVoice,
            onQuickPrompt = { promptText -> onSendMessage(promptText) },
            onQuickPhotoPrompt = onTakePhoto,
          )
        } else {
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
                onToggleSpeak = { onToggleSpeakMessage(msg) },
                onCopy = { clipboard.setText(AnnotatedString(msg.text)) },
              )
            }

            if (uiState.isSending) {
              item(key = "thinking") {
                ThinkingBubble()
              }
            }
          }
        }
      }

      MobileBottomComposer(
        composerText = uiState.composerText,
        pendingAttachment = uiState.pendingAttachment,
        isSending = uiState.isSending,
        isListening = isListeningVoice,
        isCompactWidth = isCompactWidth,
        horizontalPad = horizontalPad,
        onUpdateComposer = onUpdateComposer,
        onSend = { onSendMessage(null) },
        onPickGallery = onPickGallery,
        onTakePhoto = onTakePhoto,
        onRemoveAttachment = onRemoveAttachment,
        onToggleListening = onToggleListening,
      )
    }

    if (uiState.showControlSheet) {
      ControlSheet(
        session = uiState.session,
        emergencyBusy = uiState.emergencyBusy,
        onDismiss = onDismissControls,
        onRefreshPlan = onRefreshPlan,
        onUpdateVoicePrefs = onUpdateVoicePrefs,
        onSetTelemetryEnabled = onSetTelemetryEnabled,
        onClearChat = onClearChat,
        onUnlinkDeviceOnly = onUnlinkDeviceOnly,
        onEmergencyRevokeToken = onEmergencyRevokeToken,
      )
    }
  }
}

@Composable
private fun MobileTopBar(
  uiState: AlphaUiState,
  isCompactWidth: Boolean,
  isSpeaking: Boolean,
  onToggleAutoSpeak: () -> Unit,
  onOpenControls: () -> Unit,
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

  Row(
    modifier =
      Modifier.fillMaxWidth()
        .widthIn(max = 720.dp)
        .padding(horizontal = if (isCompactWidth) 12.dp else 16.dp, vertical = 10.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.SpaceBetween,
  ) {
    Row(
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(10.dp),
      modifier = Modifier.weight(1f),
    ) {
      SmallAlphaAvatar(size = if (isCompactWidth) 30.dp else 34.dp)
      Text(
        text = "ALPHA",
        color = TextPrimary,
        fontFamily = FontFamily.Monospace,
        fontWeight = FontWeight.ExtraBold,
        fontSize = if (isCompactWidth) 14.sp else 15.sp,
        letterSpacing = 2.6.sp,
      )

      Row(
        modifier =
          Modifier.clip(RoundedCornerShape(999.dp))
            .background(ObsidianCard)
            .border(1.dp, ObsidianBorder, RoundedCornerShape(999.dp))
            .clickable(onClick = onOpenControls)
            .padding(horizontal = 9.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
      ) {
        Box(
          modifier =
            Modifier.size(6.dp)
              .clip(CircleShape)
              .background(AlphaEmerald),
        )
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

    Row(
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
      val autoSpeakOn = uiState.session.voicePrefs.speakReplies
      IconButton(
        onClick = onToggleAutoSpeak,
        modifier = Modifier.size(38.dp),
      ) {
        Icon(
          imageVector =
            if (autoSpeakOn || isSpeaking) Icons.AutoMirrored.Rounded.VolumeUp
            else Icons.AutoMirrored.Rounded.VolumeOff,
          contentDescription = if (autoSpeakOn) "Silenciar voz de Alpha" else "Activar voz automática",
          tint = if (autoSpeakOn || isSpeaking) AlphaBlue else TextMuted,
          modifier = Modifier.size(21.dp),
        )
      }

      IconButton(
        onClick = onOpenControls,
        modifier =
          Modifier.size(38.dp)
            .clip(CircleShape)
            .background(ObsidianCard)
            .border(1.dp, ObsidianBorder, CircleShape),
      ) {
        Icon(
          imageVector = Icons.Rounded.Tune,
          contentDescription = "Ajustes y control",
          tint = TextPrimary,
          modifier = Modifier.size(19.dp),
        )
      }
    }
  }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MobileEmptyStage(
  username: String,
  isCompactWidth: Boolean,
  isLandscapeShort: Boolean,
  isEnergized: Boolean,
  onQuickPrompt: (String) -> Unit,
  onQuickPhotoPrompt: () -> Unit,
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
        stageSize = if (isCompactWidth) 136.dp else 166.dp,
        showRipples = true,
        isEnergized = isEnergized,
      )
      Spacer(modifier = Modifier.height(14.dp))
    }

    Text(
      text = "Hola, $firstName",
      style = MaterialTheme.typography.headlineMedium,
      fontSize = if (isCompactWidth) 20.sp else 22.sp,
      textAlign = TextAlign.Center,
    )
    Spacer(modifier = Modifier.height(6.dp))
    Text(
      text = "Tu asistente de bolsillo por voz, texto o cámara. Pregunta directo o haz una foto a cualquier nota o ticket.",
      style = MaterialTheme.typography.bodyMedium,
      color = TextMuted,
      textAlign = TextAlign.Center,
      modifier = Modifier.widthIn(max = 380.dp),
    )

    Spacer(modifier = Modifier.height(18.dp))

    FlowRow(
      horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
      verticalArrangement = Arrangement.spacedBy(8.dp),
      modifier = Modifier.fillMaxWidth().widthIn(max = 460.dp),
    ) {
      PocketActionChip(
        label = "Resumir foto o recibo",
        onClick = onQuickPhotoPrompt,
      )
      PocketActionChip(
        label = "Redactar WhatsApp rápido",
        onClick = { onQuickPrompt("Ayúdame a redactar un mensaje breve y amable para avisar de un cambio de hora.") },
      )
      PocketActionChip(
        label = "Organizar mi tarde",
        onClick = { onQuickPrompt("Ayúdame a ordenar 3 prioridades rápidas para aprovechar bien la tarde.") },
      )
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
    Text(
      text = label,
      color = TextSecondary,
      fontSize = 12.5.sp,
      fontWeight = FontWeight.Medium,
    )
  }
}

@Composable
private fun MessageBubbleRow(
  message: ChatMessage,
  maxBubbleWidth: Dp,
  isSpeaking: Boolean,
  onToggleSpeak: () -> Unit,
  onCopy: () -> Unit,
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
              message.isError -> AlphaCoralContainer
              isUser -> ObsidianElevated
              else -> ObsidianSurface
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
        Text(
          text = "· ${message.timestampLabel}",
          color = TextMuted,
          fontSize = 11.sp,
        )
      }

      if (!message.attachedImageName.isNullOrBlank()) {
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
            text = message.attachedImageName,
            color = TextSecondary,
            fontSize = 11.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
          )
        }
      }

      SelectionContainer {
        Text(
          text = message.text,
          color = TextPrimary,
          style = MaterialTheme.typography.bodyLarge,
        )
      }

      if (!isUser && !message.isError) {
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
            Text(
              text = "Copiar",
              color = TextMuted,
              fontSize = 11.sp,
            )
          }
        }
      }
    }
  }
}

@Composable
private fun ThinkingBubble() {
  Row(
    modifier =
      Modifier.clip(RoundedCornerShape(16.dp))
        .background(ObsidianSurface)
        .border(1.dp, ObsidianBorder, RoundedCornerShape(16.dp))
        .padding(horizontal = 14.dp, vertical = 10.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(8.dp),
  ) {
    SmallAlphaAvatar(size = 20.dp)
    Text(
      text = "Alpha está pensando...",
      color = TextMuted,
      fontSize = 12.5.sp,
    )
  }
}

@Composable
private fun MobileBottomComposer(
  composerText: String,
  pendingAttachment: PendingImageAttachment?,
  isSending: Boolean,
  isListening: Boolean,
  isCompactWidth: Boolean,
  horizontalPad: Dp,
  onUpdateComposer: (String) -> Unit,
  onSend: () -> Unit,
  onPickGallery: () -> Unit,
  onTakePhoto: () -> Unit,
  onRemoveAttachment: () -> Unit,
  onToggleListening: () -> Unit,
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
      val previewBmp =
        remember(pendingAttachment.previewBytes) {
          BitmapFactory.decodeByteArray(
            pendingAttachment.previewBytes,
            0,
            pendingAttachment.previewBytes.size,
          )?.asImageBitmap()
        }
      Row(
        modifier =
          Modifier.clip(RoundedCornerShape(14.dp))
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
        }
        Text(
          text = pendingAttachment.displayName,
          color = TextSecondary,
          fontSize = 12.sp,
          modifier = Modifier.weight(1f),
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
        )
        IconButton(onClick = onRemoveAttachment, modifier = Modifier.size(28.dp)) {
          Icon(
            imageVector = Icons.Rounded.Close,
            contentDescription = "Quitar foto",
            tint = TextMuted,
            modifier = Modifier.size(16.dp),
          )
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
            contentDescription = "Adjuntar foto o cámara",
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
            leadingIcon = {
              Icon(Icons.Rounded.CameraAlt, contentDescription = null, tint = AlphaBlue)
            },
            onClick = {
              showAttachmentMenu = false
              onTakePhoto()
            },
          )
          DropdownMenuItem(
            text = { Text("Elegir imagen de galería", color = TextPrimary, fontSize = 13.5.sp) },
            leadingIcon = {
              Icon(Icons.Rounded.PhotoLibrary, contentDescription = null, tint = AlphaPurpleSoft)
            },
            onClick = {
              showAttachmentMenu = false
              onPickGallery()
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

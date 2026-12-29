package com.alphagenesis.mobile.ui.hub

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.BatteryChargingFull
import androidx.compose.material.icons.rounded.Delete
import androidx.compose.material.icons.rounded.DeleteSweep
import androidx.compose.material.icons.rounded.PhoneAndroid
import androidx.compose.material.icons.rounded.Psychology
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Shield
import androidx.compose.material.icons.rounded.SystemUpdateAlt
import androidx.compose.material.icons.rounded.WarningAmber
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.alphagenesis.mobile.core.AlphaPlanCatalog
import com.alphagenesis.mobile.core.ResponseStyle
import com.alphagenesis.mobile.core.SessionConfig
import com.alphagenesis.mobile.core.SharedMemoryItem
import com.alphagenesis.mobile.core.VoicePreferences
import com.alphagenesis.mobile.ui.theme.AlphaCoral
import com.alphagenesis.mobile.ui.theme.AlphaCoralContainer
import com.alphagenesis.mobile.ui.theme.AlphaCyan
import com.alphagenesis.mobile.ui.theme.AlphaEmerald
import com.alphagenesis.mobile.ui.theme.AlphaGold
import com.alphagenesis.mobile.ui.theme.AlphaIndigo
import com.alphagenesis.mobile.ui.theme.AlphaPurpleSoft
import com.alphagenesis.mobile.ui.theme.AlphaViolet
import com.alphagenesis.mobile.ui.theme.ObsidianBorder
import com.alphagenesis.mobile.ui.theme.ObsidianCard
import com.alphagenesis.mobile.ui.theme.ObsidianElevated
import com.alphagenesis.mobile.ui.theme.ObsidianSurface
import com.alphagenesis.mobile.ui.theme.TextMuted
import com.alphagenesis.mobile.ui.theme.TextPrimary
import com.alphagenesis.mobile.ui.theme.TextSecondary
import com.alphagenesis.mobile.update.ReleaseUpdateInfo

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ControlSheet(
  session: SessionConfig,
  currentAppVersion: String,
  availableUpdate: ReleaseUpdateInfo?,
  updateBusy: Boolean,
  updateDownloadProgress: Int?,
  updateStatusMessage: String?,
  sharedMemories: List<SharedMemoryItem>,
  sharedMemoryBusy: Boolean,
  isBatteryOptimizationExempt: Boolean,
  emergencyBusy: Boolean,
  biometricHardwareAvailable: Boolean,
  onDismiss: () -> Unit,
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
  onClearChat: () -> Unit,
  onUnlinkDeviceOnly: () -> Unit,
  onEmergencyRevokeToken: () -> Unit,
) {
  val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
  var selectedTab by remember { mutableIntStateOf(0) }
  var confirmKillAction by remember { mutableStateOf<String?>(null) }
  var showMemoriesDialog by remember { mutableStateOf(false) }

  val plan = session.planSnapshot
  val showAdvancedSettings = plan?.isEnterpriseOrCore() == true
  val devicesSummary =
    when {
      plan == null -> "Pendiente"
      plan.maxDevices == null -> "${plan.devicesUsed} / Ilimitados"
      else -> "${plan.devicesUsed} / ${plan.maxDevices} dispositivos"
    }
  val quotaSummary =
    when {
      plan == null -> "-"
      plan.unlimited -> "Sin límite diario"
      plan.remainingToday != null && plan.dailyLimit != null ->
        "${plan.remainingToday} de ${plan.dailyLimit} disponibles hoy"
      else -> "Cuota activa"
    }

  ModalBottomSheet(
    onDismissRequest = onDismiss,
    sheetState = sheetState,
    containerColor = ObsidianSurface,
    contentColor = TextPrimary,
  ) {
    Column(
      modifier =
        Modifier.fillMaxWidth()
          .verticalScroll(rememberScrollState())
          .navigationBarsPadding()
          .padding(horizontal = 18.dp, vertical = 8.dp),
      verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
      Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
      ) {
        Column(modifier = Modifier.weight(1f)) {
          Text(
            text = "Ajustes y Control de Alpha",
            fontSize = 18.sp,
            fontWeight = FontWeight.Bold,
            color = TextPrimary,
          )
          Text(
            text =
              if (showAdvancedSettings) "Modo completo (Empresa) · Todos los controles visibles"
              else "Modo esencial (${plan?.planName ?: "Seed / Pulse"}) · Ajustes simplificados",
            fontSize = 11.sp,
            color = if (showAdvancedSettings) AlphaCyan else AlphaPurpleSoft,
          )
        }
      }

      // Selector limpio por pestañas para evitar listas eternas
      Row(
        modifier =
          Modifier.fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(ObsidianCard)
            .border(1.dp, ObsidianBorder, RoundedCornerShape(14.dp))
            .padding(4.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
      ) {
        listOf("Esencial", "Móvil y App", "Ayuda y Plan").forEachIndexed { idx, tabLabel ->
          val active = selectedTab == idx
          Column(
            modifier =
              Modifier.weight(1f)
                .clip(RoundedCornerShape(10.dp))
                .background(if (active) AlphaIndigo.copy(alpha = 0.28f) else ObsidianCard)
                .border(
                  1.dp,
                  if (active) AlphaViolet.copy(alpha = 0.7f) else ObsidianCard,
                  RoundedCornerShape(10.dp),
                )
                .clickable { selectedTab = idx }
                .padding(vertical = 8.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
          ) {
            Text(
              text = tabLabel,
              color = if (active) TextPrimary else TextMuted,
              fontSize = 12.sp,
              fontWeight = if (active) FontWeight.Bold else FontWeight.Medium,
            )
          }
        }
      }

      if (selectedTab == 0) {
        // 1. Cuenta y Plan
        SheetSectionCard(title = "CUENTA Y DISPOSITIVO") {
        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.SpaceBetween,
          verticalAlignment = Alignment.CenterVertically,
        ) {
          Column(modifier = Modifier.weight(1f)) {
            Text(
              text = "${session.username.ifBlank { "Usuario" }} · ${plan?.planName ?: "Alpha"}",
              color = TextPrimary,
              fontWeight = FontWeight.SemiBold,
              fontSize = 14.5.sp,
            )
            Text(text = quotaSummary, color = TextMuted, fontSize = 12.sp)
          }
          IconButton(onClick = onRefreshPlan) {
            Icon(
              imageVector = Icons.Rounded.Refresh,
              contentDescription = "Actualizar licencia",
              tint = AlphaPurpleSoft,
            )
          }
        }

        Row(
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
          Icon(
            imageVector = Icons.Rounded.PhoneAndroid,
            contentDescription = null,
            tint = TextMuted,
            modifier = Modifier.size(15.dp),
          )
          Text(
            text = "$devicesSummary · ID ${session.deviceId.take(14)}",
            color = TextSecondary,
            fontFamily = FontFamily.Monospace,
            fontSize = 11.5.sp,
          )
        }

        OutlinedButton(
          onClick = { confirmKillAction = "device" },
          modifier = Modifier.fillMaxWidth(),
          shape = RoundedCornerShape(12.dp),
          border = androidx.compose.foundation.BorderStroke(1.dp, ObsidianBorder),
        ) {
          Text("Desvincular este teléfono", color = TextSecondary, fontSize = 13.sp)
        }
      }

      // 2. Voz esencial (Seed y Pulse) + Opciones técnicas (solo Empresa/Core)
      SheetSectionCard(title = "VOZ Y RESPUESTAS") {
        SheetToggleRow(
          title = "Conversación continua (manos libres)",
          subtitle = "Vuelve a abrir el micrófono cuando Alpha termina de hablar",
          checked = session.voicePrefs.continuousLoop,
          onCheckedChange = { checked -> onUpdateVoicePrefs { it.copy(continuousLoop = checked) } },
        )
        SheetToggleRow(
          title = "Leer respuestas en voz alta también en Chat",
          subtitle = "En Modo Voz siempre habla; esto activa voz al escribir",
          checked = session.voicePrefs.speakReplies,
          onCheckedChange = { checked -> onUpdateVoicePrefs { it.copy(speakReplies = checked) } },
        )
        SheetToggleRow(
          title = "Hablar recordatorios en voz alta",
          subtitle = "Al saltar un aviso te avisa por voz (en silencio solo con auriculares o Bluetooth)",
          checked = session.voicePrefs.speakRemindersAloud,
          onCheckedChange = { checked -> onUpdateVoicePrefs { it.copy(speakRemindersAloud = checked) } },
        )
        SheetToggleRow(
          title = "Dictado Alta Precisión",
          subtitle = "Entiende mejor nombres propios, español y términos técnicos",
          checked = session.voicePrefs.highPrecisionCloudStt,
          onCheckedChange = { checked -> onUpdateVoicePrefs { it.copy(highPrecisionCloudStt = checked) } },
        )
        SheetToggleRow(
          title = "Modo Sencillo (Letra grande y botones claros)",
          subtitle = "Pantalla ultra limpia para mayores o lectura rápida sin complicaciones",
          checked = session.voicePrefs.easyModeEnabled,
          onCheckedChange = { checked -> onUpdateVoicePrefs { it.copy(easyModeEnabled = checked) } },
        )

        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
          Text(
            text = "Velocidad de voz",
            color = TextPrimary,
            fontSize = 13.5.sp,
            fontWeight = FontWeight.Medium,
          )
          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
          ) {
            StylePillButton(
              label = "0.9x Calma",
              selected = session.voicePrefs.speechRate < 0.98f,
              onClick = { onUpdateVoicePrefs { it.copy(speechRate = 0.9f) } },
              modifier = Modifier.weight(1f),
            )
            StylePillButton(
              label = "1.05x Natural",
              selected = session.voicePrefs.speechRate in 0.98f..1.15f,
              onClick = { onUpdateVoicePrefs { it.copy(speechRate = 1.05f) } },
              modifier = Modifier.weight(1f),
            )
            StylePillButton(
              label = "1.25x Ágil",
              selected = session.voicePrefs.speechRate > 1.15f,
              onClick = { onUpdateVoicePrefs { it.copy(speechRate = 1.25f) } },
              modifier = Modifier.weight(1f),
            )
          }
        }

        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
          Text(
            text = "Extensión de respuestas",
            color = TextPrimary,
            fontSize = 13.5.sp,
            fontWeight = FontWeight.Medium,
          )
          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
          ) {
            StylePillButton(
              label = "Adaptativa (corta)",
              selected = session.voicePrefs.responseStyle == ResponseStyle.ADAPTIVE,
              onClick = { onUpdateVoicePrefs { it.copy(responseStyle = ResponseStyle.ADAPTIVE) } },
              modifier = Modifier.weight(1f),
            )
            StylePillButton(
              label = "Detallada",
              selected = session.voicePrefs.responseStyle == ResponseStyle.DETAILED,
              onClick = { onUpdateVoicePrefs { it.copy(responseStyle = ResponseStyle.DETAILED) } },
              modifier = Modifier.weight(1f),
            )
          }
        }

        if (plan?.supportsCloudHdTts() == true) {
          SheetToggleRow(
            title = "Voz HD Alpha en la Nube",
            subtitle = "Voz más natural (añade ~1-2s; si falla usa voz local)",
            checked = session.voicePrefs.useCloudHdVoice,
            onCheckedChange = { checked -> onUpdateVoicePrefs { it.copy(useCloudHdVoice = checked) } },
          )
          if (session.voicePrefs.useCloudHdVoice && showAdvancedSettings) {
            Row(
              modifier = Modifier.fillMaxWidth(),
              horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
              listOf("Aoede", "Kore", "Puck", "Fenrir").forEach { voiceName ->
                StylePillButton(
                  label = voiceName,
                  selected = session.voicePrefs.cloudHdVoiceName == voiceName,
                  onClick = { onUpdateVoicePrefs { it.copy(cloudHdVoiceName = voiceName) } },
                  modifier = Modifier.weight(1f),
                )
              }
            }
          }
        }
      }

      if (showAdvancedSettings) {
        SheetSectionCard(title = "AJUSTES AVANZADOS DE VOZ (EMPRESA)") {
          SheetToggleRow(
            title = "Subtítulo discreto en Modo Voz",
            subtitle = "Muestra las últimas líneas bajo el orbe al hablar",
            checked = session.voicePrefs.showLiveSubtitles,
            onCheckedChange = { checked -> onUpdateVoicePrefs { it.copy(showLiveSubtitles = checked) } },
          )
          SheetToggleRow(
            title = "Omitir texto entre paréntesis en voz",
            subtitle = "Solo al leer en alto; en texto se ve completo",
            checked = session.voicePrefs.omitParentheses,
            onCheckedChange = { checked -> onUpdateVoicePrefs { it.copy(omitParentheses = checked) } },
          )
          Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
              text = "Pausa para pensar antes de enviar",
              color = TextPrimary,
              fontSize = 13.5.sp,
              fontWeight = FontWeight.Medium,
            )
            Row(
              modifier = Modifier.fillMaxWidth(),
              horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
              StylePillButton(
                label = "1.8s Rápida",
                selected = session.voicePrefs.pauseToleranceMs < 2400L,
                onClick = { onUpdateVoicePrefs { it.copy(pauseToleranceMs = 1800L) } },
                modifier = Modifier.weight(1f),
              )
              StylePillButton(
                label = "3.3s Natural",
                selected = session.voicePrefs.pauseToleranceMs in 2400L..3900L,
                onClick = { onUpdateVoicePrefs { it.copy(pauseToleranceMs = 3300L) } },
                modifier = Modifier.weight(1f),
              )
              StylePillButton(
                label = "4.5s Larga",
                selected = session.voicePrefs.pauseToleranceMs > 3900L,
                onClick = { onUpdateVoicePrefs { it.copy(pauseToleranceMs = 4500L) } },
                modifier = Modifier.weight(1f),
              )
            }
          }
        }
      }
      } else if (selectedTab == 1) {

      // 3. Segundo Plano, Dual-SIM, Recuerdos y Privacidad esencial
      SheetSectionCard(title = "MÓVIL, DUAL-SIM Y PRIVACIDAD") {
        SheetToggleRow(
          title = "Escucha en segundo plano",
          subtitle = "Sigue escuchando aunque salgas al menú del móvil (pausable desde la notificación)",
          checked = session.voicePrefs.backgroundListeningConsent,
          onCheckedChange = onToggleBackgroundConsent,
        )
        if (session.voicePrefs.backgroundListeningConsent) {
          SheetToggleRow(
            title = "Responder solo al decir \"Alpha\"",
            subtitle = "Recomendado para evitar envíos accidentales cuando Alpha está minimizada",
            checked = session.voicePrefs.wakeWordInBackground,
            onCheckedChange = { checked ->
              onUpdateVoicePrefs { it.copy(wakeWordInBackground = checked) }
            },
          )
        }
        if (session.voicePrefs.backgroundListeningConsent || !isBatteryOptimizationExempt) {
          Row(
            modifier =
              Modifier.fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(ObsidianElevated)
                .border(
                  1.dp,
                  if (isBatteryOptimizationExempt) AlphaEmerald.copy(alpha = 0.4f) else AlphaGold.copy(alpha = 0.45f),
                  RoundedCornerShape(12.dp),
                )
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
          ) {
            Icon(
              imageVector = Icons.Rounded.BatteryChargingFull,
              contentDescription = null,
              tint = if (isBatteryOptimizationExempt) AlphaEmerald else AlphaGold,
              modifier = Modifier.size(18.dp),
            )
            Column(modifier = Modifier.weight(1f)) {
              Text(
                text =
                  if (isBatteryOptimizationExempt) "Batería móvil: Sin restricciones"
                  else "Ahorro de batería activo",
                color = TextPrimary,
                fontSize = 12.5.sp,
                fontWeight = FontWeight.SemiBold,
              )
              Text(
                text =
                  if (isBatteryOptimizationExempt) "Android no dormirá la escucha en segundo plano."
                  else "El sistema puede cortar el micro al apagar la pantalla.",
                color = TextMuted,
                fontSize = 11.sp,
              )
            }
            if (!isBatteryOptimizationExempt) {
              TextButton(onClick = onRequestBatteryOptimization) {
                Text("Permitir", color = AlphaCyan, fontSize = 12.sp, fontWeight = FontWeight.Bold)
              }
            }
          }
        }
        SheetToggleRow(
          title = "Llamadas y detección Dual-SIM",
          subtitle = "Activa agenda, tarjetas SIM y confirmación por voz",
          checked = session.voicePrefs.callsModuleEnabled,
          onCheckedChange = onToggleCallsConsent,
        )
        if (session.voicePrefs.callsModuleEnabled) {
          SheetToggleRow(
            title = "Marcar automático a contactos guardados",
            subtitle = "Contactos de tu agenda llaman directo; números sueltos piden confirmación",
            checked = session.voicePrefs.autoDialSavedContacts,
            onCheckedChange = { checked ->
              onUpdateVoicePrefs { it.copy(autoDialSavedContacts = checked) }
            },
          )
          SheetToggleRow(
            title = "Cápsula tras llamada (15s)",
            subtitle = "Al colgar muestra un toque para dictar acuerdos y pasarlos a Agenda o PC",
            checked = session.voicePrefs.postCallCapsuleEnabled,
            onCheckedChange = { checked ->
              onUpdateVoicePrefs { it.copy(postCallCapsuleEnabled = checked) }
            },
          )
        }
        SheetToggleRow(
          title = "Modo Coche (botones grandes)",
          subtitle = "Agranda los controles de voz y lectura rápida al desplazarte",
          checked = session.voicePrefs.drivingModeEnabled,
          onCheckedChange = { checked ->
            onUpdateVoicePrefs { it.copy(drivingModeEnabled = checked, speakReplies = if (checked) true else it.speakReplies) }
          },
        )
        SheetToggleRow(
          title = "Envío automático WhatsApp (Accesibilidad)",
          subtitle = "Opcional para uso personal: tras pulsar Confirmar, Alpha pulsa Enviar en WhatsApp",
          checked = session.voicePrefs.autoSendWhatsAppAccessibility,
          onCheckedChange = { checked ->
            onUpdateVoicePrefs { it.copy(autoSendWhatsAppAccessibility = checked) }
          },
        )
        SheetToggleRow(
          title = "Memoria compartida PC ↔ Móvil",
          subtitle = "Recuerda tus preferencias y datos entre el ordenador y este teléfono",
          checked = session.voicePrefs.sharedMemorySyncEnabled,
          onCheckedChange = { checked ->
            onUpdateVoicePrefs { it.copy(sharedMemorySyncEnabled = checked) }
          },
        )
        if (session.voicePrefs.sharedMemorySyncEnabled) {
          OutlinedButton(
            onClick = {
              onSyncSharedMemories()
              showMemoriesDialog = true
            },
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(12.dp),
            border = androidx.compose.foundation.BorderStroke(1.dp, ObsidianBorder),
          ) {
            Icon(
              imageVector = Icons.Rounded.Psychology,
              contentDescription = null,
              tint = AlphaPurpleSoft,
              modifier = Modifier.size(16.dp),
            )
            Spacer(modifier = Modifier.size(6.dp))
            Text(
              text =
                if (sharedMemoryBusy) "Sincronizando recuerdos..."
                else "Gestionar recuerdos (${sharedMemories.size})",
              color = TextPrimary,
              fontSize = 12.5.sp,
            )
          }
        }
        if (biometricHardwareAvailable) {
          SheetToggleRow(
            title = "Bloqueo biométrico al abrir",
            subtitle = "Pide tu huella o rostro al iniciar Alpha en este móvil",
            checked = session.voicePrefs.biometricLockEnabled,
            onCheckedChange = { checked ->
              onUpdateVoicePrefs { it.copy(biometricLockEnabled = checked) }
            },
          )
        }

        OutlinedButton(
          onClick = onClearChat,
          modifier = Modifier.fillMaxWidth(),
          shape = RoundedCornerShape(12.dp),
          border = androidx.compose.foundation.BorderStroke(1.dp, ObsidianBorder),
        ) {
          Icon(
            imageVector = Icons.Rounded.DeleteSweep,
            contentDescription = null,
            tint = TextSecondary,
            modifier = Modifier.size(16.dp),
          )
          Spacer(modifier = Modifier.size(6.dp))
          Text("Borrar conversación guardada", color = TextSecondary, fontSize = 13.sp)
        }
      }

      if (showAdvancedSettings) {
        SheetSectionCard(title = "PRIVACIDAD Y CALIBRACIÓN AVANZADA (EMPRESA)") {
          SheetToggleRow(
            title = "Filtro contra voces de fondo",
            subtitle = "Ignora murmullos lejanos de terceras personas priorizando tu voz cercana",
            checked = session.voicePrefs.filterBackgroundVoices,
            onCheckedChange = { checked ->
              onUpdateVoicePrefs { it.copy(filterBackgroundVoices = checked) }
            },
          )
          SheetToggleRow(
            title = "Adaptación emocional discreta (en sesión)",
            subtitle = "Ajusta tono, extensión y ritmo según tu texto actual (sin diagnósticos ni etiquetas)",
            checked = session.voicePrefs.emotionalAdaptationEnabled,
            onCheckedChange = { checked ->
              onUpdateVoicePrefs { it.copy(emotionalAdaptationEnabled = checked) }
            },
          )
          SheetToggleRow(
            title = "Análisis vocal de ritmo y pausas (Fase 2)",
            subtitle =
              if (session.voicePrefs.emotionalAdaptationEnabled)
                "Opcional y en RAM: evalúa cambios en tu cadencia sin guardar datos extra"
              else "Activa primero la adaptación emocional para habilitarlo",
            checked = session.voicePrefs.emotionalAdaptationEnabled && session.voicePrefs.voiceProsodyAnalysisEnabled,
            onCheckedChange = { checked ->
              if (session.voicePrefs.emotionalAdaptationEnabled) {
                onUpdateVoicePrefs { it.copy(voiceProsodyAnalysisEnabled = checked) }
              }
            },
          )
          SheetToggleRow(
            title = "Guardar historial cifrado en el teléfono",
            subtitle = "Conserva tu charla al cerrar la app usando Android KeyStore",
            checked = session.voicePrefs.saveHistoryLocally,
            onCheckedChange = { checked ->
              onUpdateVoicePrefs { it.copy(saveHistoryLocally = checked) }
            },
          )
          SheetToggleRow(
            title = "Diagnóstico anónimo de fallos",
            subtitle = "Reporta errores técnicos sin enviar tus chats ni secretos",
            checked = session.telemetryEnabled,
            onCheckedChange = onSetTelemetryEnabled,
          )
        }
      }

      // 4. Actualizaciones de la App (Auto-Updater)
      SheetSectionCard(title = "ACTUALIZACIONES DE LA APP") {
        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.SpaceBetween,
          verticalAlignment = Alignment.CenterVertically,
        ) {
          Column(modifier = Modifier.weight(1f)) {
            Text(
              text = "Versión instalada: v$currentAppVersion",
              color = TextPrimary,
              fontSize = 13.5.sp,
              fontWeight = FontWeight.SemiBold,
            )
            Text(
              text = updateStatusMessage ?: "Se instala sobre tu versión actual sin borrar tus datos.",
              color = TextMuted,
              fontSize = 11.5.sp,
            )
          }
          Icon(
            imageVector = Icons.Rounded.SystemUpdateAlt,
            contentDescription = null,
            tint = AlphaCyan,
            modifier = Modifier.size(20.dp),
          )
        }

        if (updateDownloadProgress != null) {
          LinearProgressIndicator(
            progress = { (updateDownloadProgress.coerceIn(0, 100) / 100f) },
            modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(999.dp)),
            color = AlphaCyan,
            trackColor = ObsidianElevated,
          )
        }

        if (availableUpdate != null) {
          Button(
            onClick = onInstallAppUpdate,
            enabled = !updateBusy,
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(12.dp),
            colors = ButtonDefaults.buttonColors(containerColor = AlphaIndigo),
          ) {
            if (updateBusy) {
              CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = TextPrimary)
            } else {
              Text(
                text = "Descargar e instalar v${availableUpdate.versionName}",
                color = TextPrimary,
                fontWeight = FontWeight.Bold,
                fontSize = 12.5.sp,
              )
            }
          }
        }

        OutlinedButton(
          onClick = onCheckAppUpdate,
          enabled = !updateBusy,
          modifier = Modifier.fillMaxWidth(),
          shape = RoundedCornerShape(12.dp),
          border = androidx.compose.foundation.BorderStroke(1.dp, ObsidianBorder),
        ) {
          Text("Buscar actualización", color = TextSecondary, fontSize = 13.sp)
        }
      }

      // 5. Modo Emergencia (Kill-Switch Móvil)
      Column(
        modifier =
          Modifier.fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(AlphaCoralContainer.copy(alpha = 0.55f))
            .border(1.dp, AlphaCoral.copy(alpha = 0.55f), RoundedCornerShape(16.dp))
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
            tint = AlphaCoral,
            modifier = Modifier.size(18.dp),
          )
          Text(
            text = "MODO EMERGENCIA",
            color = AlphaCoral,
            fontFamily = FontFamily.Monospace,
            fontWeight = FontWeight.Bold,
            fontSize = 11.5.sp,
            letterSpacing = 0.8.sp,
          )
        }
        Text(
          text =
            "Detiene escucha y servicio en segundo plano, borra tus datos locales cifrados y solicita revocar tu token en el Gateway (no apaga tu PC ni servidores externos).",
          color = TextSecondary,
          fontSize = 12.sp,
          lineHeight = 17.sp,
        )
        Button(
          onClick = { confirmKillAction = "token" },
          enabled = !emergencyBusy,
          modifier = Modifier.fillMaxWidth(),
          shape = RoundedCornerShape(12.dp),
          colors = ButtonDefaults.buttonColors(containerColor = AlphaCoral),
        ) {
          if (emergencyBusy) {
            CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = TextPrimary)
          } else {
            Text(
              text = "BLOQUEAR Y REVOCAR ACCESO",
              color = TextPrimary,
              fontWeight = FontWeight.Bold,
              fontSize = 12.5.sp,
            )
          }
        }
      }

      } else {
        // 5. Ayuda Completa y Planes (oculta Core a cuentas no-admin)
        SheetSectionCard(title = "QUÉ HACE ALPHA HOY (MÓVIL + PC)") {
          Text(
            text =
              "Asistente operativo en Android y Windows: voz fluida, documentos reales, control remoto del ordenador y acompañamiento diario con permisos humanos claros.",
            color = TextSecondary,
            fontSize = 12.sp,
            lineHeight = 17.sp,
          )
          listOf(
            "Voz manos libres y dictado preciso" to "Habla en streaming frase a frase, tolera pausas naturales, funciona en segundo plano diciendo «Alpha...» y ofrece Dictado Alta Precisión.",
            "Puente PC ↔ Móvil (Pulse y Empresa)" to "Mira el estado de tu Windows en vivo, consulta archivos, pide capturas o descarga documentos de hasta 20 MB del PC directo al móvil para abrirlos o compartirlos por WhatsApp o Correo.",
            "Reuniones y Resumen del día" to "Dicta notas de una reunión para extraer decisiones y tareas (exportables a Word/PDF, Notion o Calendar) y escucha tu Resumen del día.",
            "Llamadas Dual-SIM, Post-Llamada y Compartir" to "Llama eligiendo SIM con confirmación, captura acuerdos en 1 toque tras colgar (Cápsula 15s), fija el Widget rápido en tu pantalla, comparte fotos/tickets para apuntarlos en Excel del PC y usa WhatsApp bajo confirmación.",
            "Lienzo Vivo, Modo Sencillo y Seguridad" to "Interactúa con checklists y Kanban en el chat, activa Modo Sencillo con botones gigantes y letra grande en 1 toque, usa Anti-Burnout/Bóveda cifrada en PC y mantén KeyStore AES-256-GCM y Emergencia."
          ).forEach { (itemTitle, itemBody) ->
            Column(
              modifier =
                Modifier.fillMaxWidth()
                  .clip(RoundedCornerShape(10.dp))
                  .background(ObsidianElevated)
                  .padding(horizontal = 10.dp, vertical = 8.dp),
              verticalArrangement = Arrangement.spacedBy(3.dp),
            ) {
              Text(itemTitle, color = AlphaCyan, fontSize = 12.5.sp, fontWeight = FontWeight.Bold)
              Text(itemBody, color = TextSecondary, fontSize = 11.5.sp, lineHeight = 16.sp)
            }
          }
        }

        SheetSectionCard(title = "PLANES Y AJUSTES") {
          AlphaPlanCatalog.publicPlans().forEach { item ->
            Row(
              modifier =
                Modifier.fillMaxWidth()
                  .clip(RoundedCornerShape(10.dp))
                  .background(ObsidianElevated)
                  .padding(horizontal = 10.dp, vertical = 8.dp),
              horizontalArrangement = Arrangement.SpaceBetween,
              verticalAlignment = Alignment.CenterVertically,
            ) {
              Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
                Text(item.name, color = TextPrimary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                Text(item.summary, color = TextMuted, fontSize = 11.5.sp)
              }
              Text(
                text = item.devicesLabel,
                color = AlphaPurpleSoft,
                fontSize = 11.sp,
                fontWeight = FontWeight.Medium,
              )
            }
          }
          Text(
            text =
              if (showAdvancedSettings) "Tu plan incluye la suite completa de calibración y ajustes avanzados."
              else "En Seed y Pulse ves solo los ajustes esenciales para evitar complejidad; Alpha Enterprise desbloquea todas las opciones avanzadas.",
            color = TextMuted,
            fontSize = 11.sp,
            lineHeight = 15.sp,
          )
        }
      }

      Spacer(modifier = Modifier.height(12.dp))
    }
  }

  if (showMemoriesDialog) {
    AlertDialog(
      onDismissRequest = { showMemoriesDialog = false },
      containerColor = ObsidianSurface,
      title = {
        Text(
          text = "Memoria compartida PC ↔ Móvil",
          color = TextPrimary,
          fontWeight = FontWeight.Bold,
          fontSize = 16.sp,
        )
      },
      text = {
        Column(
          modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
          verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
          if (sharedMemories.isEmpty()) {
            Text(
              text =
                "Aún no hay recuerdos guardados en la nube de tu token. Puedes decirle a Alpha «recuerda que...» desde Windows o desde este móvil.",
              color = TextMuted,
              fontSize = 12.5.sp,
            )
          } else {
            sharedMemories.forEach { mem ->
              Row(
                modifier =
                  Modifier.fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .background(ObsidianCard)
                    .border(1.dp, ObsidianBorder, RoundedCornerShape(10.dp))
                    .padding(horizontal = 10.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
              ) {
                Column(modifier = Modifier.weight(1f)) {
                  Text(
                    text = "${mem.category} · ${if (mem.source == "desktop") "PC" else "Móvil"}",
                    color = AlphaPurpleSoft,
                    fontFamily = FontFamily.Monospace,
                    fontSize = 10.sp,
                  )
                  Text(
                    text = mem.content,
                    color = TextPrimary,
                    fontSize = 12.sp,
                    lineHeight = 16.sp,
                  )
                }
                IconButton(
                  onClick = { onDeleteSharedMemory(mem.id) },
                  modifier = Modifier.size(30.dp),
                ) {
                  Icon(
                    imageVector = Icons.Rounded.Delete,
                    contentDescription = "Borrar recuerdo",
                    tint = AlphaCoral,
                    modifier = Modifier.size(16.dp),
                  )
                }
              }
            }
          }
        }
      },
      confirmButton = {
        if (sharedMemories.isNotEmpty()) {
          Button(
            onClick = {
              onClearSharedMemories()
              showMemoriesDialog = false
            },
            colors = ButtonDefaults.buttonColors(containerColor = AlphaCoral),
          ) {
            Text("Borrar todo", color = TextPrimary, fontSize = 12.sp)
          }
        }
      },
      dismissButton = {
        TextButton(onClick = { showMemoriesDialog = false }) {
          Text("Cerrar", color = TextMuted)
        }
      },
    )
  }

  if (confirmKillAction != null) {
    val isFullRevoke = confirmKillAction == "token"
    AlertDialog(
      onDismissRequest = { confirmKillAction = null },
      containerColor = ObsidianSurface,
      icon = {
        Icon(
          imageVector = Icons.Rounded.WarningAmber,
          contentDescription = null,
          tint = AlphaCoral,
        )
      },
      title = {
        Text(
          text = if (isFullRevoke) "¿Ejecutar Modo Emergencia?" else "¿Desvincular este teléfono?",
          color = TextPrimary,
          fontWeight = FontWeight.Bold,
        )
      },
      text = {
        Text(
          text =
            if (isFullRevoke) {
              "Se cerrará Alpha en este móvil, se limpiará tu token e historial local y se intentará revocar el token completo en Cloudflare Gateway."
            } else {
              "Se eliminará la sesión cifrada de este móvil y se liberará su plaza en tu token."
            },
          color = TextSecondary,
          fontSize = 13.sp,
        )
      },
      confirmButton = {
        Button(
          onClick = {
            confirmKillAction = null
            if (isFullRevoke) onEmergencyRevokeToken() else onUnlinkDeviceOnly()
          },
          colors =
            ButtonDefaults.buttonColors(
              containerColor = if (isFullRevoke) AlphaCoral else AlphaIndigo,
            ),
        ) {
          Text(
            text = if (isFullRevoke) "Sí, revocar acceso" else "Desvincular",
            color = TextPrimary,
          )
        }
      },
      dismissButton = {
        TextButton(onClick = { confirmKillAction = null }) {
          Text("Cancelar", color = TextMuted)
        }
      },
    )
  }
}

@Composable
private fun SheetSectionCard(
  title: String,
  content: @Composable () -> Unit,
) {
  Column(
    modifier =
      Modifier.fillMaxWidth()
        .clip(RoundedCornerShape(16.dp))
        .background(ObsidianCard)
        .border(1.dp, ObsidianBorder, RoundedCornerShape(16.dp))
        .padding(14.dp),
    verticalArrangement = Arrangement.spacedBy(10.dp),
  ) {
    Text(
      text = title,
      color = TextMuted,
      fontFamily = FontFamily.Monospace,
      fontWeight = FontWeight.SemiBold,
      fontSize = 10.5.sp,
      letterSpacing = 0.8.sp,
    )
    content()
  }
}

@Composable
private fun SheetToggleRow(
  title: String,
  subtitle: String,
  checked: Boolean,
  onCheckedChange: (Boolean) -> Unit,
) {
  Row(
    modifier = Modifier.fillMaxWidth(),
    horizontalArrangement = Arrangement.SpaceBetween,
    verticalAlignment = Alignment.CenterVertically,
  ) {
    Column(modifier = Modifier.weight(1f).padding(end = 12.dp)) {
      Text(title, color = TextPrimary, fontSize = 13.5.sp, fontWeight = FontWeight.Medium)
      Text(subtitle, color = TextMuted, fontSize = 11.5.sp)
    }
    Switch(
      checked = checked,
      onCheckedChange = onCheckedChange,
      colors =
        SwitchDefaults.colors(
          checkedThumbColor = TextPrimary,
          checkedTrackColor = AlphaViolet,
          uncheckedTrackColor = ObsidianElevated,
          uncheckedBorderColor = ObsidianBorder,
        ),
    )
  }
}

@Composable
private fun StylePillButton(
  label: String,
  selected: Boolean,
  onClick: () -> Unit,
  modifier: Modifier = Modifier,
) {
  Column(
    modifier =
      modifier
        .clip(RoundedCornerShape(10.dp))
        .background(if (selected) AlphaIndigo.copy(alpha = 0.25f) else ObsidianElevated)
        .border(
          width = 1.dp,
          color = if (selected) AlphaViolet else ObsidianBorder,
          shape = RoundedCornerShape(10.dp),
        )
        .clickable(onClick = onClick)
        .padding(vertical = 10.dp, horizontal = 6.dp),
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    Text(
      text = label,
      color = if (selected) TextPrimary else TextMuted,
      fontSize = 11.5.sp,
      maxLines = 1,
      fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
    )
  }
}

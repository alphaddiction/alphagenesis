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
import androidx.compose.material.icons.rounded.DeleteSweep
import androidx.compose.material.icons.rounded.PhoneAndroid
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Shield
import androidx.compose.material.icons.rounded.WarningAmber
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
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
import com.alphagenesis.mobile.core.VoicePreferences
import com.alphagenesis.mobile.ui.theme.AlphaCoral
import com.alphagenesis.mobile.ui.theme.AlphaCoralContainer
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

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ControlSheet(
  session: SessionConfig,
  emergencyBusy: Boolean,
  onDismiss: () -> Unit,
  onRefreshPlan: () -> Unit,
  onUpdateVoicePrefs: ((VoicePreferences) -> VoicePreferences) -> Unit,
  onSetTelemetryEnabled: (Boolean) -> Unit,
  onClearChat: () -> Unit,
  onUnlinkDeviceOnly: () -> Unit,
  onEmergencyRevokeToken: () -> Unit,
) {
  val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
  var confirmKillAction by remember { mutableStateOf<String?>(null) }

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
      Text(
        text = "Control y Privacidad de Alpha",
        fontSize = 18.sp,
        fontWeight = FontWeight.Bold,
        color = TextPrimary,
      )

      // 1. Cuenta, Plan y Dispositivo
      val plan = session.planSnapshot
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
            Text(
              text = quotaSummary,
              color = TextMuted,
              fontSize = 12.sp,
            )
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

      // 2. Voz, Tono y Privacidad
      SheetSectionCard(title = "VOZ Y ESTILO DE RESPUESTA") {
        SheetToggleRow(
          title = "Leer respuestas en voz alta",
          subtitle = "Activa o silencia la síntesis de voz de Alpha",
          checked = session.voicePrefs.speakReplies,
          onCheckedChange = { checked -> onUpdateVoicePrefs { it.copy(speakReplies = checked) } },
        )
        SheetToggleRow(
          title = "Omitir texto entre paréntesis en voz",
          subtitle = "Solo al leer en alto; en pantalla se ve completo",
          checked = session.voicePrefs.omitParentheses,
          onCheckedChange = { checked -> onUpdateVoicePrefs { it.copy(omitParentheses = checked) } },
        )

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

        SheetToggleRow(
          title = "Diagnóstico anónimo de fallos",
          subtitle = "Reporta errores técnicos sin enviar tus chats ni secretos",
          checked = session.telemetryEnabled,
          onCheckedChange = onSetTelemetryEnabled,
        )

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
          Text("Borrar conversación de pantalla", color = TextSecondary, fontSize = 13.sp)
        }
      }

      // 3. Modo Emergencia (Kill-Switch Móvil)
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
            "Bloquea Alpha al instante, borra las credenciales locales cifradas y solicita la revocación remota de tu token en el Gateway (no apaga tu PC ni servidores externos).",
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

      // 4. Ayuda y Planes (oculta Core a cuentas no-admin)
      SheetSectionCard(title = "QUÉ HACE ALPHA EN MÓVIL Y PLANES") {
        Text(
          text =
            "Tu asistente de bolsillo para dudas por voz, resumen de fotos o recibos y redacción rápida. En el día a día te escucha y organiza ideas, sin sustituir nunca la atención de profesionales.",
          color = TextSecondary,
          fontSize = 12.sp,
          lineHeight = 17.sp,
        )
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
            Column(modifier = Modifier.weight(1f)) {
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
      }

      Spacer(modifier = Modifier.height(12.dp))
    }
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
              "Se cerrará Alpha en este móvil, se limpiará tu token local y se intentará revocar el token completo en Cloudflare Gateway (también bloqueará otros equipos usando ese mismo token)."
            } else {
              "Se eliminará la sesión cifrada de este móvil y se liberará su plaza en tu token para que puedas volver a activarlo o usar otro dispositivo."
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
        .padding(vertical = 10.dp, horizontal = 8.dp),
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    Text(
      text = label,
      color = if (selected) TextPrimary else TextMuted,
      fontSize = 12.sp,
      fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
    )
  }
}

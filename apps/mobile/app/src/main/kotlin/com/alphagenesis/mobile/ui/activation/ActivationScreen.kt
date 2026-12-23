package com.alphagenesis.mobile.ui.activation

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowForward
import androidx.compose.material.icons.rounded.ExpandLess
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.Visibility
import androidx.compose.material.icons.rounded.VisibilityOff
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.alphagenesis.mobile.core.SessionConfig
import com.alphagenesis.mobile.ui.components.AlphaOrbHologram
import com.alphagenesis.mobile.ui.theme.AlphaCoral
import com.alphagenesis.mobile.ui.theme.AlphaCoralContainer
import com.alphagenesis.mobile.ui.theme.AlphaEmerald
import com.alphagenesis.mobile.ui.theme.AlphaIndigo
import com.alphagenesis.mobile.ui.theme.AlphaPurpleSoft
import com.alphagenesis.mobile.ui.theme.AlphaViolet
import com.alphagenesis.mobile.ui.theme.ObsidianBorder
import com.alphagenesis.mobile.ui.theme.ObsidianCard
import com.alphagenesis.mobile.ui.theme.ObsidianSurface
import com.alphagenesis.mobile.ui.theme.ObsidianVoid
import com.alphagenesis.mobile.ui.theme.TextMuted
import com.alphagenesis.mobile.ui.theme.TextPrimary
import com.alphagenesis.mobile.ui.theme.TextSecondary

@Composable
fun ActivationScreen(
  session: SessionConfig,
  isActivating: Boolean,
  isVerifyingPreview: Boolean,
  errorMessage: String?,
  noticeMessage: String?,
  onPreviewToken: (gatewayUrl: String, token: String) -> Unit,
  onActivate: (username: String, email: String, token: String, gatewayUrl: String) -> Unit,
) {
  var username by rememberSaveable(session.username) { mutableStateOf(session.username) }
  var email by rememberSaveable(session.email) { mutableStateOf(session.email) }
  var token by rememberSaveable { mutableStateOf("") }
  var gatewayUrl by rememberSaveable(session.gatewayUrl) { mutableStateOf(session.gatewayUrl) }
  var showToken by rememberSaveable { mutableStateOf(false) }
  var showAdvancedUrl by rememberSaveable { mutableStateOf(false) }

  BoxWithConstraints(
    modifier =
      Modifier.fillMaxSize()
        .background(ObsidianVoid)
        .statusBarsPadding()
        .navigationBarsPadding()
        .imePadding(),
  ) {
    val isCompact = maxWidth < 360.dp
    val isShortViewport = maxHeight < 560.dp
    val sidePad = if (isCompact) 14.dp else 22.dp

    Column(
      modifier =
        Modifier.fillMaxSize()
          .verticalScroll(rememberScrollState())
          .padding(horizontal = sidePad, vertical = 16.dp),
      horizontalAlignment = Alignment.CenterHorizontally,
      verticalArrangement = Arrangement.Center,
    ) {
      Column(
        modifier = Modifier.fillMaxWidth().widthIn(max = 460.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
      ) {
        if (!isShortViewport) {
          AlphaOrbHologram(
            stageSize = if (isCompact) 92.dp else 112.dp,
            showRipples = false,
            isEnergized = isActivating || isVerifyingPreview,
          )
          Spacer(modifier = Modifier.height(10.dp))
        }

        Text(
          text = "ACTIVAR ALPHA MÓVIL",
          style = MaterialTheme.typography.headlineMedium,
          fontSize = if (isCompact) 18.sp else 20.sp,
          letterSpacing = 1.6.sp,
          textAlign = TextAlign.Center,
        )
        Spacer(modifier = Modifier.height(4.dp))
        Text(
          text = "Vincula este teléfono con tu token Alpha Cloud para continuar",
          style = MaterialTheme.typography.bodyMedium,
          color = TextMuted,
          textAlign = TextAlign.Center,
        )

        Spacer(modifier = Modifier.height(18.dp))

        Column(
          modifier =
            Modifier.fillMaxWidth()
              .clip(RoundedCornerShape(20.dp))
              .background(ObsidianSurface)
              .border(1.dp, ObsidianBorder, RoundedCornerShape(20.dp))
              .padding(if (isCompact) 14.dp else 18.dp),
          verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
          AlphaInputLabel("TU NOMBRE")
          AlphaDarkField(
            value = username,
            onValueChange = { username = it },
            placeholder = "Ej: Marta",
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
          )

          AlphaInputLabel("CORREO DE CUENTA (OPCIONAL)")
          AlphaDarkField(
            value = email,
            onValueChange = { email = it },
            placeholder = "tu@correo.com",
            keyboardOptions =
              KeyboardOptions(
                keyboardType = KeyboardType.Email,
                imeAction = ImeAction.Next,
              ),
          )

          AlphaInputLabel("TOKEN DE ACCESO ALPHA")
          Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
          ) {
            AlphaDarkField(
              value = token,
              onValueChange = { token = it },
              placeholder = "ALPHA-XXXX-XXXX-XXXX",
              modifier = Modifier.weight(1f),
              visualTransformation =
                if (showToken) VisualTransformation.None else PasswordVisualTransformation(),
              keyboardOptions =
                KeyboardOptions(
                  keyboardType = KeyboardType.Ascii,
                  imeAction = ImeAction.Done,
                ),
              keyboardActions =
                KeyboardActions(
                  onDone = { onActivate(username, email, token, gatewayUrl) },
                ),
              trailingIcon = {
                IconButton(onClick = { showToken = !showToken }) {
                  Icon(
                    imageVector =
                      if (showToken) Icons.Rounded.VisibilityOff else Icons.Rounded.Visibility,
                    contentDescription = "Mostrar u ocultar token",
                    tint = TextMuted,
                  )
                }
              },
            )

            OutlinedButton(
              onClick = { onPreviewToken(gatewayUrl, token) },
              enabled = !isVerifyingPreview && !isActivating,
              shape = RoundedCornerShape(12.dp),
              contentPadding = PaddingValues(horizontal = if (isCompact) 10.dp else 14.dp, vertical = 14.dp),
              border =
                androidx.compose.foundation.BorderStroke(
                  1.dp,
                  AlphaIndigo.copy(alpha = 0.65f),
                ),
              colors =
                ButtonDefaults.outlinedButtonColors(
                  containerColor = ObsidianCard,
                  contentColor = AlphaPurpleSoft,
                ),
            ) {
              if (isVerifyingPreview) {
                CircularProgressIndicator(
                  modifier = Modifier.size(16.dp),
                  strokeWidth = 2.dp,
                  color = AlphaPurpleSoft,
                )
              } else {
                Text(
                  text = "PROBAR",
                  fontSize = 11.sp,
                  fontWeight = FontWeight.Bold,
                  letterSpacing = 0.6.sp,
                )
              }
            }
          }

          Row(
            modifier =
              Modifier.fillMaxWidth()
                .clip(RoundedCornerShape(10.dp))
                .clickable { showAdvancedUrl = !showAdvancedUrl }
                .padding(vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
          ) {
            Text(
              text = "Servidor Gateway (avanzado)",
              color = TextMuted,
              fontSize = 12.sp,
            )
            Icon(
              imageVector =
                if (showAdvancedUrl) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore,
              contentDescription = null,
              tint = TextMuted,
              modifier = Modifier.size(18.dp),
            )
          }

          AnimatedVisibility(visible = showAdvancedUrl) {
            AlphaDarkField(
              value = gatewayUrl,
              onValueChange = { gatewayUrl = it },
              placeholder = "https://alpha-cloud-gateway.alphagenesis.workers.dev",
              keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
            )
          }

          if (!noticeMessage.isNullOrBlank()) {
            Box(
              modifier =
                Modifier.fillMaxWidth()
                  .clip(RoundedCornerShape(12.dp))
                  .background(AlphaEmerald.copy(alpha = 0.14f))
                  .border(1.dp, AlphaEmerald.copy(alpha = 0.45f), RoundedCornerShape(12.dp))
                  .padding(12.dp),
            ) {
              Text(
                text = noticeMessage,
                color = TextPrimary,
                fontSize = 12.5.sp,
              )
            }
          }

          if (!errorMessage.isNullOrBlank()) {
            Box(
              modifier =
                Modifier.fillMaxWidth()
                  .clip(RoundedCornerShape(12.dp))
                  .background(AlphaCoralContainer)
                  .border(1.dp, AlphaCoral.copy(alpha = 0.55f), RoundedCornerShape(12.dp))
                  .padding(12.dp),
            ) {
              Text(
                text = errorMessage,
                color = TextPrimary,
                fontSize = 12.5.sp,
              )
            }
          }

          Spacer(modifier = Modifier.height(4.dp))

          Button(
            onClick = { onActivate(username, email, token, gatewayUrl) },
            enabled = !isActivating,
            modifier = Modifier.fillMaxWidth().height(50.dp),
            shape = RoundedCornerShape(14.dp),
            contentPadding = PaddingValues(0.dp),
            colors =
              ButtonDefaults.buttonColors(
                containerColor = Color.Transparent,
                disabledContainerColor = ObsidianCard,
              ),
          ) {
            Box(
              modifier =
                Modifier.fillMaxSize()
                  .background(
                    Brush.horizontalGradient(listOf(AlphaIndigo, AlphaViolet)),
                    shape = RoundedCornerShape(14.dp),
                  ),
              contentAlignment = Alignment.Center,
            ) {
              if (isActivating) {
                Row(
                  verticalAlignment = Alignment.CenterVertically,
                  horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                  CircularProgressIndicator(
                    modifier = Modifier.size(18.dp),
                    strokeWidth = 2.dp,
                    color = TextPrimary,
                  )
                  Text(
                    text = "VALIDANDO...",
                    color = TextPrimary,
                    fontWeight = FontWeight.Bold,
                    fontSize = 13.sp,
                    letterSpacing = 1.sp,
                  )
                }
              } else {
                Row(
                  verticalAlignment = Alignment.CenterVertically,
                  horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                  Text(
                    text = "ACTIVAR E INICIAR ALPHA",
                    color = TextPrimary,
                    fontWeight = FontWeight.Bold,
                    fontSize = 13.sp,
                    letterSpacing = 0.8.sp,
                  )
                  Icon(
                    imageVector = Icons.AutoMirrored.Rounded.ArrowForward,
                    contentDescription = null,
                    tint = TextPrimary,
                    modifier = Modifier.size(18.dp),
                  )
                }
              }
            }
          }
        }

        Spacer(modifier = Modifier.height(14.dp))

        Row(
          modifier =
            Modifier.fillMaxWidth()
              .clip(RoundedCornerShape(14.dp))
              .background(ObsidianCard.copy(alpha = 0.72f))
              .border(1.dp, ObsidianBorder.copy(alpha = 0.65f), RoundedCornerShape(14.dp))
              .padding(12.dp),
          horizontalArrangement = Arrangement.spacedBy(10.dp),
          verticalAlignment = Alignment.Top,
        ) {
          Icon(
            imageVector = Icons.Rounded.Lock,
            contentDescription = null,
            tint = AlphaPurpleSoft,
            modifier = Modifier.size(16.dp).padding(top = 2.dp),
          )
          Text(
            text =
              "El acceso móvil requiere un token activo cifrado con Android KeyStore. Según tu plan compartes cuota entre dispositivos (Seed: 1, Pulse: 2, Enterprise: 5).",
            color = TextSecondary,
            fontSize = 11.5.sp,
            lineHeight = 16.sp,
          )
        }
      }
    }
  }
}

@Composable
private fun AlphaInputLabel(text: String) {
  Text(
    text = text,
    color = TextMuted,
    fontFamily = FontFamily.Monospace,
    fontWeight = FontWeight.SemiBold,
    fontSize = 10.5.sp,
    letterSpacing = 0.9.sp,
  )
}

@Composable
private fun AlphaDarkField(
  value: String,
  onValueChange: (String) -> Unit,
  placeholder: String,
  modifier: Modifier = Modifier,
  visualTransformation: VisualTransformation = VisualTransformation.None,
  keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
  keyboardActions: KeyboardActions = KeyboardActions.Default,
  trailingIcon: @Composable (() -> Unit)? = null,
) {
  OutlinedTextField(
    value = value,
    onValueChange = onValueChange,
    modifier = modifier.fillMaxWidth(),
    singleLine = true,
    placeholder = {
      Text(
        text = placeholder,
        color = TextMuted.copy(alpha = 0.65f),
        fontSize = 14.sp,
      )
    },
    visualTransformation = visualTransformation,
    keyboardOptions = keyboardOptions,
    keyboardActions = keyboardActions,
    trailingIcon = trailingIcon,
    shape = RoundedCornerShape(12.dp),
    colors =
      OutlinedTextFieldDefaults.colors(
        focusedContainerColor = ObsidianCard,
        unfocusedContainerColor = ObsidianCard,
        focusedBorderColor = AlphaViolet,
        unfocusedBorderColor = ObsidianBorder,
        focusedTextColor = TextPrimary,
        unfocusedTextColor = TextPrimary,
        cursorColor = AlphaViolet,
      ),
  )
}

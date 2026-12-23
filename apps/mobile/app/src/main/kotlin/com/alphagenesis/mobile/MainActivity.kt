package com.alphagenesis.mobile

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.Crossfade
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.alphagenesis.mobile.media.AndroidVoiceController
import com.alphagenesis.mobile.media.ImageUtils
import com.alphagenesis.mobile.network.AlphaGatewayClient
import com.alphagenesis.mobile.security.AndroidKeyStoreSessionStorage
import com.alphagenesis.mobile.ui.AlphaAppViewModel
import com.alphagenesis.mobile.ui.AlphaRoute
import com.alphagenesis.mobile.ui.activation.ActivationScreen
import com.alphagenesis.mobile.ui.components.AlphaStartupSplash
import com.alphagenesis.mobile.ui.hub.AlphaMobileScreen
import com.alphagenesis.mobile.ui.theme.AlphaTheme
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    enableEdgeToEdge(
      statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
      navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
    )

    val appContext = applicationContext
    val storage = AndroidKeyStoreSessionStorage(appContext)
    val gateway = AlphaGatewayClient()
    val voice = AndroidVoiceController(appContext)
    val deviceLabel = "${Build.MANUFACTURER ?: "Android"} ${Build.MODEL ?: "Phone"}".trim()

    setContent {
      AlphaTheme {
        val vm: AlphaAppViewModel =
          viewModel(
            factory =
              AlphaAppViewModel.Factory(
                storage = storage,
                gateway = gateway,
                voice = voice,
                deviceModelLabel = deviceLabel,
                appVersion = BuildConfig.VERSION_NAME,
              ),
          )
        val uiState by vm.uiState.collectAsStateWithLifecycle()
        val speakingId by vm.speakingMessageId.collectAsStateWithLifecycle()
        val isListening by vm.isListeningVoice.collectAsStateWithLifecycle()
        val scope = rememberCoroutineScope()

        var pendingCameraUri by remember { mutableStateOf<Uri?>(null) }

        val galleryPicker =
          rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
            if (uri != null) {
              scope.launch {
                ImageUtils.loadCompressedAttachment(appContext, uri, "imagen.jpg")
                  .onSuccess { vm.setAttachment(it) }
                  .onFailure { vm.showHubError(it.message ?: "No se pudo leer esa imagen.") }
              }
            }
          }

        val cameraLauncher =
          rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { captured ->
            val targetUri = pendingCameraUri
            pendingCameraUri = null
            if (captured && targetUri != null) {
              scope.launch {
                ImageUtils.loadCompressedAttachment(appContext, targetUri, "foto_camara.jpg")
                  .onSuccess { vm.setAttachment(it) }
                  .onFailure { vm.showHubError(it.message ?: "No se pudo procesar la foto.") }
              }
            }
          }

        val micPermissionLauncher =
          rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (granted) {
              vm.startDictation()
            } else {
              vm.showHubError("Permiso de micrófono necesario para dictar por voz.")
            }
          }

        Crossfade(targetState = uiState.route, label = "rootRoute") { route ->
          when (route) {
            AlphaRoute.SPLASH ->
              AlphaStartupSplash(
                progress = uiState.splashProgress,
                statusLabel = uiState.splashStatus,
              )

            AlphaRoute.ACTIVATION ->
              ActivationScreen(
                session = uiState.session,
                isActivating = uiState.isActivating,
                isVerifyingPreview = uiState.isVerifyingPreview,
                errorMessage = uiState.activationError,
                noticeMessage = uiState.activationNotice,
                onPreviewToken = vm::previewToken,
                onActivate = vm::activateDevice,
              )

            AlphaRoute.HUB ->
              AlphaMobileScreen(
                uiState = uiState,
                speakingMessageId = speakingId,
                isListeningVoice = isListening,
                onUpdateComposer = vm::updateComposer,
                onSendMessage = vm::sendMessage,
                onPickGallery = {
                  galleryPicker.launch(
                    PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly),
                  )
                },
                onTakePhoto = {
                  runCatching {
                    val uri = ImageUtils.createTempCameraUri(appContext)
                    pendingCameraUri = uri
                    cameraLauncher.launch(uri)
                  }.onFailure {
                    vm.showHubError("No se pudo abrir la cámara en este dispositivo.")
                  }
                },
                onRemoveAttachment = { vm.setAttachment(null) },
                onToggleListening = {
                  if (isListening) {
                    vm.stopDictation()
                  } else {
                    val hasMic =
                      ContextCompat.checkSelfPermission(
                        appContext,
                        Manifest.permission.RECORD_AUDIO,
                      ) == PackageManager.PERMISSION_GRANTED
                    if (hasMic) {
                      vm.startDictation()
                    } else {
                      micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                    }
                  }
                },
                onToggleAutoSpeak = {
                  vm.updateVoicePreferences { prefs -> prefs.copy(speakReplies = !prefs.speakReplies) }
                },
                onToggleSpeakMessage = vm::toggleSpeakMessage,
                onDismissBanners = vm::dismissHubBanners,
                onOpenControls = { vm.setControlSheetVisible(true) },
                onDismissControls = { vm.setControlSheetVisible(false) },
                onRefreshPlan = vm::refreshPlanStatus,
                onUpdateVoicePrefs = vm::updateVoicePreferences,
                onSetTelemetryEnabled = vm::setTelemetryEnabled,
                onClearChat = vm::clearConversation,
                onUnlinkDeviceOnly = vm::unlinkThisDevice,
                onEmergencyRevokeToken = vm::triggerEmergencyKillSwitch,
              )
          }
        }
      }
    }
  }
}

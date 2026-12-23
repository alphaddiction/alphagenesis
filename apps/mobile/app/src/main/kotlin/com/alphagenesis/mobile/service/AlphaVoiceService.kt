package com.alphagenesis.mobile.service

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.IBinder
import android.view.KeyEvent
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.alphagenesis.mobile.MainActivity
import com.alphagenesis.mobile.R
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow

sealed interface BackgroundServiceCommand {
  data object TogglePause : BackgroundServiceCommand
  data object Stop : BackgroundServiceCommand
  data object ToggleVoiceFromMediaButton : BackgroundServiceCommand
}

object AlphaBackgroundBridge {
  private val _commands = MutableSharedFlow<BackgroundServiceCommand>(extraBufferCapacity = 8)
  val commands: SharedFlow<BackgroundServiceCommand> = _commands.asSharedFlow()

  private val _serviceRunning = MutableStateFlow(false)
  val serviceRunning: StateFlow<Boolean> = _serviceRunning.asStateFlow()

  private val _isPaused = MutableStateFlow(false)
  val isPaused: StateFlow<Boolean> = _isPaused.asStateFlow()

  fun emit(cmd: BackgroundServiceCommand) {
    _commands.tryEmit(cmd)
  }

  internal fun setRunning(running: Boolean, paused: Boolean) {
    _serviceRunning.value = running
    _isPaused.value = paused
  }
}

class AlphaVoiceService : Service() {
  private var mediaSession: MediaSession? = null
  private var paused = false

  override fun onCreate() {
    super.onCreate()
    createChannel()
    setupMediaSession()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      ACTION_STOP -> {
        AlphaBackgroundBridge.setRunning(running = false, paused = false)
        AlphaBackgroundBridge.emit(BackgroundServiceCommand.Stop)
        stopSelf()
        return START_NOT_STICKY
      }
      ACTION_TOGGLE_PAUSE -> {
        paused = !paused
        AlphaBackgroundBridge.setRunning(running = true, paused = paused)
        AlphaBackgroundBridge.emit(BackgroundServiceCommand.TogglePause)
        updateNotification()
        return START_STICKY
      }
      else -> {
        val hasMic =
          ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) ==
            PackageManager.PERMISSION_GRANTED
        if (!hasMic) {
          AlphaBackgroundBridge.setRunning(running = false, paused = false)
          stopSelf()
          return START_NOT_STICKY
        }

        paused = false
        val notification = buildNotification()
        val started =
          runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
              startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE,
              )
            } else {
              startForeground(NOTIFICATION_ID, notification)
            }
          }.isSuccess

        if (!started) {
          AlphaBackgroundBridge.setRunning(running = false, paused = false)
          stopSelf()
          return START_NOT_STICKY
        }

        AlphaBackgroundBridge.setRunning(running = true, paused = false)
        return START_STICKY
      }
    }
  }

  private fun setupMediaSession() {
    val session =
      MediaSession(this, "AlphaVoiceSession").apply {
        setCallback(
          object : MediaSession.Callback() {
            override fun onMediaButtonEvent(mediaButtonIntent: Intent): Boolean {
              @Suppress("DEPRECATION")
              val ev =
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                  mediaButtonIntent.getParcelableExtra(Intent.EXTRA_KEY_EVENT, KeyEvent::class.java)
                } else {
                  mediaButtonIntent.getParcelableExtra(Intent.EXTRA_KEY_EVENT)
                }
              if (ev != null && ev.action == KeyEvent.ACTION_DOWN) {
                AlphaBackgroundBridge.emit(BackgroundServiceCommand.ToggleVoiceFromMediaButton)
                return true
              }
              return super.onMediaButtonEvent(mediaButtonIntent)
            }

            override fun onPlay() {
              AlphaBackgroundBridge.emit(BackgroundServiceCommand.ToggleVoiceFromMediaButton)
            }

            override fun onPause() {
              paused = !paused
              AlphaBackgroundBridge.setRunning(running = true, paused = paused)
              updateNotification()
              AlphaBackgroundBridge.emit(BackgroundServiceCommand.TogglePause)
            }

            override fun onStop() {
              AlphaBackgroundBridge.emit(BackgroundServiceCommand.Stop)
            }
          }
        )
        setPlaybackState(
          PlaybackState.Builder()
            .setActions(
              PlaybackState.ACTION_PLAY or
                PlaybackState.ACTION_PAUSE or
                PlaybackState.ACTION_PLAY_PAUSE or
                PlaybackState.ACTION_STOP,
            )
            .setState(PlaybackState.STATE_PLAYING, 0L, 1f)
            .build(),
        )
        isActive = true
      }
    mediaSession = session
  }

  private fun createChannel() {
    val mgr = getSystemService(NotificationManager::class.java) ?: return
    val channel =
      NotificationChannel(
        CHANNEL_ID,
        "Escucha de Alpha en segundo plano",
        NotificationManager.IMPORTANCE_LOW,
      ).apply {
        description = "Muestra controles rápidos para pausar o detener el micrófono de Alpha"
      }
    mgr.createNotificationChannel(channel)
  }

  private fun updateNotification() {
    val mgr = getSystemService(NotificationManager::class.java) ?: return
    runCatching { mgr.notify(NOTIFICATION_ID, buildNotification()) }
  }

  private fun buildNotification(): Notification {
    val openPending =
      PendingIntent.getActivity(
        this,
        1,
        Intent(this, MainActivity::class.java).apply {
          flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        },
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )

    val pauseIntent =
      PendingIntent.getService(
        this,
        2,
        Intent(this, AlphaVoiceService::class.java).apply { action = ACTION_TOGGLE_PAUSE },
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )

    val stopIntent =
      PendingIntent.getService(
        this,
        3,
        Intent(this, AlphaVoiceService::class.java).apply { action = ACTION_STOP },
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )

    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setSmallIcon(R.drawable.ic_stat_alpha)
      .setContentTitle(if (paused) "Alpha · Escucha en pausa" else "Alpha · Escucha activa")
      .setContentText(
        if (paused) "Toca Reanudar para volver a hablar"
        else "Di \"Alpha...\" aunque estés en el menú · Pausar / Detener",
      )
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setContentIntent(openPending)
      .addAction(0, if (paused) "Reanudar" else "Pausar", pauseIntent)
      .addAction(0, "Detener", stopIntent)
      .build()
  }

  override fun onDestroy() {
    AlphaBackgroundBridge.setRunning(running = false, paused = false)
    runCatching {
      mediaSession?.isActive = false
      mediaSession?.release()
    }
    mediaSession = null
    super.onDestroy()
  }

  override fun onBind(intent: Intent?): IBinder? = null

  companion object {
    const val CHANNEL_ID = "alpha_voice_bg"
    const val NOTIFICATION_ID = 4102
    const val ACTION_START = "com.alphagenesis.mobile.voice.START"
    const val ACTION_TOGGLE_PAUSE = "com.alphagenesis.mobile.voice.TOGGLE_PAUSE"
    const val ACTION_STOP = "com.alphagenesis.mobile.voice.STOP"

    fun start(context: Context): Boolean =
      runCatching {
        val intent = Intent(context, AlphaVoiceService::class.java).apply { action = ACTION_START }
        ContextCompat.startForegroundService(context, intent)
        true
      }.getOrDefault(false)

    fun stop(context: Context) {
      runCatching { context.stopService(Intent(context, AlphaVoiceService::class.java)) }
      AlphaBackgroundBridge.setRunning(running = false, paused = false)
    }
  }
}

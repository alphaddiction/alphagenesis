package com.alphagenesis.mobile.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.alphagenesis.mobile.MainActivity
import com.alphagenesis.mobile.R
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean

class AlphaReminderSpeakerService : Service() {
  private val mainHandler = Handler(Looper.getMainLooper())
  private var tts: TextToSpeech? = null
  private var audioManager: AudioManager? = null
  private var focusRequest: AudioFocusRequest? = null
  private var wakeLock: PowerManager.WakeLock? = null
  private val finished = AtomicBoolean(false)

  private val watchdogRunnable = Runnable { stopCleanly() }

  override fun onCreate() {
    super.onCreate()
    audioManager = getSystemService(AudioManager::class.java)
    createSpeakerChannel()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      stopCleanly()
      return START_NOT_STICKY
    }

    val spokenText =
      intent?.getStringExtra(EXTRA_SPOKEN_TEXT)?.takeIf { it.isNotBlank() }
        ?: run {
          stopCleanly()
          return START_NOT_STICKY
        }
    val displayTitle =
      intent.getStringExtra(EXTRA_DISPLAY_TITLE)?.takeIf { it.isNotBlank() } ?: spokenText
    val speechRate = intent.getFloatExtra(EXTRA_SPEECH_RATE, 1.05f).coerceIn(0.75f, 1.5f)

    val notification = buildNotification(displayTitle)
    val fgStarted =
      runCatching {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          startForeground(
            SPEAKER_NOTIF_ID,
            notification,
            ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK,
          )
        } else {
          startForeground(SPEAKER_NOTIF_ID, notification)
        }
      }.isSuccess

    if (!fgStarted) {
      stopSelf()
      return START_NOT_STICKY
    }

    acquireShortWakeLock()
    mainHandler.removeCallbacks(watchdogRunnable)
    mainHandler.postDelayed(watchdogRunnable, MAX_SERVICE_LIFETIME_MS)

    speakOutLoud(spokenText, speechRate)
    return START_NOT_STICKY
  }

  private fun speakOutLoud(spokenText: String, speechRate: Float) {
    tts?.shutdown()
    tts = null
    requestTransientDuckFocus()

    tts =
      TextToSpeech(applicationContext) { status ->
        if (finished.get()) return@TextToSpeech
        if (status != TextToSpeech.SUCCESS) {
          stopCleanly()
          return@TextToSpeech
        }

        val engine = tts ?: run {
          stopCleanly()
          return@TextToSpeech
        }

        val spanish = Locale.forLanguageTag("es-ES")
        val langResult = engine.setLanguage(spanish)
        if (langResult == TextToSpeech.LANG_MISSING_DATA || langResult == TextToSpeech.LANG_NOT_SUPPORTED) {
          engine.language = Locale.getDefault()
        }
        engine.setPitch(1.0f)
        engine.setSpeechRate(speechRate)
        engine.setOnUtteranceProgressListener(
          object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) {}

            override fun onDone(utteranceId: String?) {
              mainHandler.post { stopCleanly() }
            }

            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String?) {
              mainHandler.post { stopCleanly() }
            }
          },
        )

        val uttId = "alpha-rem-${System.nanoTime()}"
        val code = engine.speak(spokenText.take(600), TextToSpeech.QUEUE_FLUSH, null, uttId)
        if (code != TextToSpeech.SUCCESS) {
          stopCleanly()
        }
      }
  }

  private fun requestTransientDuckFocus() {
    val req =
      focusRequest
        ?: AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
          .setAudioAttributes(
            AudioAttributes.Builder()
              .setUsage(AudioAttributes.USAGE_ASSISTANT)
              .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
              .build(),
          )
          .build()
          .also { focusRequest = it }
    runCatching { audioManager?.requestAudioFocus(req) }
  }

  private fun abandonFocusSafe() {
    val req = focusRequest ?: return
    runCatching { audioManager?.abandonAudioFocusRequest(req) }
  }

  private fun acquireShortWakeLock() {
    runCatching {
      val pm = getSystemService(PowerManager::class.java) ?: return
      if (wakeLock?.isHeld == true) return
      wakeLock =
        pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "alphagenesis:ReminderSpeaker").apply {
          setReferenceCounted(false)
          acquire(MAX_SERVICE_LIFETIME_MS)
        }
    }
  }

  private fun releaseWakeLockSafe() {
    runCatching {
      if (wakeLock?.isHeld == true) wakeLock?.release()
    }
    wakeLock = null
  }

  private fun stopCleanly() {
    if (!finished.compareAndSet(false, true)) return
    mainHandler.removeCallbacks(watchdogRunnable)
    runCatching { tts?.stop() }
    runCatching { tts?.shutdown() }
    tts = null
    abandonFocusSafe()
    releaseWakeLockSafe()
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  private fun createSpeakerChannel() {
    val mgr = getSystemService(NotificationManager::class.java) ?: return
    val channel =
      NotificationChannel(
        SPEAKER_CHANNEL_ID,
        "Avisos hablados de Alpha",
        NotificationManager.IMPORTANCE_LOW,
      ).apply {
        description = "Canal temporal mientras Alpha lee un recordatorio en voz alta"
      }
    mgr.createNotificationChannel(channel)
  }

  private fun buildNotification(displayTitle: String): Notification {
    val openPending =
      PendingIntent.getActivity(
        this,
        71,
        Intent(this, MainActivity::class.java).apply {
          flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        },
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )

    val stopPending =
      PendingIntent.getService(
        this,
        72,
        Intent(this, AlphaReminderSpeakerService::class.java).apply { action = ACTION_STOP },
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )

    return NotificationCompat.Builder(this, SPEAKER_CHANNEL_ID)
      .setSmallIcon(R.drawable.ic_stat_alpha)
      .setContentTitle("Alpha · Aviso por voz")
      .setContentText(displayTitle)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setContentIntent(openPending)
      .addAction(0, "Silenciar", stopPending)
      .build()
  }

  override fun onDestroy() {
    finished.set(true)
    mainHandler.removeCallbacks(watchdogRunnable)
    runCatching { tts?.stop() }
    runCatching { tts?.shutdown() }
    tts = null
    abandonFocusSafe()
    releaseWakeLockSafe()
    super.onDestroy()
  }

  override fun onBind(intent: Intent?): IBinder? = null

  companion object {
    private const val SPEAKER_CHANNEL_ID = "alpha_reminder_speaker"
    private const val SPEAKER_NOTIF_ID = 9420
    private const val MAX_SERVICE_LIFETIME_MS = 20_000L
    private const val EXTRA_SPOKEN_TEXT = "extra_spoken_text"
    private const val EXTRA_DISPLAY_TITLE = "extra_display_title"
    private const val EXTRA_SPEECH_RATE = "extra_speech_rate"
    private const val ACTION_STOP = "com.alphagenesis.mobile.ACTION_STOP_REMINDER_SPEECH"

    fun start(
      context: Context,
      spokenText: String,
      displayTitle: String,
      speechRate: Float,
    ): Boolean {
      val intent =
        Intent(context.applicationContext, AlphaReminderSpeakerService::class.java).apply {
          putExtra(EXTRA_SPOKEN_TEXT, spokenText)
          putExtra(EXTRA_DISPLAY_TITLE, displayTitle)
          putExtra(EXTRA_SPEECH_RATE, speechRate)
        }
      return runCatching {
        ContextCompat.startForegroundService(context.applicationContext, intent)
        true
      }.getOrDefault(false)
    }
  }
}

package com.alphagenesis.mobile.service

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import androidx.core.app.NotificationCompat
import com.alphagenesis.mobile.MainActivity
import com.alphagenesis.mobile.R
import com.alphagenesis.mobile.core.ReminderSpeechHelper
import com.alphagenesis.mobile.security.AndroidKeyStoreSessionStorage
import java.util.Calendar

object AlphaReminderScheduler {
  const val CHANNEL_ID = "alpha_reminders"
  private const val EXTRA_TITLE = "extra_reminder_title"
  private const val EXTRA_REQ_ID = "extra_reminder_id"

  fun scheduleReminder(
    context: Context,
    title: String,
    minutesFromNow: Int?,
    targetTimeHHmm: String?,
  ): String {
    val appCtx = context.applicationContext
    val triggerMs = computeTriggerMillis(minutesFromNow, targetTimeHHmm)
    val reqId = ((triggerMs / 1000L) % Int.MAX_VALUE).toInt().coerceAtLeast(100)

    val intent =
      Intent(appCtx, AlphaReminderReceiver::class.java).apply {
        putExtra(EXTRA_TITLE, title)
        putExtra(EXTRA_REQ_ID, reqId)
      }
    val pending =
      PendingIntent.getBroadcast(
        appCtx,
        reqId,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )

    val alarmMgr = appCtx.getSystemService(AlarmManager::class.java)
    if (alarmMgr != null) {
      val canExact =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarmMgr.canScheduleExactAlarms()
      val scheduledExact =
        if (canExact) {
          runCatching {
            alarmMgr.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerMs, pending)
            true
          }.getOrDefault(false)
        } else {
          false
        }
      if (!scheduledExact) {
        runCatching { alarmMgr.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerMs, pending) }
      }
    }

    val cal = Calendar.getInstance().apply { timeInMillis = triggerMs }
    val hh = cal.get(Calendar.HOUR_OF_DAY).toString().padStart(2, '0')
    val mm = cal.get(Calendar.MINUTE).toString().padStart(2, '0')
    return "Recordatorio programado para las $hh:$mm · $title"
  }

  private fun computeTriggerMillis(minutesFromNow: Int?, targetTimeHHmm: String?): Long {
    val now = System.currentTimeMillis()
    if (minutesFromNow != null && minutesFromNow > 0) {
      return now + minutesFromNow * 60_000L
    }
    if (!targetTimeHHmm.isNullOrBlank()) {
      val parts = targetTimeHHmm.split(':')
      val hour = parts.getOrNull(0)?.toIntOrNull()?.coerceIn(0, 23)
      val min = parts.getOrNull(1)?.toIntOrNull()?.coerceIn(0, 59)
      if (hour != null && min != null) {
        val cal =
          Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, hour)
            set(Calendar.MINUTE, min)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
            if (timeInMillis <= now + 5_000L) {
              add(Calendar.DAY_OF_MONTH, 1)
            }
          }
        return cal.timeInMillis
      }
    }
    return now + 15 * 60_000L
  }
}

class AlphaReminderReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val title = intent.getStringExtra("extra_reminder_title")?.takeIf { it.isNotBlank() }
      ?: "Recordatorio de Alpha"
    val reqId = intent.getIntExtra("extra_reminder_id", 101)

    val mgr = context.getSystemService(NotificationManager::class.java) ?: return
    val channel =
      NotificationChannel(
        AlphaReminderScheduler.CHANNEL_ID,
        "Recordatorios de Alpha",
        NotificationManager.IMPORTANCE_HIGH,
      )
    mgr.createNotificationChannel(channel)

    val openIntent =
      PendingIntent.getActivity(
        context,
        reqId,
        Intent(context, MainActivity::class.java).apply {
          flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        },
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )

    val notification =
      NotificationCompat.Builder(context, AlphaReminderScheduler.CHANNEL_ID)
        .setSmallIcon(R.drawable.ic_stat_alpha)
        .setContentTitle("Alpha · Recordatorio")
        .setContentText(title)
        .setStyle(NotificationCompat.BigTextStyle().bigText(title))
        .setPriority(NotificationCompat.PRIORITY_HIGH)
        .setAutoCancel(true)
        .setContentIntent(openIntent)
        .build()

    mgr.notify(reqId, notification)

    val session = runCatching { AndroidKeyStoreSessionStorage(context.applicationContext).load() }.getOrNull()
    val prefs = session?.voicePrefs
    val audioMgr = context.getSystemService(AudioManager::class.java)
    val ringerMode = audioMgr?.ringerMode ?: AudioManager.RINGER_MODE_NORMAL
    val audioMode = audioMgr?.mode ?: AudioManager.MODE_NORMAL
    val hasHeadsetOrBt = hasAudioAccessoryConnected(audioMgr)

    val shouldSpeak =
      ReminderSpeechHelper.shouldSpeakReminder(
        speakRemindersEnabled = prefs?.speakRemindersAloud ?: true,
        ringerMode = ringerMode,
        interruptionFilter = mgr.currentInterruptionFilter,
        audioMode = audioMode,
        hasHeadsetOrBluetooth = hasHeadsetOrBt,
      )

    if (shouldSpeak) {
      val spoken =
        ReminderSpeechHelper.buildSpokenReminderMessage(
          username = session?.username.orEmpty(),
          rawTitle = title,
        )
      AlphaReminderSpeakerService.start(
        context = context,
        spokenText = spoken,
        displayTitle = title,
        speechRate = prefs?.speechRate ?: 1.05f,
      )
    }
  }

  private fun hasAudioAccessoryConnected(audioMgr: AudioManager?): Boolean {
    if (audioMgr == null) return false
    val outputs = runCatching { audioMgr.getDevices(AudioManager.GET_DEVICES_OUTPUTS) }.getOrNull()
      ?: return false
    return outputs.any { dev ->
      when (dev.type) {
        AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
        AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
        AudioDeviceInfo.TYPE_WIRED_HEADSET,
        AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
        AudioDeviceInfo.TYPE_USB_HEADSET,
        AudioDeviceInfo.TYPE_HEARING_AID -> true
        else ->
          Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            (dev.type == AudioDeviceInfo.TYPE_BLE_HEADSET ||
              dev.type == AudioDeviceInfo.TYPE_BLE_SPEAKER ||
              dev.type == AudioDeviceInfo.TYPE_BLE_BROADCAST)
      }
    }
  }
}

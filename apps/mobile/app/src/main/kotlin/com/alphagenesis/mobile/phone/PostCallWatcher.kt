package com.alphagenesis.mobile.phone

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.telephony.PhoneStateListener
import android.telephony.TelephonyCallback
import android.telephony.TelephonyManager
import androidx.core.content.ContextCompat

class PostCallWatcher(
  private val context: Context,
  private val onCallEnded: (durationSeconds: Int) -> Unit,
) {
  private val telephony =
    runCatching { context.getSystemService(TelephonyManager::class.java) }.getOrNull()

  private var wasOffhook = false
  private var callStartedAtMs = 0L
  private var callback31: Any? = null
  @Suppress("DEPRECATION")
  private var legacyListener: PhoneStateListener? = null

  fun start() {
    val tm = telephony ?: return
    val granted =
      ContextCompat.checkSelfPermission(context, Manifest.permission.READ_PHONE_STATE) ==
        PackageManager.PERMISSION_GRANTED
    if (!granted) return

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      if (callback31 != null) return
      val cb =
        object : TelephonyCallback(), TelephonyCallback.CallStateListener {
          override fun onCallStateChanged(state: Int) {
            handleStateChange(state)
          }
        }
      runCatching {
        tm.registerTelephonyCallback(context.mainExecutor, cb)
        callback31 = cb
      }
    } else {
      if (legacyListener != null) return
      @Suppress("DEPRECATION")
      val listener =
        object : PhoneStateListener() {
          @Deprecated("Deprecated in Java")
          override fun onCallStateChanged(state: Int, phoneNumber: String?) {
            handleStateChange(state)
          }
        }
      @Suppress("DEPRECATION")
      runCatching {
        tm.listen(listener, PhoneStateListener.LISTEN_CALL_STATE)
        legacyListener = listener
      }
    }
  }

  fun stop() {
    val tm = telephony ?: return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      val cb = callback31 as? TelephonyCallback ?: return
      runCatching { tm.unregisterTelephonyCallback(cb) }
      callback31 = null
    } else {
      @Suppress("DEPRECATION")
      val l = legacyListener ?: return
      @Suppress("DEPRECATION")
      runCatching { tm.listen(l, PhoneStateListener.LISTEN_NONE) }
      legacyListener = null
    }
  }

  private fun handleStateChange(state: Int) {
    when (state) {
      TelephonyManager.CALL_STATE_OFFHOOK -> {
        wasOffhook = true
        if (callStartedAtMs == 0L) callStartedAtMs = System.currentTimeMillis()
      }
      TelephonyManager.CALL_STATE_IDLE -> {
        if (wasOffhook) {
          wasOffhook = false
          val durSec =
            if (callStartedAtMs > 0L) ((System.currentTimeMillis() - callStartedAtMs) / 1000L).toInt().coerceAtLeast(1)
            else 0
          callStartedAtMs = 0L
          onCallEnded(durSec)
        }
      }
    }
  }
}

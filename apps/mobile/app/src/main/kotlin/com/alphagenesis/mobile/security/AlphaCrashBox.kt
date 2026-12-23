package com.alphagenesis.mobile.security

import android.content.Context

data class CapturedCrash(
  val message: String,
  val stack: String,
  val timestampMs: Long,
)

/**
 * Caja negra ligera en disco privado para capturar cualquier cierre inesperado en Android
 * y enviarlo automáticamente al panel de telemetría del creador en el siguiente arranque.
 */
object AlphaCrashBox {
  private const val PREFS_NAME = "alpha_crash_box"
  private const val KEY_MSG = "last_msg"
  private const val KEY_STACK = "last_stack"
  private const val KEY_TS = "last_ts"
  private var installed = false

  fun install(context: Context) {
    if (installed) return
    installed = true
    val appCtx = context.applicationContext
    val previousHandler = Thread.getDefaultUncaughtExceptionHandler()

    Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
      runCatching {
        val rawMsg = "${throwable::class.java.simpleName}: ${throwable.message ?: "Error sin detalle"}"
        val cleanMsg = sanitizeSecrets(rawMsg).take(800)
        val cleanStack = sanitizeSecrets(throwable.stackTraceToString()).take(2800)
        appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
          .edit()
          .putString(KEY_MSG, cleanMsg)
          .putString(KEY_STACK, cleanStack)
          .putLong(KEY_TS, System.currentTimeMillis())
          .commit()
      }
      previousHandler?.uncaughtException(thread, throwable)
    }
  }

  fun consumePendingCrash(context: Context): CapturedCrash? {
    val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val msg = prefs.getString(KEY_MSG, null) ?: return null
    val stack = prefs.getString(KEY_STACK, "").orEmpty()
    val ts = prefs.getLong(KEY_TS, 0L)
    prefs.edit().clear().apply()
    return CapturedCrash(message = msg, stack = stack, timestampMs = ts)
  }

  private fun sanitizeSecrets(value: String): String =
    value
      .replace(Regex("""ALPHA-[A-Za-z0-9._-]+"""), "ALPHA-***")
      .replace(Regex("""Bearer\s+\S+""", RegexOption.IGNORE_CASE), "Bearer ***")
}

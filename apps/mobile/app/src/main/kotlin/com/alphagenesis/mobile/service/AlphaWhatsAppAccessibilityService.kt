package com.alphagenesis.mobile.service

import android.accessibilityservice.AccessibilityService
import android.content.ComponentName
import android.content.Context
import android.provider.Settings
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow

data class PendingWhatsAppDispatch(
  val phone: String,
  val text: String,
  val expiresAtMs: Long,
)

class AlphaWhatsAppAccessibilityService : AccessibilityService() {

  override fun onAccessibilityEvent(event: AccessibilityEvent?) {
    val active = currentPending ?: return
    val now = System.currentTimeMillis()
    if (now > active.expiresAtMs) {
      currentPending = null
      return
    }
    val pkg = event?.packageName?.toString().orEmpty()
    if (pkg != "com.whatsapp" && pkg != "com.whatsapp.w4b") return

    val root = rootInActiveWindow ?: return
    val sendNode = findSendButtonNode(root) ?: return
    currentPending = null
    val clicked = sendNode.performAction(AccessibilityNodeInfo.ACTION_CLICK)
    _dispatchEvents.tryEmit(
      if (clicked) "Mensaje enviado en WhatsApp." else "WhatsApp abierto (pulsa enviar manualmente).",
    )
  }

  override fun onInterrupt() {
    currentPending = null
  }

  private fun findSendButtonNode(node: AccessibilityNodeInfo?): AccessibilityNodeInfo? {
    if (node == null) return null
    val resId = node.viewIdResourceName.orEmpty().lowercase()
    val desc = node.contentDescription?.toString().orEmpty().trim().lowercase()
    val isSendId =
      resId == "com.whatsapp:id/send" ||
        resId == "com.whatsapp.w4b:id/send" ||
        resId.endsWith(":id/send")
    val isSendDesc = desc == "enviar" || desc == "send" || desc == "enviar mensaje"

    if ((isSendId || isSendDesc) && node.isEnabled && node.isVisibleToUser && node.isClickable) {
      return node
    }
    for (i in 0 until node.childCount) {
      val child = node.getChild(i) ?: continue
      val hit = findSendButtonNode(child)
      if (hit != null) return hit
    }
    return null
  }

  companion object {
    @Volatile
    private var currentPending: PendingWhatsAppDispatch? = null

    private val _dispatchEvents = MutableSharedFlow<String>(extraBufferCapacity = 4)
    val dispatchEvents: SharedFlow<String> = _dispatchEvents.asSharedFlow()

    fun armAutoSend(phone: String, text: String, windowMs: Long = 15_000L) {
      currentPending =
        PendingWhatsAppDispatch(
          phone = phone,
          text = text,
          expiresAtMs = System.currentTimeMillis() + windowMs.coerceIn(5_000L, 25_000L),
        )
    }

    fun disarm() {
      currentPending = null
    }

    fun isEnabledInSettings(context: Context): Boolean {
      val expected = ComponentName(context, AlphaWhatsAppAccessibilityService::class.java).flattenToString()
      val enabledServices =
        runCatching {
          Settings.Secure.getString(
            context.contentResolver,
            Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES,
          )
        }.getOrNull().orEmpty()
      return enabledServices.split(':').any { it.equals(expected, ignoreCase = true) }
    }
  }
}

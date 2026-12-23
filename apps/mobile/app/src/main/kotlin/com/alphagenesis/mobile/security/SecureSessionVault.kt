package com.alphagenesis.mobile.security

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import com.alphagenesis.mobile.BuildConfig
import com.alphagenesis.mobile.core.ChatMessage
import com.alphagenesis.mobile.core.SessionConfig
import com.alphagenesis.mobile.core.SharedMemoryItem
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json

interface SessionStorage {
  fun load(): SessionConfig
  fun save(config: SessionConfig)
  fun clearToken(): SessionConfig
  fun wipeAll(): SessionConfig
  fun getOrCreateDeviceId(): String
  fun loadHistory(): List<ChatMessage>
  fun saveHistory(messages: List<ChatMessage>)
  fun clearHistory()
  fun loadSharedMemories(): List<SharedMemoryItem> = emptyList()
  fun saveSharedMemories(items: List<SharedMemoryItem>) {}
  fun clearSharedMemories() {}
}

class InMemorySessionStorage(
  initial: SessionConfig =
    SessionConfig(
      gatewayUrl = "https://alpha-cloud-gateway.alphagenesis.workers.dev",
      deviceId = "andr_test_device",
    )
) : SessionStorage {
  private var current: SessionConfig = initial
  private var history: List<ChatMessage> = emptyList()
  private var sharedMemories: List<SharedMemoryItem> = emptyList()

  override fun load(): SessionConfig = current

  override fun save(config: SessionConfig) {
    current = config
  }

  override fun clearToken(): SessionConfig {
    current = current.copy(token = "", planSnapshot = null)
    history = emptyList()
    sharedMemories = emptyList()
    return current
  }

  override fun wipeAll(): SessionConfig {
    current = SessionConfig(gatewayUrl = current.gatewayUrl, deviceId = current.deviceId)
    history = emptyList()
    sharedMemories = emptyList()
    return current
  }

  override fun getOrCreateDeviceId(): String {
    if (current.deviceId.isBlank()) {
      current = current.copy(deviceId = "andr_" + UUID.randomUUID().toString().replace("-", "").take(16))
    }
    return current.deviceId
  }

  override fun loadHistory(): List<ChatMessage> = history

  override fun saveHistory(messages: List<ChatMessage>) {
    history = messages.takeLast(60)
  }

  override fun clearHistory() {
    history = emptyList()
  }

  override fun loadSharedMemories(): List<SharedMemoryItem> = sharedMemories

  override fun saveSharedMemories(items: List<SharedMemoryItem>) {
    sharedMemories = items.take(60)
  }

  override fun clearSharedMemories() {
    sharedMemories = emptyList()
  }
}

/**
 * Almacena sesión, token e historial cifrados en AndroidKeyStore (AES-256-GCM) dentro de
 * SharedPreferences privadas excluidas de copias de seguridad.
 */
class AndroidKeyStoreSessionStorage(context: Context) : SessionStorage {
  private val appContext = context.applicationContext
  private val prefs = appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
  private val json = Json {
    ignoreUnknownKeys = true
    encodeDefaults = true
  }

  override fun getOrCreateDeviceId(): String {
    val existing = prefs.getString(KEY_DEVICE_ID, null)?.trim()
    if (!existing.isNullOrBlank()) return existing
    val generated = "andr_" + UUID.randomUUID().toString().replace("-", "").take(16)
    prefs.edit().putString(KEY_DEVICE_ID, generated).apply()
    return generated
  }

  override fun load(): SessionConfig {
    val deviceId = getOrCreateDeviceId()
    val fallback =
      SessionConfig(
        gatewayUrl = BuildConfig.DEFAULT_GATEWAY_URL,
        deviceId = deviceId,
      )
    val encoded = prefs.getString(KEY_ENCRYPTED_SESSION, null) ?: return fallback
    return try {
      val decrypted = decrypt(encoded)
      val decoded = json.decodeFromString(SessionConfig.serializer(), decrypted)
      decoded.copy(
        gatewayUrl = decoded.gatewayUrl.ifBlank { BuildConfig.DEFAULT_GATEWAY_URL },
        deviceId = deviceId,
      )
    } catch (_: Exception) {
      prefs.edit().remove(KEY_ENCRYPTED_SESSION).apply()
      fallback
    }
  }

  override fun save(config: SessionConfig) {
    val deviceId = config.deviceId.ifBlank { getOrCreateDeviceId() }
    val normalized =
      config.copy(
        gatewayUrl = config.gatewayUrl.trim().ifBlank { BuildConfig.DEFAULT_GATEWAY_URL },
        token = config.token.trim(),
        deviceId = deviceId,
      )
    val serialized = json.encodeToString(SessionConfig.serializer(), normalized)
    val encrypted = encrypt(serialized)
    prefs.edit().putString(KEY_ENCRYPTED_SESSION, encrypted).apply()
  }

  override fun clearToken(): SessionConfig {
    val cleared = load().copy(token = "", planSnapshot = null)
    save(cleared)
    clearHistory()
    clearSharedMemories()
    return cleared
  }

  override fun wipeAll(): SessionConfig {
    val deviceId = getOrCreateDeviceId()
    val clean =
      SessionConfig(
        gatewayUrl = BuildConfig.DEFAULT_GATEWAY_URL,
        deviceId = deviceId,
      )
    save(clean)
    clearHistory()
    clearSharedMemories()
    return clean
  }

  override fun loadHistory(): List<ChatMessage> {
    val encoded = prefs.getString(KEY_ENCRYPTED_HISTORY, null) ?: return emptyList()
    return try {
      val decrypted = decrypt(encoded)
      json.decodeFromString(ListSerializer(ChatMessage.serializer()), decrypted)
    } catch (_: Exception) {
      prefs.edit().remove(KEY_ENCRYPTED_HISTORY).apply()
      emptyList()
    }
  }

  override fun saveHistory(messages: List<ChatMessage>) {
    val capped = messages.takeLast(60)
    if (capped.isEmpty()) {
      clearHistory()
      return
    }
    try {
      val serialized = json.encodeToString(ListSerializer(ChatMessage.serializer()), capped)
      val encrypted = encrypt(serialized)
      prefs.edit().putString(KEY_ENCRYPTED_HISTORY, encrypted).apply()
    } catch (_: Exception) {
      // No bloquear conversación si el almacenamiento cifrado falla puntualmente.
    }
  }

  override fun clearHistory() {
    prefs.edit().remove(KEY_ENCRYPTED_HISTORY).apply()
  }

  override fun loadSharedMemories(): List<SharedMemoryItem> {
    val encoded = prefs.getString(KEY_ENCRYPTED_MEMORIES, null) ?: return emptyList()
    return try {
      val decrypted = decrypt(encoded)
      json.decodeFromString(ListSerializer(SharedMemoryItem.serializer()), decrypted)
    } catch (_: Exception) {
      prefs.edit().remove(KEY_ENCRYPTED_MEMORIES).apply()
      emptyList()
    }
  }

  override fun saveSharedMemories(items: List<SharedMemoryItem>) {
    val capped = items.take(60)
    if (capped.isEmpty()) {
      clearSharedMemories()
      return
    }
    try {
      val serialized = json.encodeToString(ListSerializer(SharedMemoryItem.serializer()), capped)
      val encrypted = encrypt(serialized)
      prefs.edit().putString(KEY_ENCRYPTED_MEMORIES, encrypted).apply()
    } catch (_: Exception) {}
  }

  override fun clearSharedMemories() {
    prefs.edit().remove(KEY_ENCRYPTED_MEMORIES).apply()
  }

  private fun getOrCreateKey(): SecretKey {
    val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
    val existing = keyStore.getKey(KEY_ALIAS, null) as? SecretKey
    if (existing != null) return existing

    val keyGen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
    val spec =
      KeyGenParameterSpec.Builder(
          KEY_ALIAS,
          KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
        )
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .build()
    keyGen.init(spec)
    return keyGen.generateKey()
  }

  private fun encrypt(plainText: String): String {
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
    val iv = cipher.iv
    val cipherText = cipher.doFinal(plainText.toByteArray(StandardCharsets.UTF_8))
    val combined = ByteArray(1 + iv.size + cipherText.size)
    combined[0] = iv.size.toByte()
    System.arraycopy(iv, 0, combined, 1, iv.size)
    System.arraycopy(cipherText, 0, combined, 1 + iv.size, cipherText.size)
    return Base64.encodeToString(combined, Base64.NO_WRAP)
  }

  private fun decrypt(encoded: String): String {
    val combined = Base64.decode(encoded, Base64.NO_WRAP)
    val ivLength = combined[0].toInt() and 0xFF
    require(ivLength in 12..16 && combined.size > 1 + ivLength) { "Invalid cipher payload" }
    val iv = combined.copyOfRange(1, 1 + ivLength)
    val cipherText = combined.copyOfRange(1 + ivLength, combined.size)
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(128, iv))
    val plainBytes = cipher.doFinal(cipherText)
    return String(plainBytes, StandardCharsets.UTF_8)
  }

  companion object {
    private const val ANDROID_KEYSTORE = "AndroidKeyStore"
    private const val KEY_ALIAS = "alpha_genesis_mobile_session_key_v1"
    private const val TRANSFORMATION = "AES/GCM/NoPadding"
    private const val PREFS_NAME = "alpha_secure_vault"
    private const val KEY_ENCRYPTED_SESSION = "session_v1"
    private const val KEY_ENCRYPTED_HISTORY = "history_v1"
    private const val KEY_ENCRYPTED_MEMORIES = "shared_memories_v1"
    private const val KEY_DEVICE_ID = "device_id_v1"
  }
}

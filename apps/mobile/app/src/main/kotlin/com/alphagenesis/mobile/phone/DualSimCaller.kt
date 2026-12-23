package com.alphagenesis.mobile.phone

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.ContactsContract
import android.provider.SimPhonebookContract
import android.telecom.PhoneAccountHandle
import android.telecom.TelecomManager
import android.telephony.SubscriptionInfo
import android.telephony.SubscriptionManager
import androidx.core.content.ContextCompat
import com.alphagenesis.mobile.core.MobileActionItem
import com.alphagenesis.mobile.core.PendingCallConfirmation
import com.alphagenesis.mobile.core.SimSlotInfo
import java.text.Normalizer

object DualSimCaller {
  fun hasCallingPermissions(context: Context): Boolean {
    val contacts =
      ContextCompat.checkSelfPermission(context, Manifest.permission.READ_CONTACTS) ==
        PackageManager.PERMISSION_GRANTED
    val phone =
      ContextCompat.checkSelfPermission(context, Manifest.permission.CALL_PHONE) ==
        PackageManager.PERMISSION_GRANTED
    val state =
      ContextCompat.checkSelfPermission(context, Manifest.permission.READ_PHONE_STATE) ==
        PackageManager.PERMISSION_GRANTED
    return contacts && phone && state
  }

  fun hasBasicSimDetectionPermissions(context: Context): Boolean {
    val contacts =
      ContextCompat.checkSelfPermission(context, Manifest.permission.READ_CONTACTS) ==
        PackageManager.PERMISSION_GRANTED
    val state =
      ContextCompat.checkSelfPermission(context, Manifest.permission.READ_PHONE_STATE) ==
        PackageManager.PERMISSION_GRANTED
    return contacts && state
  }

  @SuppressLint("MissingPermission")
  fun listActiveSims(context: Context): List<SimSlotInfo> {
    if (
      ContextCompat.checkSelfPermission(context, Manifest.permission.READ_PHONE_STATE) !=
        PackageManager.PERMISSION_GRANTED
    ) {
      return emptyList()
    }

    val telecom = runCatching { context.getSystemService(TelecomManager::class.java) }.getOrNull()
    val subMgr = runCatching { context.getSystemService(SubscriptionManager::class.java) }.getOrNull()
    val subs: List<SubscriptionInfo> =
      runCatching { subMgr?.activeSubscriptionInfoList }.getOrNull().orEmpty()
    val handles: List<PhoneAccountHandle> =
      runCatching { telecom?.callCapablePhoneAccounts }.getOrNull().orEmpty()

    if (subs.isEmpty()) {
      return handles.mapIndexed { idx, handle ->
        SimSlotInfo(
          slotIndex = idx + 1,
          displayLabel = "SIM ${idx + 1}",
          accountHandleId = handle.id.orEmpty(),
          subscriptionId = idx + 1,
        )
      }
    }

    return subs.sortedBy { it.simSlotIndex }.mapIndexed { idx, sub ->
      val matchingHandle =
        handles.firstOrNull { h ->
          val hId = h.id.orEmpty()
          hId.contains(sub.subscriptionId.toString()) ||
            (!sub.iccId.isNullOrBlank() && hId.contains(sub.iccId, ignoreCase = true))
        } ?: handles.getOrNull(idx)

      val carrier = sub.carrierName?.toString()?.takeIf { it.isNotBlank() } ?: sub.displayName?.toString()
      val slotNum = if (sub.simSlotIndex >= 0) sub.simSlotIndex + 1 else idx + 1
      val label =
        if (!carrier.isNullOrBlank()) "SIM $slotNum · $carrier"
        else "SIM $slotNum"

      SimSlotInfo(
        slotIndex = slotNum,
        displayLabel = label,
        accountHandleId = matchingHandle?.id.orEmpty(),
        subscriptionId = sub.subscriptionId,
      )
    }
  }

  @SuppressLint("MissingPermission")
  fun resolveCallConfirmation(
    context: Context,
    action: MobileActionItem.CallAction,
  ): PendingCallConfirmation? {
    val availableSims = listActiveSims(context)
    var resolvedName = action.contactName.trim()
    var resolvedNumber = sanitizePhoneNumber(action.phoneNumber)
    var rawSimHintSlot: Int? = null
    var detectionSource = "SIM predeterminada"

    if (
      ContextCompat.checkSelfPermission(context, Manifest.permission.READ_CONTACTS) ==
        PackageManager.PERMISSION_GRANTED &&
      (resolvedNumber.isBlank() || resolvedName.isNotBlank())
    ) {
      val contactMatch = findMatchingContact(context, action.contactName, resolvedNumber)
      if (contactMatch != null) {
        if (resolvedName.isBlank()) resolvedName = contactMatch.name
        if (resolvedNumber.isBlank()) resolvedNumber = sanitizePhoneNumber(contactMatch.phone)
        val simSlot = detectContactSimSlot(context, contactMatch, availableSims)
        if (simSlot != null) {
          rawSimHintSlot = simSlot
          detectionSource = "Contacto guardado en SIM $simSlot"
        }
      }
    }

    if (resolvedNumber.isBlank()) return null

    val requestedSlot =
      when (action.simPreference.trim()) {
        "1" -> 1
        "2" -> 2
        else -> null
      }
    val chosenSim =
      when {
        requestedSlot != null -> {
          detectionSource = "Elegida por voz (SIM $requestedSlot)"
          availableSims.firstOrNull { it.slotIndex == requestedSlot }
        }
        rawSimHintSlot != null -> availableSims.firstOrNull { it.slotIndex == rawSimHintSlot }
        else -> availableSims.firstOrNull()
      }

    return PendingCallConfirmation(
      displayName = resolvedName.ifBlank { resolvedNumber },
      phoneNumber = resolvedNumber,
      detectedSimLabel = chosenSim?.displayLabel ?: "SIM predeterminada del sistema",
      detectionSource = detectionSource,
      selectedAccountHandleId = chosenSim?.accountHandleId?.takeIf { it.isNotBlank() },
      availableSims = availableSims,
    )
  }

  @SuppressLint("MissingPermission")
  fun placeDirectOrDialCall(
    context: Context,
    phoneNumber: String,
    accountHandleId: String?,
  ): Boolean {
    val cleanNumber = sanitizePhoneNumber(phoneNumber)
    if (cleanNumber.isBlank()) return false
    val uri = Uri.fromParts("tel", cleanNumber, null)

    if (
      ContextCompat.checkSelfPermission(context, Manifest.permission.CALL_PHONE) ==
        PackageManager.PERMISSION_GRANTED
    ) {
      val telecom = runCatching { context.getSystemService(TelecomManager::class.java) }.getOrNull()
      if (telecom != null) {
        val extras = Bundle()
        if (
          !accountHandleId.isNullOrBlank() &&
          ContextCompat.checkSelfPermission(context, Manifest.permission.READ_PHONE_STATE) ==
            PackageManager.PERMISSION_GRANTED
        ) {
          val matchingHandle =
            runCatching { telecom.callCapablePhoneAccounts }
              .getOrNull()
              ?.firstOrNull { it.id == accountHandleId }
          if (matchingHandle != null) {
            extras.putParcelable(TelecomManager.EXTRA_PHONE_ACCOUNT_HANDLE, matchingHandle)
          }
        }
        val placed =
          runCatching {
            telecom.placeCall(uri, extras)
            true
          }.getOrDefault(false)
        if (placed) return true
      }
    }

    val dialIntent =
      Intent(Intent.ACTION_DIAL, uri).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
    return runCatching {
      context.startActivity(dialIntent)
      true
    }.getOrDefault(false)
  }

  private data class MatchedContact(
    val contactId: Long,
    val rawContactId: Long,
    val name: String,
    val phone: String,
    val accountType: String,
    val accountName: String,
  )

  private fun findMatchingContact(
    context: Context,
    queryName: String,
    queryPhone: String,
  ): MatchedContact? {
    val targetNorm = normalizeText(queryName)
    // Consultar solo columnas estándar garantizadas en ContactsContract.CommonDataKinds.Phone
    val projection =
      arrayOf(
        ContactsContract.CommonDataKinds.Phone.CONTACT_ID,
        ContactsContract.CommonDataKinds.Phone.RAW_CONTACT_ID,
        ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
        ContactsContract.CommonDataKinds.Phone.NUMBER,
      )

    var bestMatch: MatchedContact? = null
    var bestScore = 0

    runCatching {
      context.contentResolver.query(
        ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
        projection,
        null,
        null,
        null,
      )?.use { cursor ->
        val colContactId = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.CONTACT_ID)
        val colRawId = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.RAW_CONTACT_ID)
        val colName = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME)
        val colPhone = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.NUMBER)
        if (colName < 0 || colPhone < 0) return@use

        while (cursor.moveToNext()) {
          val name = cursor.getString(colName).orEmpty()
          val phone = cursor.getString(colPhone).orEmpty()
          val normName = normalizeText(name)
          val normPhone = sanitizePhoneNumber(phone)

          val score =
            when {
              queryPhone.isNotBlank() && normPhone.endsWith(queryPhone.takeLast(8)) -> 100
              targetNorm.isNotBlank() && normName == targetNorm -> 95
              targetNorm.isNotBlank() && normName.startsWith(targetNorm) -> 80
              targetNorm.isNotBlank() && normName.contains(targetNorm) -> 60
              else -> 0
            }
          if (score > bestScore) {
            bestScore = score
            bestMatch =
              MatchedContact(
                contactId = if (colContactId >= 0) cursor.getLong(colContactId) else -1L,
                rawContactId = if (colRawId >= 0) cursor.getLong(colRawId) else -1L,
                name = name,
                phone = phone,
                accountType = "",
                accountName = "",
              )
          }
        }
      }
    }

    val matched = bestMatch ?: return null
    if (matched.rawContactId < 0L) return matched

    // Consulta separada y segura a RawContacts para leer ACCOUNT_TYPE / ACCOUNT_NAME sin fallar en OEMs.
    val (accType, accName) = queryRawAccount(context, matched.rawContactId)
    return matched.copy(accountType = accType, accountName = accName)
  }

  private fun queryRawAccount(context: Context, rawContactId: Long): Pair<String, String> {
    return runCatching {
      context.contentResolver.query(
        ContactsContract.RawContacts.CONTENT_URI,
        arrayOf(
          ContactsContract.RawContacts.ACCOUNT_TYPE,
          ContactsContract.RawContacts.ACCOUNT_NAME,
        ),
        "${ContactsContract.RawContacts._ID} = ?",
        arrayOf(rawContactId.toString()),
        null,
      )?.use { c ->
        if (c.moveToFirst()) {
          val colT = c.getColumnIndex(ContactsContract.RawContacts.ACCOUNT_TYPE)
          val colN = c.getColumnIndex(ContactsContract.RawContacts.ACCOUNT_NAME)
          val t = if (colT >= 0) c.getString(colT).orEmpty() else ""
          val n = if (colN >= 0) c.getString(colN).orEmpty() else ""
          return@use t to n
        }
        "" to ""
      } ?: ("" to "")
    }.getOrDefault("" to "")
  }

  private fun detectContactSimSlot(
    context: Context,
    match: MatchedContact,
    availableSims: List<SimSlotInfo>,
  ): Int? {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && availableSims.isNotEmpty()) {
      val cleanTargetDigits = sanitizePhoneNumber(match.phone).takeLast(8)
      val normTargetName = normalizeText(match.name)
      for (sim in availableSims) {
        val foundInSim =
          runCatching {
            val uri =
              SimPhonebookContract.ElementaryFiles.getItemUri(
                sim.subscriptionId,
                SimPhonebookContract.ElementaryFiles.EF_ADN,
              )
            context.contentResolver.query(
              uri,
              arrayOf(
                SimPhonebookContract.SimRecords.NAME,
                SimPhonebookContract.SimRecords.PHONE_NUMBER,
              ),
              null,
              null,
              null,
            )?.use { c ->
              while (c.moveToNext()) {
                val simName = normalizeText(c.getString(0).orEmpty())
                val simNum = sanitizePhoneNumber(c.getString(1).orEmpty()).takeLast(8)
                if (
                  (cleanTargetDigits.isNotBlank() && simNum == cleanTargetDigits) ||
                  (normTargetName.isNotBlank() && simName == normTargetName)
                ) {
                  return@use true
                }
              }
              false
            } == true
          }.getOrDefault(false)

        if (foundInSim) return sim.slotIndex
      }
    }

    val meta = "${match.accountType} ${match.accountName}".lowercase()
    if (meta.contains("sim") || meta.contains("icc") || meta.contains("usim")) {
      return when {
        meta.contains("2") -> 2
        meta.contains("1") -> 1
        else -> 1
      }
    }
    return null
  }

  private fun sanitizePhoneNumber(raw: String): String =
    raw.trim().filter { it.isDigit() || it == '+' }

  private fun normalizeText(input: String): String {
    val decomposed = Normalizer.normalize(input.lowercase().trim(), Normalizer.Form.NFD)
    return decomposed.replace(Regex("""\p{InCombiningDiacriticalMarks}+"""), "")
  }
}

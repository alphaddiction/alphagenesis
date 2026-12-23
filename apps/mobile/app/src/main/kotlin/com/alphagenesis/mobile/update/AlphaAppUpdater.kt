package com.alphagenesis.mobile.update

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.core.content.FileProvider
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import okhttp3.OkHttpClient
import okhttp3.Request

@Serializable
data class ReleaseUpdateInfo(
  val versionName: String,
  val releaseTag: String,
  val downloadUrl: String,
  val assetName: String,
  val sizeBytes: Long,
  val releaseNotes: String = "",
)

sealed interface UpdateCheckOutcome {
  data class UpToDate(val currentVersion: String, val latestTag: String) : UpdateCheckOutcome
  data class Available(val info: ReleaseUpdateInfo) : UpdateCheckOutcome
}

sealed interface InstallLaunchOutcome {
  data object InstallerOpened : InstallLaunchOutcome
  data object NeedsInstallPermissionSetting : InstallLaunchOutcome
}

interface UpdateController {
  suspend fun checkLatest(currentVersion: String): Result<UpdateCheckOutcome>

  suspend fun downloadAndInstall(
    info: ReleaseUpdateInfo,
    onProgress: (Int) -> Unit = {},
  ): Result<InstallLaunchOutcome>
}

class NoopUpdateController : UpdateController {
  override suspend fun checkLatest(currentVersion: String): Result<UpdateCheckOutcome> =
    Result.success(UpdateCheckOutcome.UpToDate(currentVersion, "v$currentVersion"))

  override suspend fun downloadAndInstall(
    info: ReleaseUpdateInfo,
    onProgress: (Int) -> Unit,
  ): Result<InstallLaunchOutcome> = Result.success(InstallLaunchOutcome.InstallerOpened)
}

object AlphaReleaseUpdateParser {
  private val json = Json { ignoreUnknownKeys = true }

  @Serializable
  private data class GithubAssetDto(
    val name: String = "",
    val size: Long = 0L,
    @SerialName("browser_download_url") val browserDownloadUrl: String = "",
  )

  @Serializable
  private data class GithubReleaseDto(
    @SerialName("tag_name") val tagName: String = "",
    val draft: Boolean = false,
    val prerelease: Boolean = false,
    val body: String = "",
    val assets: List<GithubAssetDto> = emptyList(),
  )

  fun normalizeVersion(raw: String): String =
    raw.trim().removePrefix("v").removePrefix("V").substringBefore("-").substringBefore("+")

  fun isNewerVersion(remoteTagOrVersion: String, currentVersion: String): Boolean {
    val remoteParts = parseNumericParts(remoteTagOrVersion)
    val currentParts = parseNumericParts(currentVersion)
    val count = maxOf(remoteParts.size, currentParts.size, 3)
    for (idx in 0 until count) {
      val r = remoteParts.getOrElse(idx) { 0 }
      val c = currentParts.getOrElse(idx) { 0 }
      if (r != c) return r > c
    }
    return false
  }

  private fun parseNumericParts(raw: String): List<Int> =
    normalizeVersion(raw)
      .split(".")
      .map { segment -> segment.takeWhile { it.isDigit() }.toIntOrNull() ?: 0 }

  fun parseLatestRelease(jsonBody: String, currentVersion: String): Result<UpdateCheckOutcome> =
    runCatching {
      val release = json.decodeFromString(GithubReleaseDto.serializer(), jsonBody)
      if (release.draft || release.prerelease || release.tagName.isBlank()) {
        return@runCatching UpdateCheckOutcome.UpToDate(
          currentVersion = normalizeVersion(currentVersion),
          latestTag = release.tagName.ifBlank { "v${normalizeVersion(currentVersion)}" },
        )
      }

      val cleanRemote = normalizeVersion(release.tagName)
      val cleanCurrent = normalizeVersion(currentVersion)
      if (!isNewerVersion(cleanRemote, cleanCurrent)) {
        return@runCatching UpdateCheckOutcome.UpToDate(
          currentVersion = cleanCurrent,
          latestTag = release.tagName,
        )
      }

      val apkAsset =
        release.assets.firstOrNull { asset ->
          asset.name.contains("Alpha-Mobile", ignoreCase = true) &&
            asset.name.endsWith(".apk", ignoreCase = true)
        }
          ?: release.assets.firstOrNull { it.name.endsWith(".apk", ignoreCase = true) }
          ?: throw IllegalStateException(
            "La versión ${release.tagName} aún no tiene el archivo APK listo para descargar.",
          )

      val url = apkAsset.browserDownloadUrl.trim()
      require(
        url.startsWith("https://github.com/") ||
          url.startsWith("https://objects.githubusercontent.com/"),
      ) {
        "URL de descarga no reconocida: $url"
      }

      UpdateCheckOutcome.Available(
        ReleaseUpdateInfo(
          versionName = cleanRemote,
          releaseTag = release.tagName,
          downloadUrl = url,
          assetName = apkAsset.name,
          sizeBytes = apkAsset.size,
          releaseNotes = release.body.trim().take(600),
        ),
      )
    }
}

class AndroidAppUpdater(
  context: Context,
  private val client: OkHttpClient =
    OkHttpClient.Builder()
      .connectTimeout(15, TimeUnit.SECONDS)
      .readTimeout(120, TimeUnit.SECONDS)
      .followRedirects(true)
      .build(),
) : UpdateController {
  private val appContext = context.applicationContext

  override suspend fun checkLatest(currentVersion: String): Result<UpdateCheckOutcome> =
    withContext(Dispatchers.IO) {
      runCatching {
        val req =
          Request.Builder()
            .url(LATEST_RELEASE_API_URL)
            .header("Accept", "application/vnd.github+json")
            .header("User-Agent", "Alpha-Mobile/${AlphaReleaseUpdateParser.normalizeVersion(currentVersion)}")
            .get()
            .build()

        client.newCall(req).execute().use { resp ->
          val body = resp.body?.string().orEmpty()
          if (!resp.isSuccessful) {
            throw IllegalStateException("GitHub respondió ${resp.code} al comprobar actualizaciones.")
          }
          AlphaReleaseUpdateParser.parseLatestRelease(body, currentVersion).getOrThrow()
        }
      }
    }

  override suspend fun downloadAndInstall(
    info: ReleaseUpdateInfo,
    onProgress: (Int) -> Unit,
  ): Result<InstallLaunchOutcome> =
    runCatching {
      val updatesDir = File(appContext.cacheDir, "updates").apply { mkdirs() }
      val targetApk = File(updatesDir, "alpha-mobile-${info.versionName}.apk")

      // Reutilizamos el APK si ya estaba descargado íntegro (p. ej. tras activar permiso en Ajustes).
      val expectedBytes = info.sizeBytes
      val alreadyValid =
        targetApk.exists() &&
          targetApk.length() >= MIN_VALID_APK_BYTES &&
          (expectedBytes <= 0L || targetApk.length() == expectedBytes)

      if (!alreadyValid) {
        withContext(Dispatchers.IO) {
          updatesDir.listFiles()?.forEach { old ->
            if (old.name.endsWith(".apk") && old != targetApk) {
              runCatching { old.delete() }
            }
          }
          val tempFile = File(updatesDir, "${targetApk.name}.part")
          runCatching { tempFile.delete() }

          val req =
            Request.Builder()
              .url(info.downloadUrl)
              .header("User-Agent", "Alpha-Mobile/${info.versionName}")
              .get()
              .build()

          client.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) {
              throw IllegalStateException("No se pudo descargar el instalador (${resp.code}).")
            }
            val body = resp.body ?: throw IllegalStateException("Respuesta de descarga vacía.")
            val total = body.contentLength().takeIf { it > 0L } ?: info.sizeBytes
            var downloaded = 0L
            var lastReportedPct = -1

            body.byteStream().use { input ->
              FileOutputStream(tempFile).use { output ->
                val buffer = ByteArray(16 * 1024)
                while (true) {
                  val read = input.read(buffer)
                  if (read < 0) break
                  output.write(buffer, 0, read)
                  downloaded += read
                  if (total > 0L) {
                    val pct = ((downloaded * 100L) / total).toInt().coerceIn(0, 100)
                    if (pct != lastReportedPct) {
                      lastReportedPct = pct
                      onProgress(pct)
                    }
                  }
                }
                output.flush()
              }
            }
          }

          check(tempFile.length() >= MIN_VALID_APK_BYTES) {
            runCatching { tempFile.delete() }
            "El archivo descargado no parece un APK válido."
          }
          runCatching { targetApk.delete() }
          check(tempFile.renameTo(targetApk)) {
            "No se pudo guardar el paquete de actualización."
          }
        }
      }
      onProgress(100)

      if (!appContext.packageManager.canRequestPackageInstalls()) {
        val settingsIntent =
          Intent(
            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
            Uri.parse("package:${appContext.packageName}"),
          ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        appContext.startActivity(settingsIntent)
        return@runCatching InstallLaunchOutcome.NeedsInstallPermissionSetting
      }

      val apkUri =
        FileProvider.getUriForFile(
          appContext,
          "${appContext.packageName}.fileprovider",
          targetApk,
        )
      val installIntent =
        Intent(Intent.ACTION_VIEW).apply {
          setDataAndType(apkUri, "application/vnd.android.package-archive")
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
      appContext.startActivity(installIntent)
      InstallLaunchOutcome.InstallerOpened
    }

  companion object {
    const val LATEST_RELEASE_API_URL =
      "https://api.github.com/repos/alphaddiction/alphagenesis/releases/latest"
    private const val MIN_VALID_APK_BYTES = 1_000_000L
  }
}

package com.alphagenesis.mobile.media

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.net.Uri
import android.os.Build
import android.util.Base64
import androidx.core.content.FileProvider
import com.alphagenesis.mobile.core.PendingImageAttachment
import java.io.ByteArrayOutputStream
import java.io.File
import kotlin.math.max
import kotlin.math.roundToInt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

object ImageUtils {
  private const val MAX_DIMENSION_PX = 1024
  private const val JPEG_QUALITY = 82

  fun createTempCameraUri(context: Context): Uri {
    val dir = File(context.cacheDir, "camera").apply { mkdirs() }
    val photoFile = File.createTempFile("alpha_cam_", ".jpg", dir)
    return FileProvider.getUriForFile(
      context,
      "${context.packageName}.fileprovider",
      photoFile,
    )
  }

  suspend fun loadCompressedAttachment(
    context: Context,
    uri: Uri,
    fallbackName: String = "captura.jpg",
  ): Result<PendingImageAttachment> =
    withContext(Dispatchers.IO) {
      runCatching {
        val rawBitmap = decodeScaledBitmap(context, uri)
          ?: throw IllegalStateException("No se pudo abrir la imagen seleccionada.")

        val scaled = scaleDownIfNeeded(rawBitmap, MAX_DIMENSION_PX)
        if (scaled !== rawBitmap) rawBitmap.recycle()

        val output = ByteArrayOutputStream()
        scaled.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, output)
        scaled.recycle()

        val bytes = output.toByteArray()
        require(bytes.size <= 1_400_000) { "La imagen es demasiado pesada para enviarse desde el móvil." }

        val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
        PendingImageAttachment(
          displayName = fallbackName,
          mimeType = "image/jpeg",
          base64Data = b64,
          previewBytes = bytes,
        )
      }
    }

  private fun decodeScaledBitmap(context: Context, uri: Uri): Bitmap? {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      val source = ImageDecoder.createSource(context.contentResolver, uri)
      return ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
        val w = info.size.width
        val h = info.size.height
        val longest = max(w, h)
        if (longest > MAX_DIMENSION_PX) {
          val scale = MAX_DIMENSION_PX.toFloat() / longest.toFloat()
          decoder.setTargetSize(
            (w * scale).roundToInt().coerceAtLeast(1),
            (h * scale).roundToInt().coerceAtLeast(1),
          )
        }
        decoder.isMutableRequired = false
      }
    }

    val boundsOpts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    context.contentResolver.openInputStream(uri)?.use { stream ->
      BitmapFactory.decodeStream(stream, null, boundsOpts)
    }
    var sample = 1
    val longest = max(boundsOpts.outWidth, boundsOpts.outHeight)
    while (longest / sample > MAX_DIMENSION_PX * 2) {
      sample *= 2
    }
    val decodeOpts = BitmapFactory.Options().apply { inSampleSize = sample }
    return context.contentResolver.openInputStream(uri)?.use { stream ->
      BitmapFactory.decodeStream(stream, null, decodeOpts)
    }
  }

  private fun scaleDownIfNeeded(bitmap: Bitmap, maxDim: Int): Bitmap {
    val w = bitmap.width
    val h = bitmap.height
    val longest = max(w, h)
    if (longest <= maxDim) return bitmap
    val ratio = maxDim.toFloat() / longest.toFloat()
    val targetW = (w * ratio).roundToInt().coerceAtLeast(1)
    val targetH = (h * ratio).roundToInt().coerceAtLeast(1)
    return Bitmap.createScaledBitmap(bitmap, targetW, targetH, true)
  }
}

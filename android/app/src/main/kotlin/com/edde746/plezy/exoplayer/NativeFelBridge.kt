package com.edde746.plezy.exoplayer

import android.content.Context
import android.os.Build
import com.edde746.plezy.BuildConfig
import java.io.File
import java.nio.ByteBuffer

/** Decoder transport is P8-capable; actual AU RPUs remain original P7 for the Cube hardware core. */
internal data class NativeFelStream(val originalFormat: androidx.media3.common.Format)

/** Keep EL parameter sets from Matroska's Annex-B CodecPrivate data for the second decoder. */
internal fun nativeFelInitialization(data: List<ByteArray>): ByteArray {
  val output = java.io.ByteArrayOutputStream()
  for (bytes in data) {
    fun startCodeAt(i: Int): Int = when {
      i + 3 < bytes.size && bytes[i] == 0.toByte() && bytes[i + 1] == 0.toByte() &&
        bytes[i + 2] == 0.toByte() && bytes[i + 3] == 1.toByte() -> 4
      i + 2 < bytes.size && bytes[i] == 0.toByte() && bytes[i + 1] == 0.toByte() &&
        bytes[i + 2] == 1.toByte() -> 3
      else -> 0
    }
    // dvcC/dvvC records are metadata, not Annex-B NALs.
    if (startCodeAt(0) == 0) continue
    var start = 0
    while (start < bytes.size) {
      val header = start + startCodeAt(start)
      var end = header
      while (end < bytes.size && startCodeAt(end) == 0) end++
      if (header + 1 < end && (bytes[header].toInt() and 0x7e) shr 1 == 63) {
        output.write(bytes, start, end - start)
      }
      start = end
    }
  }
  return output.toByteArray()
}

/** Opt-in Cube 3 path. Never installs firmware, shells out to su, or starts another player. */
internal object NativeFelBridge {
  private val loaded = runCatching { System.loadLibrary("fel_bridge"); true }.getOrDefault(false)
  @Volatile var failed = false
    private set

  fun enabled(context: Context): Boolean = BuildConfig.NATIVE_FEL && loaded && !failed &&
    (Build.BOARD.equals("gazelle", ignoreCase = true) || Build.DEVICE.equals("gazelle", ignoreCase = true) ||
      Build.MODEL.equals("AFTGAZL", ignoreCase = true)) && Build.VERSION.SDK_INT >= 26 &&
    !File(context.filesDir, "disable_native_fel").exists() &&
    DoviBridge.displaySupportsDolbyVision(context) && runCatching { available() }.getOrDefault(false)

  fun fail() { failed = true }

  // Unknown/invalid metadata must retain the existing native validation/fallback.
  // MEL is a normal stream type, not a native-session failure.
  fun enhancementLayerType(data: ByteArray, offset: Int, size: Int): Int =
    if (loaded) runCatching { probeEnhancementLayer(data, offset, size) }.getOrDefault(0) else 0

  private external fun probeEnhancementLayer(data: ByteArray, offset: Int, size: Int): Int
  external fun available(): Boolean
  external fun open(width: Int, height: Int): Long
  external fun probeFel(data: ByteBuffer, offset: Int, size: Int): Boolean
  external fun mayContainHdr10Plus(data: ByteBuffer, offset: Int, size: Int): Boolean
  external fun filter(handle: Long, data: ByteBuffer, offset: Int, size: Int, initialization: ByteArray): Int
  external fun commit(handle: Long, pts: Long)
  external fun drop(handle: Long)
  external fun flush(handle: Long)
  external fun close(handle: Long)
}

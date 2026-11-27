package com.edde746.plezy.exoplayer

import android.content.Context
import android.os.Build
import com.edde746.plezy.BuildConfig
import java.io.File
import java.nio.ByteBuffer

/** Decoder transport is P8-capable; actual AU RPUs remain original P7 for the Cube hardware core. */
internal data class NativeFelStream(val originalFormat: androidx.media3.common.Format)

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
  external fun available(): Boolean
  external fun open(width: Int, height: Int): Long
  external fun probeFel(data: ByteBuffer, offset: Int, size: Int): Boolean
  external fun filter(handle: Long, data: ByteBuffer, offset: Int, size: Int): Int
  external fun commit(handle: Long, pts: Long)
  external fun drop(handle: Long)
  external fun flush(handle: Long)
  external fun close(handle: Long)
}

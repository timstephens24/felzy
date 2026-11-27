package com.edde746.plezy.exoplayer

import android.media.MediaCodec
import android.util.Log
import androidx.media3.common.Format
import androidx.media3.exoplayer.mediacodec.MediaCodecAdapter

/** Runs entirely on the playback thread, at the actual codec queue/flush/release boundary. */
internal class NativeFelCodecAdapter(
  private val delegate: MediaCodecAdapter,
  private val format: Format
) : MediaCodecAdapter by delegate {
  private var handle = 0L
  private val initialization = nativeFelInitialization(
    (format.customData as NativeFelStream).originalFormat.initializationData)
  private val emptyInitialization = ByteArray(0)
  private var needsInitialization = true

  override fun queueInputBuffer(index: Int, offset: Int, size: Int, presentationTimeUs: Long, flags: Int) {
    if (size == 0 || flags and (MediaCodec.BUFFER_FLAG_CODEC_CONFIG or MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
      delegate.queueInputBuffer(index, offset, size, presentationTimeUs, flags)
      return
    }
    try {
      val data = checkNotNull(delegate.getInputBuffer(index))
      if (handle == 0L) {
        check(NativeFelBridge.probeFel(data, offset, size)) {
          "Native FEL requires a single-track Annex-B access unit containing wrapped EL NALs"
        }
        handle = NativeFelBridge.open(format.width, format.height)
        check(handle != 0L) { "FEL helper session unavailable" }
        Log.i("PlezyNativeFel", "Native P7 FEL session started: ${format.width}x${format.height}")
      }
      val length = NativeFelBridge.filter(handle, data, offset, size,
        if (needsInitialization) initialization else emptyInitialization)
      check(length >= 0) { "FEL filtering failed" }
      delegate.queueInputBuffer(index, offset, length, presentationTimeUs, flags)
      NativeFelBridge.commit(handle, presentationTimeUs)
      needsInitialization = false
    } catch (error: Exception) {
      if (handle != 0L) NativeFelBridge.drop(handle)
      NativeFelBridge.fail()
      closeFel()
      throw IllegalStateException("Native FEL failed; reload compatibility path", error)
    }
  }

  override fun flush() {
    if (handle != 0L) NativeFelBridge.flush(handle)
    needsInitialization = true
    delegate.flush()
  }

  override fun release() {
    try { delegate.release() } finally { closeFel() }
  }

  private fun closeFel() {
    if (handle != 0L) NativeFelBridge.close(handle)
    handle = 0L
  }
}

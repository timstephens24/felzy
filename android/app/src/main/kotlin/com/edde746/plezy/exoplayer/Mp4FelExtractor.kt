package com.edde746.plezy.exoplayer

import androidx.media3.extractor.Extractor
import androidx.media3.extractor.ExtractorInput
import androidx.media3.extractor.ExtractorOutput
import androidx.media3.extractor.PositionHolder
import java.nio.ByteBuffer

/** Inspects moov before Media3 exposes tracks; mdat is skipped with range seeks, never buffered. */
internal class Mp4FelExtractor(
  private val delegate: Extractor,
  private val log: (String) -> Unit = {}
) : Extractor {
  private var scanning = true
  private var scannedBoxes = 0
  private lateinit var output: Mp4FelJoiningOutput

  override fun sniff(input: ExtractorInput) = delegate.sniff(input)
  override fun init(output: ExtractorOutput) {
    this.output = Mp4FelJoiningOutput(output, log)
    delegate.init(this.output)
  }

  override fun read(input: ExtractorInput, seekPosition: PositionHolder): Int {
    if (scanning) {
      val header = ByteArray(8)
      val start = input.position
      if (++scannedBoxes > 4096 || !input.readFully(header, 0, 8, true)) return restore(seekPosition, null)
      var size = ByteBuffer.wrap(header).int.toLong() and 0xffffffffL
      val type = String(header, 4, 4, Charsets.US_ASCII)
      var headerSize = 8
      if (size == 1L) {
        input.readFully(header, 0, 8)
        size = ByteBuffer.wrap(header).long
        headerSize = 16
      } else if (size == 0L) {
        if (input.length < 0) return restore(seekPosition, null)
        size = input.length - start
      }
      if (size < headerSize || size > Long.MAX_VALUE - start ||
        (input.length >= 0 && start + size > input.length)) return restore(seekPosition, null)
      if (type == "moov") {
        if (size - headerSize > 32 * 1024 * 1024) {
          log("MP4 moov exceeds dual-track inspection limit; keeping compatibility tracks")
          return restore(seekPosition, null)
        }
        val payload = ByteArray((size - headerSize).toInt())
        input.readFully(payload, 0, payload.size)
        return restore(seekPosition, Mp4FelTrackPlans.parse(payload))
      }
      seekPosition.position = start + size
      return Extractor.RESULT_SEEK
    }
    val result = delegate.read(input, seekPosition)
    if (result == Extractor.RESULT_END_OF_INPUT) output.finish()
    return result
  }

  private fun restore(position: PositionHolder, plan: Mp4FelTrackPlan?): Int {
    scanning = false
    output.plan = plan
    if (plan != null) log("MP4 dual-track P7 detected: BL track=${plan.baseId}, EL track=${plan.enhancementId} (vdep)")
    position.position = 0
    return Extractor.RESULT_SEEK
  }

  override fun seek(position: Long, timeUs: Long) {
    if (::output.isInitialized) output.reset(position == 0L)
    delegate.seek(position, timeUs)
  }
  override fun release() { if (::output.isInitialized) output.reset(true); delegate.release() }
}

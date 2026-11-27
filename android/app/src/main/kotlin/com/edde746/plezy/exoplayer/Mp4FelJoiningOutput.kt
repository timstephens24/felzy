package com.edde746.plezy.exoplayer

import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.ParserException
import androidx.media3.common.util.ParsableByteArray
import androidx.media3.extractor.ExtractorOutput
import androidx.media3.extractor.SeekMap
import androidx.media3.extractor.TrackOutput
import java.io.ByteArrayOutputStream
import java.util.ArrayDeque
import java.util.TreeMap

/** Presents a vdep-linked BL + EL/RPU pair as one Annex-B P7 stream to the existing DV wrapper. */
internal class Mp4FelJoiningOutput(
  private val delegate: ExtractorOutput,
  private val log: (String) -> Unit
) : ExtractorOutput {
  var plan: Mp4FelTrackPlan? = null
  private val videos = mutableMapOf<Int, VideoTrack>()
  private var ready = false
  private var joinedOutput: TrackOutput? = null
  private val baseSamples = ArrayDeque<Packet>()
  private val enhancements = TreeMap<Long, Packet>()
  private var pendingBytes = 0L
  private var paired = 0L
  private var finished = false
  private data class Packet(val timeUs: Long, val flags: Int, val bytes: ByteArray)

  override fun track(id: Int, type: Int): TrackOutput =
    if (type == C.TRACK_TYPE_VIDEO && plan != null) videos.getOrPut(id) { VideoTrack(id) }
    else delegate.track(id, type)

  override fun endTracks() {
    val selectedPlan = plan
    val base = videos.values.singleOrNull { it.sourceFormat?.id == selectedPlan?.baseId.toString() }
    val enhancement = videos.values.singleOrNull { it.sourceFormat?.id == selectedPlan?.enhancementId.toString() }
    val baseFormat = base?.sourceFormat
    val enhancementFormat = enhancement?.sourceFormat
    if (base != null && enhancement != null && baseFormat != null && enhancementFormat != null &&
      baseFormat.sampleMimeType == MimeTypes.VIDEO_H265 &&
      enhancementFormat.codecs?.let { it.startsWith("dvhe.07.") || it.startsWith("dvh1.07.") } == true &&
      baseFormat.drmInitData == null && enhancementFormat.drmInitData == null) {
      val target = delegate.track(base.outputId, C.TRACK_TYPE_VIDEO)
      val maxSize = if (baseFormat.maxInputSize > 0 && enhancementFormat.maxInputSize > 0)
        (baseFormat.maxInputSize.toLong() + enhancementFormat.maxInputSize + 1024).coerceAtMost(Int.MAX_VALUE.toLong()).toInt()
      else Format.NO_VALUE
      val elConfig = enhancementFormat.initializationData.mapNotNull { config ->
        if (annexBStart(config, 0) == 0) null else wrapEnhancement(config)
      }
      target.format(baseFormat.buildUpon()
        .setSampleMimeType(MimeTypes.VIDEO_DOLBY_VISION)
        .setCodecs(enhancementFormat.codecs)
        .setInitializationData(baseFormat.initializationData + elConfig)
        .setMaxInputSize(maxSize)
        .build())
      joinedOutput = target
      base.joined = true
      base.isBase = true
      enhancement.joined = true
      videos.values.filter { it !== base && it !== enhancement }.forEach { it.publish() }
      log("MP4 dual-track FEL merge active: BL=${baseFormat.id} ${baseFormat.width}x${baseFormat.height}, " +
        "EL=${enhancementFormat.id} ${enhancementFormat.width}x${enhancementFormat.height}")
    } else {
      videos.values.forEach { it.publish() }
      if (selectedPlan != null) log("MP4 vdep pair unavailable or encrypted; keeping compatibility tracks")
    }
    ready = true
    delegate.endTracks()
  }

  override fun seekMap(seekMap: SeekMap) = delegate.seekMap(seekMap)

  private fun sample(track: VideoTrack, timeUs: Long, flags: Int, bytes: ByteArray) {
    finished = false
    val packet = Packet(timeUs, flags, bytes)
    if (track.isBase) baseSamples.addLast(packet)
    else {
      if (enhancements.put(timeUs, packet) != null) fail("Duplicate EL timestamp $timeUs")
    }
    pendingBytes += bytes.size
    // Preserve BL decode order even when presentation timestamps are reordered by B frames.
    while (baseSamples.isNotEmpty()) {
      val base = baseSamples.peekFirst()
      val el = enhancements.remove(base.timeUs) ?: break
      baseSamples.removeFirst()
      pendingBytes -= base.bytes.size + el.bytes.size
      val wrapped = wrapEnhancement(el.bytes)
      val joined = base.bytes + wrapped
      val target = checkNotNull(joinedOutput)
      target.sampleData(ParsableByteArray(joined), joined.size, TrackOutput.SAMPLE_DATA_PART_MAIN)
      target.sampleMetadata(base.timeUs, base.flags, joined.size, 0, null)
      paired++
    }
    if (pendingBytes > MAX_PENDING_BYTES || baseSamples.size + enhancements.size > 256) {
      fail("BL/EL timestamps did not pair within the bounded MP4 queue")
    }
  }

  fun finish() {
    if (finished) return
    finished = true
    if (joinedOutput != null) {
      if (baseSamples.isNotEmpty()) fail("MP4 ended with ${baseSamples.size} BL samples missing their EL")
      log("MP4 dual-track FEL merge finished: paired=$paired, unpairedEL=${enhancements.size}")
      enhancements.clear()
      pendingBytes = 0
    }
  }

  fun reset(reparse: Boolean) {
    baseSamples.clear()
    enhancements.clear()
    pendingBytes = 0
    paired = 0
    finished = false
    videos.values.forEach { it.resetBufferedData() }
    if (reparse) {
      videos.clear()
      joinedOutput = null
      ready = false
    }
  }

  private fun fail(message: String): Nothing {
    throw ParserException.createForMalformedContainer("MP4 dual-track FEL: $message", null)
  }

  private class RoutingOutput : TrackOutput {
    var target: TrackOutput? = null
    override fun format(format: Format) = checkNotNull(target).format(format)
    override fun sampleData(input: androidx.media3.common.DataReader, length: Int, allowEndOfInput: Boolean, sampleDataPart: Int) =
      checkNotNull(target).sampleData(input, length, allowEndOfInput, sampleDataPart)
    override fun sampleData(data: ParsableByteArray, length: Int, sampleDataPart: Int) = checkNotNull(target).sampleData(data, length, sampleDataPart)
    override fun sampleMetadata(timeUs: Long, flags: Int, size: Int, offset: Int, cryptoData: TrackOutput.CryptoData?) =
      checkNotNull(target).sampleMetadata(timeUs, flags, size, offset, cryptoData)
  }

  private inner class VideoTrack(
    val outputId: Int,
    private val routing: RoutingOutput = RoutingOutput()
  ) : BufferedTransformingTrackOutput(routing, 64 * 1024, maxBufferedSampleBytes = MAX_SAMPLE_BYTES) {
    var sourceFormat: Format? = null
    var joined = false
    var isBase = false
    private var timeUs = 0L
    override val transformEnabled get() = joined
    override val transformedBuffer get() = inputBuffer
    override fun format(format: Format) {
      sourceFormat = format
      if (ready && !joined) {
        if (routing.target == null) publish() else routing.format(format)
      }
    }
    fun publish() {
      routing.target = this@Mp4FelJoiningOutput.delegate.track(outputId, C.TRACK_TYPE_VIDEO)
      sourceFormat?.let { routing.format(it) }
    }
    override fun sampleMetadata(timeUs: Long, flags: Int, size: Int, offset: Int, cryptoData: TrackOutput.CryptoData?) {
      this.timeUs = timeUs
      if (joined && (cryptoData != null || flags and C.BUFFER_FLAG_ENCRYPTED != 0 ||
          flags and C.BUFFER_FLAG_HAS_SUPPLEMENTAL_DATA != 0)) fail("Encrypted or supplemental video sample cannot be joined")
      super.sampleMetadata(timeUs, flags, size, offset, cryptoData)
    }
    override fun transformSample(inputLength: Int, flags: Int): Int {
      sample(this, timeUs, flags, inputBuffer.copyOf(inputLength))
      return -1
    }
  }

  companion object {
    private const val MAX_SAMPLE_BYTES = 16 * 1024 * 1024
    private const val MAX_PENDING_BYTES = 32L * 1024 * 1024
    private fun annexBStart(bytes: ByteArray, i: Int): Int = when {
      i + 3 < bytes.size && bytes[i] == 0.toByte() && bytes[i + 1] == 0.toByte() && bytes[i + 2] == 0.toByte() && bytes[i + 3] == 1.toByte() -> 4
      i + 2 < bytes.size && bytes[i] == 0.toByte() && bytes[i + 1] == 0.toByte() && bytes[i + 2] == 1.toByte() -> 3
      else -> 0
    }

    /** EL+RPU tracks carry normal HEVC EL NALs; the common P7 stream encloses those in type 63. */
    internal fun wrapEnhancement(bytes: ByteArray): ByteArray {
      val output = ByteArrayOutputStream(bytes.size + 128)
      var position = 0
      while (position < bytes.size) {
        val prefix = annexBStart(bytes, position)
        if (prefix == 0) throw ParserException.createForMalformedContainer("MP4 EL sample is not Annex B", null)
        val header = position + prefix
        var end = header
        while (end < bytes.size && annexBStart(bytes, end) == 0) end++
        if (header + 2 > end) throw ParserException.createForMalformedContainer("Truncated MP4 EL NAL", null)
        val type = (bytes[header].toInt() and 0x7e) shr 1
        output.write(byteArrayOf(0, 0, 0, 1))
        if (type != 62 && type != 63) output.write(byteArrayOf(0x7e, 1))
        output.write(bytes, header, end - header)
        position = end
      }
      return output.toByteArray()
    }
  }
}

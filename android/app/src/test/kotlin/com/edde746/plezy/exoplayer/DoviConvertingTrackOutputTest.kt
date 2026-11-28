package com.edde746.plezy.exoplayer

import androidx.media3.common.C
import androidx.media3.common.DataReader
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.ParsableByteArray
import androidx.media3.extractor.Extractor
import androidx.media3.extractor.ExtractorInput
import androidx.media3.extractor.ExtractorOutput
import androidx.media3.extractor.PositionHolder
import androidx.media3.extractor.SeekMap
import androidx.media3.extractor.TrackOutput
import java.io.ByteArrayOutputStream
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class DoviConvertingTrackOutputTest {

  @Test
  fun malformedSupplementalSampleIsDroppedAndNextSampleRecovers() {
    val delegate = RecordingTrackOutput()
    val messages = mutableListOf<String>()
    val output = DoviConvertingTrackOutput(delegate, emitLog = { _, _, message -> messages.add(message) })
    activateProfile7(output)

    feed(output, ByteArray(3), C.BUFFER_FLAG_HAS_SUPPLEMENTAL_DATA)

    val malformed = ByteArray(5_882)
    writeInt32Be(malformed, 0, 279_101)
    feed(output, malformed, C.BUFFER_FLAG_HAS_SUPPLEMENTAL_DATA)

    assertEquals(0, delegate.samples.size)
    assertTrue(messages.any { it.contains("mainLen=279101 total=5882; dropping sample") })
    assertTrue(messages.any { it.contains("3B is too small; dropping sample") })

    val valid = supplementalSample(
      main = byteArrayOf(0, 0, 0, 1, 0x40, 0x01),
      supplemental = byteArrayOf(0x55)
    )
    feed(output, valid, C.BUFFER_FLAG_HAS_SUPPLEMENTAL_DATA)

    assertEquals(1, delegate.samples.size)
    assertArrayEquals(valid, delegate.samples.single())
  }

  @Test
  fun repeatedExtractorSeeksDoNotLeakInterruptedSamplesIntoPlayback() {
    val extractor = RecordingExtractor()
    val delegateTrack = RecordingTrackOutput()
    val output = RecordingExtractorOutput(delegateTrack)
    val messages = mutableListOf<String>()
    val wrapper = DoviExtractorWrapper(extractor, emitLog = { _, _, message -> messages.add(message) })
    wrapper.init(output)
    val wrappedTrack = extractor.output.track(1, C.TRACK_TYPE_VIDEO)
    activateProfile7(wrappedTrack)

    repeat(2) { index ->
      val interrupted = ByteArray(5_882)
      writeInt32Be(interrupted, 0, 279_101)
      wrappedTrack.sampleData(
        ParsableByteArray(interrupted),
        interrupted.size,
        TrackOutput.SAMPLE_DATA_PART_MAIN
      )
      wrapper.seek(1234L + index, 5_000L + index)
    }

    val valid = supplementalSample(
      main = byteArrayOf(0, 0, 0, 1, 0x40, 0x01),
      supplemental = byteArrayOf(0x55)
    )
    feed(wrappedTrack, valid, C.BUFFER_FLAG_HAS_SUPPLEMENTAL_DATA)

    assertEquals(2, extractor.seekCount)
    assertEquals(1235L, extractor.seekPosition)
    assertEquals(5_001L, extractor.seekTimeUs)
    assertEquals(1, delegateTrack.samples.size)
    assertArrayEquals(valid, delegateTrack.samples.single())
    assertTrue(messages.none { it.startsWith("Bad supplemental sample") })
  }

  @Test
  fun nativeFelPreservesOriginalRpuAndEnhancementLayerBeforeCompatibilityConversion() {
    val delegate = RecordingTrackOutput()
    val output = DoviConvertingTrackOutput(delegate, DvConversionMode.DV81, preserveNativeFel = true)
    activateProfile7(output)
    val sample = byteArrayOf(0, 0, 0, 1, 0x26, 1, 9,
      0, 0, 0, 1, 0x7c, 1, 7, 8, 9,
      0, 0, 0, 1, 0x7e, 1, 0x26, 1, 5)
    feed(output, sample, 0)
    assertArrayEquals(sample, delegate.samples.single())
    assertEquals("dvhe.08.06", delegate.formats.single().codecs)
    assertTrue(delegate.formats.single().customData is NativeFelStream)
    assertEquals("dvhe.07.06", (delegate.formats.single().customData as NativeFelStream).originalFormat.codecs)
    assertTrue(!output.conversionActive)
  }

  @Test
  fun melSelectsCompatibilityBeforeFirstSampleAndStaysThereAfterFormatUpdate() {
    val delegate = RecordingTrackOutput()
    val messages = mutableListOf<String>()
    var probes = 0
    val output = DoviConvertingTrackOutput(delegate, DvConversionMode.DV81,
      emitLog = { _, _, message -> messages.add(message) }, preserveNativeFel = true,
      probeEnhancementLayer = { _, _, _ -> probes++; 1 })
    activateProfile7(output)
    assertTrue("Decoder format must wait for RPU classification", delegate.formats.isEmpty())
    // Routing is injected here: JNI/libdovi parsing runs on the device. This
    // access unit checks BL preservation and EL removal without a native library.
    val base = byteArrayOf(0, 0, 0, 1, 0x26, 1, 9)
    val enhancement = byteArrayOf(0, 0, 0, 1, 0x7e, 1, 0x26, 1, 5)
    feed(output, base + enhancement, 0)
    activateProfile7(output)
    feed(output, base + enhancement, 0)
    assertEquals(1, probes)
    assertTrue(output.conversionActive)
    delegate.formats.forEach {
      assertEquals("dvhe.08.06", it.codecs)
      assertTrue(it.customData !is NativeFelStream)
    }
    assertEquals(2, delegate.samples.size)
    delegate.samples.forEach { assertArrayEquals(base, it) }
    assertTrue(messages.any { it.contains("MEL detected") })
    assertTrue(messages.none { it.contains("Native FEL candidate") })
  }

  @Test
  fun nativeDecisionPreservesAlreadyBufferedFollowingSamplesAndProbesOnlyOnce() {
    for (type in listOf(0, 2)) { // Unknown retains native validation; FEL selects native.
      val delegate = RecordingTrackOutput()
      var probes = 0
      val output = DoviConvertingTrackOutput(delegate, DvConversionMode.DV81,
        preserveNativeFel = true, probeEnhancementLayer = { _, _, _ -> probes++; type })
      activateProfile7(output)
      val first = byteArrayOf(0, 0, 0, 1, 0x26, 1, 9)
      val second = byteArrayOf(0, 0, 0, 1, 0x26, 1, 10)
      val both = first + second
      output.sampleData(ParsableByteArray(both), both.size, TrackOutput.SAMPLE_DATA_PART_MAIN)
      output.sampleMetadata(0, 0, first.size, second.size, null)
      output.sampleMetadata(1, 0, second.size, 0, null)
      feed(output, first, 0)
      assertEquals(1, probes)
      assertEquals(3, delegate.samples.size)
      assertArrayEquals(first, delegate.samples[0])
      assertArrayEquals(second, delegate.samples[1])
      assertArrayEquals(first, delegate.samples[2])
      assertTrue(delegate.formats.single().customData is NativeFelStream)
      assertTrue(!output.conversionActive)
    }
  }

  @Test
  fun melProbeUsesMainSampleInsideSupplementalWrapper() {
    val delegate = RecordingTrackOutput()
    val base = byteArrayOf(0, 0, 0, 1, 0x26, 1, 9)
    val output = DoviConvertingTrackOutput(delegate, DvConversionMode.DV81,
      preserveNativeFel = true, probeEnhancementLayer = { bytes, offset, size ->
        assertEquals(4, offset)
        assertArrayEquals(base, bytes.copyOfRange(offset, offset + size))
        1
      })
    activateProfile7(output)
    val wrapped = supplementalSample(base, byteArrayOf(0x55))
    feed(output, wrapped, C.BUFFER_FLAG_HAS_SUPPLEMENTAL_DATA)
    assertArrayEquals(wrapped, delegate.samples.single())
    assertTrue(delegate.formats.single().customData !is NativeFelStream)
  }

  @Test
  fun compatibilityModeStillStripsRpuAndEnhancementLayer() {
    val delegate = RecordingTrackOutput()
    val output = DoviConvertingTrackOutput(delegate, DvConversionMode.HEVC_STRIP)
    activateProfile7(output)
    val base = byteArrayOf(0, 0, 0, 1, 0x26, 1, 9)
    feed(output, base + byteArrayOf(0, 0, 0, 1, 0x7c, 1, 7,
      0, 0, 0, 1, 0x7e, 1, 0x26, 1, 5), 0)
    assertArrayEquals(base, delegate.samples.single())
  }

  @Test
  fun nativeInitializationKeepsOnlyAnnexBEnhancementParameterSets() {
    val base = byteArrayOf(0, 0, 0, 1, 0x40, 1, 5)
    val enhancement = byteArrayOf(0, 0, 1, 0x7e, 1, 0x40, 1, 6)
    val rpu = byteArrayOf(0, 0, 0, 1, 0x7c, 1, 9)
    assertArrayEquals(enhancement, nativeFelInitialization(listOf(base + enhancement + rpu, byteArrayOf(1, 2, 3))))
  }

  private fun activateProfile7(output: TrackOutput) {
    output.format(
      Format.Builder()
        .setSampleMimeType(MimeTypes.VIDEO_DOLBY_VISION)
        .setCodecs("dvhe.07.06")
        .build()
    )
  }

  private fun feed(output: TrackOutput, sample: ByteArray, flags: Int) {
    output.sampleData(ParsableByteArray(sample), sample.size, TrackOutput.SAMPLE_DATA_PART_MAIN)
    output.sampleMetadata(1, flags, sample.size, 0, null)
  }

  private fun supplementalSample(main: ByteArray, supplemental: ByteArray): ByteArray {
    val sample = ByteArray(4 + main.size + supplemental.size)
    writeInt32Be(sample, 0, main.size)
    main.copyInto(sample, destinationOffset = 4)
    supplemental.copyInto(sample, destinationOffset = 4 + main.size)
    return sample
  }

  private fun writeInt32Be(target: ByteArray, offset: Int, value: Int) {
    target[offset] = ((value ushr 24) and 0xFF).toByte()
    target[offset + 1] = ((value ushr 16) and 0xFF).toByte()
    target[offset + 2] = ((value ushr 8) and 0xFF).toByte()
    target[offset + 3] = (value and 0xFF).toByte()
  }

  private class RecordingTrackOutput : TrackOutput {
    val samples = mutableListOf<ByteArray>()
    val formats = mutableListOf<Format>()
    private val pending = ByteArrayOutputStream()

    override fun format(format: Format) { formats.add(format) }

    override fun sampleData(
      input: DataReader,
      length: Int,
      allowEndOfInput: Boolean,
      sampleDataPart: Int
    ): Int {
      val buffer = ByteArray(length)
      val read = input.read(buffer, 0, length)
      if (read > 0) pending.write(buffer, 0, read)
      return read
    }

    override fun sampleData(data: ParsableByteArray, length: Int, sampleDataPart: Int) {
      val buffer = ByteArray(length)
      data.readBytes(buffer, 0, length)
      pending.write(buffer)
    }

    override fun sampleMetadata(
      timeUs: Long,
      flags: Int,
      size: Int,
      offset: Int,
      cryptoData: TrackOutput.CryptoData?
    ) {
      samples.add(pending.toByteArray())
      pending.reset()
    }
  }

  private class RecordingExtractor : Extractor {
    lateinit var output: ExtractorOutput
    var seekPosition = C.INDEX_UNSET.toLong()
    var seekTimeUs = C.TIME_UNSET
    var seekCount = 0

    override fun sniff(input: ExtractorInput): Boolean = true

    override fun init(output: ExtractorOutput) {
      this.output = output
    }

    override fun read(input: ExtractorInput, seekPosition: PositionHolder): Int = Extractor.RESULT_END_OF_INPUT

    override fun seek(position: Long, timeUs: Long) {
      seekCount++
      this.seekPosition = position
      seekTimeUs = timeUs
    }

    override fun release() = Unit
  }

  private class RecordingExtractorOutput(
    private val trackOutput: TrackOutput
  ) : ExtractorOutput {
    override fun track(id: Int, type: Int): TrackOutput = trackOutput
    override fun endTracks() = Unit
    override fun seekMap(seekMap: SeekMap) = Unit
  }
}

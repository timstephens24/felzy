package com.edde746.plezy.exoplayer

import androidx.media3.common.C
import androidx.media3.common.DataReader
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.ParsableByteArray
import androidx.media3.extractor.DefaultExtractorInput
import androidx.media3.extractor.Extractor
import androidx.media3.extractor.ExtractorOutput
import androidx.media3.extractor.PositionHolder
import androidx.media3.extractor.SeekMap
import androidx.media3.extractor.TrackOutput
import androidx.media3.extractor.mp4.Mp4Extractor
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Synthetic MP4 with the diagnostic files' hev1/dvcC/hvcE layout, no copied video content. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class NativeFelMp4ExtractorTest {
  private val base = byteArrayOf(0x28, 1, 5, 6)
  private val enhancement = byteArrayOf(0x7e, 1, 0x28, 1, 7, 8)
  private val rpu = byteArrayOf(0x7c, 1, 9, 10)
  private val expected = annexB(base, enhancement, rpu)

  @Test
  fun singleTrackMp4PreservesBothLayersAndRpuWithInBandParameterSetConfiguration() {
    val bytes = fixture()
    val output = Capture()
    val extractor = DoviExtractorWrapper(Mp4Extractor(), DvConversionMode.DV81, preserveNativeFel = true)
    extractor.init(output)
    extract(extractor, bytes)
    val format = output.format!!
    assertEquals(MimeTypes.VIDEO_DOLBY_VISION, format.sampleMimeType)
    assertEquals("dvhe.08.06", format.codecs)
    assertTrue(format.customData is NativeFelStream)
    assertTrue((format.customData as NativeFelStream).originalFormat.initializationData.isEmpty())
    assertTrue("dvcC must not become HEVC csd-0", format.initializationData.isEmpty())
    assertEquals(listOf(0L, 41_708L), output.times)
    assertEquals(2, output.samples.size)
    output.samples.forEach { assertArrayEquals(expected, it) }
    assertFalse(extractor.doviTrackOutput!!.conversionActive)
    extractor.release()
  }

  @Test
  fun mp4CompatibilityFallbackStillStripsEnhancementLayerAndRpu() {
    val output = Capture()
    val extractor = DoviExtractorWrapper(Mp4Extractor(), DvConversionMode.HEVC_STRIP)
    extractor.init(output)
    extract(extractor, fixture())
    assertEquals(MimeTypes.VIDEO_H265, output.format!!.sampleMimeType)
    assertNull(output.format!!.customData)
    output.samples.forEach { assertArrayEquals(annexB(base), it) }
    extractor.release()
  }

  @Test
  fun nativeMp4CanSeekAndReopenWithoutLosingEnhancementData() {
    val output = Capture()
    val extractor = DoviExtractorWrapper(Mp4Extractor(), DvConversionMode.DV81, preserveNativeFel = true)
    extractor.init(output)
    val bytes = fixture()
    extract(extractor, bytes)
    extractor.seek(0, 0)
    extract(extractor, bytes)
    assertEquals(listOf(0L, 41_708L, 0L, 41_708L), output.times)
    output.samples.forEach { assertArrayEquals(expected, it) }
    assertTrue(output.format!!.customData is NativeFelStream)
    extractor.release()
  }

  private fun extract(extractor: Extractor, bytes: ByteArray) {
    val reader = Reader(bytes)
    var input = DefaultExtractorInput(reader, 0, bytes.size.toLong())
    val seek = PositionHolder()
    repeat(1000) {
      when (extractor.read(input, seek)) {
        Extractor.RESULT_END_OF_INPUT -> return
        Extractor.RESULT_SEEK -> {
          reader.position = seek.position.toInt()
          input = DefaultExtractorInput(reader, seek.position, bytes.size.toLong())
        }
      }
    }
    error("MP4 extraction did not finish")
  }

  private class Reader(private val bytes: ByteArray) : DataReader {
    var position = 0
    override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
      if (length == 0) return 0
      if (position == bytes.size) return C.RESULT_END_OF_INPUT
      val count = minOf(length, bytes.size - position)
      bytes.copyInto(buffer, offset, position, position + count)
      position += count
      return count
    }
  }

  private class Capture : ExtractorOutput, TrackOutput {
    var format: Format? = null
    val samples = mutableListOf<ByteArray>()
    val times = mutableListOf<Long>()
    private val pending = ByteArrayOutputStream()
    override fun track(id: Int, type: Int): TrackOutput { check(type == C.TRACK_TYPE_VIDEO); return this }
    override fun endTracks() = Unit
    override fun seekMap(seekMap: SeekMap) = Unit
    override fun format(format: Format) { this.format = format }
    override fun sampleData(input: DataReader, length: Int, allowEndOfInput: Boolean, sampleDataPart: Int): Int {
      val bytes = ByteArray(length)
      val count = input.read(bytes, 0, length)
      if (count > 0) pending.write(bytes, 0, count)
      return count
    }
    override fun sampleData(data: ParsableByteArray, length: Int, sampleDataPart: Int) {
      val bytes = ByteArray(length)
      data.readBytes(bytes, 0, length)
      pending.write(bytes)
    }
    override fun sampleMetadata(timeUs: Long, flags: Int, size: Int, offset: Int, cryptoData: TrackOutput.CryptoData?) {
      assertEquals(0, offset)
      assertEquals(size, pending.size())
      samples.add(pending.toByteArray())
      pending.reset()
      times.add(timeUs)
    }
  }

  private fun ints(vararg values: Int): ByteArray = ByteBuffer.allocate(values.size * 4).apply {
    values.forEach { putInt(it) }
  }.array()
  private fun box(type: String, vararg data: ByteArray): ByteArray {
    val payload = data.fold(ByteArray(0)) { a, b -> a + b }
    return ints(payload.size + 8) + type.toByteArray(Charsets.US_ASCII) + payload
  }
  private fun full(type: String, vararg data: ByteArray) = box(type, ints(0), *data)
  private fun annexB(vararg nals: ByteArray) = nals.fold(ByteArray(0)) { a, b -> a + byteArrayOf(0, 0, 0, 1) + b }

  private fun fixture(): ByteArray {
    val sample = listOf(base, enhancement, rpu).fold(ByteArray(0)) { a, b -> a + ints(b.size) + b }
    val ftyp = box("ftyp", "isom".toByteArray(), ints(512), "isomiso6dby1mp41".toByteArray())
    val mvhd = ByteBuffer.allocate(100).putInt(12, 24000).putInt(16, 2002).array()
    val tkhd = ByteBuffer.allocate(84).putInt(12, 1).putInt(20, 2002)
      .putInt(40, 65536).putInt(56, 65536).putInt(72, 1 shl 30)
      .putInt(76, 3840 shl 16).putInt(80, 2160 shl 16).array()
    val mdhd = ByteBuffer.allocate(24).putInt(12, 24000).putInt(16, 2002).putShort(20, 0x15c7.toShort()).array()
    val hdlr = full("hdlr", ints(0), "vide".toByteArray(), ByteArray(13))
    val entry = ByteBuffer.allocate(78).putShort(6, 1.toShort())
      .putShort(24, 3840.toShort()).putShort(26, 2160.toShort()).array()
    // Empty hvcC arrays are intentional: the real diagnostic's hev1 parameter sets are in-band.
    val hvcc = byteArrayOf(1, 0x22, 0x20, 0, 0, 0, 0x90.toByte(), 0, 0, 0, 0, 0,
      0x99.toByte(), 0xf0.toByte(), 0, 0xfc.toByte(), 0xfd.toByte(), 0xfa.toByte(), 0xfa.toByte(), 0, 0, 0x0f, 0)
    val dvcc = ByteArray(24).apply { this[0] = 1; this[2] = 0x0e; this[3] = 0x37; this[4] = 0x60 }
    val stsd = full("stsd", ints(1), box("hev1", entry, box("hvcC", hvcc), box("dvcC", dvcc), box("hvcE", hvcc)))
    fun moov(offset: Int) = box("moov", box("mvhd", mvhd), box("trak", box("tkhd", tkhd),
      box("mdia", box("mdhd", mdhd), hdlr, box("minf", box("stbl", stsd,
        full("stts", ints(1, 2, 1001)), full("stsc", ints(1, 1, 2, 1)),
        full("stsz", ints(0, 2, sample.size, sample.size)), full("stco", ints(1, offset)))))))
    val moov = moov(ftyp.size + moov(0).size + 8)
    return ftyp + moov + box("mdat", sample, sample)
  }
}

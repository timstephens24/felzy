package com.edde746.plezy.exoplayer

/** Container track IDs, not Media3's zero-based output IDs. Only explicit vdep relationships qualify. */
internal data class Mp4FelTrackPlan(val baseId: Int, val enhancementId: Int)

/** Reads just the moov metadata needed for Dolby Vision dual-track association. */
internal object Mp4FelTrackPlans {
  private data class Box(val type: String, val start: Int, val end: Int)
  private data class Video(val id: Int, val dependency: Int?, val profile: Int, val flags: Int, val hevc: Boolean)

  fun parse(moov: ByteArray): Mp4FelTrackPlan? = runCatching {
    val videos = boxes(moov, 0, moov.size).filter { it.type == "trak" }.mapNotNull { track ->
      val tkhd = child(moov, track, "tkhd") ?: return@mapNotNull null
      val mdia = child(moov, track, "mdia") ?: return@mapNotNull null
      val hdlr = child(moov, mdia, "hdlr") ?: return@mapNotNull null
      if (ascii(moov, hdlr.start + 8, hdlr.end) != "vide") return@mapNotNull null
      val id = int(moov, tkhd.start + if (moov[tkhd.start].toInt() == 1) 20 else 12, tkhd.end)
      val minf = child(moov, mdia, "minf") ?: return@mapNotNull null
      val stbl = child(moov, minf, "stbl") ?: return@mapNotNull null
      val stsd = child(moov, stbl, "stsd") ?: return@mapNotNull null
      if (int(moov, stsd.start + 4, stsd.end) != 1) return@mapNotNull null
      val entry = boxes(moov, stsd.start + 8, stsd.end).singleOrNull() ?: return@mapNotNull null
      val hevc = entry.type in setOf("hvc1", "hev1", "dvhe", "dvh1")
      if (!hevc) return@mapNotNull null
      val config = boxes(moov, entry.start + 78, entry.end).firstOrNull { it.type == "dvcC" || it.type == "dvvC" }
      val profile = if (config != null && config.end - config.start >= 5) (moov[config.start + 2].toInt() and 255) shr 1 else 0
      val flags = if (config != null && config.end - config.start >= 5) moov[config.start + 3].toInt() and 7 else 0
      val tref = child(moov, track, "tref")
      val vdep = tref?.let { child(moov, it, "vdep") }
      val dependency = vdep?.takeIf { it.end - it.start == 4 }?.let { int(moov, it.start, it.end) }
      Video(id, dependency, profile, flags, hevc)
    }
    if (videos.map { it.id }.distinct().size != videos.size) return null
    val pairs = videos.mapNotNull { enhancement ->
      // rpu_present=1, el_present=1, bl_present=0: this track is EL+RPU, not a complete picture.
      if (enhancement.profile != 7 || enhancement.flags != 6) return@mapNotNull null
      val base = videos.singleOrNull { it.id == enhancement.dependency && it.id != enhancement.id && it.hevc && it.profile == 0 }
        ?: return@mapNotNull null
      Mp4FelTrackPlan(base.id, enhancement.id)
    }
    pairs.singleOrNull()
  }.getOrNull()

  private fun child(data: ByteArray, parent: Box, type: String) = boxes(data, parent.start, parent.end).firstOrNull { it.type == type }
  private fun ascii(data: ByteArray, offset: Int, end: Int): String {
    require(offset >= 0 && offset + 4 <= end)
    return String(data, offset, 4, Charsets.US_ASCII)
  }
  private fun int(data: ByteArray, offset: Int, end: Int): Int {
    require(offset >= 0 && offset + 4 <= end)
    return ((data[offset].toInt() and 255) shl 24) or ((data[offset + 1].toInt() and 255) shl 16) or
      ((data[offset + 2].toInt() and 255) shl 8) or (data[offset + 3].toInt() and 255)
  }
  private fun boxes(data: ByteArray, start: Int, end: Int): List<Box> {
    require(start >= 0 && end <= data.size && start <= end)
    val result = mutableListOf<Box>()
    var offset = start
    while (offset < end) {
      require(offset + 8 <= end)
      var size = int(data, offset, end).toLong() and 0xffffffffL
      val type = ascii(data, offset + 4, end)
      var header = 8
      if (size == 1L) {
        val high = int(data, offset + 8, end).toLong() and 0xffffffffL
        val low = int(data, offset + 12, end).toLong() and 0xffffffffL
        require(high == 0L) // moov is bounded to 32 MiB by the caller.
        size = low
        header = 16
      } else if (size == 0L) size = (end - offset).toLong()
      require(size >= header && size <= end - offset)
      result.add(Box(type, offset + header, offset + size.toInt()))
      offset += size.toInt()
    }
    return result
  }
}

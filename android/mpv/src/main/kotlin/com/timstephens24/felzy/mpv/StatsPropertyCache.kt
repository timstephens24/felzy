package com.timstephens24.felzy.mpv

/** Avoid repeated synchronous native requests for file/colour/route values while diagnostics are open. */
internal class StatsPropertyCache {
    private val texts = mutableMapOf<String, String?>()
    private val numbers = mutableMapOf<String, Double?>()
    private var refreshedAt: Long? = null
    fun reset() { texts.clear(); numbers.clear(); refreshedAt = null }
    fun begin(now: Long) {
        if (refreshedAt == null || now - refreshedAt!! >= 5_000) {
            texts.clear(); numbers.clear(); refreshedAt = now
        }
    }
    fun text(name: String, read: (String) -> String?): String? {
        if (name == "demuxer-cache-state" || name == "audio-out-params/format") return read(name)
        if (!texts.containsKey(name)) texts[name] = read(name)
        return texts[name]
    }
    fun number(name: String, read: (String) -> Double?): Double? {
        if (name in LIVE_NUMBERS) return read(name)
        if (!numbers.containsKey(name)) numbers[name] = read(name)
        return numbers[name]
    }
    private companion object {
        val LIVE_NUMBERS = setOf("video-bitrate", "audio-bitrate", "frame-drop-count", "decoder-frame-drop-count",
            "vo-delayed-frame-count", "cache-speed", "cache-buffering-state", "estimated-vf-fps", "total-avsync-change")
    }
}

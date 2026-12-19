package com.timstephens24.felzy.mpv

import java.util.concurrent.atomic.AtomicBoolean
import com.timstephens24.felzy.playback.DolbyVisionMetadata

/** Observe the decoder's actual open/fallback/close events, never its requested P7 conversion options. */
internal class NativeFelPlayback {
    private val opened = AtomicBoolean(false)
    val active: Boolean get() = opened.get()
    @Volatile var metadata: DolbyVisionMetadata? = null
        private set
    fun reset() { opened.set(false); metadata = null }
    fun snapshot(text: String?) {
        if (text == null) return
        val values = text.split(';').mapNotNull {
            val parts = it.split('=', limit = 2)
            if (parts.size == 2) parts[1].toIntOrNull()?.let { value -> parts[0] to value } else null
        }.toMap()
        when (values["active"]) {
            0 -> reset()
            1 -> {
                opened.set(true)
                fun value(key: String, max: Int = Int.MAX_VALUE) = values[key]?.takeIf { it in 0..max }
                metadata = DolbyVisionMetadata(
                    cmVersion = value("cm")?.takeIf { it == 29 || it == 40 },
                    sourceMinPq = value("sourceMin", 4095), sourceMaxPq = value("sourceMax", 4095),
                    l1MinPq = value("l1Min", 4095), l1MaxPq = value("l1Max", 4095), l1AvgPq = value("l1Avg", 4095),
                    masteringMin = value("masteringMin"), masteringMax = value("masteringMax"),
                    maxCll = value("cll"), maxFall = value("fall"), bitDepth = value("bits", 16)?.takeIf { it >= 8 },
                )
            }
        }
    }
    fun log(text: String) {
        if ("[felzy-fel]" !in text) return
        when {
            "Native FEL opened (mpv/MediaCodec)" in text -> opened.set(true)
            "Compositor stopped" in text || "using P8.1 conversion" in text -> reset()
        }
    }
}

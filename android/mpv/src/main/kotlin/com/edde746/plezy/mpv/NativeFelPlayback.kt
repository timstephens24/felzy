package com.edde746.plezy.mpv

import java.util.concurrent.atomic.AtomicBoolean

/** Observe the decoder's actual open/fallback/close events, never its requested P7 conversion options. */
internal class NativeFelPlayback {
    private val opened = AtomicBoolean(false)
    val active: Boolean get() = opened.get()
    fun reset() { opened.set(false) }
    fun log(text: String) {
        if ("[felzy-fel]" !in text) return
        when {
            "Native FEL opened (mpv/MediaCodec)" in text -> opened.set(true)
            "Compositor stopped" in text || "using P8.1 conversion" in text -> opened.set(false)
        }
    }
}

package com.edde746.plezy.mpv

import kotlin.test.Test
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class NativeFelPlaybackTest {
    @Test fun candidateIsNotProofOfFelButSuccessfulDecoderOpenIs() {
        val playback = NativeFelPlayback()
        playback.log("Native FEL backend=ONN_DVFEL candidate=true")
        assertFalse(playback.active)
        playback.log("[felzy-fel] Native FEL opened (mpv/MediaCodec)")
        assertTrue(playback.active)
    }
    @Test fun flushFallbackAndANewLoadNeverKeepAStaleFelLabel() {
        val playback = NativeFelPlayback()
        for (message in listOf("[felzy-fel] Compositor stopped before BL surface/codec invalidation",
            "[felzy-fel] MEL or no paired EL: using P8.1 conversion", "[felzy-fel] Native FEL unavailable: using P8.1 conversion")) {
            playback.log("[felzy-fel] Native FEL opened (mpv/MediaCodec)")
            playback.log(message)
            assertFalse(playback.active)
        }
        playback.log("[felzy-fel] Native FEL opened (mpv/MediaCodec)")
        playback.reset()
        assertFalse(playback.active)
    }
}

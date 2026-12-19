package com.timstephens24.felzy.mpv

import kotlin.test.Test
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlin.test.assertEquals
import kotlin.test.assertNull

class NativeFelPlaybackTest {
    @Test fun snapshotReadsOriginalRpuAndClearsAfterClose() {
        val playback = NativeFelPlayback()
        playback.snapshot("active=1;cm=40;sourceMin=62;sourceMax=3696;l1Min=338;l1Max=3175;l1Avg=2516;masteringMin=50;masteringMax=4000;cll=1838;fall=754;bits=10")
        assertTrue(playback.active)
        assertEquals(40, playback.metadata?.cmVersion)
        assertEquals(3696, playback.metadata?.sourceMaxPq)
        assertEquals(50, playback.metadata?.masteringMin)
        playback.snapshot("active=0")
        assertFalse(playback.active)
        assertNull(playback.metadata)
    }
    @Test fun absentLegacySnapshotKeepsLogStateAndInvalidValuesAreNotMeasurements() {
        val playback = NativeFelPlayback()
        playback.log("[felzy-fel] Native FEL opened (mpv/MediaCodec)")
        playback.snapshot(null)
        assertTrue(playback.active)
        playback.snapshot("active=1;cm=-1;sourceMin=-1;sourceMax=99999;bits=0")
        assertNull(playback.metadata?.cmVersion)
        assertNull(playback.metadata?.sourceMaxPq)
        assertNull(playback.metadata?.bitDepth)
    }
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

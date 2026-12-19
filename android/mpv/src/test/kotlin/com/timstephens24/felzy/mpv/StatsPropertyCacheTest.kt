package com.timstephens24.felzy.mpv

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class StatsPropertyCacheTest {
    @Test fun staticAndUnsupportedPropertiesAreCachedWhileCountersStayLive() {
        val cache = StatsPropertyCache()
        var texts = 0
        var numbers = 0
        val text: (String) -> String? = { texts++; null }
        val number: (String) -> Double? = { numbers++.toDouble() }
        cache.begin(100)
        repeat(4) { assertNull(cache.text("video-params", text)) }
        assertEquals(1, texts)
        repeat(4) { cache.number("file-size", number) }
        assertEquals(1, numbers)
        repeat(4) { cache.number("frame-drop-count", number) }
        assertEquals(5, numbers)
        cache.begin(5099)
        cache.text("video-params", text)
        assertEquals(1, texts)
        cache.begin(5100)
        cache.text("video-params", text)
        assertEquals(2, texts)
        cache.reset()
        cache.text("video-params", text)
        assertEquals(3, texts)
    }
    @Test fun bufferAndOutputFormatNeverUseTheStaticCache() {
        val cache = StatsPropertyCache()
        var reads = 0
        repeat(4) { cache.text("demuxer-cache-state") { (++reads).toString() } }
        repeat(4) { cache.text("audio-out-params/format") { (++reads).toString() } }
        assertEquals(8, reads)
    }
}

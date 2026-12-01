package com.edde746.plezy.mpv

import kotlin.test.Test
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class NativeFelDeviceTest {
    @Test
    fun fireModuleControlIsLimitedToSupportedAmazonHardware() {
        assertTrue(supportsNativeFelModule("Amazon", "AFTGAZL", "gazelle"))
        assertFalse(supportsNativeFelModule("onn", "onn 4K Pro Streaming Device", "jarvis2"))
        assertFalse(supportsNativeFelModule("Homatics", "Box R 4K Plus", "YYJ"))
        assertFalse(supportsNativeFelModule("Amazon", "AFTMM", "mantis"))
    }
}

package com.timstephens24.felzy.mpv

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
    @Test
    fun onnInterfaceSelectionDoesNotSelectTheFireModule() {
        kotlin.test.assertEquals(NativeFelBackend.ONN_DVFEL, nativeFelBackend("onn", "onn 4K Pro Streaming Device", "jarvis2"))
        kotlin.test.assertEquals(NativeFelBackend.FIRE_TV_AV, nativeFelBackend("Amazon", "AFTGAZL", "gazelle"))
        kotlin.test.assertEquals(NativeFelBackend.NONE, nativeFelBackend("Homatics", "Box R 4K Plus", "YYJ"))
        kotlin.test.assertEquals(NativeFelBackend.NONE, nativeFelBackend("onn", "older Onn", "dopinder"))
    }
}

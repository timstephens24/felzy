package com.timstephens24.felzy.mpv

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class FireFelSeekRecoveryTest {
    @Test fun waitsForStopAndFreshSurfaceAndKeepsLatestRemoteTarget() {
        val recovery = FireFelSeekRecovery<Double>()
        assertTrue(recovery.request(100.0))
        assertNull(recovery.surfaceReady(1))
        assertFalse(recovery.request(110.0))
        val ticket = recovery.stopped()!!
        assertNull(recovery.stopped())
        assertFalse(recovery.request(120.0))
        assertEquals(120.0, recovery.surfaceReady(ticket))
        assertNull(recovery.surfaceReady(ticket))
        assertTrue(recovery.request(130.0))
    }

    @Test fun stopOrNewFileCancelsDelayedSurfaceCallback() {
        val recovery = FireFelSeekRecovery<Double>()
        recovery.request(100.0)
        val old = recovery.stopped()!!
        recovery.cancel()
        assertNull(recovery.surfaceReady(old))
        assertNull(recovery.stopped())
        assertTrue(recovery.request(200.0))
        val current = recovery.stopped()!!
        assertNull(recovery.surfaceReady(old))
        assertEquals(200.0, recovery.surfaceReady(current))
    }
}

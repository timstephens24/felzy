package com.timstephens24.felzy.mpv

import android.os.Build
import android.os.Process
import android.util.Log
import android.media.MediaCodecList
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assume.assumeTrue
import org.junit.Test
import kotlin.test.assertTrue

/** Runs as an ordinary app UID under the device's existing enforcing SELinux policy. */
class OnnFelInterfaceDeviceTest {
    @Test
    fun versionedFelInterfaceAndCodecAreAccessibleWithoutRoot() {
        assumeTrue(Build.DEVICE == "jarvis2" || Build.DEVICE == "jarvis2_row")
        assertTrue(Process.myUid() != 0)
        Log.i("FelzyOnnProbe", "uid=${Process.myUid()} backend=${NativeFelControl.backend} firmware=${Build.VERSION.INCREMENTAL}")
        assertTrue(NativeFelControl.available(), "Versioned /dev/dvfel INFO must succeed from an app UID")
        assertTrue(MediaCodecList(MediaCodecList.ALL_CODECS).codecInfos.any { it.name == "c2.amlogic.hevc.decoder" })
        Log.i("FelzyOnnProbe", "FEL INFO available; Codec2 EL decoder present; no root requested")
    }

    @Test
    fun reportActualLosslessPassthroughRoute() {
        assumeTrue(Build.DEVICE == "jarvis2" || Build.DEVICE == "jarvis2_row")
        val codecs = supportedMpvSpdifCodecs(InstrumentationRegistry.getInstrumentation().targetContext)
        Log.i("FelzyOnnProbe", "Current HDMI mpv passthrough codecs=$codecs")
        assertTrue("truehd" in codecs.split(','), "Current HDMI route does not expose TrueHD: $codecs")
        assertTrue("dts-hd" in codecs.split(','), "Current HDMI route does not expose DTS-HD: $codecs")
    }
}

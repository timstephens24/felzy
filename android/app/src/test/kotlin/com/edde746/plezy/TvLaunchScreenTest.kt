package com.edde746.plezy

import android.app.Activity
import android.os.Looper
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "television")
class TvLaunchScreenTest {
    @Test fun `product construction waits until the branded view has a frame`() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        var ready = 0
        val view = activity.showTvLaunchScreen { ready++ }
        assertNotNull(view.background)
        assertEquals(0, ready)
        view.viewTreeObserver.dispatchOnPreDraw()
        assertEquals(0, ready)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(1, ready)
        view.viewTreeObserver.dispatchOnPreDraw()
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(1, ready)
    }
}

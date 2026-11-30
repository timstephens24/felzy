package com.edde746.plezy.ui.onboarding

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.v2.runComposeUiTest
import androidx.compose.ui.unit.dp
import com.edde746.plezy.model.FormFactor
import com.edde746.plezy.ui.TvFrame
import com.edde746.plezy.ui.app.LocalPlezyPlatform
import com.edde746.plezy.ui.app.LaunchFocusTest.TestPlatform
import com.edde746.plezy.ui.probe.LayoutProbe
import com.edde746.plezy.ui.probe.LocalLayoutProbe
import java.util.concurrent.ConcurrentHashMap
import kotlin.test.Test
import kotlin.test.assertEquals

@OptIn(ExperimentalTestApi::class)
class ProfileSwitchLoadingTest {
    @Test
    fun loadingCoversTheWholeTvInsteadOfOpeningASidePanel() = runComposeUiTest {
        val placed = ConcurrentHashMap<String, Rect>()
        val probe = LayoutProbe { name, bounds -> if (bounds == null) placed.remove(name) else placed[name] = bounds }
        setContent {
            CompositionLocalProvider(LocalLayoutProbe provides probe, LocalPlezyPlatform provides TestPlatform(FormFactor.TV)) {
                TvFrame { ProfileSwitchLoading("loading") }
            }
        }
        waitForIdle()
        val bounds = placed.getValue("loading")
        assertEquals(with(density) { 960.dp.toPx() }, bounds.width, 1f)
        assertEquals(with(density) { 540.dp.toPx() }, bounds.height, 1f)
    }
}

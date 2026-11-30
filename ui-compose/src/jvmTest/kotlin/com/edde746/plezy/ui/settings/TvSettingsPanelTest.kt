package com.edde746.plezy.ui.settings

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasContentDescription
import com.edde746.plezy.presentation.settings.SettingSliderRow
import com.edde746.plezy.presentation.settings.SettingToggleRow
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.requestFocus
import androidx.compose.ui.test.v2.runComposeUiTest
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.edde746.plezy.strings.T
import com.edde746.plezy.ui.TvFrame
import com.edde746.plezy.ui.components.GroupRow
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

@OptIn(ExperimentalTestApi::class)
class TvSettingsPanelTest {
    @Test
    fun switchesAndSlidersAreClearAtRestAndWhiteWhenFocused() = runComposeUiTest {
        setContent {
            TvFrame {
                SettingsContainer {
                    Column {
                        GroupRow("Normal", {})
                        Box(Modifier.testTag("toggle")) {
                            SettingToggleItem(SettingToggleRow("toggle", "Toggle", null, false), {}, RoundedCornerShape(12.dp))
                        }
                        Box(Modifier.testTag("slider")) {
                            SliderItem(SettingSliderRow("density", "Density", 2.0, 1.0, 5.0, 5, "2", "Compact", "Comfortable"), {}, RoundedCornerShape(12.dp), Modifier, "density")
                        }
                    }
                }
            }
        }
        fun shade(tag: String): Float {
            val pixels = onNode(hasTestTag(tag)).captureToImage().toPixelMap()
            return pixels[4, pixels.height / 2].red
        }
        onNodeWithText("Normal").requestFocus()
        assertTrue(shade("toggle") < 0.02f)
        assertTrue(shade("slider") < 0.02f)
        onNodeWithText("Toggle").requestFocus()
        assertTrue(shade("toggle") > 0.8f)
        onNode(hasContentDescription("Density")).requestFocus()
        assertTrue(shade("slider") > 0.8f)
        assertTrue(shade("toggle") < 0.02f)
    }

    @Test
    fun tvSettingsLeaveRoomBesideThePanelAndKeepCompactRowsNavigable() = runComposeUiTest {
        var opened = false
        setContent {
            TvFrame {
                SettingsContainer {
                    SettingsPageFrame(T.common.settings, hub = true, SettingsToasts(), onBack = null,
                        modifier = Modifier.testTag("panel")) {
                        SettingsList {
                            settingsGroup("sections", null, listOf(
                                SettingsItem("video") { shape -> GroupRow(T.settings.videoPlayback, {}, shape = shape) },
                                SettingsItem("subtitles") { shape -> GroupRow(T.settings.subtitles, { opened = true }, shape = shape) },
                            ))
                        }
                    }
                }
            }
        }
        waitForIdle()
        val panel = onNode(hasTestTag("panel")).getUnclippedBoundsInRoot()
        assertEquals(400.dp, panel.right - panel.left)
        assertEquals(508.dp, panel.bottom - panel.top)
        assertTrue(panel.right < 900.dp, "the panel leaves the background visible on the right")
        val video = onNodeWithText(T.settings.videoPlayback)
        assertTrue(video.getUnclippedBoundsInRoot().bottom - video.getUnclippedBoundsInRoot().top <= 44.dp)
        video.requestFocus().performKeyInput { pressKey(Key.DirectionDown) }
        onNodeWithText(T.settings.subtitles).assertIsFocused().performKeyInput { pressKey(Key.Enter) }
        assertTrue(opened)
    }
}

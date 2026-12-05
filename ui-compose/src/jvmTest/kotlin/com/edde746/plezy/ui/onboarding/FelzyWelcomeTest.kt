package com.edde746.plezy.ui.onboarding

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.v2.runComposeUiTest
import com.edde746.plezy.model.FormFactor
import com.edde746.plezy.strings.T
import com.edde746.plezy.ui.TvFrame
import com.edde746.plezy.ui.app.LaunchFocusTest.TestPlatform
import com.edde746.plezy.ui.app.LocalPlezyPlatform
import com.edde746.plezy.ui.app.PlezyPlatform
import com.edde746.plezy.ui.components.PlezyButton
import com.edde746.plezy.ui.focus.FocusInto
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

@OptIn(ExperimentalTestApi::class)
class FelzyWelcomeTest {
    @Test
    fun theBrandSitsBesideServerChoicesAndTheRemoteReachesEachChoice() = runComposeUiTest {
        var chosen: String? = null
        val platform = object : PlezyPlatform by TestPlatform(FormFactor.TV) {
            @Composable
            override fun AppIconPreview(id: String, modifier: Modifier) { Box(modifier) }
        }
        setContent {
            CompositionLocalProvider(LocalPlezyPlatform provides platform) {
                TvFrame {
                    FelzyWelcome(Modifier) {
                        val first = remember { FocusRequester() }
                        PlezyButton("Plex", { chosen = "Plex" }, Modifier.focusRequester(first), fill = true)
                        PlezyButton("Jellyfin", { chosen = "Jellyfin" }, fill = true)
                        PlezyButton("Emby", { chosen = "Emby" }, fill = true)
                        FocusInto(first, Unit)
                    }
                }
            }
        }
        onNodeWithText(T.app.title).assertIsDisplayed()
        onNodeWithText("Plex").assertIsFocused()
        assertTrue(onNodeWithText(T.app.title).getBoundsInRoot().right < onNodeWithText("Plex").getBoundsInRoot().left)
        onRoot().performKeyInput { pressKey(Key.DirectionDown) }
        onNodeWithText("Jellyfin").assertIsFocused()
        onRoot().performKeyInput { pressKey(Key.DirectionDown) }
        onNodeWithText("Emby").assertIsFocused()
        onRoot().performKeyInput { pressKey(Key.Enter) }
        assertEquals("Emby", chosen)
    }
}

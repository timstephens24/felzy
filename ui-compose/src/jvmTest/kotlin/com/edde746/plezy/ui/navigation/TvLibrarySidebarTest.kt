package com.edde746.plezy.ui.navigation

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.requestFocus
import androidx.compose.ui.test.v2.runComposeUiTest
import androidx.navigationevent.DirectNavigationEventInput
import com.edde746.plezy.presentation.navigation.TopLevelDestination
import com.edde746.plezy.strings.T
import com.edde746.plezy.ui.TvFrame
import com.edde746.plezy.ui.components.PlezyButton
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

@OptIn(ExperimentalTestApi::class)
class TvLibrarySidebarTest {
    @Test
    fun librariesExpandWithoutSelectingAndHomeSlidesAside() = runComposeUiTest {
        var picked: String? = null
        var selected by mutableStateOf(TopLevelDestination.HOME)
        var moviesVisible by mutableStateOf(true)
        val back = DirectNavigationEventInput()
        setContent {
            TvFrame(back) {
                NavigationScaffold(
                    TopLevelDestination.entries, selected, { selected = it }, true,
                    tvLibraries = buildList {
                        if (moviesVisible) add(RailExtra("Movies", "test.movies", {}, { picked = "movies" }))
                        add(RailExtra("Shows", "test.shows", {}, { picked = "shows" }))
                    },
                ) {
                    Box(Modifier.fillMaxSize()) { PlezyButton("Resume film", {}) }
                }
            }
        }
        onNodeWithText("Resume film").requestFocus()
        waitForIdle()
        val before = onNodeWithText("Resume film").getBoundsInRoot().left
        onNodeWithContentDescription(T.navigation.libraries).requestFocus()
        waitForIdle()
        onNodeWithContentDescription(T.navigation.libraries).performClick()
        onNodeWithText("Movies").assertIsDisplayed()
        onNodeWithText("Shows").assertIsDisplayed()
        assertEquals(TopLevelDestination.HOME, selected)
        assertEquals(null, picked)
        assertTrue(onNodeWithText("Resume film").getBoundsInRoot().left > before)
        onNodeWithText("Shows").performClick()
        assertEquals("shows", picked)
        onNodeWithText("Shows").assertDoesNotExist()
        onNodeWithContentDescription(T.navigation.libraries).performClick()
        moviesVisible = false
        onNodeWithText("Movies").assertDoesNotExist()
        onNodeWithText("Shows").requestFocus()
        onRoot().performKeyInput { pressKey(Key.DirectionLeft) }
        onNodeWithText("Shows").assertDoesNotExist()
        onNodeWithText(T.navigation.libraries).assertIsFocused()
        onNodeWithText(T.navigation.libraries).performClick()
        onNodeWithText("Shows").requestFocus()
        runOnIdle { back.backCompleted() }
        onNodeWithText("Shows").assertDoesNotExist()
        onNodeWithText(T.navigation.libraries).assertIsFocused()
        onRoot().performKeyInput { pressKey(Key.DirectionRight) }
        onNodeWithText("Resume film").assertIsFocused()
        waitForIdle()
        assertEquals(before, onNodeWithText("Resume film").getBoundsInRoot().left)
    }
}

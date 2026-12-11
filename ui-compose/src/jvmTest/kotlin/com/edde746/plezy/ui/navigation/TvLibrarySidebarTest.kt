package com.edde746.plezy.ui.navigation

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertHasNoClickAction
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
import com.edde746.plezy.model.FormFactor
import com.edde746.plezy.presentation.navigation.TopLevelDestination
import com.edde746.plezy.strings.T
import com.edde746.plezy.ui.TvFrame
import com.edde746.plezy.ui.adaptive.LocalWindowLayout
import com.edde746.plezy.ui.adaptive.WidthClass
import com.edde746.plezy.ui.adaptive.WindowLayout
import com.edde746.plezy.ui.components.ItemMenuEntry
import com.edde746.plezy.ui.components.PlezyButton
import kotlin.test.Test
import kotlin.test.assertEquals

@OptIn(ExperimentalTestApi::class)
class TvLibrarySidebarTest {
    @Test
    fun desktopKeyboardRevealsLibrariesAndLiveTv() = runComposeUiTest {
        var picked: String? = null
        var profileMenuOpen by mutableStateOf(false)
        setContent {
            TvFrame {
                CompositionLocalProvider(LocalWindowLayout provides WindowLayout(FormFactor.DESKTOP, WidthClass.EXPANDED, desktopSidebar = true)) {
                    NavigationScaffold(
                        TopLevelDestination.entries, TopLevelDestination.HOME, {}, true,
                        tvKeepExpanded = profileMenuOpen,
                        tvLibraries = listOf(RailExtra("Movies", "test.movies", {}, { picked = "movies" })),
                        tvActions = listOf(RailExtra(T.navigation.liveTv, "nav.liveTv", {}, { picked = "liveTv" }, after = TopLevelDestination.LIBRARIES)),
                    ) { Box(Modifier.fillMaxSize()) { PlezyButton("Resume film", {}) } }
                }
            }
        }
        onNodeWithText("Movies").assertDoesNotExist()
        onNodeWithText("Resume film").requestFocus()
        onRoot().performKeyInput { pressKey(Key.DirectionLeft) }
        onNodeWithText("Movies").assertIsDisplayed()
        onNodeWithText(T.navigation.liveTv).performClick()
        assertEquals("liveTv", picked)
        onNodeWithText("Resume film").requestFocus()
        onRoot().performKeyInput { pressKey(Key.DirectionLeft) }
        runOnIdle { profileMenuOpen = true }
        onNodeWithText("Movies").assertIsDisplayed()
        runOnIdle { profileMenuOpen = false }
        onNodeWithText("Movies").assertDoesNotExist()
    }

    @Test
    fun librariesAppearWhenSidebarExpandsWithoutMovingHome() = runComposeUiTest {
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
        onNodeWithContentDescription(T.navigation.libraries).assertDoesNotExist()
        onNodeWithText("Resume film").performKeyInput { pressKey(Key.DirectionLeft) }
        onNodeWithText(T.navigation.libraries).assertIsDisplayed().assertHasNoClickAction()
        onNodeWithText("Movies").assertIsDisplayed()
        onNodeWithText("Shows").assertIsDisplayed()
        assertEquals(TopLevelDestination.HOME, selected)
        assertEquals(null, picked)
        assertEquals(before, onNodeWithText("Resume film").getBoundsInRoot().left)
        onNodeWithText("Shows").performClick()
        assertEquals("shows", picked)
        onNodeWithText("Shows").assertDoesNotExist()
        onNodeWithText("Resume film").performKeyInput { pressKey(Key.DirectionLeft) }
        moviesVisible = false
        onNodeWithText("Movies").assertDoesNotExist()
        onNodeWithText("Shows").requestFocus()
        runOnIdle { back.backCompleted() }
        onNodeWithText("Shows").assertDoesNotExist()
        onNodeWithText("Resume film").assertIsFocused()
        waitForIdle()
        assertEquals(before, onNodeWithText("Resume film").getBoundsInRoot().left)
    }

    @Test
    fun leftFromHomeContentReturnsToHomeAfterFocusingAnotherSidebarRow() = runComposeUiTest {
        setContent {
            TvFrame(DirectNavigationEventInput()) {
                NavigationScaffold(
                    TopLevelDestination.entries, TopLevelDestination.HOME, {}, true,
                    footer = { PlezyButton("Profile", {}) },
                ) {
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.CenterStart) {
                        PlezyButton("Resume film", {})
                    }
                }
            }
        }
        onNodeWithText("Resume film").requestFocus()
        onRoot().performKeyInput { pressKey(Key.DirectionLeft) }
        onNodeWithText(TopLevelDestination.HOME.label).assertIsFocused()
        onRoot().performKeyInput { pressKey(Key.DirectionUp) }
        onNodeWithText(TopLevelDestination.SEARCH.label).assertIsFocused()
        onRoot().performKeyInput { pressKey(Key.DirectionRight) }
        onNodeWithText("Resume film").assertIsFocused()
        onRoot().performKeyInput { pressKey(Key.DirectionLeft) }
        onNodeWithText(TopLevelDestination.HOME.label).assertIsFocused()
    }

    @Test
    fun dpadScrollsLongLibraryListWithoutMovingTheSidebarHeaderOrFooter() = runComposeUiTest {
        val libraryCount = 30
        val back = DirectNavigationEventInput()
        setContent {
            TvFrame(back) {
                NavigationScaffold(
                    TopLevelDestination.entries, TopLevelDestination.HOME, {}, true,
                    tvLibraries = (1..libraryCount).map { index ->
                        RailExtra("Library $index", "test.library.$index", {}, {})
                    },
                    tvLibraryOptions = listOf(ItemMenuEntry("Library 1")),
                ) {
                    Box(Modifier.fillMaxSize()) { PlezyButton("Resume film", {}) }
                }
            }
        }
        onNodeWithText("Resume film").requestFocus()
        onRoot().performKeyInput { pressKey(Key.DirectionLeft) }
        val header = onNodeWithText(T.navigation.libraries).getBoundsInRoot()
        val footer = onNodeWithText(T.libraries.editLibraries).getBoundsInRoot()
        repeat(libraryCount) { onRoot().performKeyInput { pressKey(Key.DirectionDown) } }
        onNodeWithText("Library $libraryCount").assertIsFocused().assertIsDisplayed()
        assertEquals(header, onNodeWithText(T.navigation.libraries).getBoundsInRoot())
        assertEquals(footer, onNodeWithText(T.libraries.editLibraries).getBoundsInRoot())
        onRoot().performKeyInput { pressKey(Key.DirectionDown) }
        onNodeWithText(T.libraries.editLibraries).assertIsFocused().performClick()
        runOnIdle { back.backCompleted() }
        onNodeWithText(T.libraries.editLibraries).assertIsFocused()
    }
}

package com.edde746.plezy.ui.home

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.v2.runComposeUiTest
import com.edde746.plezy.model.FormFactor
import com.edde746.plezy.presentation.browse.HubUi
import com.edde746.plezy.presentation.browse.LoadState
import com.edde746.plezy.presentation.home.HomeUiState
import com.edde746.plezy.presentation.layout.CardShape
import com.edde746.plezy.presentation.theme.Appearance
import com.edde746.plezy.presentation.theme.AppearanceSettings
import com.edde746.plezy.ui.app.LocalPlezyPlatform
import com.edde746.plezy.ui.app.LaunchFocusTest.TestPlatform
import com.edde746.plezy.ui.TvFrame
import com.edde746.plezy.ui.card
import com.edde746.plezy.ui.movieCard
import com.edde746.plezy.ui.theme.LocalAppearance
import kotlin.test.Test
import kotlin.test.assertEquals

@OptIn(ExperimentalTestApi::class)
class HomeDensityTest {
    @Test
    fun homePostersUseTheirOwnSliderAndExactArtworkDimensions() = runComposeUiTest {
        var appearance by mutableStateOf(Appearance.of(AppearanceSettings(libraryDensity = 1, homeDensity = 2), FormFactor.TV, false))
        val state = HomeUiState(load = LoadState.CONTENT, continueWatching = null,
            hubs = listOf(HubUi("recent", "Recent", listOf(movieCard("One"), movieCard("Two")), CardShape.POSTER)),
            hubsLoading = false, error = null)
        val actions = HomeActions(open = { _, _ -> }, menu = { _, _ -> }, viewAll = {}, refresh = {}, retry = {}, messageShown = {}, openLibrary = {})
        setContent {
            CompositionLocalProvider(LocalPlezyPlatform provides TestPlatform(FormFactor.TV)) {
                TvFrame {
                    CompositionLocalProvider(LocalAppearance provides appearance) { HomeContent(state, actions) }
                }
            }
        }
        waitForIdle()
        val initial = onNode(card("Two")).getUnclippedBoundsInRoot()
        assertEquals(120f, (initial.right - initial.left).value, 0.1f)
        assertEquals(168f, (initial.bottom - initial.top).value, 0.1f)
        appearance = appearance.copy(libraryDensity = 5)
        waitForIdle()
        assertEquals(initial, onNode(card("Two")).getUnclippedBoundsInRoot())
        for ((index, width) in listOf(100f, 120f, 140f, 160f, 180f).withIndex()) {
            appearance = appearance.copy(homeDensity = index + 1)
            waitForIdle()
            val bounds = onNode(card("Two")).getUnclippedBoundsInRoot()
            assertEquals(width, (bounds.right - bounds.left).value, 0.1f, "Home level ${index + 1} width")
            assertEquals(width * 1.4f, (bounds.bottom - bounds.top).value, 0.1f, "Home level ${index + 1} height")
        }
    }
}

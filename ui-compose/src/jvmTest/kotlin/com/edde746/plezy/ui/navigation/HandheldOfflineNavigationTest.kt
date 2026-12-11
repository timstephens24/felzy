package com.edde746.plezy.ui.navigation

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.v2.runComposeUiTest
import androidx.compose.ui.unit.dp
import com.edde746.plezy.model.FormFactor
import com.edde746.plezy.presentation.navigation.NavigationTabs
import com.edde746.plezy.presentation.navigation.PlezyNavigator
import com.edde746.plezy.presentation.navigation.Route
import com.edde746.plezy.presentation.navigation.TopLevelDestination
import com.edde746.plezy.ui.adaptive.AdaptiveLayout
import com.edde746.plezy.ui.theme.PlezyTheme
import kotlin.test.Test
import kotlin.test.assertEquals

@OptIn(ExperimentalTestApi::class)
class HandheldOfflineNavigationTest {
    @Test
    fun phoneCanSwitchBetweenDownloadsAndSettings() = checkOfflineNavigation(360, 640)

    @Test
    fun tabletCanSwitchBetweenDownloadsAndSettings() = checkOfflineNavigation(820, 600)

    private fun checkOfflineNavigation(width: Int, height: Int) = runComposeUiTest {
        val navigator = PlezyNavigator(Route.Downloads)
        val destinations = NavigationTabs.visible(offline = true, hasExplore = true, downloads = true)
        setContent {
            PlezyTheme {
                Box(Modifier.size(width.dp, height.dp)) {
                    AdaptiveLayout(FormFactor.HANDHELD) {
                        val stack by navigator.backStack.collectAsState()
                        val selected = TopLevelDestination.of(stack.last())
                        HandheldNavigation(
                            destinations = destinations, selected = selected, offline = true, libraries = emptyList(),
                            canManage = false, liveTvSelected = false, onSelect = { navigator.select(it) },
                            onLibrary = {}, onLiveTv = null, onManage = {},
                        )
                    }
                }
            }
        }

        for (destination in listOf(TopLevelDestination.SETTINGS, TopLevelDestination.DOWNLOADS)) {
            onNodeWithText(destination.label).performClick()
            onNodeWithText(destination.label).assertIsSelected()
            assertEquals(destination.route, navigator.backStack.value.last())
        }
    }
}

package com.edde746.plezy.ui.home

import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.v2.runComposeUiTest
import com.edde746.plezy.presentation.browse.LoadState
import com.edde746.plezy.presentation.home.HomeUiState
import com.edde746.plezy.strings.T
import com.edde746.plezy.ui.TvFrame
import kotlin.test.Test

@OptIn(ExperimentalTestApi::class)
class HomeChipRolesTest {
    @Test
    fun onTvRetryIsAButtonWithNoSelectedState() = runComposeUiTest {
        val state = HomeUiState(load = LoadState.ERROR, continueWatching = null, hubs = emptyList(), hubsLoading = false, error = "Unavailable")
        val actions = HomeActions(
            open = { _, _ -> }, menu = { _, _ -> }, viewAll = {}, refresh = {}, retry = {},
            messageShown = {}, openLibrary = {},
        )
        setContent { TvFrame { HomeContent(state, actions) } }
        onNode(hasClickAction() and hasText(T.nav.retry))
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Button))
            .assert(SemanticsMatcher.keyNotDefined(SemanticsProperties.Selected))
    }
}

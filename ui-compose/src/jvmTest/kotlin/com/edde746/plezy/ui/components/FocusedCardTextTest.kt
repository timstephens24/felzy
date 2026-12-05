package com.edde746.plezy.ui.components

import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.PixelMap
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.requestFocus
import androidx.compose.ui.test.v2.runComposeUiTest
import androidx.compose.ui.unit.dp
import com.edde746.plezy.ui.NAVIGATION
import com.edde746.plezy.ui.TvFrame
import com.edde746.plezy.ui.card
import com.edde746.plezy.ui.movieCard
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

@OptIn(ExperimentalTestApi::class)
class FocusedCardTextTest {
    @Test
    fun shelfTitlesAndEpisodeLinesScrollWithoutTheCompactGridStyle() = runComposeUiTest {
        val title = "The Lord of the Rings: A Very Long Series Title"
        val episode = "S3 E7 · A Very Long Episode Name That Does Not Fit"
        setContent {
            TvFrame {
                PosterCard(movieCard("episode", title).copy(caption = episode), {},
                    Modifier.testTag("poster"), width = 120.dp)
            }
        }
        onNodeWithText(NAVIGATION).requestFocus()
        val bounds = onNodeWithTag("poster").getBoundsInRoot()
        onNode(card(title)).requestFocus()
        mainClock.autoAdvance = false
        mainClock.advanceTimeBy(200)
        val start = onNodeWithTag("poster").captureToImage().toPixelMap()
        mainClock.advanceTimeBy(2000)
        val moving = onNodeWithTag("poster").captureToImage().toPixelMap()
        val focusedBounds = onNodeWithTag("poster").getBoundsInRoot()
        assertEquals(bounds.right - bounds.left, focusedBounds.right - focusedBounds.left)
        assertEquals(bounds.bottom - bounds.top, focusedBounds.bottom - focusedBounds.top)
        assertTrue(changed(start, moving, start.height - 36, start.height - 18), "the series title must scroll")
        assertTrue(changed(start, moving, start.height - 18, start.height), "the episode line must scroll")
        onNodeWithText(NAVIGATION).requestFocus()
        mainClock.advanceTimeBy(200)
        val stopped = onNodeWithTag("poster").captureToImage().toPixelMap()
        mainClock.advanceTimeBy(2000)
        val later = onNodeWithTag("poster").captureToImage().toPixelMap()
        assertTrue(!changed(stopped, later, stopped.height - 36, stopped.height), "text must stop when focus leaves")
    }

    private fun changed(a: PixelMap, b: PixelMap, top: Int, bottom: Int): Boolean =
        (top.coerceAtLeast(0) until bottom).any { y -> (0 until a.width).any { x -> a[x, y] != b[x, y] } }
}

package com.edde746.plezy.ui.libraries

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.v2.runComposeUiTest
import androidx.compose.ui.unit.dp
import com.edde746.plezy.ui.TvFrame
import kotlinx.coroutines.CoroutineScope
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Alphabet navigation must not compose the thousands of rows between the old and new letters. */
@OptIn(ExperimentalTestApi::class)
class AlphaJumperTest {
    @Test
    fun distantLetterJumpsWithoutComposingIntermediateRows() = runComposeUiTest {
        val state = LazyGridState()
        val composed = mutableSetOf<Int>()
        val jumper = AlphaJumper(state)
        val scope = grid(state, composed)
        runOnIdle { composed.clear(); jumper.jump(scope, "R", 8003) }
        waitForIdle()
        assertEquals(8000, state.firstVisibleItemIndex)
        assertTrue(composed.none { it in 100..7900 }, "intermediate cells composed: ${composed.filter { it in 100..7900 }.take(20)}")
    }

    @Test
    fun aNewLetterReplacesThePendingJump() = runComposeUiTest {
        val state = LazyGridState()
        val jumper = AlphaJumper(state)
        val scope = grid(state, mutableSetOf())
        runOnIdle {
            jumper.jump(scope, "M", 5000)
            jumper.jump(scope, "R", 8000)
            jumper.jump(scope, "Z", 9500)
        }
        waitForIdle()
        assertEquals(9500, state.firstVisibleItemIndex)
        assertEquals("Z", jumper.pinned)
    }

    private fun ComposeUiTest.grid(state: LazyGridState, composed: MutableSet<Int>): CoroutineScope {
        lateinit var scope: CoroutineScope
        setContent {
            TvFrame {
                scope = rememberCoroutineScope()
                LazyVerticalGrid(GridCells.Fixed(5), state = state, modifier = Modifier.size(800.dp, 400.dp)) {
                    items(10_000) { index ->
                        SideEffect { composed += index }
                        Box(Modifier.height(100.dp))
                    }
                }
            }
        }
        waitForIdle()
        return scope
    }
}
